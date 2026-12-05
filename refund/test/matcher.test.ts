import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Redis } from 'ioredis';
import { Matcher } from '../src/match/matcher.ts';
import { assignRoles } from '../src/calls/call-service.ts';

let r: Redis | null = null;
let m: Matcher;
before(async () => {
  const c = new Redis(process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15', { lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null });
  try {
    await c.connect();
    r = c;
  } catch {
    c.disconnect();
  }
});
beforeEach(async () => {
  if (!r) return;
  await r.flushdb();
  m = new Matcher(r, { regionFirstMs: 3000, cooldownMs: 60_000 });
});
after(() => r?.disconnect());

const T = (userId: string, role: 'customer' | 'staff' | null = null, region = 'KR', lang = 'ko', mode: 'public' | 'private_intense' = 'public') => ({ userId, lang, mode, role, region });

test('먼저 온 사람은 기다리고, 다음 사람과 맞는다', async (t) => {
  if (!r) return t.skip('Redis 없음');
  assert.equal(await m.join(T('a'), 1000), null);
  const p = await m.join(T('b'), 2000);
  assert.ok(p);
  assert.deepEqual([p.a.userId, p.b.userId], ['b', 'a']);
  assert.equal(p.b.waitedMs, 1000);
  assert.equal(await r.zcard('mq:ko:public'), 0);
});

test('언어가 다르거나 모드(공개 / 비공개 격한 표현)가 다르면 맞지 않는다', async (t) => {
  if (!r) return t.skip('Redis 없음');
  await m.join(T('a', null, 'KR', 'ko'), 0);
  assert.equal(await m.join(T('b', null, 'US', 'en'), 0), null);
  assert.equal(await m.join(T('c', null, 'KR', 'ko', 'private_intense'), 0), null, '공개를 고른 a 와 비공개(격한 표현)를 고른 c 는 맞지 않는다');
  const p = await m.join(T('d', null, 'KR', 'ko', 'private_intense'), 10);
  assert.equal(p?.b.userId, 'c');
  assert.equal(p?.b.mode, 'private_intense');
});

test('역할: 원하는 역할이 서로 맞는 사람을 먼저, 5초가 지나면 겹쳐도 맞춘다', async (t) => {
  if (!r) return t.skip('Redis 없음');
  await m.join(T('a', 'customer'), 0);
  await m.join(T('b', 'customer'), 100); // 둘 다 진상을 원함 → 5초 안에는 안 맞음
  const p = await m.join(T('c', 'staff'), 200);
  assert.equal(p?.b.userId, 'a', '진상을 원하는 a 와 응대를 원하는 c 가 맞는다');
  assert.equal(p?.b.role, 'customer');
  assert.deepEqual(await m.sweep('ko:public', 3000), [], 'b 혼자');
  await m.join(T('d', 'customer'), 4000);
  assert.deepEqual(await m.sweep('ko:public', 4500), [], '같은 역할끼리는 5초 안에 맞추지 않는다');
  const late = await m.sweep('ko:public', 5200); // b 가 5.1초 → 겹쳐도 맞춘다
  assert.equal(late.length, 1);
});

test('상관없음(첫 통화)은 누구와도 맞는다', async (t) => {
  if (!r) return t.skip('Redis 없음');
  await m.join(T('a', 'staff'), 0);
  const p = await m.join(T('b', null), 10);
  assert.equal(p?.b.userId, 'a');
});

test('처음 3초는 같은 지역 우선, 그 뒤에는 다른 지역과도', async (t) => {
  if (!r) return t.skip('Redis 없음');
  await m.join(T('kr', null, 'KR'), 0);
  assert.equal(await m.join(T('jp', null, 'JP'), 1000), null, '둘 다 3초 안: 지역이 달라 대기');
  assert.deepEqual(await m.sweep('ko:public', 2000), []);
  const ps = await m.sweep('ko:public', 3500); // kr 은 3.5초, jp 는 2.5초 → 한쪽이 3초를 넘었으니 맞는다
  assert.equal(ps.length, 1);
  assert.deepEqual(new Set([ps[0].a.userId, ps[0].b.userId]), new Set(['kr', 'jp']));
});

test('다른 지역 후보보다 같은 지역 후보를 먼저 고른다', async (t) => {
  if (!r) return t.skip('Redis 없음');
  await m.join(T('jp', null, 'JP'), 0);
  await m.join(T('kr1', null, 'KR'), 100); // 둘 다 3초 안 → 지역이 달라 둘 다 대기
  const p = await m.join(T('kr2', null, 'KR'), 5000);
  // jp 가 가장 오래 기다렸지만(5초) 같은 지역 kr1 이 있으면 kr1
  assert.equal(p?.b.userId, 'kr1');
  const q = await m.join(T('us', null, 'US'), 5100);
  assert.equal(q?.b.userId, 'jp', '같은 지역이 없으면 3초 넘게 기다린 다른 지역 사람과');
});

test('차단했거나 최근에 만난 사람과는 맞지 않는다', async (t) => {
  if (!r) return t.skip('Redis 없음');
  await m.block('a', 'b');
  await m.exclude('a', 'c');
  await m.block('b', 'c'); // b · c 끼리는 맞지 않게
  await m.join(T('b'), 0);
  await m.join(T('c'), 0);
  assert.equal(await m.join(T('a'), 10_000), null);
  await m.unblock('a', 'b');
  const p = await m.sweep('ko:public', 11_000);
  assert.ok(p.some((x) => [x.a.userId, x.b.userId].sort().join() === 'a,b'));
});

test('대기 취소와 거절 후 원래 순서로 되돌리기', async (t) => {
  if (!r) return t.skip('Redis 없음');
  await m.join(T('a'), 0);
  assert.equal(await m.leave('a'), true);
  assert.equal(await m.leave('a'), false);
  await m.join(T('b'), 500);
  await m.requeue(T('a'), 0);
  assert.deepEqual(await r.zrange('mq:ko:public', 0, -1), ['a', 'b']);
});

test('동시에 몰려도 한 사람이 두 번 맞지 않는다', async (t) => {
  if (!r) return t.skip('Redis 없음');
  const users = Array.from({ length: 101 }, (_, i) => `u${i}`);
  const res = await Promise.all(users.map((u) => m.join(T(u), 0)));
  const paired = res.filter((x) => x !== null).flatMap((p) => [p!.a.userId, p!.b.userId]);
  assert.equal(paired.length, 100);
  assert.equal(new Set(paired).size, 100);
  assert.equal(await r.zcard('mq:ko:public'), 1);
});

test('역할 나누기: 원하는 역할대로, 겹치면 무작위', () => {
  assert.deepEqual(assignRoles('customer', 'staff'), ['customer', 'staff']);
  assert.deepEqual(assignRoles('staff', null), ['staff', 'customer']);
  assert.deepEqual(assignRoles(null, 'staff'), ['customer', 'staff']);
  assert.deepEqual(assignRoles('customer', 'customer', () => 0), ['staff', 'customer']);
  assert.deepEqual(assignRoles(null, null, () => 1), ['customer', 'staff']);
});
