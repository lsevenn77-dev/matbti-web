// 사용: npm run migrate  (DATABASE_URL 로 접속, db/migrations/*.sql 을 이름 순서대로 한 번씩 적용)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPool, withTx, type Db } from './pool.ts';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../db/migrations');

export async function migrate(db: Db, log: (s: string) => void = () => {}): Promise<string[]> {
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  const applied: string[] = [];
  for (const name of fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(name)) continue;
    await withTx(db, async (tx) => {
      await tx.query(fs.readFileSync(path.join(DIR, name), 'utf8'));
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
    }, 0);
    applied.push(name);
    log(`적용: ${name}`);
  }
  return applied;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const db = createPool();
  migrate(db, console.log).then(() => db.end(), (e) => { console.error(e); process.exit(1); });
}
