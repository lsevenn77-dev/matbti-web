import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server/index.js';
import { Room } from '../server/room.js';
import { makeConfig } from '../server/config.js';
import { shopItem, owns, grantItem, styleForRoom, danceList } from '../server/cosmetics.js';

test('상점 상품: 유료 꾸미기만 상품이고, 산 것만 쓸 수 있다', () => {
  assert.equal(shopItem('hair:pink').krw, 1000);
  assert.equal(shopItem('dance:dance4').krw, 1500);
  assert.equal(shopItem('name:pink'), null); // 무료 색은 상품이 아님
  assert.equal(shopItem('dance:dance1'), null); // 기본 춤은 무료
  assert.equal(shopItem('hair:__proto__'), null);
  assert.equal(shopItem('nope:x'), null);
  const u = { id: 'u', profile: { style: { name: 'gold', chat: 'pink', hair: 'pink', outfit: 'red' } } };
  assert.equal(owns(u, 'hair', 'pink'), false);
  assert.deepEqual(danceList(u), ['dance1']);
  // 사지 않은 꾸미기는 방에 기본으로 넘어간다
  assert.deepEqual(styleForRoom(u), { name: 'default', chat: 'pink', hair: 'default', outfit: 'default' });
  grantItem(u, 'hair:pink', 'o1');
  grantItem(u, 'dance:dance4', 'o2');
  assert.equal(owns(u, 'hair', 'pink'), true);
  assert.deepEqual(styleForRoom(u).hair, 'pink');
  assert.deepEqual(danceList(u), ['dance1', 'dance4']);
});

test('HTTP: 개발용 모의 구매 → 계정에 저장 → 장착, 이미 산 것은 다시 못 삼', async () => {
  const app = createServer({ dataDir: null, env: { DEV_TOOLS: '1' } });
  const port = await app.listen(0);
  const base = `http://127.0.0.1:${port}`;
  const u = app.store.createUser({ birthDate: '1995-06-15', gender: 'female', age: 30, ageUp: 40, ageDown: 40, job: 'a', region: 'b', photoUrl: '/x' });
  const call = async (path, body) => {
    const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
  try {
    const info = await fetch(base + '/api/info').then((r) => r.json());
    assert.ok(info.shop.hair.pink.krw && info.shop.dance.dance4.krw && info.styles.hair.pink.color);
    assert.equal((await call('/api/me/style', { hair: 'pink' })).status, 402); // 사기 전
    assert.equal((await call('/api/pay/order', { product: 'name:pink' })).status, 400); // 무료 색은 살 수 없음
    const o = await call('/api/pay/order', { product: 'hair:pink' });
    assert.equal(o.status, 200);
    assert.equal(o.body.amount, 1000);
    assert.equal(o.body.mock, true);
    const paid = await call('/api/pay/mock', { orderId: o.body.orderId });
    assert.equal(paid.status, 200);
    assert.deepEqual(paid.body.me.shop.owned, ['hair:pink']);
    assert.equal((await call('/api/pay/order', { product: 'hair:pink' })).status, 409); // 이미 있음
    assert.equal(u.shop.owned['hair:pink'].usedAt, null);
    const eq = await call('/api/me/style', { hair: 'pink' });
    assert.equal(eq.status, 200);
    assert.equal(eq.body.profile.style.hair, 'pink');
    assert.ok(u.shop.owned['hair:pink'].usedAt); // 처음 장착한 때가 남는다 (환불 기준)
    // 같은 주문을 두 번 처리해도 한 번만 지급
    assert.equal((await call('/api/pay/mock', { orderId: o.body.orderId })).status, 200);
    assert.deepEqual((await call('/api/me')).body.shop.owned, ['hair:pink']);
  } finally {
    app.close();
  }
});

test('HTTP: 개발 도구가 꺼져 있고 결제 키도 없으면 살 수 없다', async () => {
  const app = createServer({ dataDir: null, env: { DEV_TOOLS: '0' } });
  const port = await app.listen(0);
  const u = app.store.createUser({ birthDate: '1995-06-15', gender: 'male', age: 30, ageUp: 40, ageDown: 40, job: 'a', region: 'b', photoUrl: '/x' });
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/pay/order`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ product: 'hair:pink' }) });
    assert.equal(r.status, 503);
  } finally {
    app.close();
  }
});

test('게임 안: 산 춤만 출 수 있고, 꾸미기(머리색·옷 색)는 다른 사람에게 보인다', () => {
  const members = [];
  for (let i = 0; i < 12; i++) {
    members.push({
      userId: `u${i}`,
      profile: { gender: i < 6 ? 'male' : 'female', age: 30, ageUp: 40, ageDown: 40 },
      style: i === 0 ? { name: 'gold', chat: 'default', hair: 'pink', outfit: 'navy' } : undefined,
      dances: ['dance1', 'dance4'],
    });
  }
  const r = new Room({ id: 'r', config: makeConfig(), members });
  r.canRoam = () => true;
  assert.equal(r.handle('p1', { type: 'emote', kind: 'dance1' }).ok, true);
  assert.equal(r.handle('p1', { type: 'emote', kind: 'dance4' }).ok, true);
  assert.equal(r.handle('p1', { type: 'emote', kind: 'dance2' }).ok, false);
  const v = r.viewFor('p2');
  assert.deepEqual(v.participants.find((p) => p.id === 'p1').style, { name: 'gold', chat: 'default', hair: 'pink', outfit: 'navy' });
  assert.deepEqual(r.viewFor('p1').me.dances, ['dance1', 'dance4']);
});
