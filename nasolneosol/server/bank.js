// 계좌이체 결제 (카드 결제 심사가 거절되어 계좌이체만 받는다)
// 흐름: 회원이 신청 → 서버가 입금자명 코드(예: 나솔4821)를 정해 준다 → 회원이 그 이름으로 입금
//       → 입금 알림 메일을 서버가 1분마다 읽어 코드·금액이 맞으면 자동 지급 (bank-mail.js)
//       → 메일로 확인이 안 되면 관리자 페이지에서 [지급] 버튼으로 처리
// 계좌는 사이트에 공개되는 정보다.

export const BANK_ACCOUNT = {
  bank: '토스뱅크',
  number: '1002-8118-5985',
  holder: '모티브',
};

export const PENDING_MS = 24 * 60 * 60 * 1000; // 신청 후 24시간 안에 입금
const MATCH_MS = 7 * 24 * 60 * 60 * 1000; // 늦게 들어온 입금도 7일까지는 메일로 맞춰 준다

/** 입금자명 코드: '나솔' + 4자리 숫자. 아직 처리되지 않은 신청과 겹치지 않게 */
export function newDepositor(orders, rand = Math.random) {
  const used = new Set([...orders.values()].filter((o) => o.mode === 'bank' && o.status !== 'paid' && o.status !== 'canceled').map((o) => o.depositor));
  for (let i = 0; i < 200; i++) {
    const code = '나솔' + String(1000 + Math.floor(rand() * 9000));
    if (!used.has(code)) return code;
  }
  throw new Error('입금자명을 만들지 못했어. 잠시 뒤 다시 시도해 줘');
}

/** 이 회원의 처리 중인 신청 (기한이 지났으면 expired 로 바꾼다) */
export function pendingOf(orders, userId, now = Date.now()) {
  let found = null;
  for (const o of orders.values()) {
    if (o.mode !== 'bank' || o.userId !== userId || o.status !== 'pending') continue;
    if (o.expiresAt <= now) { o.status = 'expired'; continue; }
    if (!found || o.createdAt > found.createdAt) found = o;
  }
  return found;
}

/** 공백·특수문자를 뺀 비교용 문자열 */
const squash = (s) => String(s ?? '').replace(/[\s\u00a0·\-_()[\]]/g, '');

/**
 * 입금 알림 메일 본문에서 맞는 신청 찾기.
 * 메일에 입금자명 코드(나솔1234)와 금액(5,000원)이 함께 있어야 지급한다.
 */
export function matchDeposit(text, orders, now = Date.now()) {
  const flat = squash(text);
  const amounts = [...String(text).matchAll(/([\d,]{3,})\s*원/g)].map((m) => Number(m[1].replace(/,/g, ''))).filter(Number.isFinite);
  const out = [];
  for (const o of orders.values()) {
    if (o.mode !== 'bank' || !['pending', 'expired'].includes(o.status)) continue;
    if (now - o.createdAt > MATCH_MS) continue;
    if (!flat.includes(squash(o.depositor))) continue;
    if (!amounts.some((a) => a >= o.amount)) continue;
    out.push(o);
  }
  return out;
}
