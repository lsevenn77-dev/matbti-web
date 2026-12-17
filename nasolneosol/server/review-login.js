// 결제대행사(토스페이먼츠 등) 심사용 계정: 아이디·비밀번호로 로그인한다.
// 일반 회원은 간편 로그인만 쓰고, 아이디·비밀번호 로그인은 여기 적힌 계정만 된다.
// 비밀번호 원문은 저장소에 두지 않는다 (scrypt 해시만).
import { scryptSync, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const REVIEW_ACCOUNTS = [
  {
    loginId: 'tossreview',
    salt: 'b15e2345fdac31c2d7175620509c6a9f',
    hash: '203b19bd3cefbdf92735a0bcea6244ee7ec834d9750feb440a023f132b39d351',
    profile: { gender: 'male', birthDate: '1990-01-01', ageUp: 40, ageDown: 40, job: '심사 담당', region: '서울' },
    photo: 'm1.webp',
  },
];

const identityOf = (a) => ({ provider: 'review', sub: a.loginId });

/** 서버 시작 시 심사용 계정이 없으면 만든다. */
export function ensureReviewAccounts(store, { root, refreshAge } = {}) {
  for (const a of REVIEW_ACCOUNTS) {
    const key = `review:${a.loginId}`;
    if (store.identities.has(key)) continue;
    const profile = { ...a.profile };
    const born = new Date(profile.birthDate);
    const now = new Date();
    profile.age = now.getFullYear() - born.getFullYear() - (now < new Date(now.getFullYear(), born.getMonth(), born.getDate()) ? 1 : 0);
    try {
      const buf = readFileSync(path.join(root, 'client/public/img/bots', a.photo));
      profile.photoUrl = store.savePhoto(buf, 'image/webp');
    } catch {}
    const u = store.createUser(profile);
    u.adultConsentAt = Date.now();
    u.reviewAccount = true;
    store.linkIdentity(u.id, 'review', a.loginId);
    try { store.setHandle(u.id, a.loginId); } catch {}
    refreshAge?.(u);
    store.persist();
  }
}

const fails = new Map(); // ip → { n, until }

/** 아이디·비밀번호 확인. 맞으면 회원, 틀리면 null. 10분에 10번까지만 틀릴 수 있다. */
export function reviewLogin(store, loginId, password, ip = '') {
  const t = Date.now();
  const f = fails.get(ip);
  if (f && f.until > t && f.n >= 10) return { error: '로그인 시도가 너무 많아. 10분 뒤에 다시 해 줘', status: 429 };
  const id = String(loginId ?? '').trim().toLowerCase();
  const pw = String(password ?? '').trim();
  const a = REVIEW_ACCOUNTS.find((x) => x.loginId === id);
  let ok = false;
  if (a && pw.length > 0 && pw.length <= 200) {
    const got = scryptSync(pw, a.salt, 32);
    ok = timingSafeEqual(got, Buffer.from(a.hash, 'hex'));
  }
  if (!ok) {
    const cur = f && f.until > t ? f : { n: 0, until: t + 10 * 60_000 };
    cur.n++;
    fails.set(ip, cur);
    return { error: '아이디 또는 비밀번호가 맞지 않아', status: 401 };
  }
  fails.delete(ip);
  const uid = store.identities.get(`review:${a.loginId}`);
  const u = uid ? store.get(uid) : null;
  if (!u) return { error: '계정을 찾을 수 없어', status: 404 };
  return { user: u };
}

export { identityOf };
