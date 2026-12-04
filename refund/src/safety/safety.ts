// 신고 · 차단 (설계서 7절 공개 방송 안전장치)
//
// 신고
// - 통화 참여자는 상대를, 청취자는 진상(customer) · 응대(staff) 역할 중 한 사람을 신고한다. 같은 통화에서 같은 사람을 두 번 신고할 수 없다
// - 공개 방송이면 서로 다른 신고자(청취자 + 상대 참여자) 수가 기준에 닿는 순간 자동 비공개 + 운영자 알림
//   기준은 첫 신고 때 청취자 수로 정한다 (10명 이하 2명, 11명 이상 3명 — app_config 로 바꿈)
// - 신고자의 기각 비율이 높으면 가중치를 낮춘다 (운영자 검토 순서에 쓰고, 자동 비공개 건수에는 쓰지 않는다)
// 차단
// - 차단하면 다시 매칭되지 않고, 그 사람과 통화 중이면 통화를 끝낸다

import type { Db } from '../db/pool.ts';
import type { Matcher } from '../match/matcher.ts';
import type { AppConfig } from '../config/app-config.ts';
import { ServiceError, type CallService } from '../calls/call-service.ts';

export const REPORT_REASONS = ['abuse', 'sexual', 'threat', 'discrimination', 'personal_info', 'spam', 'minor', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

interface CallRow {
  id: string;
  status: string;
  is_public: boolean;
}

export class Safety {
  private db: Db;
  private calls: CallService;
  private matcher: Matcher;
  private config: AppConfig;
  private alert: (msg: string, data: Record<string, unknown>) => void;
  /** 공개 방송별 첫 신고 때의 청취자 수 */
  private firstReportListeners = new Map<string, number>();

  constructor(db: Db, calls: CallService, matcher: Matcher, config: AppConfig, alert: (msg: string, data: Record<string, unknown>) => void = (m, d) => console.warn(`[운영자 알림] ${m}`, d)) {
    this.db = db;
    this.calls = calls;
    this.matcher = matcher;
    this.config = config;
    this.alert = alert;
  }

  private async call(publicId: string): Promise<CallRow> {
    const r = await this.db.query<CallRow>('SELECT id, status, is_public FROM calls WHERE public_id = $1', [publicId]);
    if (!r.rows[0]) throw new ServiceError(404, 'call_not_found');
    return r.rows[0];
  }

  /** 통화 참여자 두 명 (진상 · 응대 역할) */
  private async participants(callDbId: string): Promise<{ userId: number; role: 'customer' | 'staff' }[]> {
    const r = await this.db.query<{ user_id: string; role: 'customer' | 'staff' }>('SELECT user_id, role FROM call_participants WHERE call_id = $1', [callDbId]);
    return r.rows.map((x) => ({ userId: Number(x.user_id), role: x.role }));
  }

  /** 기각 · 허위 판정 비율이 높은 신고자는 0.5 */
  private async weight(reporterId: number): Promise<number> {
    const r = await this.db.query<{ n: string; bad: string }>(
      `SELECT count(*) FILTER (WHERE verdict IS NOT NULL) AS n, count(*) FILTER (WHERE verdict IN ('dismissed', 'false')) AS bad FROM reports WHERE reporter_id = $1`,
      [reporterId],
    );
    const n = Number(r.rows[0].n);
    return n >= 5 && Number(r.rows[0].bad) / n >= 0.5 ? 0.5 : 1;
  }

  async report(reporterId: number, input: { callId: string; reason: string; detail?: string; targetRole?: string }): Promise<{ reportId: number | null; duplicate: boolean; autoPrivate: boolean }> {
    if (!REPORT_REASONS.includes(input.reason as ReportReason)) throw new ServiceError(400, 'bad_reason');
    const c = await this.call(input.callId);
    const parts = await this.participants(c.id);
    const me = parts.find((p) => p.userId === reporterId);
    let target: number;
    let role: 'participant' | 'listener';
    if (me) {
      role = 'participant';
      target = parts.find((p) => p.userId !== reporterId)!.userId;
    } else {
      const listened = await this.db.query('SELECT 1 FROM spectate_sessions WHERE call_id = $1 AND user_id = $2 LIMIT 1', [c.id, reporterId]);
      if (!listened.rowCount) throw new ServiceError(403, 'not_in_call');
      const t = parts.find((p) => p.role === input.targetRole);
      if (!t) throw new ServiceError(400, 'target_role_required');
      role = 'listener';
      target = t.userId;
    }
    const detail = input.detail ? String(input.detail).slice(0, 500) : null;
    const ins = await this.db.query<{ id: string }>(
      `INSERT INTO reports (call_id, reporter_id, target_id, reporter_role, reason, detail, reporter_weight) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (call_id, reporter_id, target_id) DO NOTHING RETURNING id`,
      [c.id, reporterId, target, role, input.reason, detail, await this.weight(reporterId)],
    );
    if (!ins.rows[0]) return { reportId: null, duplicate: true, autoPrivate: false };
    const reportId = Number(ins.rows[0].id);
    if (['sexual', 'threat', 'minor'].includes(input.reason)) this.alert('긴급 신고', { reportId, callId: input.callId, reason: input.reason });
    const autoPrivate = await this.checkAutoPrivate(input.callId, c);
    return { reportId, duplicate: false, autoPrivate };
  }

  private async checkAutoPrivate(publicId: string, c: CallRow): Promise<boolean> {
    if (c.status === 'ended' || !c.is_public) return false;
    const info = this.calls.info(publicId);
    if (!info?.isPublic) return false;
    if (!this.firstReportListeners.has(publicId)) this.firstReportListeners.set(publicId, info.listeners);
    const listeners = this.firstReportListeners.get(publicId)!;
    const t = this.config.get('public_auto_private_reports');
    const need = listeners <= 10 ? t.upTo10 : t.over10;
    const r = await this.db.query<{ n: string }>('SELECT count(DISTINCT reporter_id) AS n FROM reports WHERE call_id = $1', [c.id]);
    if (Number(r.rows[0].n) < need) return false;
    await this.calls.stopPublic(null, publicId);
    this.firstReportListeners.delete(publicId);
    this.alert('신고 누적으로 공개 방송 자동 비공개', { callId: publicId, reporters: Number(r.rows[0].n), listeners });
    return true;
  }

  /** 통화 상대(또는 청취 중인 방송의 진상 · 응대 역할)를 차단 */
  async block(userId: number, input: { callId: string; targetRole?: string }): Promise<{ blockedPublicId: string }> {
    const c = await this.call(input.callId);
    const parts = await this.participants(c.id);
    const target = parts.some((p) => p.userId === userId) ? parts.find((p) => p.userId !== userId) : parts.find((p) => p.role === input.targetRole);
    if (!target) throw new ServiceError(400, 'target_role_required');
    if (!parts.some((p) => p.userId === userId)) {
      const listened = await this.db.query('SELECT 1 FROM spectate_sessions WHERE call_id = $1 AND user_id = $2 LIMIT 1', [c.id, userId]);
      if (!listened.rowCount) throw new ServiceError(403, 'not_in_call');
    }
    await this.db.query('INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [userId, target.userId]);
    await this.matcher.block(String(userId), String(target.userId));
    // 지금 그 사람과 통화 중이면 끝낸다
    const info = this.calls.info(input.callId);
    if (info && info.users.includes(userId) && info.users.includes(target.userId)) await this.calls.forceEnd(input.callId, 'report');
    const pid = await this.db.query<{ public_id: string }>('SELECT public_id FROM users WHERE id = $1', [target.userId]);
    return { blockedPublicId: pid.rows[0].public_id };
  }

  async unblock(userId: number, blockedPublicId: string): Promise<boolean> {
    const r = await this.db.query<{ blocked_id: string }>(
      'DELETE FROM blocks b USING users u WHERE u.public_id = $2 AND b.blocked_id = u.id AND b.blocker_id = $1 RETURNING b.blocked_id',
      [userId, blockedPublicId],
    );
    if (!r.rows[0]) return false;
    await this.matcher.unblock(String(userId), r.rows[0].blocked_id);
    return true;
  }

  async listBlocks(userId: number) {
    const r = await this.db.query('SELECT u.public_id, u.nickname, b.created_at FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = $1 ORDER BY b.created_at DESC', [userId]);
    return r.rows;
  }

  /** Redis 를 비웠거나 새로 띄웠을 때 DB 의 차단 목록을 다시 넣는다 */
  async restoreBlocks(): Promise<number> {
    const r = await this.db.query<{ blocker_id: string; blocked_id: string }>('SELECT blocker_id, blocked_id FROM blocks');
    for (const b of r.rows) await this.matcher.block(b.blocker_id, b.blocked_id);
    return r.rowCount ?? 0;
  }
}
