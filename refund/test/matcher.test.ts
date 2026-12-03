import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Redis } from 'ioredis';
import { Matcher } from '../src/match/matcher.ts';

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

const T = (userId: string, sceneId: string | null = null, region = 'KR', lang = 'ko') => ({ userId, lang, sceneId, region });

test('먼저 온 사람은 기다리고, 다음 사람과 맞는다', async (t) => {
  if (!r) return t.skip('Redis 없음');
  assert.equal(await m.join(T('a'), 1000), null);
  const p = await m.join(T('b'), 2000);
  assert.ok(p);
  assert.deepEqual([p.a.userId, p.b.userId], ['b', 'a']);
  assert.equal(p.b.waitedMs, 1000);
  assert.equal(await r.zcard('mq:ko'), 0);
});

test('언어가 다르면 맞지 않는다', async (t) => {
  if (!r) return t.skip('Redis 없음');
  await m.join(T('a', null, 'KR', 'ko'), 0);
  assert.equal(await m.join(T('b', null, 'US', 'en'), 0), null);
});

test('장면: 같은 장면이나 아무 장면과만', async (t) => {
  if (!r) return t.skip('Redis 없음');
  await m.join(T('a', 'cafe'), 0);
  assert.equal(await m.join(T('b', 'hotel'), 10), null);
  const p = await m.join(T('c', null), 20);
  assert.ok(p);
  assert.equal(p.b.userId, 'a');
  assert.equal(p.sceneId, 'cafe');
  const q = await m.join(T('d', 'hotel'), 30);
  assert.equal(q?.b.userId, 'b');
});

test('처음 3초는 같은 지역 우선, 그 뒤에는 다른 지역과도', async (t) => {
  if (!r) return t.skip('Redis 없음');
  await m.join(T('kr', null, 'KR'), 0);
  assert.equal(await m.join(T('jp', null, 'JP'), 1000), null, '둘 다 3초 안: 지역이 달라 대기');
  assert.deepEqual(await m.sweep('ko', 2000), []);
  const ps = await m.sweep('ko', 3500); // kr 은 3.5초, jp 는 2.5초 → 한쪽이 3초를 넘었으니 맞는다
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
  await m.join(T('b', 'x'), 0); // b · c 끼리는 장면이 달라 맞지 않게
  await m.join(T('c', 'y'), 0);
  assert.equal(await m.join(T('a'), 10_000), null);
  await m.unblock('a', 'b');
  const p = await m.sweep('ko', 11_000);
  assert.ok(p.some((x) => [x.a.userId, x.b.userId].sort().join() === 'a,b'));
});

test('대기 취소와 거절 후 원래 순서로 되돌리기', async (t) => {
  if (!r) return t.skip('Redis 없음');
  await m.join(T('a'), 0);
  assert.equal(await m.leave('a'), true);
  assert.equal(await m.leave('a'), false);
  await m.join(T('b'), 500);
  await m.requeue(T('a'), 0);
  assert.deepEqual(await r.zrange('mq:ko', 0, -1), ['a', 'b']);
});

test('동시에 몰려도 한 사람이 두 번 맞지 않는다', async (t) => {
  if (!r) return t.skip('Redis 없음');
  const users = Array.from({ length: 101 }, (_, i) => `u${i}`);
  const res = await Promise.all(users.map((u) => m.join(T(u), 0)));
  const paired = res.filter((x) => x !== null).flatMap((p) => [p!.a.userId, p!.b.userId]);
  assert.equal(paired.length, 100);
  assert.equal(new Set(paired).size, 100);
  assert.equal(await r.zcard('mq:ko'), 1);
});
