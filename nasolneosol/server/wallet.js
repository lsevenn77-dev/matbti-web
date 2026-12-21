// 입장
// - 프리미엄 이용권(30일, 자동 결제 없음): 기간 중에는 광고 없이 입장 무제한 (무료 입장도 아끼지 않고 그대로 둔다)
// - 하루 3회 무료 (한국 시간 자정에 초기화)
// - 보상형 광고 입장: 광고 승인이 안 나서 꺼 둠 (AD_PER_DAY = 0). 승인되면 숫자만 올리면 다시 켜진다
// - (판매 종료) 월정액·회차권: 이미 산 사람은 남은 만큼 그대로 쓴다
// 사용 순서: 오늘 무료 → 월정액 → 회차권 → 광고 입장(꺼 둠). 방이 실제로 시작될 때 1회 쓴다 (대기만 하다 취소하면 안 씀).

// 입장권 판매는 끝났다 (onSale: false). 기존 주문·환불 계산을 위해 정의는 남긴다
export const PRODUCTS = {
  t1: { id: 't1', name: '입장권 1회', krw: 1000, tickets: 1, onSale: false },
  t5: { id: 't5', name: '입장권 5회', krw: 4000, tickets: 5, onSale: false },
  sub30: { id: 'sub30', name: '월정액 30일 (하루 3회)', krw: 9000, subDays: 30, onSale: false },
  // 판매 중: 한달 자유이용팩 (계좌이체 1회, 자동 결제 없음). 30일 동안 입장 무제한 + 모든 꾸미기·춤·이동 능력 사용.
  // 다시 사면 남은 기간 뒤로 30일이 이어진다. (id 는 예전 주문과 맞추려고 premium30 그대로)
  premium30: { id: 'premium30', name: '한달 자유이용팩', krw: 5000, premiumDays: 30, onSale: true },
};
export const FREE_PER_DAY = 3;
export const AD_PER_DAY = 0; // 광고 입장 꺼 둠 (광고 승인 전)
export const SUB_PER_DAY = 3;
const DAY = 24 * 60 * 60 * 1000;

/** 한국 시간 기준 날짜 'YYYY-MM-DD' */
export function kstDay(ms) {
  return new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function walletOf(user) {
  user.wallet ??= { tickets: 0, subUntil: 0, freeDay: null, freeUsed: 0, subDay: null, subUsed: 0 };
  user.wallet.adDay ??= null; // 광고 입장: 오늘 받은 수(adEarned)와 쓴 수(adUsed)
  user.wallet.adEarned ??= 0;
  user.wallet.adUsed ??= 0;
  user.wallet.premiumUntil ??= 0;
  return user.wallet;
}

export function entryStatus(user, now = Date.now()) {
  if (user.isBot) return { free: 1, subLeft: 0, subActive: false, subUntil: 0, tickets: 0, ad: 0, adCanWatch: 0, total: 1 };
  const w = walletOf(user);
  const today = kstDay(now);
  const free = Math.max(0, FREE_PER_DAY - (w.freeDay === today ? w.freeUsed : 0));
  const subActive = w.subUntil > now;
  const subLeft = subActive ? Math.max(0, SUB_PER_DAY - (w.subDay === today ? w.subUsed : 0)) : 0;
  const adToday = w.adDay === today;
  const ad = adToday ? Math.max(0, w.adEarned - w.adUsed) : 0;
  const adCanWatch = Math.max(0, AD_PER_DAY - (adToday ? w.adEarned : 0));
  const premium = w.premiumUntil > now;
  const total = free + subLeft + w.tickets + ad;
  // 프리미엄: 입장 무제한 (JSON 으로 보내므로 Infinity 대신 unlimited 표시)
  return { free, subLeft, subActive, subUntil: w.subUntil, tickets: w.tickets, ad, adCanWatch, adPerDay: AD_PER_DAY, freePerDay: FREE_PER_DAY, premium, premiumUntil: w.premiumUntil, unlimited: premium, total: premium ? Math.max(total, 1) : total };
}

export function canEnter(user, now = Date.now()) {
  return entryStatus(user, now).total > 0;
}

/** 1회 사용. 무엇을 썼는지 돌려준다 ('premium' | 'free' | 'sub' | 'ticket' | 'ad' | null) */
export function consumeEntry(user, now = Date.now()) {
  if (user.isBot) return 'bot';
  const s = entryStatus(user, now);
  if (s.premium) {
    // 무제한: 아무것도 줄지 않는다. 산 뒤 처음 쓴 때만 남긴다 (환불 기준: 쓰기 전 7일 안 전액)
    const w = walletOf(user);
    if ((w.premiumUsedAt ?? 0) < (w.premiumBoughtAt ?? 0)) w.premiumUsedAt = now;
    return 'premium';
  }
  const w = walletOf(user);
  const today = kstDay(now);
  if (s.free > 0) {
    if (w.freeDay !== today) {
      w.freeDay = today;
      w.freeUsed = 0;
    }
    w.freeUsed++;
    return 'free';
  }
  if (s.subLeft > 0) {
    if (w.subDay !== today) {
      w.subDay = today;
      w.subUsed = 0;
    }
    w.subUsed++;
    return 'sub';
  }
  if (w.tickets > 0) {
    w.tickets--;
    return 'ticket';
  }
  if (s.ad > 0) {
    w.adUsed++;
    return 'ad';
  }
  return null;
}

/** 보상형 광고를 끝까지 봄 → 오늘 입장 1회 추가 (하루 최대 AD_PER_DAY). 받았으면 true */
export function earnAdEntry(user, now = Date.now()) {
  const w = walletOf(user);
  const today = kstDay(now);
  if (w.adDay !== today) {
    w.adDay = today;
    w.adEarned = 0;
    w.adUsed = 0;
  }
  if (w.adEarned >= AD_PER_DAY) return false;
  w.adEarned++;
  return true;
}

/** 방이 열리지 못하고 사라졌을 때 되돌려 주기 */
export function refundEntry(user, kind, now = Date.now()) {
  const w = walletOf(user);
  const today = kstDay(now);
  if (kind === 'free' && w.freeDay === today) w.freeUsed = Math.max(0, w.freeUsed - 1);
  if (kind === 'sub' && w.subDay === today) w.subUsed = Math.max(0, w.subUsed - 1);
  if (kind === 'ticket') w.tickets++;
  if (kind === 'ad' && w.adDay === today) w.adUsed = Math.max(0, w.adUsed - 1);
}

/** 결제 완료 → 상품 지급 */
export function grantProduct(user, productId, now = Date.now()) {
  const p = PRODUCTS[productId];
  if (!p) throw new Error('알 수 없는 상품');
  const w = walletOf(user);
  if (p.tickets) w.tickets += p.tickets;
  if (p.subDays) w.subUntil = Math.max(now, w.subUntil) + p.subDays * DAY;
  if (p.premiumDays) {
    w.premiumUntil = Math.max(now, w.premiumUntil) + p.premiumDays * DAY;
    w.premiumBoughtAt = now;
  }
  return w;
}
