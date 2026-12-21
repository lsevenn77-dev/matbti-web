// 꾸미기: 명찰(이름표) 색, 채팅 글씨 색, 머리색, 옷 색, 춤. 게임 결과에는 영향이 없다.
// free: 누구나 바로 쓸 수 있음 / krw: 상점에서 파는 값 (산 것만 쓸 수 있다)
// 산 것은 user.shop.owned['종류:아이디'] = { at, until, orderId, usedAt } 로 계정에 남는다. 이용기간은 결제일로부터 12개월(until).
export const SHOP_PRICE = 1000;

export const NAME_STYLES = {
  default: { label: '기본', free: true },
  pink: { label: '분홍', bg: '#ffd6e5', fg: '#9a2f5a', krw: SHOP_PRICE },
  sky: { label: '하늘', bg: '#d6ecff', fg: '#1f4f86', krw: SHOP_PRICE },
  gold: { label: '골드', bg: '#ffe08a', fg: '#6b4a00', border: '#d9a400', krw: SHOP_PRICE },
  lavender: { label: '라벤더', bg: '#e5d9ff', fg: '#4b2f8f', krw: SHOP_PRICE },
  mint: { label: '민트', bg: '#c9f2e3', fg: '#1d6b52', krw: SHOP_PRICE },
  coral: { label: '코랄', bg: '#ffc9b8', fg: '#8a3218', krw: SHOP_PRICE },
};
// 채팅창(밝은 배경)에서도 읽히는 진한 색만
export const CHAT_STYLES = {
  default: { label: '기본', free: true },
  pink: { label: '분홍', color: '#d6336c', krw: SHOP_PRICE },
  blue: { label: '파랑', color: '#1c7ed6', krw: SHOP_PRICE },
  purple: { label: '보라', color: '#7048e8', krw: SHOP_PRICE },
  green: { label: '초록', color: '#2b8a3e', krw: SHOP_PRICE },
  orange: { label: '주황', color: '#e8590c', krw: SHOP_PRICE },
};
// 명찰 테두리 (고급 장식). 그림은 클라이언트 scene.js 의 drawBadgeFrame 이 그린다
export const FRAME_STYLES = {
  default: { label: '없음', free: true },
  gold: { label: '골드 프레임', krw: 2000, best: true },
  silver: { label: '실버 프레임', krw: 2000 },
  rosegold: { label: '로즈골드 다이아', krw: 2000 },
  pearl: { label: '진주', krw: 2000 },
  crown: { label: '왕관', krw: 2500 },
  wings: { label: '천사 날개', krw: 2500 },
  lace: { label: '하트 레이스', krw: 2000 },
  neon: { label: '네온', krw: 2000 },
};
// 3D 캐릭터 머리카락 색 (캐릭터는 게임마다 정해지고, 고른 색을 그 캐릭터 머리에 입힌다)
export const HAIR_COLORS = {
  default: { label: '원래 색', free: true },
  blonde: { label: '금발', color: '#e9c46a', krw: SHOP_PRICE },
  pink: { label: '핑크', color: '#f4a3c0', krw: SHOP_PRICE },
  ash: { label: '애쉬블루', color: '#8fa8c8', krw: SHOP_PRICE },
  wine: { label: '와인', color: '#9b3550', krw: SHOP_PRICE },
  silver: { label: '은발', color: '#dcdde3', krw: SHOP_PRICE },
};
// 3D 캐릭터 윗옷 색 (원피스 캐릭터는 원피스 전체)
export const OUTFIT_COLORS = {
  default: { label: '원래 색', free: true },
  white: { label: '화이트', color: '#f3f0e8', krw: SHOP_PRICE },
  black: { label: '블랙', color: '#34343c', krw: SHOP_PRICE },
  red: { label: '레드', color: '#d8474a', krw: SHOP_PRICE },
  navy: { label: '네이비', color: '#2f4377', krw: SHOP_PRICE },
  mint: { label: '민트', color: '#86d3b6', krw: SHOP_PRICE },
};
// 3D 캐릭터 바지 색 (치마·반바지 포함, 원피스 캐릭터는 윗옷 색이 원피스 전체에 들어가서 해당 없음)
export const PANTS_COLORS = {
  default: { label: '원래 색', free: true },
  black: { label: '블랙', color: '#2f2f36', krw: SHOP_PRICE },
  denim: { label: '청바지', color: '#4a6fa5', krw: SHOP_PRICE },
  beige: { label: '베이지', color: '#d8c4a0', krw: SHOP_PRICE },
  white: { label: '화이트', color: '#f1eee6', krw: SHOP_PRICE },
  khaki: { label: '카키', color: '#7d7a4f', krw: SHOP_PRICE },
  pink: { label: '핑크', color: '#f2a7c0', krw: SHOP_PRICE },
};
// 춤 (게임 안 자유 이동 중 "춤" 버튼). 아이디는 room.js act_emote · scene.js DANCES 와 같다
export const DANCE_ITEMS = {
  dance1: { label: '흔들흔들', icon: '💃', free: true },
  dance4: { label: '러브유 팝', icon: '🎵', krw: 2000, best: true }, // 녹화된 동작이라 움직임이 자연스러움
  dance5: { label: '붐 댄스', icon: '💥', krw: 2000 }, // 녹화된 춤
  dance6: { label: '올나잇', icon: '🌙', krw: 2000 }, // 녹화된 춤
  dance7: { label: '버블 댄스', icon: '🫧', krw: 2000 }, // 녹화된 춤
  dance8: { label: '데님 팝', icon: '👖', krw: 2000 }, // 녹화된 춤
  dance9: { label: '돈트 유 데어', icon: '😤', krw: 2000 }, // 녹화된 춤
  dance10: { label: '팝 댄스', icon: '⭐', krw: 2000 }, // 녹화된 춤
  dance11: { label: '유 그루브', icon: '🕺', krw: 2000 }, // 녹화된 춤
};

// 이동 능력 (대기 공원). 사면 바로 쓸 수 있다 (장착 없음). 3단 점프를 사면 2단도 된다
export const MOVE_ITEMS = {
  dash: { label: '달리기(대쉬)', icon: '💨', krw: 1000 },
  jump2: { label: '2단 점프', icon: '⤴️', krw: 1000 },
  jump3: { label: '3단 점프', icon: '🚀', krw: 2000, best: true },
};

const TABLES = { name: NAME_STYLES, frame: FRAME_STYLES, chat: CHAT_STYLES, hair: HAIR_COLORS, outfit: OUTFIT_COLORS, pants: PANTS_COLORS, dance: DANCE_ITEMS, move: MOVE_ITEMS };
export const STYLE_KINDS = ['name', 'frame', 'chat', 'hair', 'outfit', 'pants']; // 장착하는 것 (춤은 사 두면 게임에서 고른다)
export const DEFAULT_STYLE = { name: 'default', frame: 'default', chat: 'default', hair: 'default', outfit: 'default', pants: 'default' };
const KIND_LABEL = { name: '명찰', frame: '명찰 테두리', chat: '채팅 글씨', hair: '머리색', outfit: '옷 색', pants: '바지 색', dance: '춤', move: '이동' };

/** 상점 상품 하나 ('hair:pink' 같은 아이디). 없거나 무료면 null */
export function shopItem(itemId) {
  const [kind, id] = String(itemId ?? '').split(':');
  const t = TABLES[kind];
  if (!t || !Object.hasOwn(t, id ?? '') || !t[id].krw) return null;
  return { id: `${kind}:${id}`, kind, key: id, krw: t[id].krw, name: `${KIND_LABEL[kind]} ${t[id].label}` };
}

export function shopOf(user) {
  user.shop ??= { owned: {} };
  user.shop.owned ??= {};
  return user.shop;
}

/** 유료 꾸미기 이용기간: 결제일로부터 12개월 (같은 날짜의 다음 해 전날까지). 기간이 지나면 다시 살 수 있다 */
export const ITEM_MONTHS = 12;
export function itemUntil(at) {
  const d = new Date(at);
  d.setMonth(d.getMonth() + ITEM_MONTHS);
  return d.getTime();
}
/** 산 상품 기록이 아직 유효한지 (예전 기록은 산 때부터 12개월) */
const live = (o, now = Date.now()) => !!o && (o.until ?? itemUntil(o.at ?? 0)) > now;

export function owns(user, kind, id, now = Date.now()) {
  const t = TABLES[kind];
  if (!t || !Object.hasOwn(t, String(id))) return false;
  if (t[id].free) return true;
  if (user?.isBot) return true;
  if (packOn(user, now)) return true; // 한달 자유이용팩: 기간 중에는 모든 꾸미기·춤·이동 능력
  return live(user?.shop?.owned?.[`${kind}:${id}`], now);
}
/** 한달 자유이용팩(프리미엄) 이용 중인지 */
export const packOn = (user, now = Date.now()) => (user?.wallet?.premiumUntil ?? 0) > now;

/** 결제 완료 → 상품 지급 (이용기간: 결제일로부터 12개월) */
export function grantItem(user, itemId, orderId = null, now = Date.now()) {
  const it = shopItem(itemId);
  if (!it) throw new Error('알 수 없는 상품');
  const s = shopOf(user);
  if (!live(s.owned[it.id], now)) s.owned[it.id] = { at: now, until: itemUntil(now), orderId, usedAt: null };
  return s;
}

/** 처음 쓴 때를 남긴다 (환불 기준: 산 뒤 7일 안, 한 번도 쓰지 않은 상품은 전액 환불) */
export function markUsed(user, itemId, now = Date.now()) {
  const o = user?.shop?.owned?.[itemId];
  if (o && !o.usedAt) o.usedAt = now;
}

/** 지금 쓸 수 있는 춤 목록 (무료 + 산 것) */
export function danceList(user) {
  return Object.keys(DANCE_ITEMS).filter((id) => owns(user, 'dance', id));
}

/** 내 상점 상태: 산 상품 목록 */
export function shopStatus(user, now = Date.now()) {
  const entries = Object.entries(user?.shop?.owned ?? {}).filter(([, o]) => live(o, now));
  const owned = entries.map(([k]) => k);
  const pack = packOn(user, now);
  if (pack) for (const [kind, t] of Object.entries(TABLES)) for (const [id, it] of Object.entries(t)) if (!it.free && !owned.includes(`${kind}:${id}`)) owned.push(`${kind}:${id}`);
  return { owned, pack, packUntil: pack ? user.wallet.premiumUntil : 0, until: Object.fromEntries(entries.map(([k, o]) => [k, o.until ?? itemUntil(o.at ?? 0)])) };
}

/** 고른 꾸미기 검사. 사지 않은 유료 상품이면 locked */
export function checkStyle(kind, id, user = null) {
  const table = TABLES[kind];
  if (!STYLE_KINDS.includes(kind) || !table || !Object.hasOwn(table, String(id))) return { ok: false, error: '없는 꾸미기야' };
  if (!owns(user, kind, id)) return { ok: false, locked: true, error: '상점에서 사면 쓸 수 있어' };
  return { ok: true };
}

/** 방에 넘길 꾸미기 (산 것만 남긴다: 환불 등으로 사라진 상품은 기본으로) */
export function styleForRoom(user) {
  const s = { ...DEFAULT_STYLE, ...(user?.profile?.style ?? {}) };
  for (const k of STYLE_KINDS) if (!owns(user, k, s[k])) s[k] = 'default';
  return { name: s.name, frame: s.frame, chat: s.chat, hair: s.hair, outfit: s.outfit, pants: s.pants };
}

/** /api/info 로 내보내는 상점 목록 */
export function catalog() {
  return { name: NAME_STYLES, frame: FRAME_STYLES, chat: CHAT_STYLES, hair: HAIR_COLORS, outfit: OUTFIT_COLORS, pants: PANTS_COLORS, dance: DANCE_ITEMS, move: MOVE_ITEMS };
}
