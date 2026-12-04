// 남의 싸움 구경하기 (핸드오프 명세 2절, 설계서 5 · 7절)
//
// - 목록: 대화 언어가 같은 진행 중 공개 통화만. 장소 아이콘 · 장소명 · 양측 역할 · 청취자 수 · 경과 시간. 청취자순 / 최신순
// - 입장 게이트: 무제한 구경권(구독) 이 있거나 남은 구경 시간 > 0. 아니면 402 no_watch_balance
// - 방당 청취자 최대 100명(watch_max_listeners). 차단 관계인 방은 목록에서 빼고 입장도 막는다
// - 차감: 통화와 같은 리스 방식. 청취자 heartbeat(5초) 마다 15초 리스, 리스 안에 있는 시간만 WATCH 지갑에서 초 단위로 뺀다
//   무제한 구경권이면 시간만 기록하고 빼지 않는다. 통화가 끝나거나 공개가 중단되면 그 순간까지만 차감하고 끝낸다
// - 한 사람은 한 번에 한 방만 듣는다 (다른 방으로 옮기면 이전 방은 끝)

import crypto from 'node:crypto';
import { withTx, type Db } from '../db/pool.ts';
import type { Wallet } from '../wallet/wallet.ts';
import type { AppConfig } from '../config/app-config.ts';
import type { Scenes } from '../scenes/scenes.ts';
import { ServiceError, type CallService, type LiveCallInfo, type Notify } from '../calls/call-service.ts';

export type WatchEndReason = 'left' | 'next' | 'call_ended' | 'public_stopped' | 'no_balance' | 'disconnect';

interface Session {
  id: string;
  dbId: number;
  userId: number;
  callId: string;
  unlimited: boolean;
  budgetMs: number;
  lastSeen: number;
  billedMs: number;
  accruedTo: number;
  settledSec: number;
  lastCheckpoint: number;
}

export interface WatchConfig {
  leaseMs: number;
  checkpointMs: number;
  disconnectGraceMs: number;
}

export class WatchService {
  private db: Db;
  private wallet: Wallet;
  private calls: CallService;
  private scenes: Pick<Scenes, 'forListener'>;
  private config: AppConfig;
  private notify: Notify;
  private canJoin: (userId: number) => Promise<void>;
  private sessions = new Map<string, Session>();
  private byUser = new Map<number, string>();
  private chain: Promise<void> = Promise.resolve();
  private log: Pick<Console, 'error'>;

  constructor(o: { db: Db; wallet: Wallet; calls: CallService; scenes: Pick<Scenes, 'forListener'>; config: AppConfig; notify: Notify; canJoin: (userId: number) => Promise<void>; log?: Pick<Console, 'error'> }) {
    this.db = o.db;
    this.wallet = o.wallet;
    this.calls = o.calls;
    this.scenes = o.scenes;
    this.config = o.config;
    this.notify = o.notify;
    this.canJoin = o.canJoin;
    this.log = o.log ?? console;
    o.calls.setOnPublicClosed((callId, reason) => {
      for (const s of [...this.sessions.values()]) if (s.callId === callId) void this.finish(s, reason, Date.now());
    });
  }

  private cfg(): WatchConfig {
    return { leaseMs: this.config.get('billing_lease_ms'), checkpointMs: this.config.get('billing_checkpoint_ms'), disconnectGraceMs: this.config.get('watch_disconnect_grace_ms') };
  }

  /** 무제한 구경권 */
  async hasUnlimited(userId: number): Promise<boolean> {
    const r = await this.db.query(`SELECT 1 FROM subscriptions s JOIN products p ON p.product_id = s.product_id
      WHERE s.user_id = $1 AND p.kind = 'watch_sub' AND s.status IN ('active', 'grace', 'canceled') AND s.expires_at > now() LIMIT 1`, [userId]);
    return (r.rowCount ?? 0) > 0;
  }

  /** 차단 관계(어느 쪽이든)인 사람들 */
  private async blockedWith(userId: number): Promise<Set<number>> {
    const r = await this.db.query<{ other: string }>(
      'SELECT blocked_id AS other FROM blocks WHERE blocker_id = $1 UNION SELECT blocker_id FROM blocks WHERE blocked_id = $1',
      [userId],
    );
    return new Set(r.rows.map((x) => Number(x.other)));
  }

  private async card(c: LiveCallInfo, lang: string, now: number) {
    const scene = c.sceneId !== null ? await this.scenes.forListener(c.sceneId, lang) : null;
    return { callId: c.callId, scene, listeners: c.listeners, elapsedSec: Math.max(0, Math.floor((now - c.startedAt) / 1000)) };
  }

  /** 지금 싸우는 중 목록 */
  async list(userId: number | null, lang: string, sort: 'listeners' | 'recent' = 'listeners', now = Date.now()) {
    const blocked = userId ? await this.blockedWith(userId) : new Set<number>();
    const max = this.config.get('watch_max_listeners');
    const calls = this.calls
      .liveCalls(lang)
      .filter((c) => !(userId && c.users.includes(userId)) && !c.users.some((u) => blocked.has(u)))
      .sort((a, b) => (sort === 'recent' ? b.startedAt - a.startedAt : b.listeners - a.listeners || b.startedAt - a.startedAt));
    const items = [];
    for (const c of calls) items.push({ ...(await this.card(c, lang, now)), full: c.listeners >= max });
    return { count: items.length, items };
  }

  /** 청취 시작 */
  async start(userId: number, callId: string, now = Date.now()) {
    await this.canJoin(userId);
    const c = this.calls.liveCall(callId);
    if (!c || !this.calls.info(callId)?.isPublic) throw new ServiceError(404, 'no_public_call');
    if (c.users.includes(userId)) throw new ServiceError(400, 'own_call');
    const blocked = await this.blockedWith(userId);
    if (c.users.some((u) => blocked.has(u))) throw new ServiceError(403, 'blocked');
    if (c.listeners >= this.config.get('watch_max_listeners')) throw new ServiceError(409, 'room_full');
    const unlimited = await this.hasUnlimited(userId);
    const balance = unlimited ? Infinity : await this.wallet.balance(userId, 'WATCH');
    if (!unlimited && balance <= 0) throw new ServiceError(402, 'no_watch_balance');
    // 다른 방을 듣고 있었으면 그 방은 끝낸다 (다음 방)
    const prev = this.byUser.get(userId);
    if (prev) await this.finish(this.sessions.get(prev)!, 'next', now);
    const id = crypto.randomUUID();
    const row = await this.db.query<{ id: string }>(
      `INSERT INTO spectate_sessions (call_id, user_id, public_id, unlimited) SELECT id, $2, $3, $4 FROM calls WHERE public_id = $1 RETURNING id`,
      [callId, userId, id, unlimited],
    );
    const s: Session = { id, dbId: Number(row.rows[0].id), userId, callId, unlimited, budgetMs: unlimited ? Infinity : balance * 1000, lastSeen: now, billedMs: 0, accruedTo: now, settledSec: 0, lastCheckpoint: now };
    this.sessions.set(id, s);
    this.byUser.set(userId, id);
    this.calls.addListener(callId, userId);
    const lang = c.lang;
    const fresh = this.calls.liveCall(callId)!;
    return {
      sessionId: id,
      ...(await this.card(fresh, lang, now)),
      // 음성 트랙(pid a · b) 이 어느 역할인지: 말하는 사람 강조에 쓴다
      speakers: { a: c.roles[0], b: c.roles[1] },
      unlimited,
      remainingSec: unlimited ? null : balance,
      heartbeatMs: this.config.get('heartbeat_interval_ms'),
    };
  }

  private accrue(s: Session, now: number): void {
    const until = Math.min(now, s.lastSeen + this.cfg().leaseMs);
    if (until > s.accruedTo) s.billedMs = Math.min(s.billedMs + (until - s.accruedTo), s.budgetMs);
    s.accruedTo = Math.max(s.accruedTo, now);
  }

  private remaining(s: Session): number | null {
    return s.unlimited ? null : Math.max(0, Math.ceil((s.budgetMs - s.billedMs) / 1000));
  }

  /** 청취자 heartbeat */
  heartbeat(userId: number, sessionId: string, now = Date.now()) {
    const s = this.sessions.get(sessionId);
    if (!s || s.userId !== userId) throw new ServiceError(404, 'no_watch_session');
    this.accrue(s, now);
    s.lastSeen = now;
    if (!s.unlimited && s.billedMs >= s.budgetMs) {
      void this.finish(s, 'no_balance', now);
      return { sessionId, remainingSec: 0, ended: true, unlimited: false };
    }
    return { sessionId, remainingSec: this.remaining(s), ended: false, unlimited: s.unlimited, leaseUntil: now + this.cfg().leaseMs };
  }

  async end(userId: number, sessionId: string, now = Date.now()): Promise<void> {
    const s = this.sessions.get(sessionId);
    if (!s || s.userId !== userId) throw new ServiceError(404, 'no_watch_session');
    await this.finish(s, 'left', now);
  }

  /** 정산 (누적 초를 멱등 키로) */
  private settle(s: Session, final: boolean, reason?: WatchEndReason): Promise<void> {
    const total = Math.floor(s.billedMs / 1000);
    const prev = s.settledSec;
    s.settledSec = Math.max(prev, total);
    this.chain = this.chain
      .then(() =>
        withTx(this.db, async (tx) => {
          if (!s.unlimited && total > prev) {
            await this.wallet.debitIn(tx, { userId: s.userId, kind: 'WATCH', seconds: total - prev, reason: 'spectate', refType: 'spectate', refId: s.id, idemKey: `watch:${s.id}:upto:${total}` });
          }
          await tx.query(
            `UPDATE spectate_sessions SET billed_sec = $2, ended_at = CASE WHEN $3 THEN now() ELSE ended_at END, end_reason = COALESCE($4, end_reason) WHERE id = $1`,
            [s.dbId, total, final, reason ?? null],
          );
        }),
      )
      .catch((e) => this.log.error('[watch] 정산 실패', e));
    return this.chain;
  }

  private async finish(s: Session, reason: WatchEndReason, now: number): Promise<void> {
    if (!this.sessions.has(s.id)) return;
    this.accrue(s, now);
    this.sessions.delete(s.id);
    if (this.byUser.get(s.userId) === s.id) this.byUser.delete(s.userId);
    this.calls.removeListener(s.callId, s.userId);
    if (reason !== 'left' && reason !== 'next') this.notify(s.userId, { t: 'watch_end', sessionId: s.id, callId: s.callId, reason });
    await this.settle(s, true, reason);
  }

  /** 1초마다: 잔액 소진 · 끊김 · checkpoint */
  async tick(now = Date.now()): Promise<void> {
    const c = this.cfg();
    for (const s of [...this.sessions.values()]) {
      this.accrue(s, now);
      if (!s.unlimited && s.billedMs >= s.budgetMs) await this.finish(s, 'no_balance', now);
      else if (now - (s.lastSeen + c.leaseMs) >= c.disconnectGraceMs) await this.finish(s, 'disconnect', now);
      else if (now - s.lastCheckpoint >= c.checkpointMs) {
        s.lastCheckpoint = now;
        void this.settle(s, false);
      }
    }
  }

  flush(): Promise<void> {
    return this.chain;
  }

  /** 현재 청취 중인 세션 (앱 상태 복구용) */
  current(userId: number): string | null {
    return this.byUser.get(userId) ?? null;
  }
}
