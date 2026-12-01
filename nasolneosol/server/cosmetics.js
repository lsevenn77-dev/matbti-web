// 꾸미기: 명찰(이름표) 색, 채팅 글씨 색. 게임 결과에는 영향이 없다.
// free: 누구나 바로 쓸 수 있음 / free:false 는 유료 예정 — 지금은 고르면 "준비 중" 안내와 함께 관심 수만 센다
export const NAME_STYLES = {
  default: { label: '기본', free: true },
  pink: { label: '분홍', bg: '#ffd6e5', fg: '#9a2f5a', free: true },
  sky: { label: '하늘', bg: '#d6ecff', fg: '#1f4f86', free: true },
  gold: { label: '골드', bg: '#ffe08a', fg: '#6b4a00', border: '#d9a400', free: false },
  lavender: { label: '라벤더', bg: '#e5d9ff', fg: '#4b2f8f', free: false },
  mint: { label: '민트', bg: '#c9f2e3', fg: '#1d6b52', free: false },
  coral: { label: '코랄', bg: '#ffc9b8', fg: '#8a3218', free: false },
};
// 채팅창(밝은 배경)에서도 읽히는 진한 색만
export const CHAT_STYLES = {
  default: { label: '기본', free: true },
  pink: { label: '분홍', color: '#d6336c', free: true },
  blue: { label: '파랑', color: '#1c7ed6', free: true },
  purple: { label: '보라', color: '#7048e8', free: false },
  green: { label: '초록', color: '#2b8a3e', free: false },
  orange: { label: '주황', color: '#e8590c', free: false },
};

/** 고른 꾸미기 검사. 유료(아직 준비 중) 색이면 locked */
export function checkStyle(kind, id) {
  const table = kind === 'name' ? NAME_STYLES : kind === 'chat' ? CHAT_STYLES : null;
  if (!table || !Object.hasOwn(table, String(id))) return { ok: false, error: '없는 색이야' };
  if (!table[id].free) return { ok: false, locked: true, error: '아직 준비 중인 색이야. 관심 표시 고마워!' };
  return { ok: true };
}
