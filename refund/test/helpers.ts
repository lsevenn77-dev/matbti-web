import { createPool, type Db } from '../src/db/pool.ts';
import { migrate } from '../src/db/migrate.ts';

/** 테스트 DB 를 비우고 마이그레이션을 다시 적용한다. DB 에 접속할 수 없으면 null (그 테스트는 건너뛴다) */
export async function freshDb(): Promise<Db | null> {
  const db = createPool(process.env.TEST_DATABASE_URL ?? 'postgres://refund:refund@localhost:5432/refund_test');
  try {
    await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  } catch {
    await db.end();
    return null;
  }
  await migrate(db);
  return db;
}

let seq = 0;
export async function makeUser(db: Db, country = 'KR', language = 'ko'): Promise<number> {
  const r = await db.query<{ id: string }>('INSERT INTO users (public_id, nickname, country, language) VALUES ($1, $2, $3, $4) RETURNING id', [`u${++seq}`, `회원${seq}`, country, language]);
  return Number(r.rows[0].id);
}
