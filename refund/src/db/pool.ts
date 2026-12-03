import pg from 'pg';

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export function createPool(url = process.env.DATABASE_URL ?? 'postgres://refund:refund@localhost:5432/refund'): Db {
  return new pg.Pool({ connectionString: url, max: Number(process.env.DB_POOL_MAX ?? 10) });
}

/** 트랜잭션 안에서 fn 을 실행한다. 직렬화 충돌(40001)과 교착(40P01)은 몇 번 다시 시도한다 */
export async function withTx<T>(db: Db, fn: (tx: Tx) => Promise<T>, retries = 3): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const tx = await db.connect();
    try {
      await tx.query('BEGIN');
      const out = await fn(tx);
      await tx.query('COMMIT');
      return out;
    } catch (e) {
      await tx.query('ROLLBACK').catch(() => {});
      const code = (e as { code?: string }).code;
      if (attempt < retries && (code === '40001' || code === '40P01')) continue;
      throw e;
    } finally {
      tx.release();
    }
  }
}
