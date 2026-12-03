import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from '../src/db/pool.ts';
import { Wallet } from '../src/wallet/wallet.ts';
import { freshDb, makeUser } from './helpers.ts';

let db: Db | null;
let w: Wallet;
before(async () => {
  db = await freshDb();
  if (db) w = new Wallet(db);
});
after(async () => db?.end());

const KRW = (won: number) => ({ micros: BigInt(won) * 1_000_000n, currency: 'KRW' });

test('무료 먼저, 그다음 오래된 유료 순으로 뺀다', async (t) => {
  if (!db) return t.skip('DB 없음');
  const u = await makeUser(db);
  const paid1 = await w.grant({ userId: u, kind: 'CALL', source: 'purchase', seconds: 600, price: KRW(1000), idemKey: `p1:${u}` });
  const paid2 = await w.grant({ userId: u, kind: 'CALL', source: 'purchase', seconds: 3600, price: KRW(5500), idemKey: `p2:${u}` });
  const free = await w.grant({ userId: u, kind: 'CALL', source: 'free', seconds: 180, idemKey: `f:${u}` });
  assert.equal(await w.balance(u, 'CALL'), 4380);
  const d = await w.debit({ userId: u, kind: 'CALL', seconds: 300, reason: 'call', idemKey: `d1:${u}` });
  assert.equal(d.applied, 300);
  const lots = (await db.query('SELECT id, remaining_sec FROM wallet_lots WHERE user_id = $1 ORDER BY id', [u])).rows.map((r) => [Number(r.id), r.remaining_sec]);
  assert.deepEqual(lots, [[paid1.lotId, 480], [paid2.lotId, 3600], [free.lotId, 0]]);
  assert.equal(await w.balance(u, 'CALL'), 4080);
  assert.equal(await w.balance(u, 'WATCH'), 0, 'CALL 과 WATCH 는 따로');
});

test('같은 키로 두 번 차감해도 한 번만 빠진다 (동시에 보내도)', async (t) => {
  if (!db) return t.skip('DB 없음');
  const u = await makeUser(db);
  await w.grant({ userId: u, kind: 'CALL', source: 'free', seconds: 100, idemKey: `f:${u}` });
  const rs = await Promise.all([1, 2, 3, 4].map(() => w.debit({ userId: u, kind: 'CALL', seconds: 30, reason: 'call', idemKey: `same:${u}` })));
  assert.equal(rs.filter((r) => !r.duplicate).length, 1);
  assert.equal(await w.balance(u, 'CALL'), 70);
});

test('잔액보다 많이 빼라고 하면 있는 만큼만 뺀다', async (t) => {
  if (!db) return t.skip('DB 없음');
  const u = await makeUser(db);
  await w.grant({ userId: u, kind: 'CALL', source: 'free', seconds: 50, idemKey: `f:${u}` });
  const d = await w.debit({ userId: u, kind: 'CALL', seconds: 80, reason: 'call', idemKey: `d:${u}` });
  assert.equal(d.applied, 50);
  assert.equal(d.balance, 0);
});

test('만료된 무료 통화권은 쓰지 않는다', async (t) => {
  if (!db) return t.skip('DB 없음');
  const u = await makeUser(db);
  await w.grant({ userId: u, kind: 'CALL', source: 'free', seconds: 100, idemKey: `f:${u}`, expiresAt: new Date(Date.now() - 1000) });
  await w.grant({ userId: u, kind: 'CALL', source: 'free', seconds: 40, idemKey: `g:${u}` });
  assert.equal(await w.balance(u, 'CALL'), 40);
});

test('이미 쓴 통화권이 스토어 환불되면 빚이 생기고, 다음 지급으로 먼저 갚는다', async (t) => {
  if (!db) return t.skip('DB 없음');
  const u = await makeUser(db);
  const p = await w.grant({ userId: u, kind: 'CALL', source: 'purchase', seconds: 600, price: KRW(1000), idemKey: `p:${u}` });
  await w.debit({ userId: u, kind: 'CALL', seconds: 400, reason: 'call', idemKey: `d:${u}` });
  const r = await w.revokeLot(p.lotId!, `refund:${u}`);
  assert.equal(r.debtAdded, 400);
  assert.equal(r.balance, -400);
  assert.equal((await w.revokeLot(p.lotId!, `refund:${u}`)).debtAdded, 0, '같은 환불 알림을 두 번 받아도 한 번만');
  const g = await w.grant({ userId: u, kind: 'CALL', source: 'free', seconds: 180, idemKey: `f:${u}` });
  assert.equal(g.balance, -220);
});

test('영구 제한 환불: 유료 lot 마다 남은 초 × 단가, 무료는 제외', async (t) => {
  if (!db) return t.skip('DB 없음');
  const u = await makeUser(db);
  await w.grant({ userId: u, kind: 'CALL', source: 'purchase', seconds: 600, price: KRW(1000), idemKey: `p1:${u}` });
  await w.grant({ userId: u, kind: 'CALL', source: 'purchase', seconds: 3600, price: KRW(5500), idemKey: `p2:${u}` });
  await w.grant({ userId: u, kind: 'CALL', source: 'free', seconds: 180, idemKey: `f:${u}` });
  // 무료 180초 + 10분권 300초를 썼다
  await w.debit({ userId: u, kind: 'CALL', seconds: 480, reason: 'call', idemKey: `d:${u}` });
  const q = await w.sanctionRefundQuote(u);
  // 10분권: 300/600 × 1,000 = 500원, 60분권: 그대로 5,500원
  assert.equal(q.amounts.KRW, 6000n * 1_000_000n);
  const done = await w.sanctionRefund(u, `sanction:${u}`);
  assert.equal(done.amounts.KRW, 6000n * 1_000_000n);
  assert.equal(await w.balance(u, 'CALL'), 0);
  assert.equal((await w.sanctionRefund(u, `sanction:${u}`)).duplicate, true);
  assert.deepEqual((await w.sanctionRefundQuote(u)).amounts, {});
});

test('60분권 일부 사용 시 단가는 그 결제 기준 (분당 약 91.7원)', async (t) => {
  if (!db) return t.skip('DB 없음');
  const u = await makeUser(db);
  await w.grant({ userId: u, kind: 'CALL', source: 'purchase', seconds: 3600, price: KRW(5500), idemKey: `p:${u}` });
  await w.debit({ userId: u, kind: 'CALL', seconds: 600, reason: 'call', idemKey: `d:${u}` });
  const q = await w.sanctionRefundQuote(u);
  // 3000/3600 × 5,500 = 4,583.33원 → micros 단위에서 버림
  assert.equal(q.amounts.KRW, 4_583_333_333n);
});
