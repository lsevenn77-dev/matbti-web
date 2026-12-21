import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server/index.js';
import { Room } from '../server/room.js';
import { makeConfig } from '../server/config.js';
import { shopItem, owns, grantItem, styleForRoom, danceList } from '../server/cosmetics.js';

test('상점 상품: 유료 꾸미기만 상품이고, 산 것만 쓸 수 있다', () => {
  assert.equal(shopItem('hair:pink').krw, 1000);
  assert.equal(shopItem('dance:dance4').krw, 2000);
  assert.equal(shopItem('name:pink').krw, 1000);
  assert.equal(shopItem('chat:blue').krw, 1000);
  // 명찰 테두리: 사야 장착되고, 방에 넘어간다
  assert.equal(shopItem('frame:crown').krw, 2500);
  assert.equal(shopItem('frame:default'), null);
  assert.equal(shopItem('name:default'), null); // 기본은 상품이 아님
  assert.equal(shopItem('dance:dance1'), null); // 기본 춤은 무료
  assert.equal(shopItem('hair:__proto__'), null);
  assert.equal(shopItem('nope:x'), null);
  const u = { id: 'u', profile: { style: { name: 'gold', chat: 'pink', hair: 'pink', outfit: 'red' } } };
  assert.equal(owns(u, 'hair', 'pink'), false);
  assert.deepEqual(danceList(u), ['dance1']);
  // 사지 않은 꾸미기는 방에 기본으로 넘어간다
  assert.deepEqual(styleForRoom(u), { name: 'default', frame: 'default', chat: 'default', hair: 'default', outfit: 'default', pants: 'default' });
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
    assert.equal((await call('/api/pay/order', { product: 'name:default' })).status, 400); // 기본은 살 수 없음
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

test('프리미엄 이용권: 30일 동안 입장 무제한(무료 입장은 아끼고), 다시 사면 기간이 이어짐', async () => {
  const { entryStatus, consumeEntry, grantProduct, refundEntry } = await import('../server/wallet.js');
  const t0 = Date.parse('2026-12-01T10:00:00+09:00');
  const DAY = 24 * 3600 * 1000;
  const u = { id: 'p' };
  for (let i = 0; i < 3; i++) consumeEntry(u, t0); // 오늘 무료 3회 다 씀
  assert.equal(entryStatus(u, t0).total, 0);
  grantProduct(u, 'premium30', t0);
  const s = entryStatus(u, t0);
  assert.equal(s.premium, true);
  assert.equal(s.unlimited, true);
  assert.ok(s.total > 0);
  assert.equal(u.wallet.premiumUsedAt ?? null, null);
  for (let i = 0; i < 5; i++) assert.equal(consumeEntry(u, t0 + i), 'premium');
  assert.equal(u.wallet.premiumUsedAt, t0); // 산 뒤 처음 쓴 때
  refundEntry(u, 'premium', t0); // 되돌릴 것 없음
  assert.equal(u.wallet.premiumUntil, t0 + 30 * DAY);
  grantProduct(u, 'premium30', t0 + 10 * DAY); // 기간 중에 다시 사면 이어서
  assert.equal(u.wallet.premiumUntil, t0 + 60 * DAY);
  assert.equal(entryStatus(u, t0 + 61 * DAY).premium, false); // 끝나면 원래대로
  assert.equal(entryStatus(u, t0 + 61 * DAY).total, 3);
});

test('HTTP: 프리미엄 이용권 모의 구매 → 지갑에 무제한 표시', async () => {
  const app = createServer({ dataDir: null, env: { DEV_TOOLS: '1' } });
  const port = await app.listen(0);
  const u = app.store.createUser({ birthDate: '1995-06-15', gender: 'male', age: 30, ageUp: 40, ageDown: 40, job: 'a', region: 'b', photoUrl: '/x' });
  const call = async (path, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  try {
    const o = await call('/api/pay/order', { product: 'premium30' });
    assert.equal(o.status, 200);
    assert.equal(o.body.amount, 5000);
    const paid = await call('/api/pay/mock', { orderId: o.body.orderId });
    assert.equal(paid.body.me.wallet.premium, true);
    assert.equal(paid.body.me.wallet.unlimited, true);
  } finally {
    app.close();
  }
});

test('애드센스: /ads.txt 는 글자 파일로, 첫 화면에는 소유권 확인 태그', async () => {
  const app = createServer({ dataDir: null, env: { DEV_TOOLS: '0' } });
  const port = await app.listen(0);
  try {
    const r = await fetch(`http://127.0.0.1:${port}/ads.txt`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /^text\/plain/);
    assert.equal((await r.text()).trim(), 'google.com, pub-5910265378731607, DIRECT, f08c47fec0942fa0');
    const html = await fetch(`http://127.0.0.1:${port}/`).then((x) => x.text());
    assert.match(html, /<meta name="google-adsense-account" content="ca-pub-5910265378731607"/);
  } finally {
    app.close();
  }
});

test('꾸미기 이용기간: 결제일로부터 12개월, 지나면 다시 살 수 있다', async () => {
  const { grantItem, owns, shopStatus, itemUntil } = await import('../server/cosmetics.js');
  const u = { shop: { owned: {} } };
  const t0 = new Date('2026-12-17T10:00:00+09:00').getTime();
  grantItem(u, 'hair:pink', 'o1', t0);
  const until = u.shop.owned['hair:pink'].until;
  assert.equal(until, itemUntil(t0));
  assert.equal(new Date(until).getMonth(), new Date(t0).getMonth());
  assert.equal(new Date(until).getFullYear(), 2027);
  assert.equal(owns(u, 'hair', 'pink', until - 1), true);
  assert.equal(owns(u, 'hair', 'pink', until), false);
  assert.deepEqual(shopStatus(u, until).owned, []);
  grantItem(u, 'hair:pink', 'o2', until + 1000); // 기간이 끝난 뒤 다시 사면 새로 12개월
  assert.equal(u.shop.owned['hair:pink'].orderId, 'o2');
  // 예전 기록(until 없음)은 산 때부터 12개월
  const old = { shop: { owned: { 'hair:pink': { at: t0, orderId: 'x', usedAt: null } } } };
  assert.equal(owns(old, 'hair', 'pink', itemUntil(t0) + 1), false);
});
