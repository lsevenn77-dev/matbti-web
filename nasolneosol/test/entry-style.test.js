import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server/index.js';
import { entryStatus, consumeEntry, earnAdEntry, refundEntry, kstDay } from '../server/wallet.js';
import { Room } from '../server/room.js';
import { makeConfig } from '../server/config.js';

test('입장: 무료 1회 → (있으면) 월정액·입장권 → 광고 입장, 광고는 하루 3회까지, 자정에 사라짐', () => {
  const t0 = Date.parse('2026-12-01T10:00:00+09:00');
  const u = { id: 'x' };
  assert.equal(entryStatus(u, t0).total, 1);
  assert.equal(entryStatus(u, t0).adCanWatch, 3);
  assert.equal(consumeEntry(u, t0), 'free');
  assert.equal(entryStatus(u, t0).total, 0);
  for (let i = 0; i < 3; i++) assert.equal(earnAdEntry(u, t0), true);
  assert.equal(earnAdEntry(u, t0), false); // 하루 3회까지
  assert.equal(entryStatus(u, t0).ad, 3);
  assert.equal(consumeEntry(u, t0), 'ad');
  refundEntry(u, 'ad', t0); // 방이 열리지 못하면 되돌림
  assert.equal(entryStatus(u, t0).ad, 3);
  // 이미 산 입장권이 있으면 광고 입장보다 먼저 쓴다
  u.wallet.tickets = 1;
  assert.equal(consumeEntry(u, t0), 'ticket');
  // 다음 날: 쓰지 않은 광고 입장은 사라지고 다시 3번 받을 수 있다
  const t1 = Date.parse('2026-12-02T00:05:00+09:00');
  assert.equal(kstDay(t1), '2026-12-02');
  assert.equal(entryStatus(u, t1).ad, 0);
  assert.equal(entryStatus(u, t1).adCanWatch, 3);
  assert.equal(entryStatus(u, t1).total, 1);
});

test('HTTP: 모의 광고는 끝까지(설정 초) 봐야 입장 1회, 입장권 판매 종료, 꾸미기 무료 색만 바로 적용', async () => {
  const key = 'k'.repeat(32);
  const app = createServer({ dataDir: null, env: { DEV_TOOLS: '1', ADMIN_KEY: key, AD_SEC: '1' } });
  const port = await app.listen(0);
  const base = `http://127.0.0.1:${port}`;
  const u = app.store.createUser({ birthDate: '1995-06-15', gender: 'male', age: 30, ageUp: 40, ageDown: 40, job: 'a', region: 'b', photoUrl: '/x' });
  const call = async (path, body) => {
    const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
  try {
    const s = await call('/api/ads/start', {});
    assert.equal(s.status, 200);
    assert.equal((await call('/api/ads/complete', { adId: s.body.adId })).status, 400); // 너무 빨리
    await new Promise((r) => setTimeout(r, 1100));
    const done = await call('/api/ads/complete', { adId: s.body.adId });
    assert.equal(done.status, 200);
    assert.equal(done.body.wallet.ad, 1);
    assert.equal((await call('/api/ads/complete', { adId: s.body.adId })).status, 404); // 같은 광고 두 번은 안 됨
    // 입장권 판매 종료
    assert.equal((await call('/api/pay/order', { product: 't1' })).status, 410);
    const info = await fetch(base + '/api/info').then((r) => r.json());
    assert.deepEqual(info.pay.products.map((x) => x.id), ['premium30']); // 판매 중인 것은 프리미엄 이용권뿐
    assert.ok(info.styles.name.gold && info.styles.chat.blue);
    // 꾸미기
    const ok = await call('/api/me/style', { name: 'default', chat: 'default' });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body.profile.style, { name: 'default', frame: 'default', chat: 'default', hair: 'default', outfit: 'default', pants: 'default' });
    assert.equal((await call('/api/me/style', { chat: 'blue' })).status, 402); // 기본 말고는 전부 유료
    const locked = await call('/api/me/style', { name: 'pink' });
    assert.equal(locked.status, 402);
    assert.equal(locked.body.locked, true);
    assert.equal((await call('/api/me/style', { chat: 'nope' })).status, 400);
    const [m] = await fetch(base + '/api/admin/metrics', { headers: { 'x-admin-key': key } }).then((r) => r.json());
    assert.equal(m.adViewers, 1);
    assert.equal(m.interest['name:pink'], 1);
    assert.equal(m.interest['chat:blue'], 1);
  } finally {
    app.close();
  }
});

test('춤: 자유롭게 움직일 수 있을 때 dance1~3 을 보낼 수 있고, 같은 장소 사람에게 전달된다', () => {
  const members = [];
  for (let i = 0; i < 12; i++) members.push({ userId: `u${i}`, profile: { gender: i < 6 ? 'male' : 'female', age: 30, ageUp: 40, ageDown: 40 } });
  const r = new Room({ id: 'r', config: makeConfig(), members });
  const evs = [];
  r.listeners.add((e) => e.type === 'emote' && evs.push(e));
  r.canRoam = () => true;
  for (const k of ['dance1', 'dance4']) assert.equal(r.handle('p1', { type: 'emote', kind: k }).ok, true);
  assert.deepEqual(evs.map((e) => e.kind), ['dance1', 'dance4']);
  assert.equal(r.handle('p1', { type: 'emote', kind: 'dance2' }).ok, false); // 뺀 춤
  assert.equal(r.handle('p1', { type: 'emote', kind: 'moonwalk' }).ok, false);
});

test('꾸미기는 방 참가자 공개 정보에 실린다 (방이 시작될 때 고른 것)', () => {
  const members = [];
  for (let i = 0; i < 12; i++) members.push({ userId: `u${i}`, profile: { gender: i < 6 ? 'male' : 'female', age: 30, ageUp: 40, ageDown: 40, style: i === 0 ? { name: 'sky', chat: 'pink' } : undefined } });
  const r = new Room({ id: 'r', config: makeConfig(), members });
  const v = r.viewFor('p2');
  assert.deepEqual(v.participants.find((p) => p.id === 'p1').style, { name: 'sky', chat: 'pink' });
  assert.equal(v.participants.find((p) => p.id === 'p2').style, null);
});
