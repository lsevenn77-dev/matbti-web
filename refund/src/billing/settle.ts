// 차감 엔진의 정산 이벤트를 지갑과 통화 기록에 반영한다
//
// call_participants.billed_sec 은 '이미 지갑에서 뺀 누적 초'다. 정산 이벤트의 totalSec 과의 차이만 빼고,
// 같은 트랜잭션에서 billed_sec 을 올린다. 같은 이벤트가 두 번 와도(재시도 · 서버 재시작) 두 번 빠지지 않는다

import { withTx, type Db } from '../db/pool.ts';
import type { Wallet } from '../wallet/wallet.ts';
import type { BillingEvent, EndReason } from './lease.ts';

export class CallSettlement {
  private db: Db;
  private wallet: Wallet;
  private log: Pick<Console, 'warn'>;

  constructor(db: Db, wallet: Wallet, log: Pick<Console, 'warn'> = console) {
    this.db = db;
    this.wallet = wallet;
    this.log = log;
  }

  /** 엔진 이벤트를 차례대로 처리한다 */
  async apply(events: BillingEvent[]): Promise<void> {
    for (const e of events) {
      if (e.type === 'settle') await this.settle(e.callId, e.userId, e.totalSec, e.final);
      else if (e.type === 'live') await this.db.query(`UPDATE calls SET status = 'live', started_at = to_timestamp($2 / 1000.0) WHERE public_id = $1 AND status = 'confirming'`, [e.callId, e.at]);
      else if (e.type === 'end') await this.end(e.callId, e.reason, e.at);
    }
  }

  async settle(callPublicId: string, userId: number, totalSec: number, final: boolean): Promise<{ debited: number }> {
    return withTx(this.db, async (tx) => {
      const r = await tx.query<{ call_id: string; billed_sec: number }>(
        `SELECT cp.call_id, cp.billed_sec FROM call_participants cp JOIN calls c ON c.id = cp.call_id
          WHERE c.public_id = $1 AND cp.user_id = $2 FOR UPDATE OF cp`,
        [callPublicId, userId],
      );
      const row = r.rows[0];
      if (!row) throw new Error(`통화 참여자 없음 ${callPublicId}/${userId}`);
      let debited = 0;
      if (totalSec > row.billed_sec) {
        const due = totalSec - row.billed_sec;
        const d = await this.wallet.debitIn(tx, {
          userId,
          kind: 'CALL',
          seconds: due,
          reason: 'call',
          refType: 'call',
          refId: callPublicId,
          idemKey: `call:${callPublicId}:${userId}:upto:${totalSec}`,
        });
        debited = d.applied;
        if (d.applied < due) this.log.warn(`[billing] ${callPublicId}/${userId} 잔액 부족: ${due}초 중 ${d.applied}초만 차감`);
        await tx.query('UPDATE call_participants SET billed_sec = $3 WHERE call_id = $1 AND user_id = $2', [row.call_id, userId, row.billed_sec + d.applied]);
      }
      if (final) await tx.query('UPDATE call_participants SET settled = true WHERE call_id = $1 AND user_id = $2', [row.call_id, userId]);
      return { debited };
    });
  }

  async end(callPublicId: string, reason: EndReason, at: number): Promise<void> {
    await this.db.query(
      `UPDATE calls SET status = 'ended', ended_at = to_timestamp($3 / 1000.0), end_reason = $2 WHERE public_id = $1 AND status <> 'ended'`,
      [callPublicId, reason, at],
    );
  }

  /**
   * 서버 재시작 뒤: 엔진에 없는데 DB 에는 진행 중인 통화를 끝낸다.
   * 마지막 checkpoint 까지는 이미 빠져 있고, 그 뒤 시간은 차감하지 않는다
   */
  async closeOrphans(isKnown: (callPublicId: string) => boolean, now: number): Promise<string[]> {
    const r = await this.db.query<{ public_id: string }>(`SELECT public_id FROM calls WHERE status <> 'ended'`);
    const closed: string[] = [];
    for (const { public_id } of r.rows) {
      if (isKnown(public_id)) continue;
      await this.end(public_id, 'disconnect', now);
      await this.db.query(`UPDATE call_participants SET settled = true WHERE call_id = (SELECT id FROM calls WHERE public_id = $1)`, [public_id]);
      closed.push(public_id);
    }
    return closed;
  }
}
