// 회원·프로필·사진·회차 기록 저장소.
//
// 시제품: 메모리 + data/ 폴더 JSON 파일.  [임시]
// 실제 서비스에서는 같은 메서드를 가진 SupabaseStore(또는 PostgreSQL) 로 교체한다.
// 아이팩트 회원 데이터와는 공유하지 않는다 (독립 서비스 방향).

import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MAX_PHOTO_BYTES = 400 * 1024;

export class FileStore {
  constructor(dir) {
    this.dir = dir;
    this.users = new Map(); // userId → user
    this.tokens = new Map(); // token → userId
    this.photos = new Map(); // photoId → { buf, mime }
    this.identities = new Map(); // 'google:sub' → userId (간편 로그인 연결)
    this.orders = new Map(); // orderId → 주문
    this.handles = new Map(); // 아이디(소문자) → userId
    if (dir) {
      fs.mkdirSync(path.join(dir, 'photos'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'games'), { recursive: true });
      this.load();
    }
  }

  load() {
    const f = path.join(this.dir, 'users.json');
    if (fs.existsSync(f)) {
      for (const u of JSON.parse(fs.readFileSync(f, 'utf8'))) {
        this.users.set(u.id, u);
        this.tokens.set(u.token, u.id);
        for (const k of u.identities ?? []) this.identities.set(k, u.id);
        if (u.handle) this.handles.set(u.handle, u.id);
        refreshAge(u);
      }
    }
    const o = path.join(this.dir, 'orders.json');
    if (fs.existsSync(o)) for (const x of JSON.parse(fs.readFileSync(o, 'utf8'))) this.orders.set(x.orderId, x);
  }

  persist() {
    if (!this.dir) return;
    const real = [...this.users.values()].filter((u) => !u.isBot);
    // 쓰다가 꺼져도 파일이 깨지지 않게: 임시 파일에 쓰고 바꿔치기
    const f = path.join(this.dir, 'users.json');
    fs.writeFileSync(f + '.tmp', JSON.stringify(real, null, 1), { mode: 0o600 });
    if (process.platform !== 'win32') fs.chmodSync(f + '.tmp', 0o600);
    fs.renameSync(f + '.tmp', f);
  }

  persistOrders() {
    if (!this.dir) return;
    const f = path.join(this.dir, 'orders.json');
    fs.writeFileSync(f + '.tmp', JSON.stringify([...this.orders.values()], null, 1));
    fs.renameSync(f + '.tmp', f);
  }

  /** 간편 로그인 계정 → 회원 */
  byIdentity(provider, sub) {
    const id = this.identities.get(`${provider}:${sub}`);
    return id ? this.users.get(id) : null;
  }

  linkIdentity(userId, provider, sub) {
    const key = `${provider}:${sub}`;
    const owner = this.identities.get(key);
    if (owner && owner !== userId) throw new Error('이 계정은 이미 다른 프로필에 연결돼 있어');
    const u = this.users.get(userId);
    u.identities = [...new Set([...(u.identities ?? []), key])];
    this.identities.set(key, userId);
    this.persist();
    return u;
  }

  saveOrder(order) {
    this.orders.set(order.orderId, order);
    this.persistOrders();
    return order;
  }

  createUser(profile, { isBot = false, preverified = null } = {}) {
    const id = randomUUID();
    const token = randomBytes(24).toString('base64url');
    const user = { id, token, isBot, createdAt: Date.now(), profile };
    let identityKey, handleKey;
    if (preverified) {
      const { identity, proof, handle } = preverified;
      identityKey = `${identity.provider}:${identity.sub}`;
      if (this.identities.has(identityKey)) throw new Error('identity already in use');
      handleKey = handle ? this.checkHandle(handle) : null;
      Object.assign(user, { identities: [identityKey], kcpAdult: proof, adultConsentAt: Date.now(), ...(handleKey ? { handle: handleKey } : {}) });
    }
    this.users.set(id, user);
    this.tokens.set(token, id);
    if (identityKey) this.identities.set(identityKey, id);
    if (handleKey) this.handles.set(handleKey, id);
    try { this.persist(); } catch (error) {
      this.users.delete(id);
      this.tokens.delete(token);
      if (identityKey) this.identities.delete(identityKey);
      if (handleKey) this.handles.delete(handleKey);
      throw error;
    }
    return user;
  }

  byToken(token) {
    const id = this.tokens.get(token);
    return id ? this.users.get(id) : null;
  }

  get(id) {
    return this.users.get(id) ?? null;
  }

  /** 아이디로 회원 찾기 (대소문자 구분 없음) */
  byHandle(handle) {
    const id = this.handles.get(String(handle ?? '').trim().toLowerCase().replace(/^@/, ''));
    return id ? this.users.get(id) ?? null : null;
  }

  /** 이 아이디를 쓸 수 있는지. 쓸 수 있으면 정리된 아이디, 아니면 오류 */
  checkHandle(handle, userId = null) {
    const h = validateHandle(handle);
    const owner = this.handles.get(h);
    if (owner && owner !== userId) throw new Error('이미 누가 쓰고 있는 아이디야');
    return h;
  }

  /** 아이디 정하기·바꾸기 (중복 불가) */
  setHandle(userId, handle) {
    const u = this.users.get(userId);
    if (!u) throw new Error('회원을 찾을 수 없어');
    const h = this.checkHandle(handle, userId);
    if (u.handle === h) return u;
    if (u.handle) this.handles.delete(u.handle);
    u.handle = h;
    u.handleAt = Date.now();
    this.handles.set(h, userId);
    this.persist();
    return u;
  }

  updateProfile(id, patch) {
    const u = this.users.get(id);
    Object.assign(u.profile, patch);
    this.persist();
    return u;
  }

  /** 사진 파일 지우기 (프로필 사진 교체·탈퇴) */
  deletePhoto(photoUrl) {
    const photoId = /^\/photos\/([0-9a-f]{32})$/.exec(photoUrl ?? '')?.[1];
    if (!photoId) return;
    this.photos.delete(photoId);
    if (this.dir) fs.rmSync(path.join(this.dir, 'photos', photoId), { force: true });
  }

  /** 회원 탈퇴: 회원 정보·로그인 연결·프로필 사진을 지운다. 결제 기록(orders)은 법정 보관 기간 동안 남긴다 */
  deleteUser(id) {
    const u = this.users.get(id);
    if (!u) return false;
    this.tokens.delete(u.token);
    for (const k of u.identities ?? []) this.identities.delete(k);
    if (u.handle && this.handles.get(u.handle) === id) this.handles.delete(u.handle);
    this.deletePhoto(u.profile?.photoUrl);
    this.users.delete(id);
    this.persist();
    return true;
  }

  /** @returns {string} photoUrl */
  savePhoto(buf, mime) {
    if (buf.length > MAX_PHOTO_BYTES) throw new Error('사진 용량이 너무 크다');
    const photoId = randomBytes(16).toString('hex'); // 추측하기 어려운 ID
    this.photos.set(photoId, { buf, mime });
    if (this.dir && mime !== 'image/svg+xml') fs.writeFileSync(path.join(this.dir, 'photos', `${photoId}`), buf);
    return `/photos/${photoId}`;
  }

  getPhoto(photoId) {
    if (!/^[0-9a-f]{32}$/.test(photoId)) return null;
    const p = this.photos.get(photoId);
    if (p) return p;
    if (this.dir) {
      const f = path.join(this.dir, 'photos', photoId);
      if (fs.existsSync(f)) {
        const buf = fs.readFileSync(f);
        const mime = sniffImage(buf);
        if (mime) return { buf, mime };
      }
    }
    return null;
  }

  hasGameRecord(roomId) {
    return !!this.dir && fs.existsSync(path.join(this.dir, 'games', `${roomId}.json`));
  }

  saveGameRecord(roomId, record) {
    if (!this.dir) return;
    const file = path.join(this.dir, 'games', `${roomId}.json`);
    fs.writeFileSync(file + '.tmp', JSON.stringify(record, null, 1));
    fs.renameSync(file + '.tmp', file);
  }
}

export function sniffImage(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf.slice(1, 4).toString() === 'PNG') return 'image/png';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

export function decodeDataUrl(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl ?? ''));
  if (!m) throw new Error('사진 형식이 올바르지 않다 (jpeg/png/webp)');
  const buf = Buffer.from(m[2], 'base64');
  const mime = sniffImage(buf);
  if (!mime) throw new Error('이미지 파일이 아니다');
  return { buf, mime };
}

// 운영자·서비스로 오해할 수 있는 아이디
// (앞에 붙어도 막는 것: 서비스·운영 이름 / 똑같을 때만 막는 것: 짧은 일반 단어)
const RESERVED_HANDLES = /^(admin|nasol|nsns|dasion|official|support|staff|operator|moderator)|^(root|system|help|manager|master|gm|mod|test|null|undefined)$/;

/** 아이디 규칙: 영문 소문자·숫자·밑줄(_)·점(.) 4~15자, 영문이나 숫자로 시작, 점은 끝이나 연속으로 못 씀 */
export function validateHandle(input) {
  const h = String(input ?? '').trim().toLowerCase().replace(/^@/, '');
  if (!h) throw new Error('아이디를 입력해 줘');
  if (h.length < 4 || h.length > 15) throw new Error('아이디는 4~15자로 정해 줘');
  if (!/^[a-z0-9._]+$/.test(h)) throw new Error('아이디는 영문 소문자·숫자·밑줄(_)·점(.)만 쓸 수 있어');
  if (!/^[a-z0-9]/.test(h)) throw new Error('아이디는 영문이나 숫자로 시작해 줘');
  if (/\.$/.test(h) || /\.\./.test(h)) throw new Error('점(.)은 끝에 오거나 두 번 연속으로 쓸 수 없어');
  if (/^\d+$/.test(h)) throw new Error('숫자만으로는 정할 수 없어');
  if (RESERVED_HANDLES.test(h)) throw new Error('쓸 수 없는 아이디야');
  return h;
}

// ── 생년월일 (연령 확인) ──
// 만 나이는 한국 시간 기준 오늘 날짜로 계산한다. 생년월일은 가입 후 딱 한 번만 바꿀 수 있다 (본인인증을 붙이면 그 결과로 덮어쓴다).
export const ADULT_CONSENT_TEXT = '본인은 만 19세 이상이며, 입력한 생년월일이 사실임을 확인합니다. 미성년자의 이용 및 허위 정보 등록이 확인될 경우 서비스 이용이 제한될 수 있습니다.';

/** 'YYYY-MM-DD' → 만 나이 (한국 시간 기준) */
export function ageFromBirthDate(birthDate, now = Date.now()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birthDate ?? ''));
  if (!m) return null;
  const today = new Date(now + 9 * 3600 * 1000); // KST
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let age = today.getUTCFullYear() - y;
  if (today.getUTCMonth() + 1 < mo || (today.getUTCMonth() + 1 === mo && today.getUTCDate() < d)) age--;
  return age;
}

/** 생년월일 검증. 만 minAge 세 미만이면 가입할 수 없다 */
export function validateBirthDate(input, { minAge, now = Date.now() }) {
  const s = String(input ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) throw new Error('생년월일을 입력해 줘');
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (dt.getUTCFullYear() !== Number(m[1]) || dt.getUTCMonth() + 1 !== Number(m[2]) || dt.getUTCDate() !== Number(m[3])) throw new Error('생년월일이 올바르지 않아');
  const age = ageFromBirthDate(s, now);
  if (age == null || age < 0 || Number(m[1]) < 1900) throw new Error('생년월일이 올바르지 않아');
  if (age < minAge) throw new Error(`만 ${minAge}세 이상만 가입할 수 있어`);
  if (age > 100) throw new Error('생년월일이 올바르지 않아');
  return { birthDate: s, age };
}

/** 저장된 생년월일로 만 나이를 다시 맞춘다 (생일이 지나면 한 살 올라감) */
export function refreshAge(user, now = Date.now()) {
  const a = ageFromBirthDate(user?.profile?.birthDate, now);
  if (a != null && user.profile.age !== a) user.profile.age = a;
  return user;
}

/** 프로필 입력 검증. 실명·상세주소·연락처는 받지 않는다. 생년월일은 연령 확인용으로만 받는다 (다른 사람에게는 만 나이만 보임) */
export function validateProfile(input, { minAge, partial = false }) {
  const out = {};
  if (!partial || input.gender != null) {
    if (!['male', 'female'].includes(input.gender)) throw new Error('성별을 선택해 줘');
    out.gender = input.gender;
  }
  if (!partial) {
    // 가입: 생년월일 필수, 나이는 생년월일로 계산
    Object.assign(out, validateBirthDate(input.birthDate, { minAge }));
  } else if (input.age != null || input.birthDate != null) {
    throw new Error('나이·생년월일은 여기서 바꿀 수 없어. 프로필 수정의 "생년월일 바꾸기"(딱 한 번)를 이용해 줘');
  }
  // 만나고 싶은 상대 나이: 내 나이보다 위로·아래로 몇 살까지 (0~40, 40 = 사실상 상관없음)
  for (const [k, label] of [['ageUp', '위로'], ['ageDown', '아래로']]) {
    if (input[k] == null || input[k] === '') {
      if (!partial) out[k] = 40;
      continue;
    }
    const v = Number(input[k]);
    if (!Number.isInteger(v) || v < 0 || v > 40) throw new Error(`만나고 싶은 나이(${label})는 0~40 사이 숫자로 입력해 줘`);
    out[k] = v;
  }
  for (const [k, label, max] of [['job', '직업', 20], ['region', '사는 곳', 20]]) {
    if (!partial || input[k] != null) {
      const v = String(input[k] ?? '').trim();
      if (!v) throw new Error(`${label}을(를) 입력해 줘`);
      if (v.length > max) throw new Error(`${label}은(는) ${max}자 이내로 입력해 줘`);
      out[k] = v;
    }
  }
  return out;
}
