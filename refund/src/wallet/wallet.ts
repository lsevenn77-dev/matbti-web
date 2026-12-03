// 통화권 지갑 (설계서 7절)
//
// - 지갑은 회원마다 CALL(직접 싸우기) · WATCH(구경하기) 두 개
// - 지급은 lot 단위. 차감은 무료 lot 먼저(곧 만료되는 것부터), 그다음 오래된 유료 lot 순
// - 모든 변화는 wallet_ledger 에 추가만 한다. 같은 idemKey 로 두 번 부르면 두 번째는 아무것도 하지 않는다
// - 이미 쓴 통화권이 스토어에서 환불되면 그만큼 빚(debt_sec)이 생기고, 잔액이 0 이하이면 새 통화를 막는다
// - 영구 제한 회원이 환불을 요청하면 유료 lot 마다 '남은 초 × 그 결제의 초당 단가'를 더해 돌려준다(무료는 제외)

import { withTx, type Db, type Tx } from '../db/pool.ts';

export type WalletKind = 'CALL' | 'WATCH';
export type LotSource = 'free' | 'ad' | 'purchase' | 'subscription' | 'admin';

export interface GrantInput {
  userId: number;
  kind: WalletKind;
  source: LotSource;
  seconds: number;
  idemKey: string;
  /** 유료 지급이면 결제 금액(micros)과 통화 */
  price?: { micros: bigint | number; currency: string };
  purchaseId?: number;
  expiresAt?: Date;
}

export interface DebitInput {
  userId: number;
  kind: WalletKind;
  seconds: number;
  reason: 'call' | 'spectate' | 'admin';
  refType?: string;
  refId?: string;
  idemKey: string;
}

export interface RefundQuote {
  /** 통화별 환불 금액 (micros) */
  amounts: Record<string, bigint>;
  lots: { lotId: number; remainingSec: number; grantedSec: number; priceMicros: bigint; currency: string; refundMicros: bigint }[];
}

interface LotRow {
  id: string;
  paid: boolean;
  granted_sec: number;
  remaining_sec: number;
  price_micros: string | null;
  currency: string | null;
}

export class Wallet {
  private db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  /** 지갑 행을 잠근다 (같은 회원 · 같은 지갑의 변경을 한 줄로 세운다) */
  private async lock(tx: Tx, userId: number, kind: WalletKind): Promise<number> {
    await tx.query('INSERT INTO wallets (user_id, kind) VALUES ($1, $2) ON CONFLICT DO NOTHING', [userId, kind]);
    const r = await tx.query<{ debt_sec: number }>('SELECT debt_sec FROM wallets WHERE user_id = $1 AND kind = $2 FOR UPDATE', [userId, kind]);
    return r.rows[0].debt_sec;
  }

  private async available(tx: Tx, userId: number, kind: WalletKind): Promise<number> {
    const r = await tx.query<{ s: string | null }>(
      `SELECT sum(remaining_sec) AS s FROM wallet_lots
        WHERE user_id = $1 AND kind = $2 AND revoked_at IS NULL AND remaining_sec > 0 AND (expires_at IS NULL OR expires_at > now())`,
      [userId, kind],
    );
    return Number(r.rows[0].s ?? 0);
  }

  private async balanceIn(tx: Tx, userId: number, kind: WalletKind, debt?: number): Promise<number> {
    const d = debt ?? (await tx.query<{ debt_sec: number }>('SELECT debt_sec FROM wallets WHERE user_id = $1 AND kind = $2', [userId, kind])).rows[0]?.debt_sec ?? 0;
    return (await this.available(tx, userId, kind)) - d;
  }

  /** 잔액(초). 빚이 있으면 음수일 수 있다 */
  async balance(userId: number, kind: WalletKind): Promise<number> {
    const tx = await this.db.connect();
    try {
      return await this.balanceIn(tx, userId, kind);
    } finally {
      tx.release();
    }
  }

  /** 이미 처리된 요청이면 그때 결과를 돌려준다 */
  private async seen(tx: Tx, idemKey: string): Promise<number | null> {
    const r = await tx.query<{ applied_sec: number }>('SELECT applied_sec FROM wallet_ops WHERE idem_key = $1', [idemKey]);
    return r.rows[0]?.applied_sec ?? null;
  }

  async grant(g: GrantInput): Promise<{ lotId: number | null; balance: number }> {
    if (!Number.isInteger(g.seconds) || g.seconds <= 0) throw new Error('지급 초는 양의 정수여야 한다');
    const paid = g.price !== undefined;
    return withTx(this.db, async (tx) => {
      let debt = await this.lock(tx, g.userId, g.kind);
      if ((await this.seen(tx, g.idemKey)) !== null) return { lotId: null, balance: await this.balanceIn(tx, g.userId, g.kind, debt) };
      // 빚이 있으면 새로 받은 초로 먼저 갚는다
      const payoff = Math.min(debt, g.seconds);
      const lot = await tx.query<{ id: string }>(
        `INSERT INTO wallet_lots (user_id, kind, source, paid, granted_sec, remaining_sec, price_micros, currency, purchase_id, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [g.userId, g.kind, g.source, paid, g.seconds, g.seconds - payoff, paid ? BigInt(g.price!.micros) : null, paid ? g.price!.currency : null, g.purchaseId ?? null, g.expiresAt ?? null],
      );
      const lotId = Number(lot.rows[0].id);
      if (payoff) {
        debt -= payoff;
        await tx.query('UPDATE wallets SET debt_sec = $3 WHERE user_id = $1 AND kind = $2', [g.userId, g.kind, debt]);
      }
      const balance = await this.balanceIn(tx, g.userId, g.kind, debt);
      await tx.query(
        `INSERT INTO wallet_ledger (user_id, kind, delta_sec, reason, ref_type, ref_id, lot_id, idem_key, balance_after)
         VALUES ($1, $2, $3, 'grant', $4, $5, $6, $7, $8)`,
        [g.userId, g.kind, g.seconds, g.source, g.purchaseId?.toString() ?? null, lotId, g.idemKey, balance],
      );
      await tx.query('INSERT INTO wallet_ops (idem_key, user_id, kind, delta_sec, applied_sec) VALUES ($1, $2, $3, $4, $4)', [g.idemKey, g.userId, g.kind, g.seconds]);
      return { lotId, balance };
    });
  }

  /**
   * 차감. 잔액이 모자라면 있는 만큼만 빼고 실제로 뺀 초를 돌려준다
   * (통화 쪽은 리스로 잔액을 넘지 않게 끊으므로 정상이라면 모자랄 일이 없다)
   */
  async debit(d: DebitInput): Promise<{ applied: number; balance: number; duplicate: boolean }> {
    if (!Number.isInteger(d.seconds) || d.seconds < 0) throw new Error('차감 초는 0 이상의 정수여야 한다');
    return withTx(this.db, (tx) => this.debitIn(tx, d));
  }

  /** 다른 변경(통화 정산 기록 등)과 같은 트랜잭션에서 차감할 때 */
  async debitIn(tx: Tx, d: DebitInput): Promise<{ applied: number; balance: number; duplicate: boolean }> {
    const debt = await this.lock(tx, d.userId, d.kind);
    const prev = await this.seen(tx, d.idemKey);
    if (prev !== null) return { applied: prev, balance: await this.balanceIn(tx, d.userId, d.kind, debt), duplicate: true };
    const lots = await tx.query<LotRow>(
      `SELECT id, paid, granted_sec, remaining_sec, price_micros, currency FROM wallet_lots
        WHERE user_id = $1 AND kind = $2 AND revoked_at IS NULL AND remaining_sec > 0 AND (expires_at IS NULL OR expires_at > now())
        ORDER BY paid, (CASE WHEN paid THEN NULL ELSE expires_at END) NULLS LAST, created_at, id
        FOR UPDATE`,
      [d.userId, d.kind],
    );
    let left = d.seconds;
    let balance = lots.rows.reduce((s, l) => s + l.remaining_sec, 0) - debt;
    for (const l of lots.rows) {
      if (!left) break;
      const take = Math.min(left, l.remaining_sec);
      left -= take;
      balance -= take;
      await tx.query('UPDATE wallet_lots SET remaining_sec = remaining_sec - $2 WHERE id = $1', [l.id, take]);
      await tx.query(
        `INSERT INTO wallet_ledger (user_id, kind, delta_sec, reason, ref_type, ref_id, lot_id, idem_key, balance_after)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [d.userId, d.kind, -take, d.reason, d.refType ?? null, d.refId ?? null, l.id, d.idemKey, balance],
      );
    }
    const applied = d.seconds - left;
    await tx.query('INSERT INTO wallet_ops (idem_key, user_id, kind, delta_sec, applied_sec) VALUES ($1, $2, $3, $4, $5)', [d.idemKey, d.userId, d.kind, -d.seconds, applied]);
    return { applied, balance, duplicate: false };
  }

  /**
   * 스토어 환불: 그 결제로 받은 lot 을 회수한다. 이미 쓴 부분은 빚이 된다
   * (Apple 환불 알림 · Google Voided Purchases 처리에서 부른다)
   */
  async revokeLot(lotId: number, idemKey: string): Promise<{ debtAdded: number; balance: number }> {
    return withTx(this.db, async (tx) => {
      const l = (await tx.query<{ user_id: string; kind: WalletKind }>('SELECT user_id, kind FROM wallet_lots WHERE id = $1', [lotId])).rows[0];
      if (!l) throw new Error(`lot ${lotId} 없음`);
      const userId = Number(l.user_id);
      let debt = await this.lock(tx, userId, l.kind);
      if ((await this.seen(tx, idemKey)) !== null) return { debtAdded: 0, balance: await this.balanceIn(tx, userId, l.kind, debt) };
      const lot = (await tx.query<LotRow & { revoked_at: Date | null }>('SELECT *, revoked_at FROM wallet_lots WHERE id = $1 FOR UPDATE', [lotId])).rows[0];
      if (lot.revoked_at) return { debtAdded: 0, balance: await this.balanceIn(tx, userId, l.kind, debt) };
      const used = lot.granted_sec - lot.remaining_sec;
      debt += used;
      await tx.query('UPDATE wallet_lots SET remaining_sec = 0, revoked_at = now() WHERE id = $1', [lotId]);
      await tx.query('UPDATE wallets SET debt_sec = $3 WHERE user_id = $1 AND kind = $2', [userId, l.kind, debt]);
      const balance = await this.balanceIn(tx, userId, l.kind, debt);
      await tx.query(
        `INSERT INTO wallet_ledger (user_id, kind, delta_sec, reason, ref_type, ref_id, lot_id, idem_key, balance_after)
         VALUES ($1, $2, $3, 'store_refund', 'lot', $4, $5, $6, $7)`,
        [userId, l.kind, -lot.granted_sec, String(lotId), lotId, idemKey, balance],
      );
      await tx.query('INSERT INTO wallet_ops (idem_key, user_id, kind, delta_sec, applied_sec) VALUES ($1, $2, $3, $4, $4)', [idemKey, userId, l.kind, -lot.granted_sec]);
      return { debtAdded: used, balance };
    });
  }

  private static quoteOf(rows: (LotRow & { kind?: string })[]): RefundQuote {
    const q: RefundQuote = { amounts: {}, lots: [] };
    for (const l of rows) {
      if (!l.paid || !l.remaining_sec) continue;
      const price = BigInt(l.price_micros!);
      // 남은 초 × (결제 금액 ÷ 받은 초). 소수점 아래는 버린다
      const refund = (price * BigInt(l.remaining_sec)) / BigInt(l.granted_sec);
      q.lots.push({ lotId: Number(l.id), remainingSec: l.remaining_sec, grantedSec: l.granted_sec, priceMicros: price, currency: l.currency!, refundMicros: refund });
      q.amounts[l.currency!] = (q.amounts[l.currency!] ?? 0n) + refund;
    }
    return q;
  }

  private static PAID_LEFT = `SELECT id, kind, paid, granted_sec, remaining_sec, price_micros, currency FROM wallet_lots
     WHERE user_id = $1 AND paid AND revoked_at IS NULL AND remaining_sec > 0 ORDER BY id`;

  /** 영구 제한 환불 견적 (CALL · WATCH 유료 lot 모두). 만료된 유료 lot 도 남은 만큼 포함한다 */
  async sanctionRefundQuote(userId: number): Promise<RefundQuote> {
    return Wallet.quoteOf((await this.db.query<LotRow>(Wallet.PAID_LEFT, [userId])).rows);
  }

  /**
   * 영구 제한 환불 실행: 남은 유료 통화권을 회수하고 원장에 남긴다. 송금은 운영자가 따로 한다
   * (App Store 결제는 회사가 일부만 취소할 수 없어 계좌 송금으로 처리)
   */
  async sanctionRefund(userId: number, idemKey: string): Promise<RefundQuote & { duplicate: boolean }> {
    return withTx(this.db, async (tx) => {
      await this.lock(tx, userId, 'CALL');
      await this.lock(tx, userId, 'WATCH');
      if ((await this.seen(tx, idemKey)) !== null) return { amounts: {}, lots: [], duplicate: true };
      const rows = (await tx.query<LotRow & { kind: WalletKind }>(`${Wallet.PAID_LEFT} FOR UPDATE`, [userId])).rows;
      const q = Wallet.quoteOf(rows);
      let total = 0;
      for (const l of rows) {
        await tx.query('UPDATE wallet_lots SET remaining_sec = 0, revoked_at = now() WHERE id = $1', [l.id]);
        const balance = await this.balanceIn(tx, userId, l.kind);
        await tx.query(
          `INSERT INTO wallet_ledger (user_id, kind, delta_sec, reason, ref_type, ref_id, lot_id, idem_key, balance_after)
           VALUES ($1, $2, $3, 'sanction_refund', 'lot', $4, $5, $6, $7)`,
          [userId, l.kind, -l.remaining_sec, String(l.id), l.id, idemKey, balance],
        );
        total += l.remaining_sec;
      }
      await tx.query('INSERT INTO wallet_ops (idem_key, user_id, kind, delta_sec, applied_sec) VALUES ($1, $2, $3, $4, $4)', [idemKey, userId, 'CALL+WATCH', -total]);
      return { ...q, duplicate: false };
    });
  }
}
