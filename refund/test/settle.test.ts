import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from '../src/db/pool.ts';
import { Wallet } from '../src/wallet/wallet.ts';
import { CallBilling, type BillingEvent } from '../src/billing/lease.ts';
import { CallSettlement } from '../src/billing/settle.ts';
import { freshDb, makeUser } from './helpers.ts';

let db: Db | null;
let w: Wallet;
let s: CallSettlement;
before(async () => {
  db = await freshDb();
  if (db) {
    w = new Wallet(db);
    s = new CallSettlement(db, w, { warn: () => {} });
  }
});
after(async () => db?.end());

async function newCall(db: Db, id: string, a: number, b: number) {
  const c = await db.query<{ id: string }>(`INSERT INTO calls (public_id, language) VALUES ($1, 'ko') RETURNING id`, [id]);
  await db.query(`INSERT INTO call_participants (call_id, user_id, role) VALUES ($1, $2, 'customer'), ($1, $3, 'staff')`, [c.rows[0].id, a, b]);
}

test('엔진 → 정산 → 지갑: 실제 통화 시간만큼만, 각자 빠진다', async (t) => {
  if (!db) return t.skip('DB 없음');
  const a = await makeUser(db);
  const b = await makeUser(db);
  await w.grant({ userId: a, kind: 'CALL', source: 'free', seconds: 600, idemKey: `fa:${a}` });
  await w.grant({ userId: b, kind: 'CALL', source: 'free', seconds: 75, idemKey: `fb:${b}` });
  await newCall(db, 'call-1', a, b);
  const eng = new CallBilling();
  eng.open('call-1', { userId: a, budgetSec: await w.balance(a, 'CALL') }, { userId: b, budgetSec: await w.balance(b, 'CALL') }, 0);
  const all: BillingEvent[] = [];
  for (let t = 0; t <= 200_000; t += 1000) {
    if (t % 5000 === 0) for (const u of [a, b]) all.push(...(eng.heartbeat('call-1', u, t)?.events ?? []));
    all.push(...eng.tick(t));
  }
  await s.apply(all);
  assert.equal(await w.balance(a, 'CALL'), 525);
  assert.equal(await w.balance(b, 'CALL'), 0);
  const call = (await db.query(`SELECT status, end_reason FROM calls WHERE public_id = 'call-1'`)).rows[0];
  assert.deepEqual(call, { status: 'ended', end_reason: 'balance' });
  const parts = (await db.query(`SELECT billed_sec, settled FROM call_participants ORDER BY user_id`)).rows;
  assert.deepEqual(parts, [{ billed_sec: 75, settled: true }, { billed_sec: 75, settled: true }]);
  // 같은 이벤트를 다시 처리해도 더 빠지지 않는다
  await s.apply(all);
  assert.equal(await w.balance(a, 'CALL'), 525);
});

test('서버 재시작 뒤 엔진에 없는 통화는 마지막 정산까지만 빼고 끝낸다', async (t) => {
  if (!db) return t.skip('DB 없음');
  const a = await makeUser(db);
  const b = await makeUser(db);
  await w.grant({ userId: a, kind: 'CALL', source: 'free', seconds: 600, idemKey: `fa:${a}` });
  await w.grant({ userId: b, kind: 'CALL', source: 'free', seconds: 600, idemKey: `fb:${b}` });
  await newCall(db, 'call-2', a, b);
  await s.settle('call-2', a, 30, false);
  await s.settle('call-2', b, 30, false);
  const closed = await s.closeOrphans(() => false, Date.now());
  assert.ok(closed.includes('call-2'));
  assert.equal(await w.balance(a, 'CALL'), 570);
  const call = (await db.query(`SELECT status, end_reason FROM calls WHERE public_id = 'call-2'`)).rows[0];
  assert.deepEqual(call, { status: 'ended', end_reason: 'disconnect' });
});
