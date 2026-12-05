// 통화 뒤 상대 평가: 연기 점수 · 재미 점수 (1~5)
// 받은 평가는 본인만 평균으로 본다. 순위 · 공개 점수 · 승패는 만들지 않는다 (기획서 제외 기능)

import type { Db } from '../db/pool.ts';
import { ServiceError } from './call-service.ts';

export class Ratings {
  private db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  /** 끝난 통화의 참여자만, 끝난 뒤 24시간 안에, 한 번만 (다시 보내면 고친다) */
  async rate(raterId: number, callPublicId: string, acting: number, fun: number): Promise<void> {
    const ok = (n: number) => Number.isInteger(n) && n >= 1 && n <= 5;
    if (!ok(acting) || !ok(fun)) throw new ServiceError(400, 'bad_score');
    const r = await this.db.query<{ call_id: string; target: string; status: string; ended_at: Date | null; started_at: Date | null }>(
      `SELECT c.id AS call_id, other.user_id AS target, c.status, c.ended_at, c.started_at
         FROM calls c
         JOIN call_participants me ON me.call_id = c.id AND me.user_id = $2
         JOIN call_participants other ON other.call_id = c.id AND other.user_id <> $2
        WHERE c.public_id = $1`,
      [callPublicId, raterId],
    );
    const c = r.rows[0];
    if (!c) throw new ServiceError(404, 'call_not_found');
    if (c.status !== 'ended' || !c.started_at) throw new ServiceError(409, 'call_not_finished');
    if (c.ended_at && Date.now() - c.ended_at.getTime() > 24 * 3600_000) throw new ServiceError(410, 'rating_expired');
    await this.db.query(
      `INSERT INTO call_ratings (call_id, rater_id, target_id, acting, fun) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (call_id, rater_id) DO UPDATE SET acting = EXCLUDED.acting, fun = EXCLUDED.fun, created_at = now()`,
      [c.call_id, raterId, c.target, acting, fun],
    );
  }

  /** 내가 받은 평가 평균 (본인에게만) */
  async summary(userId: number): Promise<{ count: number; acting: number | null; fun: number | null }> {
    const r = await this.db.query<{ n: string; a: string | null; f: string | null }>(
      'SELECT count(*) AS n, round(avg(acting), 1) AS a, round(avg(fun), 1) AS f FROM call_ratings WHERE target_id = $1',
      [userId],
    );
    const x = r.rows[0];
    return { count: Number(x.n), acting: x.a === null ? null : Number(x.a), fun: x.f === null ? null : Number(x.f) };
  }
}
