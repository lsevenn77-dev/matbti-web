// 서버 전체: 개발 로그인 → 매칭 → 참여 확인 → heartbeat → 종료 → 지갑 차감
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { Redis } from 'ioredis';
import WebSocket from 'ws';
import type { Db } from '../src/db/pool.ts';
import { createApp } from '../src/app.ts';
import { freshDb } from './helpers.ts';

let db: Db | null = null;
let redis: Redis | null = null;
let app: Awaited<ReturnType<typeof createApp>>;
let base = '';
const quiet = { log() {}, warn() {}, error: console.error };

before(async () => {
  db = await freshDb();
  const r = new Redis(process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/14', { lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null });
  try {
    await r.connect();
    await r.flushdb();
    redis = r;
  } catch {
    r.disconnect();
  }
  if (!db || !redis) return;
  await db.query(`INSERT INTO app_config (key, value) VALUES ('match_confirm_sec', '2')`);
  app = await createApp({ db, redis, authSecret: 'x'.repeat(32), identitySecret: 'y'.repeat(32), devAuth: true, env: {}, log: quiet });
  await new Promise<void>((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});
after(async () => {
  await app?.close();
  redis?.disconnect();
  await db?.end();
});

async function api(method: string, path: string, token?: string, body?: unknown, platform = 'android') {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-client-platform': platform, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
}

/** 로그인하고 WebSocket 을 연다. next(t) 는 그 종류의 다음 메시지를 기다린다 */
async function client(grantCallSec: number, country = 'KR', extra: Record<string, unknown> = {}) {
  const { body } = await api('POST', '/v1/auth/dev', undefined, { nickname: 'n', country, language: 'ko', grantCallSec, ...extra });
  const ws = new WebSocket(`${base.replace('http', 'ws')}/v1/ws?token=${encodeURIComponent(body.token)}`);
  const inbox: any[] = [];
  const waiters: { t: string; resolve: (m: any) => void }[] = [];
  ws.on('message', (d) => {
    const m = JSON.parse(String(d));
    const i = waiters.findIndex((w) => w.t === m.t);
    if (i >= 0) waiters.splice(i, 1)[0].resolve(m);
    else inbox.push(m);
  });
  await new Promise((r) => ws.once('open', r));
  const next = (t: string, ms = 5000) =>
    new Promise<any>((resolve, reject) => {
      const i = inbox.findIndex((m) => m.t === t);
      if (i >= 0) return resolve(inbox.splice(i, 1)[0]);
      const timer = setTimeout(() => reject(new Error(`${t} 메시지가 오지 않음`)), ms);
      waiters.push({ t, resolve: (m) => (clearTimeout(timer), resolve(m)) });
    });
  return { token: body.token as string, userId: body.userId as number, ws, next };
}

test('인증 없이는 거절, 설정은 공개', async (t) => {
  if (!db || !redis) return t.skip('DB 또는 Redis 없음');
  assert.equal((await api('GET', '/v1/me')).status, 401);
  const c = await api('GET', '/v1/config');
  assert.equal(c.status, 200);
  assert.equal(c.body.match_confirm_sec, 2);
  assert.ok(c.body.call_start_notice.ko.startsWith('상황극일 뿐입니다'));
});

test('통화권이 없으면 매칭에 들어갈 수 없다', async (t) => {
  if (!db || !redis) return t.skip('DB 또는 Redis 없음');
  const a = await client(0);
  assert.deepEqual(await api('POST', '/v1/match/requests', a.token, { mode: 'private_intense' }), { status: 402, body: { error: 'no_call_balance' } });
  a.ws.close();
});

test('매칭 → 확인 → 통화 → 종료, 통화한 시간만큼 둘 다 빠진다', async (t) => {
  if (!db || !redis) return t.skip('DB 또는 Redis 없음');
  const a = await client(600);
  const b = await client(600);
  assert.equal((await api('POST', '/v1/match/requests', a.token, { mode: 'public' })).body.status, 'waiting');
  const r = await api('POST', '/v1/match/requests', b.token, { mode: 'public' });
  assert.equal(r.body.status, 'matched');
  const [ma, mb] = await Promise.all([a.next('match'), b.next('match')]);
  assert.equal(ma.callId, mb.callId);
  assert.notEqual(ma.role, mb.role);
  assert.equal(ma.isPublic, true);
  const callId = ma.callId;
  assert.equal((await api('POST', `/v1/calls/${callId}/confirm`, a.token, { accept: true })).body.status, 'waiting_other');
  assert.equal((await api('POST', `/v1/calls/${callId}/confirm`, b.token, { accept: true })).body.status, 'started');
  assert.ok(ma.scene && ma.scene.place && ma.scene.icon, '매칭 알림에 장면이 들어 있다');
  assert.equal(ma.scene.otherRole, mb.scene.myRole);
  const [cust, staff] = ma.role === 'customer' ? [ma, mb] : [mb, ma];
  assert.equal(cust.scene.hints.length, 3, '진상 역할은 힌트 3개');
  assert.equal(cust.scene.openingLine, undefined, '진상 역할은 첫 대사를 받지 않는다');
  assert.ok(staff.scene.openingLine, '응대 역할은 첫 대사');
  assert.equal(staff.scene.hints, undefined, '응대 역할은 상대 힌트를 받지 않는다');
  const start = await a.next('call_start');
  assert.ok(start.notice.startsWith('상황극일 뿐입니다'));
  assert.equal(start.remainingSec, 600);
  // 두 사람 heartbeat → 약 2초 통화
  a.ws.send(JSON.stringify({ t: 'hb', callId }));
  b.ws.send(JSON.stringify({ t: 'hb', callId }));
  const lease = await a.next('lease');
  assert.ok(lease.leaseUntil > Date.now());
  await new Promise((r) => setTimeout(r, 2200));
  a.ws.send(JSON.stringify({ t: 'hb', callId }));
  b.ws.send(JSON.stringify({ t: 'hb', callId }));
  await Promise.all([a.next('lease'), b.next('lease')]);
  await api('POST', `/v1/calls/${callId}/end`, a.token);
  const [ea, eb] = await Promise.all([a.next('call_end'), b.next('call_end')]);
  assert.equal(ea.reason, 'hangup');
  assert.equal(eb.reason, 'hangup');
  await app.calls.flush();
  const me = await api('GET', '/v1/me', a.token);
  const used = 600 - me.body.balances.callSec;
  assert.ok(used >= 2 && used <= 3, `차감 ${used}초`);
  assert.equal(600 - (await api('GET', '/v1/me', b.token)).body.balances.callSec, used, '두 사람이 같은 시간만큼');
  const row = (await db!.query('SELECT status, end_reason FROM calls WHERE public_id = $1', [callId])).rows[0];
  assert.deepEqual(row, { status: 'ended', end_reason: 'hangup' });
  a.ws.close();
  b.ws.close();
});

test('한쪽이 거절하면 다른 쪽은 대기열로 돌아가고, 시간 초과 시 확인 안 한 쪽만 빠진다', async (t) => {
  if (!db || !redis) return t.skip('DB 또는 Redis 없음');
  const a = await client(600);
  const b = await client(600);
  const c = await client(600);
  await api('POST', '/v1/match/requests', a.token, { mode: 'private_intense' });
  await api('POST', '/v1/match/requests', b.token, { mode: 'private_intense' });
  const { callId } = await a.next('match');
  await api('POST', `/v1/calls/${callId}/confirm`, b.token, { accept: false });
  assert.equal((await a.next('match_cancelled')).requeued, true);
  assert.equal((await b.next('match_cancelled')).requeued, false);
  // a 는 다시 대기 중 → c 와 맞는다. c 만 확인하고 a 는 응답하지 않음
  await api('POST', '/v1/match/requests', c.token, { mode: 'private_intense' });
  const m2 = await c.next('match');
  await api('POST', `/v1/calls/${m2.callId}/confirm`, c.token, { accept: true });
  assert.equal((await a.next('match_cancelled', 5000)).reason, 'confirm_timeout');
  assert.equal((await c.next('match_cancelled', 5000)).requeued, true);
  assert.equal((await api('GET', '/v1/me', c.token)).body.state.queue, 'ko');
  assert.equal((await api('GET', '/v1/me', a.token)).body.state, null);
  for (const x of [a, b, c]) x.ws.close();
});

test('성인 확인 · 규칙 동의 전에는 매칭할 수 없다', async (t) => {
  if (!db || !redis) return t.skip('DB 또는 Redis 없음');
  const { body } = await api('POST', '/v1/auth/dev', undefined, { country: 'KR', language: 'ko', grantCallSec: 600, verified: false });
  assert.deepEqual(await api('POST', '/v1/match/requests', body.token, { mode: 'private_intense' }), { status: 403, body: { error: 'adult_verification_required' } });
  assert.equal((await api('POST', '/v1/me/adult-verification', body.token, { token: 'x' })).status, 503, '본인인증 업체 연결 전');
});

test('상황은 늘 무작위, 역할은 지난번의 반대로 번갈아 맡는다', async (t) => {
  if (!db || !redis) return t.skip('DB 또는 Redis 없음');
  const a = await client(600);
  const b = await client(600);
  async function oneCall(): Promise<{ ma: any; mb: any }> {
    await api('POST', '/v1/match/requests', a.token, { scene_id: 1, mode: 'private_intense' }); // 장면을 보내도 무시된다
    await api('POST', '/v1/match/requests', b.token, { mode: 'private_intense' });
    const ma = await a.next('match');
    const mb = await b.next('match');
    await api('POST', `/v1/calls/${ma.callId}/confirm`, a.token, { accept: true });
    await api('POST', `/v1/calls/${ma.callId}/confirm`, b.token, { accept: true });
    await a.next('call_start');
    await b.next('call_start');
    // 두 사람이 연결되어야(heartbeat) 통화가 시작된 것으로 친다
    a.ws.send(JSON.stringify({ t: 'hb', callId: ma.callId }));
    b.ws.send(JSON.stringify({ t: 'hb', callId: ma.callId }));
    await a.next('lease');
    await b.next('lease');
    await new Promise((r) => setTimeout(r, 50));
    await api('POST', `/v1/calls/${ma.callId}/end`, a.token);
    await a.next('call_end');
    await b.next('call_end');
    await app.calls.flush();
    await redis!.del(`mx:${a.userId}`, `mx:${b.userId}`); // 최근 만남 제외를 풀어 같은 둘을 다시 맞춘다
    return { ma, mb };
  }
  const first = await oneCall();
  assert.notEqual(first.ma.role, first.mb.role);
  const second = await oneCall();
  assert.equal(second.ma.role, first.mb.role, 'a 는 지난번 b 의 역할(= 자기 역할의 반대)');
  assert.equal(second.mb.role, first.ma.role);
  a.ws.close();
  b.ws.close();
});

test('상대 언어 고르기: 이번 통화만 다른 언어로, 설정에서 기본 언어를 바꿀 수 있다', async (t) => {
  if (!db || !redis) return t.skip('DB 또는 Redis 없음');
  const a = await client(600); // 대화 언어 ko
  const b = await client(600);
  assert.equal((await api('POST', '/v1/match/requests', a.token, { language: 'xx', mode: 'public' })).body.error, 'bad_language');
  await api('POST', '/v1/match/requests', a.token, { language: 'ja', mode: 'public' });
  await api('POST', '/v1/match/requests', b.token, { mode: 'public' }); // ko → a 와 맞지 않는다
  assert.equal((await api('GET', '/v1/me', b.token)).body.state.queue, 'ko');
  await api('DELETE', '/v1/match/requests/current', b.token);
  assert.equal((await api('PATCH', '/v1/me', b.token, { language: 'ja' })).status, 200);
  assert.equal((await api('GET', '/v1/me', b.token)).body.language, 'ja');
  await api('POST', '/v1/match/requests', b.token, { mode: 'public' });
  const m = await a.next('match');
  assert.ok(m.scene.place, '일본어 장면');
  assert.equal((await api('GET', '/v1/scenes?language=ja')).body.scenes.some((x: any) => x.place === m.scene.place), true);
  await api('POST', `/v1/calls/${m.callId}/confirm`, a.token, { accept: false });
  await api('DELETE', '/v1/match/requests/current', b.token);
  a.ws.close();
  b.ws.close();
});

test('반대 역할로 한 번 더 + 연기 · 재미 점수', async (t) => {
  if (!db || !redis) return t.skip('DB 또는 Redis 없음');
  const a = await client(600);
  const b = await client(600);
  await api('POST', '/v1/match/requests', a.token, { mode: 'private_intense' });
  await api('POST', '/v1/match/requests', b.token, { mode: 'private_intense' });
  const ma = await a.next('match');
  await b.next('match');
  await api('POST', `/v1/calls/${ma.callId}/confirm`, a.token, { accept: true });
  await api('POST', `/v1/calls/${ma.callId}/confirm`, b.token, { accept: true });
  await a.next('call_start');
  a.ws.send(JSON.stringify({ t: 'hb', callId: ma.callId }));
  b.ws.send(JSON.stringify({ t: 'hb', callId: ma.callId }));
  await a.next('lease');
  await b.next('lease');
  await new Promise((r) => setTimeout(r, 50));
  // 통화 중에는 평가할 수 없다
  assert.equal((await api('POST', `/v1/calls/${ma.callId}/rating`, a.token, { acting: 5, fun: 4 })).body.error, 'call_not_finished');
  await api('POST', `/v1/calls/${ma.callId}/end`, b.token);
  await a.next('call_end');
  await app.calls.flush();
  // 평가 (1~5)
  assert.equal((await api('POST', `/v1/calls/${ma.callId}/rating`, a.token, { acting: 6, fun: 4 })).body.error, 'bad_score');
  assert.equal((await api('POST', `/v1/calls/${ma.callId}/rating`, a.token, { acting: 5, fun: 4 })).status, 200);
  assert.equal((await api('POST', `/v1/calls/${ma.callId}/rating`, b.token, { acting: 3, fun: 3 })).status, 200);
  assert.deepEqual((await api('GET', '/v1/me', b.token)).body.ratings, { count: 1, acting: 5, fun: 4 }, 'b 가 받은 평가');
  // 한 번 더: 한쪽이 누르면 상대에게 알림, 둘 다 누르면 같은 상황 · 반대 역할로 바로 시작
  assert.equal((await api('POST', `/v1/calls/${ma.callId}/rematch`, a.token)).body.status, 'waiting_other');
  assert.equal((await b.next('rematch_requested')).callId, ma.callId);
  const r = await api('POST', `/v1/calls/${ma.callId}/rematch`, b.token);
  assert.equal(r.body.status, 'started');
  const m2 = await a.next('match');
  assert.equal(m2.rematchOf, ma.callId);
  assert.equal(m2.sceneId, ma.sceneId, '같은 상황');
  assert.notEqual(m2.role, ma.role, '역할은 반대');
  assert.equal((await a.next('call_start')).callId, r.body.callId);
  await api('POST', `/v1/calls/${r.body.callId}/end`, a.token);
  await b.next('call_end');
  // 차단한 사람과는 한 번 더 할 수 없다
  await api('POST', '/v1/blocks', a.token, { call_id: r.body.callId });
  assert.equal((await api('POST', `/v1/calls/${r.body.callId}/rematch`, b.token)).body.error, 'blocked');
  a.ws.close();
  b.ws.close();
});

test('iOS 앱에서는 이용자끼리 매칭할 수 없다', async (t) => {
  if (!db || !redis) return t.skip('DB 또는 Redis 없음');
  const a = await client(600);
  assert.deepEqual(await api('POST', '/v1/match/requests', a.token, { mode: 'public' }, 'ios'), { status: 403, body: { error: 'platform_not_supported' } });
  assert.equal((await api('POST', '/v1/match/requests', a.token, { mode: 'public' }, '')).status, 403, '플랫폼을 밝히지 않으면 거절');
  assert.equal((await api('POST', '/v1/match/requests', a.token, {})).body.error, 'bad_mode', '모드는 반드시 고른다');
  assert.deepEqual((await api('GET', '/v1/config')).body.user_call_platforms, ['android']);
  a.ws.close();
});

test('공개 방송: 서로 다른 신고자 2명(참여자 + 청취자)이면 자동 비공개, 차단하면 통화가 끝난다', async (t) => {
  if (!db || !redis) return t.skip('DB 또는 Redis 없음');
  const a = await client(600);
  const b = await client(600);
  const l = await client(0);
  await api('POST', '/v1/match/requests', a.token, { mode: 'public' });
  await api('POST', '/v1/match/requests', b.token, { mode: 'public' });
  const m = await a.next('match');
  await api('POST', `/v1/calls/${m.callId}/confirm`, a.token, { accept: true });
  await api('POST', `/v1/calls/${m.callId}/confirm`, b.token, { accept: true });
  await a.next('call_start');
  // 청취 기능(5차) 전이라 청취 기록을 직접 넣는다
  await db!.query('INSERT INTO spectate_sessions (call_id, user_id) SELECT id, $2 FROM calls WHERE public_id = $1', [m.callId, l.userId]);
  const r1 = await api('POST', '/v1/reports', b.token, { call_id: m.callId, reason: 'abuse' });
  assert.equal(r1.body.autoPrivate, false);
  assert.equal((await api('POST', '/v1/reports', b.token, { call_id: m.callId, reason: 'abuse' })).body.duplicate, true);
  assert.equal((await api('POST', '/v1/reports', l.token, { call_id: m.callId, reason: 'abuse' })).body.error, 'target_role_required');
  const r2 = await api('POST', '/v1/reports', l.token, { call_id: m.callId, reason: 'abuse', target_role: m.role });
  assert.equal(r2.body.autoPrivate, true);
  await Promise.all([a.next('public_stopped'), b.next('public_stopped')]);
  assert.equal((await db!.query('SELECT is_public FROM calls WHERE public_id = $1', [m.callId])).rows[0].is_public, false);
  // 신고하지 않은 사람은 신고할 수 없다
  const x = await client(0);
  assert.equal((await api('POST', '/v1/reports', x.token, { call_id: m.callId, reason: 'abuse', target_role: 'customer' })).status, 403);
  // b 가 a 를 차단 → 통화 종료, 차단 목록에 남고 해제할 수 있다
  const blk = await api('POST', '/v1/blocks', b.token, { call_id: m.callId });
  assert.equal(blk.status, 200);
  assert.equal((await a.next('call_end')).reason, 'report');
  const blocks = (await api('GET', '/v1/blocks', b.token)).body.blocks;
  assert.equal(blocks.length, 1);
  assert.equal((await api('DELETE', `/v1/blocks/${blk.body.blockedPublicId}`, b.token)).body.unblocked, true);
  for (const c of [a, b, l, x]) c.ws.close();
});

/** 두 사람을 공개 통화로 연결한다 */
async function publicCall() {
  const a = await client(600);
  const b = await client(600);
  await api('POST', '/v1/match/requests', a.token, { mode: 'public' });
  await api('POST', '/v1/match/requests', b.token, { mode: 'public' });
  const m = await a.next('match');
  await b.next('match');
  await api('POST', `/v1/calls/${m.callId}/confirm`, a.token, { accept: true });
  await api('POST', `/v1/calls/${m.callId}/confirm`, b.token, { accept: true });
  await a.next('call_start');
  await b.next('call_start');
  return { a, b, callId: m.callId as string };
}

test('구경하기: 목록 → 입장 → 구경권 차감 → 통화가 끝나면 함께 끝', async (t) => {
  if (!db || !redis) return t.skip('DB 또는 Redis 없음');
  const { a, b, callId } = await publicCall();
  const l = await client(0, 'KR', { grantWatchSec: 300 });
  const live = (await api('GET', '/v1/live?language=ko', l.token)).body;
  const item = live.items.find((x: any) => x.callId === callId);
  assert.ok(item, '진행 중 공개 통화가 목록에 나온다');
  assert.ok(item.scene.place && item.scene.roleCustomer && item.scene.roleStaff);
  assert.equal(item.scene.hints, undefined, '목록에는 힌트가 없다');
  assert.equal((await api('GET', '/v1/live?language=ko', a.token)).body.items.some((x: any) => x.callId === callId), false, '내 통화는 목록에서 빠진다');
  const w = await api('POST', `/v1/live/${callId}/watch`, l.token);
  assert.equal(w.status, 200);
  assert.equal(w.body.remainingSec, 300);
  assert.deepEqual(new Set(Object.values(w.body.speakers)), new Set(['customer', 'staff']));
  assert.equal((await a.next('listeners')).count, 1, '참여자에게 청취자 수가 간다');
  l.ws.send(JSON.stringify({ t: 'whb', sessionId: w.body.sessionId }));
  assert.equal((await l.next('watch_lease')).remainingSec, 300);
  await new Promise((r) => setTimeout(r, 2100));
  l.ws.send(JSON.stringify({ t: 'whb', sessionId: w.body.sessionId }));
  const lease = await l.next('watch_lease');
  assert.ok(lease.remainingSec <= 298 && lease.remainingSec >= 297, `남은 구경 ${lease.remainingSec}`);
  await api('POST', `/v1/calls/${callId}/end`, a.token);
  const we = await l.next('watch_end');
  assert.equal(we.reason, 'call_ended');
  await app.watch.flush();
  await new Promise((r) => setTimeout(r, 200));
  const left = (await api('GET', '/v1/me', l.token)).body.balances.watchSec;
  assert.ok(left >= 297 && left <= 298, `구경권 ${left}`);
  for (const c of [a, b, l]) c.ws.close();
});

test('구경 게이트: 구경권 없으면 402, 무제한 구경권이면 차감 없음, 공개 중단 시 청취 종료', async (t) => {
  if (!db || !redis) return t.skip('DB 또는 Redis 없음');
  const { a, b, callId } = await publicCall();
  const poor = await client(0);
  assert.deepEqual(await api('POST', `/v1/live/${callId}/watch`, poor.token), { status: 402, body: { error: 'no_watch_balance' } });
  const vip = await client(0, 'KR', { unlimitedWatch: true });
  const w = await api('POST', `/v1/live/${callId}/watch`, vip.token);
  assert.equal(w.body.unlimited, true);
  assert.equal(w.body.remainingSec, null);
  assert.equal((await api('GET', '/v1/me', vip.token)).body.balances.unlimitedWatch, true);
  await api('POST', `/v1/calls/${callId}/public/stop`, b.token);
  assert.equal((await vip.next('watch_end')).reason, 'public_stopped');
  assert.equal((await api('GET', '/v1/live?language=ko', vip.token)).body.items.some((x: any) => x.callId === callId), false);
  for (const c of [a, b, poor, vip]) c.ws.close();
});

test('공개 상황극이 없으면 광고 보상 시작을 막는다', async (t) => {
  if (!db || !redis) return t.skip('DB 또는 Redis 없음');
  const u = await client(0, 'US');
  await db!.query(`UPDATE users SET language = 'pt' WHERE id = $1`, [u.userId]);
  assert.deepEqual(await api('POST', '/v1/ads/reward-intent', u.token), { status: 409, body: { error: 'no_public_calls' } });
  const p = (await api('GET', '/v1/store/products', u.token)).body.products;
  assert.deepEqual(p.map((x: any) => x.product_id), ['call_10min', 'call_60min', 'watch_unlimited_monthly']);
  u.ws.close();
});

test('모드: 비공개(격한 표현 합의)는 구경 목록에 나오지 않고, 통화 기록에 모드가 남는다', async (t) => {
  if (!db || !redis) return t.skip('DB 또는 Redis 없음');
  const a = await client(600);
  const b = await client(600);
  await api('POST', '/v1/match/requests', a.token, { mode: 'private_intense' });
  await api('POST', '/v1/match/requests', b.token, { mode: 'private_intense' });
  const m = await a.next('match');
  assert.equal(m.mode, 'private_intense');
  assert.equal(m.isPublic, false);
  await api('POST', `/v1/calls/${m.callId}/confirm`, a.token, { accept: true });
  await api('POST', `/v1/calls/${m.callId}/confirm`, b.token, { accept: true });
  await a.next('call_start');
  const l = await client(0, 'KR', { grantWatchSec: 60 });
  assert.equal((await api('GET', '/v1/live?language=ko', l.token)).body.items.some((x: any) => x.callId === m.callId), false);
  assert.equal((await db!.query('SELECT mode FROM calls WHERE public_id = $1', [m.callId])).rows[0].mode, 'private_intense');
  await api('POST', `/v1/calls/${m.callId}/end`, a.token);
  for (const c of [a, b, l]) c.ws.close();
});
