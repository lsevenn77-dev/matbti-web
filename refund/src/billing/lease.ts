// 통화 시간 차감 엔진 (설계서 7절 '초 단위 차감')
//
// 원칙
// - 시간은 서버 시계로만 잰다. 앱은 heartbeat(5초마다)만 보낸다
// - heartbeat 를 받을 때마다 서버가 리스(기본 15초)를 새로 준다. 리스가 끝난 참여자는 '끊긴 것'으로 본다
// - 차감은 두 사람이 모두 리스 안에 있는 시간에만 쌓인다 (한쪽이 끊긴 동안은 둘 다 차감 없음)
// - 각자 잔액(budget)을 넘지 않는다. 먼저 바닥나는 사람의 잔액에 닿으면 서버가 통화를 끝낸다
// - 쌓인 시간은 checkpoint 마다 정산 이벤트로 내보낸다. 정산은 '지금까지 누적 초'를 키로 쓰므로 여러 번 보내도 한 번만 빠진다
// - 서버가 죽으면 마지막 checkpoint 이후 시간은 차감하지 않는다 (회원에게 유리한 쪽으로 잃는다)
//
// 이 파일은 시계·DB·네트워크를 모른다. 호스트가 heartbeat() 와 tick() 을 부르고, 나오는 이벤트를 처리한다

export interface BillingConfig {
  /** heartbeat 하나가 유효한 시간 */
  leaseMs: number;
  /** 정산 이벤트 간격 */
  checkpointMs: number;
  /** 한쪽 리스가 끝난 뒤 이만큼 돌아오지 않으면 통화를 끝낸다 */
  disconnectGraceMs: number;
  /** 매칭 확인 뒤 두 사람이 이 안에 모두 연결되지 않으면 끝낸다 */
  connectTimeoutMs: number;
  /** 마지막 정산의 1초 미만 처리 */
  finalRounding: 'floor' | 'ceil';
}

export const DEFAULT_BILLING: BillingConfig = {
  leaseMs: 15_000,
  checkpointMs: 30_000,
  disconnectGraceMs: 30_000,
  connectTimeoutMs: 20_000,
  finalRounding: 'floor',
};

export type EndReason = 'hangup' | 'balance' | 'disconnect' | 'connect_timeout' | 'report' | 'admin';

export type BillingEvent =
  /** totalSec 까지 차감되어 있어야 한다 (누적). 호스트는 이미 뺀 만큼을 빼고 나머지만 뺀다 */
  | { type: 'settle'; callId: string; userId: number; totalSec: number; final: boolean }
  | { type: 'live'; callId: string; at: number }
  | { type: 'end'; callId: string; reason: EndReason; at: number; billedMs: number };

interface Participant {
  userId: number;
  /** 마지막 heartbeat 시각. 아직 연결 전이면 null */
  lastSeen: number | null;
  /** 이 통화에서 쓸 수 있는 최대 ms (통화 시작 때 잔액, 통화 중 충전하면 늘어난다) */
  budgetMs: number;
  /** 정산 이벤트로 이미 내보낸 누적 초 */
  settledSec: number;
}

interface CallState {
  callId: string;
  createdAt: number;
  liveAt: number | null;
  /** 두 사람 모두 연결된 상태로 쌓인 시간 (ms). 두 사람 공통 */
  billedMs: number;
  /** billedMs 를 마지막으로 계산한 시각 */
  accruedTo: number;
  lastCheckpoint: number;
  /** 한쪽이 끊긴 시각 (리스 만료 시점) */
  brokenSince: number | null;
  p: [Participant, Participant];
}

export class CallBilling {
  private cfg: BillingConfig;
  private calls = new Map<string, CallState>();

  constructor(cfg: Partial<BillingConfig> = {}) {
    this.cfg = { ...DEFAULT_BILLING, ...cfg };
  }

  /** 매칭 확인이 끝난 통화를 등록한다. budgetSec 은 두 사람 각자의 CALL 잔액 */
  open(callId: string, a: { userId: number; budgetSec: number }, b: { userId: number; budgetSec: number }, now: number): void {
    if (this.calls.has(callId)) return;
    const mk = (x: { userId: number; budgetSec: number }): Participant => ({ userId: x.userId, lastSeen: null, budgetMs: Math.max(0, x.budgetSec) * 1000, settledSec: 0 });
    this.calls.set(callId, { callId, createdAt: now, liveAt: null, billedMs: 0, accruedTo: now, lastCheckpoint: now, brokenSince: null, p: [mk(a), mk(b)] });
  }

  has(callId: string): boolean {
    return this.calls.has(callId);
  }

  private part(c: CallState, userId: number): Participant | undefined {
    return c.p.find((x) => x.userId === userId);
  }

  private leaseEnd(x: Participant): number {
    return x.lastSeen === null ? -Infinity : x.lastSeen + this.cfg.leaseMs;
  }

  /** 남은 ms (두 사람 중 적은 쪽) */
  private remainingMs(c: CallState): number {
    return Math.max(0, Math.min(c.p[0].budgetMs, c.p[1].budgetMs) - c.billedMs);
  }

  /** c.accruedTo ~ now 사이에서 두 사람이 모두 리스 안에 있던 시간을 더한다 */
  private accrue(c: CallState, now: number): void {
    if (c.liveAt !== null && now > c.accruedTo) {
      const until = Math.min(now, this.leaseEnd(c.p[0]), this.leaseEnd(c.p[1]));
      if (until > c.accruedTo) c.billedMs = Math.min(c.billedMs + (until - c.accruedTo), Math.min(c.p[0].budgetMs, c.p[1].budgetMs));
    }
    c.accruedTo = Math.max(c.accruedTo, now);
  }

  /**
   * 앱의 heartbeat. 통화 중인 참여자가 아니면 null.
   * 돌려주는 leaseUntil 까지만 앱이 음성을 보내고 받는다 (그 전에 다음 heartbeat 가 없으면 앱이 스스로 끊는다).
   * 이 heartbeat 처리 중에 통화가 끝났으면 ended: true 와 함께 마지막 정산 이벤트가 들어 있다
   */
  heartbeat(callId: string, userId: number, now: number): { leaseUntil: number; remainingSec: number; ended: boolean; events: BillingEvent[] } | null {
    const c = this.calls.get(callId);
    const x = c && this.part(c, userId);
    if (!c || !x) return null;
    const events = this.step(c, now); // 이전 리스 기준으로 먼저 쌓고
    if (!this.calls.has(callId)) return { leaseUntil: now, remainingSec: 0, ended: true, events };
    x.lastSeen = now; // 그다음 리스를 새로 준다
    if (c.liveAt === null && c.p.every((q) => q.lastSeen !== null)) {
      c.liveAt = now;
      c.accruedTo = now;
      events.push({ type: 'live', callId, at: now });
    }
    if (c.p.every((q) => this.leaseEnd(q) > now)) c.brokenSince = null;
    const remaining = this.remainingMs(c);
    return { leaseUntil: Math.min(now + this.cfg.leaseMs, now + remaining), remainingSec: Math.floor(remaining / 1000), ended: false, events };
  }

  /** 통화 중 충전 (구매 · 광고 보상) */
  addBudget(callId: string, userId: number, sec: number): void {
    const c = this.calls.get(callId);
    const x = c && this.part(c, userId);
    if (x) x.budgetMs += sec * 1000;
  }

  /** 호스트가 1초마다 부른다. 잔액 소진 · 끊김 · 연결 시간 초과 · checkpoint 를 처리한다 */
  tick(now: number): BillingEvent[] {
    const out: BillingEvent[] = [];
    for (const c of [...this.calls.values()]) out.push(...this.step(c, now));
    return out;
  }

  private step(c: CallState, now: number): BillingEvent[] {
    this.accrue(c, now);
    if (c.liveAt === null) {
      return now - c.createdAt >= this.cfg.connectTimeoutMs ? this.finish(c, 'connect_timeout', now) : [];
    }
    if (this.remainingMs(c) <= 0) return this.finish(c, 'balance', now);
    const brokenAt = Math.min(this.leaseEnd(c.p[0]), this.leaseEnd(c.p[1]));
    if (brokenAt <= now) {
      c.brokenSince ??= brokenAt;
      if (now - c.brokenSince >= this.cfg.disconnectGraceMs) return this.finish(c, 'disconnect', now);
    }
    if (now - c.lastCheckpoint >= this.cfg.checkpointMs) {
      c.lastCheckpoint = now;
      return this.settle(c, false);
    }
    return [];
  }

  private settle(c: CallState, final: boolean): BillingEvent[] {
    const ms = c.billedMs;
    const sec = final && this.cfg.finalRounding === 'ceil' ? Math.ceil(ms / 1000) : Math.floor(ms / 1000);
    const out: BillingEvent[] = [];
    for (const x of c.p) {
      // 올림이어도 각자 잔액은 넘지 않는다
      const total = Math.min(sec, Math.floor(x.budgetMs / 1000));
      if (total > x.settledSec || final) {
        x.settledSec = Math.max(x.settledSec, total);
        out.push({ type: 'settle', callId: c.callId, userId: x.userId, totalSec: x.settledSec, final });
      }
    }
    return out;
  }

  private finish(c: CallState, reason: EndReason, now: number): BillingEvent[] {
    this.calls.delete(c.callId);
    return [...this.settle(c, true), { type: 'end', callId: c.callId, reason, at: now, billedMs: c.billedMs }];
  }

  /** 끊기 버튼 · 신고로 인한 종료 · 운영자 종료 */
  end(callId: string, reason: EndReason, now: number): BillingEvent[] {
    const c = this.calls.get(callId);
    if (!c) return [];
    this.accrue(c, now);
    return this.finish(c, reason, now);
  }
}
