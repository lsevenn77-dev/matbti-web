import { test } from 'node:test';
import assert from 'node:assert/strict';
import { payConfig, tossConfirm, TOSS_DOCS_KEYS } from '../server/payments.js';

test('토스 결제 설정: 키가 없으면 문서 테스트 키, env 키가 있으면 그 키', () => {
  assert.equal(payConfig({}).clientKey, TOSS_DOCS_KEYS.clientKey);
  assert.equal(payConfig({}).test, true);
  assert.equal(payConfig({}, { docsDefault: false }).clientKey, '');
  assert.equal(payConfig({ TOSS_DOCS_KEYS: '0' }).clientKey, '');
  const live = payConfig({ TOSS_CLIENT_KEY: 'live_gck_x', TOSS_SECRET_KEY: 'live_gsk_y' });
  assert.equal(live.secretKey, 'live_gsk_y');
  assert.equal(live.test, false);
});

test('토스 승인: 시크릿 키로 Basic 인증, 금액·주문 확인', async () => {
  const cfg = payConfig({});
  let sent;
  const ok = async (u, init) => { sent = { u, init }; return { ok: true, json: async () => ({ status: 'DONE', totalAmount: 4900, orderId: 'nsns_a', method: '카드' }) }; };
  const r = await tossConfirm(cfg, { paymentKey: 'pk', orderId: 'nsns_a', amount: 4900 }, ok);
  assert.equal(r.status, 'DONE');
  assert.equal(sent.u, 'https://api.tosspayments.com/v1/payments/confirm');
  assert.equal(sent.init.headers.Authorization, 'Basic ' + Buffer.from(cfg.secretKey + ':').toString('base64'));
  assert.deepEqual(JSON.parse(sent.init.body), { paymentKey: 'pk', orderId: 'nsns_a', amount: 4900 });
  const wrongAmt = async () => ({ ok: true, json: async () => ({ status: 'DONE', totalAmount: 100, orderId: 'nsns_a' }) });
  await assert.rejects(tossConfirm(cfg, { paymentKey: 'pk', orderId: 'nsns_a', amount: 4900 }, wrongAmt));
  const fail = async () => ({ ok: false, status: 400, json: async () => ({ code: 'REJECT_CARD_COMPANY', message: '거절' }) });
  await assert.rejects(tossConfirm(cfg, { paymentKey: 'pk', orderId: 'nsns_a', amount: 4900 }, fail), /REJECT_CARD_COMPANY/);
});
