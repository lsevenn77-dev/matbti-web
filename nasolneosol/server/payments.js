// 결제: 토스페이먼츠 결제위젯(v2) + 개발용 모의 결제
// 흐름: 서버가 주문(orderId·금액)을 만든다 → 브라우저가 토스 결제위젯을 띄운다 → 결제 인증 후 successUrl 로 돌아온다
//       → 서버가 금액을 다시 확인하고 승인 API(/v1/payments/confirm)를 호출한다 → 승인되면 그때 상품을 지급한다.
// 금액은 항상 서버의 주문에서 가져온다 (브라우저가 보낸 금액을 믿지 않는다).
// 판매 상품은 모두 단건 결제다 (정기결제·빌링 없음). 프리미엄 이용권은 30일권을 한 번 결제하는 방식.
//
// 키: TOSS_CLIENT_KEY / TOSS_SECRET_KEY (/etc/nasolneosol.env).
// 키가 없으면 토스 개발 문서에 공개된 결제위젯 테스트 키를 쓴다 (실제 돈이 나가지 않는 테스트 결제).
// 가맹 심사가 끝나 실제 키를 받으면 env 에 넣기만 하면 된다.

import { randomBytes } from 'node:crypto';

// 토스페이먼츠 개발 문서에 공개된 결제위젯 연동 테스트 키 (비밀 아님)
export const TOSS_DOCS_KEYS = {
  clientKey: 'test_gck_docs_Ovk5rk1EwkEbP0W43n07xlzm',
  secretKey: 'test_gsk_docs_OaPz8L5KdmQXkzRz3y47BMw6',
};

export function payConfig(env, { docsDefault = true } = {}) {
  const useDocs = docsDefault && !env.TOSS_CLIENT_KEY && env.TOSS_DOCS_KEYS !== '0';
  const clientKey = env.TOSS_CLIENT_KEY || (useDocs ? TOSS_DOCS_KEYS.clientKey : '');
  const secretKey = env.TOSS_SECRET_KEY || (useDocs ? TOSS_DOCS_KEYS.secretKey : '');
  return {
    provider: 'toss',
    clientKey,
    secretKey,
    test: clientKey.startsWith('test_'),
    apiBase: 'https://api.tosspayments.com',
    jsUrl: 'https://js.tosspayments.com/v2/standard',
  };
}

export const newOrderId = () => `nsns_${Date.now().toString(36)}_${randomBytes(6).toString('hex')}`;

/** 토스페이먼츠 승인 API. 성공 시 응답 JSON, 실패 시 예외 */
export async function tossConfirm(cfg, { paymentKey, orderId, amount }, fetcher = fetch) {
  const auth = Buffer.from(`${cfg.secretKey}:`).toString('base64');
  const r = await fetcher(`${cfg.apiBase}/v1/payments/confirm`, {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ paymentKey, orderId, amount }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.status !== 'DONE') throw new Error(`결제 승인 실패 (${j.code ?? r.status} ${j.message ?? ''})`.trim());
  if (Number(j.totalAmount) !== Number(amount) || j.orderId !== orderId) throw new Error('승인 금액·주문이 다르다');
  return j;
}
