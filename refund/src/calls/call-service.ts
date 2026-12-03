// 매칭 → 참여 확인 → 통화 → 정산을 잇는다 (설계서 5~7절)
//
// 한 서버 프로세스 기준이다. 통화 상태(차감 엔진 · 확인 대기)는 메모리에 두고, 돈이 걸린 값은 30초마다 DB 에 남긴다.
// 서버를 여러 대로 늘릴 때는 통화 상태를 Redis 로 옮긴다 (설계서 4절)

import crypto from 'node:crypto';
import type { Db } from '../db/pool.ts';
import type { Wallet } from '../wallet/wallet.ts';
import type { Matcher, Pair, Ticket } from '../match/matcher.ts';
import { CallBilling, type BillingEvent, type EndReason } from '../billing/lease.ts';
import type { CallSettlement } from '../billing/settle.ts';
import type { AppConfig } from '../config/app-config.ts';
import { callVoicePerms, type VoicePerm } from '../voice/call-perms.ts';

export type Notify = (userId: number, msg: Record<string, unknown>) => void;

/** realtime-voice.js 에서 쓰는 부분만 */
export interface VoiceSfu {
  sync(userId: string, perm: VoicePerm): void;
  handle(userId: string, msg: unknown, perm?: VoicePerm): void;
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
  isPublic: boolean;
  confirmed: Set<number>;
  deadline: number;
}

interface Live {
  callId: string;
  users: [number, number];
  isPublic: boolean;
  listeners: Set<number>;
}

export interface CallServiceDeps {
  db: Db;
  wallet: Wallet;
  matcher: Matcher;
  settlement: CallSettlement;
  config: AppConfig;
  notify: Notify;
  voice?: VoiceSfu | null;
  /** 장면: 둘 다 '아무 장면'일 때 고르기, 매칭 알림에 넣을 이름 · 역할 · 상황 */
  scenes?: {
    randomActiveId(): Promise<number | null>;
    isActive(id: number): Promise<boolean>;
    get(id: number, locale: string): Promise<{ place: string; roleA: string; roleB: string; situation: string; imageUrl: string } | null>;
  };
  /** 매칭 전에 성인 확인 · 이용 규칙 동의를 확인한다 */
  canJoin?: (userId: number) => Promise<void>;
  log?: Pick<Console, 'warn' | 'error'>;
}

export class CallService {
  private d: CallServiceDeps;
  readonly billing: CallBilling;
  private pending = new Map<string, Pending>();
  private live = new Map<string, Live>();
  /** userId → 대기 중인 언어 · 확인 대기 · 통화 중인 callId */
  private where = new Map<number, { queue?: string; callId?: string }>();
  /** 처음 대기열에 들어온 시각 (거절당한 쪽을 원래 순서로 돌려놓기 위해) */
  private queuedAt = new Map<number, number>();
  private consent = new Map<number, boolean>();
  private languages = new Set<string>();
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

  async requestMatch(userId: number, opts: { sceneId: string | null; publicConsent: boolean }, now = Date.now()): Promise<{ status: 'waiting' | 'matched'; callId?: string }> {
    if (this.where.has(userId)) throw new ServiceError(409, 'already_in_match_or_call');
    const u = await this.userRow(userId);
    await this.d.canJoin?.(userId);
    if (opts.sceneId !== null && this.d.scenes && !(await this.d.scenes.isActive(Number(opts.sceneId)))) throw new ServiceError(400, 'bad_scene');
    if ((await this.d.wallet.balance(userId, 'CALL')) <= 0) throw new ServiceError(402, 'no_call_balance');
    const t: Ticket = { userId: String(userId), lang: u.language, sceneId: opts.sceneId, region: u.country };
    this.languages.add(u.language);
    this.consent.set(userId, opts.publicConsent);
    this.queuedAt.set(userId, now);
    this.where.set(userId, { queue: u.language });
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

  private async createPending(pair: Pair, now: number): Promise<string> {
    const a = Number(pair.a.userId);
    const b = Number(pair.b.userId);
    const sceneId = pair.sceneId !== null ? Number(pair.sceneId) : ((await this.d.scenes?.randomActiveId()) ?? null);
    const callId = crypto.randomUUID();
    // 공개 방송은 두 사람 모두 동의했을 때만
    const isPublic = Boolean(this.consent.get(a) && this.consent.get(b));
    // 역할은 무작위로 나눈다
    const [roleA, roleB] = crypto.randomInt(2) ? ['A', 'B'] : ['B', 'A'];
    const c = await this.d.db.query<{ id: string }>('INSERT INTO calls (public_id, scene_id, language, is_public) VALUES ($1, $2, $3, $4) RETURNING id', [callId, sceneId, pair.a.lang, isPublic]);
    await this.d.db.query('INSERT INTO call_participants (call_id, user_id, role) VALUES ($1, $2, $3), ($1, $4, $5)', [c.rows[0].id, a, roleA, b, roleB]);
    const sec = this.d.config.get('match_confirm_sec');
    this.pending.set(callId, { callId, pair, isPublic, confirmed: new Set(), deadline: now + sec * 1000 });
    this.where.set(a, { callId });
    this.where.set(b, { callId });
    // 장면 이름 · 역할 · 상황은 대화 언어로 (두 사람의 대화 언어는 같다)
    const scene = sceneId !== null ? await this.d.scenes?.get(sceneId, pair.a.lang) : null;
    for (const [uid, role] of [[a, roleA], [b, roleB]] as const) {
      const mine = scene ? (role === 'A' ? scene.roleA : scene.roleB) : null;
      const theirs = scene ? (role === 'A' ? scene.roleB : scene.roleA) : null;
      this.d.notify(uid, { t: 'match', callId, sceneId, scene: scene ?? null, role, myRole: mine, otherRole: theirs, isPublic, confirmBy: now + sec * 1000 });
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
    this.live.set(p.callId, { callId: p.callId, users: [a, b], isPublic: p.isPublic, listeners: new Set() });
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
    for (const uid of [...l.users, ...l.listeners]) this.d.notify(uid, { t: 'public_stopped', callId });
  }

  private onEnded(callId: string, reason: EndReason): void {
    const l = this.live.get(callId);
    if (!l) return;
    this.live.delete(callId);
    for (const uid of [...l.users, ...l.listeners]) {
      if (this.where.get(uid)?.callId === callId) this.where.delete(uid);
      this.d.notify(uid, { t: 'call_end', callId, reason });
    }
    this.d.voice?.dropRoom(callId);
  }

  /** 1초마다: 확인 시간 초과, 차감 엔진, 대기열 다시 맞추기 */
  async tick(now = Date.now()): Promise<void> {
    for (const p of [...this.pending.values()]) {
      if (now < p.deadline) continue;
      const users = [Number(p.pair.a.userId), Number(p.pair.b.userId)];
      await this.cancelPending(p, users.filter((u) => !p.confirmed.has(u)), 'confirm_timeout');
    }
    this.enqueue(this.billing.tick(now));
    for (const lang of this.languages) {
      for (const pair of await this.d.matcher.sweep(lang, now)) await this.createPending(pair, now);
    }
  }

  /** 앱 연결이 끊겼을 때: 대기 중이면 대기열에서 뺀다. 통화 중이면 리스가 끝날 때까지 두고 엔진이 처리한다 */
  async disconnected(userId: number): Promise<void> {
    if (this.where.get(userId)?.queue) await this.cancelMatch(userId);
  }

  /** 진행 중인 통화 (신고 · 차단에서 씀) */
  info(callId: string): { users: [number, number]; isPublic: boolean; listeners: number } | null {
    const l = this.live.get(callId);
    return l ? { users: l.users, isPublic: l.isPublic, listeners: l.listeners.size } : null;
  }

  state(userId: number) {
    return this.where.get(userId) ?? null;
  }
}
