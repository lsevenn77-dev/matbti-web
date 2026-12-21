import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server/index.js';
import { matchDeposit, newDepositor } from '../server/bank.js';
import { owns, shopStatus } from '../server/cosmetics.js';

test('입금 메일 맞추기: 입금자명 코드와 금액이 모두 있어야 한다', () => {
  const orders = new Map([['a', { orderId: 'a', mode: 'bank', status: 'pending', depositor: '나솔4821', amount: 5000, createdAt: Date.now() }]]);
  assert.equal(matchDeposit('[토스뱅크] 나솔 4821님이 5,000원을 보냈어요', orders).length, 1);
  assert.equal(matchDeposit('나솔4821 3,000원 입금', orders).length, 0); // 금액 부족
  assert.equal(matchDeposit('나솔4822 5,000원 입금', orders).length, 0); // 다른 코드
  orders.get('a').status = 'paid';
  assert.equal(matchDeposit('나솔4821 5,000원', orders).length, 0); // 이미 지급
  const used = new Map([['x', { mode: 'bank', status: 'pending', depositor: '나솔1000' }]]);
  let n = 0;
  assert.equal(newDepositor(used, () => (n++ === 0 ? 0 : 0.5)), '나솔5500'); // 1000 은 이미 쓰는 중이라 건너뛴다
  assert.throws(() => newDepositor(used, () => 0));
});

test('계좌이체: 신청 → 관리자 지급 → 자유이용팩(입장 무제한 + 모든 꾸미기)', async (t) => {
  const key = 'k'.repeat(30);
  const app = createServer({ dataDir: null, env: { DEV_TOOLS: '0', ADMIN_KEY: key } });
  t.after(() => app.close());
  const host = 'http://127.0.0.1:' + await app.listen(0);
  const u = app.store.createUser({ gender: 'male', birthDate: '1990-01-01', age: 36, job: 'x', region: 'y', photoUrl: '/x.svg' });
  const call = async (path, body, admin) => {
    const r = await fetch(host + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(admin ? { 'x-admin-key': key } : { Authorization: 'Bearer ' + u.token }) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
  const info = await fetch(host + '/api/info').then((r) => r.json());
  assert.equal(info.pay.bank.bank, '토스뱅크');
  assert.equal(info.pay.toss, false);
  assert.equal(info.pay.products.find((p) => p.id === 'premium30').krw, 5000);
  const o = (await call('/api/bank/order', { product: 'premium30' })).body.order;
  assert.match(o.depositor, /^나솔\d{4}$/);
  assert.equal(o.amount, 5000);
  assert.equal((await call('/api/bank/order', { product: 'premium30' })).body.order.orderId, o.orderId); // 같은 신청 유지
  assert.equal((await call('/api/bank/order')).body.order.status, 'pending');
  assert.equal(owns(u, 'hair', 'pink'), false);
  const list = (await call('/api/admin/bank-orders', null, true)).body.orders;
  assert.equal(list[0].depositor, o.depositor);
  assert.equal((await call('/api/admin/bank-grant', { orderId: o.orderId }, true)).status, 200);
  assert.equal((await call('/api/admin/bank-grant', { orderId: o.orderId }, true)).status, 409);
  const me = (await call('/api/me')).body;
  assert.equal(me.wallet.premium, true);
  assert.equal(me.shop.pack, true);
  assert.ok(me.shop.owned.includes('hair:pink') && me.shop.owned.includes('dance:dance4') && me.shop.owned.includes('move:jump3'));
  assert.equal(owns(u, 'frame', 'crown'), true);
  assert.equal(shopStatus(u, Date.now() + 31 * 864e5).pack, false);
  assert.equal((await call('/api/bank/order')).body.order, null);
});

test('운영자 알림 메일: 신청·지급 때 보내고, 우리 알림은 입금 메일로 보지 않는다', async (t) => {
  const { notifyMailConfig, makeNotifier, NOTIFY_TAG } = await import('../server/bank-notify.js');
  const { bankMailConfig } = await import('../server/bank-mail.js');
  assert.equal(notifyMailConfig({}), null);
  const cfg = notifyMailConfig({ SMTP_USER: 'a@x.com', SMTP_PASS: 'abcd efgh ijkl mnop' });
  assert.equal(cfg.pass, 'abcdefghijklmnop');
  assert.equal(cfg.to, 'a@x.com');
  assert.equal(bankMailConfig({ SMTP_USER: 'a@x.com', SMTP_PASS: 'p' }).user, 'a@x.com'); // 같은 지메일 한 번만
  const sent = [];
  let fail = 1;
  const createTransport = () => ({ sendMail: async (m) => { if (fail-- > 0) throw Object.assign(new Error('x'), { code: 'EAUTH' }); sent.push(m); }, close() {} });
  // 재시도 확인
  const n = makeNotifier(cfg, { createTransport, retryMs: [5], log: {} });
  assert.equal(await n({ key: 'k', subject: 's', text: 't' }), false);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sent.length, 1);
  sent.length = 0;

  const key = 'k'.repeat(30);
  const app = createServer({ dataDir: null, env: { ADMIN_KEY: key, PUBLIC_URL: 'https://nasol.test' }, notifyMail: cfg, notifyMailOptions: { createTransport, log: {} } });
  t.after(() => app.close());
  const host = 'http://127.0.0.1:' + await app.listen(0);
  const u = app.store.createUser({ gender: 'female', birthDate: '1990-01-01', age: 36, job: 'x', region: 'y', photoUrl: '/x.svg' });
  const call = async (path, body, admin) => (await fetch(host + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(admin ? { 'x-admin-key': key } : { Authorization: 'Bearer ' + u.token }) }, body: JSON.stringify(body) })).json();
  const o = (await call('/api/bank/order', { product: 'premium30' })).order;
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sent.length, 1);
  assert.ok(sent[0].subject.startsWith(NOTIFY_TAG));
  assert.match(sent[0].subject, /입금 확인 요청/);
  assert.ok(sent[0].text.includes(o.depositor) && sent[0].text.includes('https://nasol.test/admin.html'));
  assert.ok(sent[0].text.includes(`https://nasol.test/approve.html#o=${encodeURIComponent(o.orderId)}&t=`));
  assert.match(sent[0].messageId, /@notify\.nasolneosol>$/);
  await call('/api/bank/order', { product: 'premium30' }); // 같은 신청이면 다시 안 보낸다
  // 메일 링크 토큰: 그 신청 하나만, 관리자 키 없이
  const tok = sent[0].text.match(/#o=[^&\s]+&t=([\w-]+)/)[1];
  assert.equal(sent[0].text.includes(key), false); // 관리자 키는 메일에 없다
  const pub = async (path, body) => { const r = await fetch(host + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  assert.equal((await pub('/api/approve/view', { o: o.orderId, t: 'x'.repeat(tok.length) })).status, 403);
  assert.equal((await pub('/api/approve/grant', { o: o.orderId })).status, 403);
  const v = await pub('/api/approve/view', { o: o.orderId, t: tok });
  assert.equal(v.status, 200);
  assert.equal(v.body.order.depositor, o.depositor);
  assert.equal((await pub('/api/approve/grant', { o: o.orderId, t: tok })).status, 200);
  assert.equal((await pub('/api/approve/grant', { o: o.orderId, t: tok })).status, 409);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sent.length, 2);
  assert.match(sent[1].subject, /지급 완료.*관리자/);
});
