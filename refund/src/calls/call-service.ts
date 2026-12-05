// 매칭 → 참여 확인 → 통화 → 정산을 잇는다 (설계서 5~7절)
//
// 한 서버 프로세스 기준이다. 통화 상태(차감 엔진 · 확인 대기)는 메모리에 두고, 돈이 걸린 값은 30초마다 DB 에 남긴다.
// 서버를 여러 대로 늘릴 때는 통화 상태를 Redis 로 옮긴다 (설계서 4절)

import crypto from 'node:crypto';
import type { Db } from '../db/pool.ts';
import type { Wallet } from '../wallet/wallet.ts';
import { CALL_MODES, queueOf, type CallMode, type Matcher, type Pair, type RolePref, type Ticket } from '../match/matcher.ts';
import { CallBilling, type BillingEvent, type EndReason } from '../billing/lease.ts';
import type { CallSettlement } from '../billing/settle.ts';
import type { AppConfig } from '../config/app-config.ts';
import { callVoicePerms, type VoicePerm } from '../voice/call-perms.ts';
import type { Scenes, SceneRole } from '../scenes/scenes.ts';

export const CONVERSATION_LANGS = ['ko', 'en', 'ja', 'es', 'pt'];

/** 원하는 역할대로 나눈다. 둘이 같은 역할을 원하거나 둘 다 상관없으면 무작위 */
export function assignRoles(a: RolePref, b: RolePref, coin = () => crypto.randomInt(2)): [SceneRole, SceneRole] {
  const flip = (r: SceneRole): SceneRole => (r === 'customer' ? 'staff' : 'customer');
  if (a && b && a !== b) return [a, b];
  if (a && !b) return [a, flip(a)];
  if (b && !a) return [flip(b), b];
  return coin() ? ['customer', 'staff'] : ['staff', 'customer'];
}

export type Notify = (userId: number, msg: Record<string, unknown>) => void;

/** realtime-voice.js 에서 쓰는 부분만 */
export interface VoiceSfu {
  sync(userId: string, perm: VoicePerm): void;
  handle(userId: string, msg: unknown, perm?: VoicePerm): void;
  drop(userId: string): void;
  dropRoom(roomId: string): void;
}

export class ServiceError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message = code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

interface Pending {
  callId: string;
  pair: Pair;
  sceneId: number | null;
  roles: [SceneRole, SceneRole];
  mode: CallMode;
  isPublic: boolean;
  confirmed: Set<number>;
  deadline: number;
}

interface Live {
  callId: string;
  users: [number, number];
  /** users 와 같은 순서의 역할 */
  roles: [SceneRole, SceneRole];
  sceneId: number | null;
  lang: string;
  mode: CallMode;
  startedAt: number;
  isPublic: boolean;
  listeners: Set<number>;
}

/** 구경 목록에 쓰는 진행 중 공개 통화 */
export interface LiveCallInfo {
  callId: string;
  sceneId: number | null;
  lang: string;
  users: [number, number];
  roles: [SceneRole, SceneRole];
  listeners: number;
  startedAt: number;
}

export interface CallServiceDeps {
  db: Db;
  wallet: Wallet;
  matcher: Matcher;
  settlement: CallSettlement;
  config: AppConfig;
  notify: Notify;
  voice?: VoiceSfu | null;
  /** 장면: 고를 수 있는지 확인, 둘 다 '전체 랜덤'일 때 고르기, 역할별로 보낼 내용(진상은 힌트, 응대는 첫 대사) */
  scenes?: Pick<Scenes, 'isAvailable' | 'randomId' | 'forRole'>;
  /** 매칭 전에 성인 확인 · 이용 규칙 동의를 확인한다 */
  canJoin?: (userId: number) => Promise<void>;
  /** 공개 방송이 끝났을 때(통화 종료 · 공개 중단): 구경 중인 사람들을 정리한다 */
  onPublicClosed?: (callId: string, reason: 'call_ended' | 'public_stopped') => void;
  log?: Pick<Console, 'warn' | 'error'>;
}

export class CallService {
  private d: CallServiceDeps;
  readonly billing: CallBilling;
  private pending = new Map<string, Pending>();
  private live = new Map<string, Live>();
  /** 막 끝난 통화 (반대 역할로 한 번 더 하기용) */
  private recent = new Map<string, { users: [number, number]; roles: [SceneRole, SceneRole]; sceneId: number | null; lang: string; mode: CallMode; endedAt: number; wants: Set<number> }>();
  /** userId → 대기 중인 언어 · 확인 대기 · 통화 중인 callId */
  private where = new Map<number, { queue?: string; callId?: string }>();
  /** 처음 대기열에 들어온 시각 (거절당한 쪽을 원래 순서로 돌려놓기 위해) */
  private queuedAt = new Map<number, number>();
  /** 매칭을 돌릴 대기열 (언어 × 모드) */
  private queues = new Set<string>();
  private chain: Promise<void> = Promise.resolve();

  constructor(d: CallServiceDeps) {
    this.d = d;
    const c = d.config;
    this.billing = new CallBilling({
      leaseMs: c.get('billing_lease_ms'),
      checkpointMs: c.get('billing_checkpoint_ms'),
      disconnectGraceMs: c.get('billing_disconnect_grace_ms'),
      finalRounding: c.get('billing_final_rounding'),
    });
  }

  private log() {
    return this.d.log ?? console;
  }

  /** 정산은 들어온 순서대로 하나씩 (같은 통화의 checkpoint 와 마지막 정산이 겹치지 않게) */
  private enqueue(events: BillingEvent[]): Promise<void> {
    if (!events.length) return this.chain;
    this.chain = this.chain
      .then(() => this.d.settlement.apply(events))
      .catch((e) => this.log().error('[call] 정산 실패', e));
    for (const e of events) if (e.type === 'end') this.onEnded(e.callId, e.reason);
    return this.chain;
  }

  /** 테스트 · 종료 시 남은 정산을 기다린다 */
  flush(): Promise<void> {
    return this.chain;
  }

  private async userRow(userId: number) {
    const r = await this.d.db.query<{ status: string; country: string; language: string }>('SELECT status, country, language FROM users WHERE id = $1', [userId]);
    const u = r.rows[0];
    if (!u) throw new ServiceError(404, 'user_not_found');
    if (u.status !== 'active') throw new ServiceError(403, 'user_restricted');
    return u;
  }

  /** 지난 통화 역할의 반대 (진상 → 응대 → 진상 …). 처음이면 상관없음 */
  private async nextRolePref(userId: number): Promise<RolePref> {
    const r = await this.d.db.query<{ role: SceneRole }>(
      `SELECT cp.role FROM call_participants cp JOIN calls c ON c.id = cp.call_id
        WHERE cp.user_id = $1 AND c.started_at IS NOT NULL ORDER BY c.started_at DESC LIMIT 1`,
      [userId],
    );
    const last = r.rows[0]?.role;
    return last === 'customer' ? 'staff' : last === 'staff' ? 'customer' : null;
  }

  /**
   * 매칭 신청. 상황은 고르지 않는다(늘 무작위). language 를 주면 이번 통화만 그 언어로(상대 언어 고르기),
   * 없으면 설정의 대화 언어
   */
  /**
   * mode: public = 공개(구경 허용, 기본 매너 규칙) / private_intense = 비공개(서로 합의한 격한 감정 표현).
   * 같은 모드를 고른 사람끼리만 맞춘다. 공개 여부는 모드로 정해진다
   */
  async requestMatch(userId: number, opts: { mode: CallMode; language?: string | null }, now = Date.now()): Promise<{ status: 'waiting' | 'matched'; callId?: string }> {
    if (!CALL_MODES.includes(opts.mode)) throw new ServiceError(400, 'bad_mode');
    if (this.where.has(userId)) throw new ServiceError(409, 'already_in_match_or_call');
    const u = await this.userRow(userId);
    await this.d.canJoin?.(userId);
    const lang = opts.language ?? u.language;
    if (!CONVERSATION_LANGS.includes(lang)) throw new ServiceError(400, 'bad_language');
    if ((await this.d.wallet.balance(userId, 'CALL')) <= 0) throw new ServiceError(402, 'no_call_balance');
    const t: Ticket = { userId: String(userId), lang, mode: opts.mode, region: u.country, role: await this.nextRolePref(userId) };
    this.queues.add(queueOf(lang, opts.mode));
    this.queuedAt.set(userId, now);
    this.where.set(userId, { queue: lang });
    const pair = await this.d.matcher.join(t, now);
    if (!pair) return { status: 'waiting' };
    const callId = await this.createPending(pair, now);
    return { status: 'matched', callId };
  }

  async cancelMatch(userId: number): Promise<boolean> {
    const w = this.where.get(userId);
    if (!w?.queue) return false;
    this.where.delete(userId);
    return this.d.matcher.leave(String(userId));
  }

  private async createPending(pair: Pair, now: number, fixed?: { sceneId: number | null; roles: [SceneRole, SceneRole]; mode: CallMode; rematchOf: string }): Promise<string> {
    const a = Number(pair.a.userId);
    const b = Number(pair.b.userId);
    // 상황은 늘 무작위 (반대 역할로 한 번 더 할 때만 같은 상황)
    const sceneId = fixed ? fixed.sceneId : ((await this.d.scenes?.randomId(pair.a.lang)) ?? null);
    const callId = crypto.randomUUID();
    // 공개 방송은 두 사람 모두 동의했을 때만
    const mode: CallMode = fixed ? fixed.mode : pair.a.mode;
    const isPublic = mode === 'public';
    // 역할: 각자 원하는 역할(지난번의 반대)을 먼저 맞추고, 겹치거나 상관없으면 무작위
    const [roleA, roleB]: SceneRole[] = fixed ? fixed.roles : assignRoles(pair.a.role, pair.b.role);
    const c = await this.d.db.query<{ id: string }>('INSERT INTO calls (public_id, scene_id, language, is_public, mode) VALUES ($1, $2, $3, $4, $5) RETURNING id', [callId, sceneId, pair.a.lang, isPublic, mode]);
    await this.d.db.query('INSERT INTO call_participants (call_id, user_id, role) VALUES ($1, $2, $3), ($1, $4, $5)', [c.rows[0].id, a, roleA, b, roleB]);
    const sec = this.d.config.get('match_confirm_sec');
    this.pending.set(callId, { callId, pair, sceneId, roles: [roleA, roleB], mode, isPublic, confirmed: new Set(), deadline: now + sec * 1000 });
    this.where.set(a, { callId });
    this.where.set(b, { callId });
    // 장면은 대화 언어로 (두 사람의 대화 언어는 같다). 진상 역할은 힌트만, 응대 역할은 첫 대사만 받는다
    for (const [uid, role] of [[a, roleA], [b, roleB]] as const) {
      const scene = sceneId !== null ? ((await this.d.scenes?.forRole(sceneId, pair.a.lang, role)) ?? null) : null;
      this.d.notify(uid, { t: 'match', callId, sceneId, scene, role, isPublic, mode, confirmBy: now + sec * 1000, rematchOf: fixed?.rematchOf });
    }
    return callId;
  }

  async confirm(userId: number, callId: string, accept: boolean, now = Date.now()): Promise<{ status: 'waiting_other' | 'started' | 'cancelled' }> {
    const p = this.pending.get(callId);
    const users = p && [Number(p.pair.a.userId), Number(p.pair.b.userId)];
    if (!p || !users!.includes(userId)) throw new ServiceError(404, 'no_pending_call');
    if (!accept) {
      await this.cancelPending(p, [userId], 'declined');
      return { status: 'cancelled' };
    }
    p.confirmed.add(userId);
    if (p.confirmed.size < 2) return { status: 'waiting_other' };
    await this.start(p, now);
    return { status: 'started' };
  }

  /** 확인하지 않은(또는 거절한) 사람은 빼고, 나머지는 원래 기다리던 순서로 대기열에 돌려놓는다 */
  private async cancelPending(p: Pending, dropped: number[], reason: string): Promise<void> {
    this.pending.delete(p.callId);
    await this.d.settlement.end(p.callId, 'connect_timeout', Date.now());
    for (const t of [p.pair.a, p.pair.b]) {
      const uid = Number(t.userId);
      this.where.delete(uid);
      if (dropped.includes(uid)) {
        this.d.notify(uid, { t: 'match_cancelled', callId: p.callId, reason, requeued: false });
        continue;
      }
      await this.d.matcher.requeue(t, this.queuedAt.get(uid) ?? Date.now());
      this.where.set(uid, { queue: t.lang });
      this.d.notify(uid, { t: 'match_cancelled', callId: p.callId, reason, requeued: true });
    }
  }

  private async start(p: Pending, now: number): Promise<void> {
    this.pending.delete(p.callId);
    const a = Number(p.pair.a.userId);
    const b = Number(p.pair.b.userId);
    const [ba, bb] = await Promise.all([this.d.wallet.balance(a, 'CALL'), this.d.wallet.balance(b, 'CALL')]);
    this.billing.open(p.callId, { userId: a, budgetSec: ba }, { userId: b, budgetSec: bb }, now);
    this.live.set(p.callId, { callId: p.callId, users: [a, b], roles: p.roles, sceneId: p.sceneId, lang: p.pair.a.lang, mode: p.mode, startedAt: now, isPublic: p.isPublic, listeners: new Set() });
    await this.d.matcher.exclude(String(a), String(b), this.d.config.get('rematch_cooldown_min') * 60_000);
    const notice = this.d.config.get('call_start_notice');
    for (const uid of [a, b]) {
      this.queuedAt.delete(uid);
      this.d.notify(uid, {
        t: 'call_start',
        callId: p.callId,
        notice: notice[p.pair.a.lang] ?? notice.en,
        heartbeatMs: this.d.config.get('heartbeat_interval_ms'),
        remainingSec: uid === a ? ba : bb,
      });
    }
    this.syncVoice(p.callId);
  }

  private perms(callId: string): Map<string, VoicePerm> | null {
    const l = this.live.get(callId);
    if (!l) return null;
    return callVoicePerms({
      callId,
      phase: 'live',
      isPublic: l.isPublic,
      participants: [String(l.users[0]), String(l.users[1])],
      listeners: [...l.listeners].map(String),
    });
  }

  private syncVoice(callId: string): void {
    const perms = this.perms(callId);
    if (!perms || !this.d.voice) return;
    for (const [uid, perm] of perms) this.d.voice.sync(uid, perm);
  }

  /** 앱이 보낸 음성 메시지 (SDP) 를 권한과 함께 SFU 연동으로 넘긴다 */
  voiceMessage(userId: number, msg: { callId?: string } & Record<string, unknown>): void {
    const callId = msg.callId ?? this.where.get(userId)?.callId;
    const perm = callId ? this.perms(callId)?.get(String(userId)) : undefined;
    if (!this.d.voice) return this.d.notify(userId, { t: 'voice', op: 'error', reason: 'voice_disabled' });
    this.d.voice.handle(String(userId), msg, perm);
  }

  heartbeat(userId: number, callId: string, now = Date.now()) {
    const r = this.billing.heartbeat(callId, userId, now);
    if (!r) throw new ServiceError(404, 'no_live_call');
    this.enqueue(r.events);
    const warn = this.d.config.get('low_balance_warn_sec');
    return { leaseUntil: r.leaseUntil, remainingSec: r.remainingSec, ended: r.ended, warn: warn.includes(r.remainingSec) || undefined };
  }

  async end(userId: number, callId: string, reason: EndReason = 'hangup', now = Date.now()): Promise<void> {
    const l = this.live.get(callId);
    if (!l || !l.users.includes(userId)) throw new ServiceError(404, 'no_live_call');
    await this.enqueue(this.billing.end(callId, reason, now));
  }

  /** 운영자 · 자동 신고 처리로 통화를 끝낸다 */
  async forceEnd(callId: string, reason: EndReason, now = Date.now()): Promise<void> {
    await this.enqueue(this.billing.end(callId, reason, now));
  }

  /** 공개 중단: 청취자 구독을 바로 닫는다 (두 참여자 중 누구든, 또는 자동 비공개 전환) */
  async stopPublic(userId: number | null, callId: string): Promise<void> {
    const l = this.live.get(callId);
    if (!l || (userId !== null && !l.users.includes(userId))) throw new ServiceError(404, 'no_live_call');
    if (!l.isPublic) return;
    l.isPublic = false;
    await this.d.db.query('UPDATE calls SET is_public = false WHERE public_id = $1', [callId]);
    this.syncVoice(callId);
    for (const uid of l.users) this.d.notify(uid, { t: 'public_stopped', callId });
    this.d.onPublicClosed?.(callId, 'public_stopped');
    for (const uid of [...l.listeners]) this.removeListener(callId, uid);
  }

  /** 구경 서비스가 만들어진 뒤 연결한다 */
  setOnPublicClosed(fn: CallServiceDeps['onPublicClosed']): void {
    this.d.onPublicClosed = fn;
  }

  /** 진행 중인 공개 통화 (그 언어) */
  liveCalls(lang: string): LiveCallInfo[] {
    return [...this.live.values()]
      .filter((l) => l.isPublic && l.lang === lang)
      .map((l) => ({ callId: l.callId, sceneId: l.sceneId, lang: l.lang, users: l.users, roles: l.roles, listeners: l.listeners.size, startedAt: l.startedAt }));
  }

  liveCall(callId: string): LiveCallInfo | null {
    const l = this.live.get(callId);
    return l ? { callId, sceneId: l.sceneId, lang: l.lang, users: l.users, roles: l.roles, listeners: l.listeners.size, startedAt: l.startedAt } : null;
  }

  private notifyListenerCount(l: Live): void {
    for (const uid of [...l.users, ...l.listeners]) this.d.notify(uid, { t: 'listeners', callId: l.callId, count: l.listeners.size });
  }

  /** 청취자 추가: SFU 에서 두 사람의 음성을 구독하게 한다 (청취자는 송출 권한 없음) */
  addListener(callId: string, userId: number): void {
    const l = this.live.get(callId);
    if (!l || !l.isPublic) throw new ServiceError(404, 'no_public_call');
    l.listeners.add(userId);
    this.syncVoice(callId);
    this.notifyListenerCount(l);
  }

  removeListener(callId: string, userId: number): void {
    const l = this.live.get(callId);
    if (!l || !l.listeners.delete(userId)) return;
    this.d.voice?.drop(String(userId));
    this.notifyListenerCount(l);
  }

  private onEnded(callId: string, reason: EndReason): void {
    const l = this.live.get(callId);
    if (!l) return;
    this.live.delete(callId);
    this.recent.set(callId, { users: l.users, roles: l.roles, sceneId: l.sceneId, lang: l.lang, mode: l.mode, endedAt: Date.now(), wants: new Set() });
    for (const uid of l.users) {
      if (this.where.get(uid)?.callId === callId) this.where.delete(uid);
      this.d.notify(uid, { t: 'call_end', callId, reason });
    }
    if (l.isPublic) this.d.onPublicClosed?.(callId, 'call_ended');
    this.d.voice?.dropRoom(callId);
  }

  /**
   * 반대 역할로 한 번 더: 통화가 끝난 뒤 rematch_window_sec 안에 두 사람이 모두 누르면 같은 상황, 역할을 바꿔 바로 다시 연결한다.
   * 한쪽만 누르면 상대에게 rematch_requested 를 보낸다. 차단했거나 통화권이 없으면 할 수 없다
   */
  async requestRematch(userId: number, callId: string, now = Date.now()): Promise<{ status: 'waiting_other' | 'started'; callId?: string }> {
    const r = this.recent.get(callId);
    if (!r || !r.users.includes(userId)) throw new ServiceError(404, 'no_recent_call');
    if (now - r.endedAt > this.d.config.get('rematch_window_sec') * 1000) throw new ServiceError(410, 'rematch_expired');
    if (this.where.has(userId)) throw new ServiceError(409, 'already_in_match_or_call');
    const [a, b] = r.users;
    const blocked = await this.d.db.query('SELECT 1 FROM blocks WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)', [a, b]);
    if (blocked.rowCount) throw new ServiceError(403, 'blocked');
    if ((await this.d.wallet.balance(userId, 'CALL')) <= 0) throw new ServiceError(402, 'no_call_balance');
    r.wants.add(userId);
    const other = a === userId ? b : a;
    if (r.wants.size < 2) {
      this.d.notify(other, { t: 'rematch_requested', callId });
      return { status: 'waiting_other' };
    }
    if (this.where.has(other)) throw new ServiceError(409, 'partner_busy');
    this.recent.delete(callId);
    const flip = (x: SceneRole): SceneRole => (x === 'customer' ? 'staff' : 'customer');
    const roles: [SceneRole, SceneRole] = [flip(r.roles[0]), flip(r.roles[1])];
    const t = (uid: number, role: SceneRole) => ({ userId: String(uid), lang: r.lang, mode: r.mode, region: '', role, waitedMs: 0 });
    const newId = await this.createPending({ a: t(a, roles[0]), b: t(b, roles[1]) }, now, { sceneId: r.sceneId, roles, mode: r.mode, rematchOf: callId });
    // 두 사람이 이미 원했으니 확인 단계 없이 바로 시작한다
    const p = this.pending.get(newId)!;
    p.confirmed.add(a).add(b);
    await this.start(p, now);
    return { status: 'started', callId: newId };
  }

  /** 1초마다: 확인 시간 초과, 차감 엔진, 대기열 다시 맞추기 */
  async tick(now = Date.now()): Promise<void> {
    const window = this.d.config.get('rematch_window_sec') * 1000;
    for (const [id, r] of this.recent) {
      if (now - r.endedAt <= window) continue;
      this.recent.delete(id);
      for (const uid of r.wants) this.d.notify(uid, { t: 'rematch_expired', callId: id });
    }
    for (const p of [...this.pending.values()]) {
      if (now < p.deadline) continue;
      const users = [Number(p.pair.a.userId), Number(p.pair.b.userId)];
      await this.cancelPending(p, users.filter((u) => !p.confirmed.has(u)), 'confirm_timeout');
    }
    this.enqueue(this.billing.tick(now));
    for (const q of this.queues) {
      for (const pair of await this.d.matcher.sweep(q, now)) await this.createPending(pair, now);
    }
  }

  /** 앱 연결이 끊겼을 때: 대기 중이면 대기열에서 뺀다. 통화 중이면 리스가 끝날 때까지 두고 엔진이 처리한다 */
  async disconnected(userId: number): Promise<void> {
    if (this.where.get(userId)?.queue) await this.cancelMatch(userId);
  }

  /** 진행 중인 통화 (신고 · 차단에서 씀) */
  info(callId: string): { users: [number, number]; isPublic: boolean; listeners: number } | null {
    // 구경 목록 · 신고에서 쓴다
    const l = this.live.get(callId);
    return l ? { users: l.users, isPublic: l.isPublic, listeners: l.listeners.size } : null;
  }

  state(userId: number) {
    return this.where.get(userId) ?? null;
  }
}
