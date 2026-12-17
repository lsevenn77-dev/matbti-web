import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import https from 'node:https';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateBirthDate } from './store.js';

const ttl = 10 * 60_000;
const policyVersion = 'adult-chat-v1';
const clean = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
const digest = value => createHash('sha256').update(value).digest('hex');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const id = () => randomBytes(24).toString('hex');
const displayError = (message, status) => Object.assign(new Error(message), { status });

function post(host, endpoint, body, headers) {
  return new Promise((resolve, reject) => {
    const req = https.request({ hostname: host, path: endpoint, method: 'POST',
      minVersion: 'TLSv1.2', rejectUnauthorized: true,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), ...headers },
    }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('provider status'));
      }
      let size = 0;
      const chunks = [];
      res.on('error', reject);
      res.on('data', buf => {
        size += buf.length;
        if (size > 65536) req.destroy(new Error('provider response too large'));
        else chunks.push(buf);
      });
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { reject(new Error('provider response format')); }
      });
    });
    const timeout = setTimeout(() => req.destroy(new Error('provider timeout')), 8000);
    req.on('close', () => clearTimeout(timeout));
    req.on('error', reject);
    req.end(body);
  });
}

export function loadKcpProvider(env) {
  const mode = env.KCP_CERT_MODE;
  if (!['test', 'live'].includes(mode)) return null;
  const certHost = mode === 'live' ? 'cert.kcp.co.kr' : 'testcert.kcp.co.kr';
  const { KCP_CERT_SITE_CD: site, KCP_CERT_ENC_KEY: key, KCP_CERT_SDK_MODULE: sdkPath } = env;
  if (!/^[A-Z0-9]{5}$/.test(site ?? '') || !clean(key, 1024) || !sdkPath || !path.isAbsolute(sdkPath)) return null;
  if (mode === 'live' && site === 'AO7F3') return null; // KCP guide's public example code must never run in live mode.
  const webId = env.KCP_CERT_WEB_SITE_ID;
  if (webId && !/^[A-Z0-9]{12}$/.test(webId)) return null;
  const sdk = async () => {
    const mod = await import(pathToFileURL(sdkPath).href);
    const provider = typeof mod.encryptJson === 'function' && typeof mod.decryptJson === 'function' ? mod : mod.default;
    if (typeof provider?.encryptJson !== 'function' || typeof provider?.decryptJson !== 'function') throw new Error('KCP SDK unavailable');
    return provider;
  };
  const resultOk = r => r && r.res_cd === '0000';
  return {
    mode,
    host: certHost,
    async register({ order, callback, state }) {
      const { encryptJson } = await sdk();
      const req = { site_cd: site, ordr_idxx: order, Ret_URL: callback, param_opt_1: state, ...(webId ? { web_siteid: webId } : {}) };
      const encrypted = await encryptJson(JSON.stringify(req), key, site);
      const encData = encrypted?.enc_data ?? encrypted?.encData;
      const rv = encrypted?.rv;
      if (!clean(encData, 16384) || !clean(rv, 256)) throw new Error('KCP SDK payload');
      const r = await post(certHost, '/api/reg/certDataReg.do', encData, { site_cd: site, rv });
      if (!resultOk(r)) throw new Error('KCP registration failed');
      return { regKey: r.reg_cert_key, url: r.call_url };
    },
    async lookup({ order, regKey }) {
      const r = await post(certHost, '/api/query/getCertData.do', JSON.stringify({ reg_cert_key: regKey, ordr_idxx: order }), { site_cd: site });
      if (!resultOk(r) || !clean(r.enc_cert_data, 32768) || !clean(r.rv, 256)) throw new Error('KCP lookup failed');
      const { decryptJson } = await sdk();
      const raw = await decryptJson(r.enc_cert_data, r.rv, key, site);
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    },
  };
}

export function createKcpAdultVerification({ env, store, minAge, provider, now = Date.now }) {
  const enforce = env.KCP_CHAT_REQUIRED === '1';
  const signupRequired = env.KCP_SIGNUP_REQUIRED === '1';
  const mode = env.KCP_CERT_MODE;
  const hmacKey = /^[0-9a-f]{64}$/i.test(env.KCP_CERT_DI_HMAC_KEY ?? '') ? Buffer.from(env.KCP_CERT_DI_HMAC_KEY, 'hex') : null;
  const testAccounts = new Set(String(env.KCP_CERT_TEST_USERS ?? '').split(',').map(s => s.trim()).filter(Boolean));
  let origin;
  try {
    const u = new URL(env.KCP_CERT_PUBLIC_ORIGIN);
    if (u.protocol === 'https:' && u.href === u.origin + '/' && !u.username && !u.password) origin = u.origin;
  } catch {}
  const ready = (enforce || signupRequired) && !!origin && !!hmacKey && provider && mode === provider.mode;
  const signupReady = !!(signupRequired && ready && (mode === 'live' || env.KCP_SIGNUP_FIXTURE === '1'));
  const pendingSignup = new Map();
  const attempts = new Map();
  const active = new Map();
  const hits = new Map();
  const allowed = u => !!u && !u.isBot && (mode === 'live' || (mode === 'test' && testAccounts.has(u.id)));
  const cannot = '지금은 휴대폰 본인확인을 시작할 수 없어. 잠시 후 다시 시도해 줘.';
  const status = u => ({
    available: !!ready && allowed(u) && !!u.profile?.birthDate,
    birthDateRequired: !u?.profile?.birthDate,
  });
  const verified = u => !!u && u.kcpAdult?.policy === policyVersion && u.kcpAdult.mode === mode &&
    (mode === 'live' || testAccounts.has(u.id));
  const purge = t => {
    for (const [k, v] of pendingSignup) if (v.until <= t) pendingSignup.delete(k);
    for (const [k, v] of attempts) if (v.expires <= t) attempts.delete(k);
    for (const [k, v] of active) if (!attempts.has(v)) active.delete(k);
    for (const [k, v] of hits) if (v.until <= t) hits.delete(k);
  };
  function invalidate(userId) {
    const state = active.get(userId);
    if (state) attempts.delete(state);
    active.delete(userId);
  }
  // gate: 로그인 뒤 성인 인증(서비스 이용 조건). 인증된 생년월일이 프로필과 다르면 인증된 값으로 고친다
  async function start(u, mobile, signup = false, gate = false) {
    if (!ready || (signup ? !signupReady : !(enforce || (gate && signupRequired)) || !allowed(u)) || !u.profile?.birthDate) throw displayError(cannot, 503);
    const t = now();
    purge(t);
    const rateKey = u.rateKey ?? u.id;
    const rate = hits.get(rateKey) ?? { count: 0, until: t + ttl };
    if (rate.count >= 5 || attempts.size >= 1000 || hits.size >= 3000) throw displayError('잠시 후 다시 시도해 줘.', 429);
    if (active.has(u.id) && attempts.get(active.get(u.id))?.phase !== 'ready') {
      throw displayError('본인확인을 처리하고 있어. 잠시만 기다려 줘.', 409);
    }
    rate.count++;
    hits.set(rateKey, rate);
    invalidate(u.id);
    const state = id();
    const a = { signup, userId: u.id, session: digest(u.token), birth: digest(u.profile.birthDate),
      order: 'NS' + id(), expires: t + ttl, mobile: mobile === true, gate: gate === true, phase: 'registering' };
    // 50 character provider maximum (NS + 48 hex characters).
    attempts.set(state, a);
    active.set(u.id, state);
    try {
      const got = await provider.register({ order: a.order, callback: origin + '/api/kcp/callback', state });
      const target = new URL(got.url);
      if (target.protocol !== 'https:' || target.hostname !== provider.host || target.port ||
          target.username || target.password || target.hash || !/^[A-Za-z0-9_-]{1,20}$/.test(got.regKey ?? '') ||
          attempts.get(state) !== a || a.expires <= now() || [...attempts.values()].some(x => x !== a && same(x.regKey, got.regKey))) {
        throw new Error('invalid registration');
      }
      a.regKey = got.regKey;
      a.phase = 'ready';
      return { action: got.url, regKey: a.regKey, page: a.mobile ? 'Y' : 'N' };
    } catch {
      if (attempts.get(state) === a) invalidate(u.id);
      throw displayError(cannot, 503);
    }
  }
  async function finish(form, usable) {
    if (!ready || !/^[A-Za-z0-9_-]{1,20}$/.test(form.reg_cert_key ?? '')) return { outcome: 'retry' };
    // The KCP reference lists param_opt_1 on mobile. The registered key is independently
    // bound to a single attempt, so desktop returns can also be matched without that field.
    const state = form.param_opt_1 || [...attempts.entries()].find(([, x]) => same(x.regKey, form.reg_cert_key))?.[0];
    if (!/^[a-f0-9]{48}$/.test(state ?? '')) return { outcome: 'retry' };
    const a = attempts.get(state);
    if (!a || a.phase !== 'ready' || a.expires <= now() || !same(a.regKey, form.reg_cert_key) ||
        (form.ordr_idxx != null && form.ordr_idxx !== a.order)) return { outcome: 'retry' };
    const response = outcome => ({ outcome, mobile: a.mobile, ...(a.signup ? { signup: true } : {}), ...(a.gate ? { gate: true } : {}) });
    if (form.res_cd !== '0000') { invalidate(a.userId); return response('retry'); }
    a.phase = 'checking'; // Reserve before any await, so a transaction is consumed at most once.
    try {
      const r = await provider.lookup({ order: a.order, regKey: a.regKey });
      const u = a.signup ? pendingSignup.get(a.userId) : store.get(a.userId);
      if (attempts.get(state) !== a || a.expires <= now() || (a.signup ? !u || u.until <= now() : !allowed(u) || !usable(u)) ||
          !same(a.session, digest(u.token)) || !u.profile?.birthDate ||
          !same(a.birth, digest(u.profile.birthDate)) || r?.res_cd !== '0000' ||
          (r.ordr_idxx != null && r.ordr_idxx !== a.order) || !/^\d{8}$/.test(r.birth_day ?? '') ||
          !clean(r.DI, 1024) || !clean(r.per_cert_no, 40)) return response('retry');
      const day = r.birth_day.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
      try { validateBirthDate(day, { minAge: Math.max(19, minAge), now: now() }); }
      catch { return response('age'); }
      const fixBirth = !same(digest(day), a.birth);
      if (fixBirth && !a.gate) return response('mismatch');
      const keyed = value => createHmac('sha256', hmacKey).update(value).digest('hex');
      const diHash = keyed('di:' + r.DI);
      const receipt = keyed('transaction:' + r.per_cert_no);
      for (const other of store.users.values()) {
        if (other.kcpAdult?.mode !== mode) continue;
        if (other.kcpAdult.receipt === receipt) return response('retry');
        if (other.id !== u.id && other.kcpAdult.diHash === diHash) return response('linked');
      }
      if (a.signup) {
        u.kcpAdult = { verifiedAt: now(), mode, policy: policyVersion, diHash, receipt };
        return response('ok');
      }
      const old = u.kcpAdult;
      const oldBirth = u.profile.birthDate;
      u.kcpAdult = { verifiedAt: now(), mode, policy: policyVersion, diHash, receipt };
      if (fixBirth) u.profile.birthDate = day;
      try { store.persist(); } catch (err) {
        if (old) u.kcpAdult = old;
        else delete u.kcpAdult;
        u.profile.birthDate = oldBirth;
        throw err;
      }
      return response('ok');
    } catch {
      return response('retry');
    } finally {
      if (attempts.get(state) === a) invalidate(a.userId);
    }
  }
  async function startSignup(ticket, identity, birthDate, mobile) {
    validateBirthDate(birthDate, { minAge: Math.max(19, minAge), now: now() });
    const key = 'signup:' + digest(ticket);
    purge(now());
    const previous = pendingSignup.get(key);
    if (previous && active.has(key) && attempts.get(active.get(key))?.phase !== 'ready') {
      throw displayError(cannot, 409);
    }
    if (!signupReady || (!previous && pendingSignup.size >= 1000)) throw displayError(cannot, 503);
    const u = { id: key, token: ticket, rateKey: 'signup-id:' + digest(identity), profile: { birthDate }, until: now() + ttl };
    pendingSignup.set(key, u);
    try { return await start(u, mobile, true); }
    catch (err) {
      if (pendingSignup.get(key) === u) pendingSignup.delete(key);
      throw err;
    }
  }
  function signupProof(ticket, birthDate) {
    if (!signupReady || !clean(ticket, 100)) return null;
    const u = pendingSignup.get('signup:' + digest(ticket));
    if (!u || u.until <= now() || !u.kcpAdult || u.profile.birthDate !== birthDate) return null;
    for (const other of store.users.values()) {
      if (other.kcpAdult?.mode === mode &&
          (other.kcpAdult.receipt === u.kcpAdult.receipt || other.kcpAdult.diHash === u.kcpAdult.diHash)) return null;
    }
    return { ...u.kcpAdult };
  }
  function discardSignup(ticket) {
    const key = 'signup:' + digest(ticket);
    invalidate(key);
    pendingSignup.delete(key);
  }
  return { enforce, verified, status, start, finish, invalidate, signupRequired, signupReady, startSignup, signupProof, discardSignup };
}
