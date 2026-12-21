// 실제 음성: Cloudflare Realtime SFU 연동
//
// 게임 서버(room.js)가 계산한 권한(voicePerms: 누가 송출하고 누구를 듣는지)대로만 SFU 에 송출·구독을 요청한다.
// - 참가자(사용자)마다 SFU 세션 1개 = 브라우저 RTCPeerConnection 1개
// - 송출: 브라우저가 마이크 트랙 offer 를 보내면, 서버가 권한을 확인한 뒤 tracks/new(local) 을 호출하고 answer 를 돌려준다
// - 구독: 서버가 권한 변화에 맞춰 tracks/new(remote) · tracks/close 를 호출하고, SFU 가 준 offer 를 브라우저로 보내
//         answer 를 받아 renegotiate 한다. 단계·그룹이 바뀌면 이전 구독을 볼륨 0 이 아니라 실제로 닫는다
// - App Secret 은 서버에만 둔다 (브라우저에는 SDP 만 오간다)
//
// 브라우저 ↔ 서버 메시지 (WebSocket, t: 'voice')
//   → publish {sdp, mid}   마이크 송출 시작 (offer)
//   → answer  {sdp}        서버가 보낸 offer 에 대한 answer
//   → unpublish            마이크를 껐다 (송출 트랙 닫기)
//   → reset                연결이 망가져 새로 시작 ('다시 연결' 버튼). 세션을 버리고 지금 권한대로 다시 구독
//   ← answer  {sdp}        publish 에 대한 answer
//   ← offer   {sdp}        구독 변경 offer (브라우저가 answer 로 응답)
//   ← map     {tracks: {mid: pid}}  지금 듣는 트랙 → 참가자
//   ← stop                 송출 권한이 없어졌다 (마이크 끄기)
//   ← error   {reason}

import fs from 'node:fs';

const API = 'https://rtc.live.cloudflare.com/v1/apps/';
const ANSWER_TIMEOUT_MS = 10000;

/** 환경변수(REALTIME_SFU_APP_ID / REALTIME_SFU_APP_SECRET) 또는 키 파일(APP_ID= / APP_SECRET= 두 줄)에서 읽는다 */
export function loadSfuConfig(env) {
  let appId = env.REALTIME_SFU_APP_ID;
  let secret = env.REALTIME_SFU_APP_SECRET;
  if ((!appId || !secret) && env.REALTIME_SFU_KEY_FILE) {
    try {
      const kv = Object.fromEntries(fs.readFileSync(env.REALTIME_SFU_KEY_FILE, 'utf8').split(/\r?\n/).filter((l) => !l.startsWith('#') && l.includes('=')).map((l) => {
        const i = l.indexOf('=');
        return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
      }));
      appId ||= kv.APP_ID;
      secret ||= kv.APP_SECRET;
    } catch { /* 파일 없음 */ }
  }
  return appId && secret ? { appId, secret } : null;
}

export class RealtimeVoice {
  /**
   * @param {object} o
   * @param {string} o.appId
   * @param {string} o.secret
   * @param {(userId: string, msg: object) => void} o.send  브라우저로 보내기
   * @param {typeof fetch} [o.fetcher]
   */
  constructor({ appId, secret, send, fetcher = fetch, log = console }) {
    this.appId = appId;
    this.secret = secret;
    this.send = send;
    this.fetcher = fetcher;
    this.log = log;
    /** userId → 상태 */
    this.users = new Map();
    /** `${roomId}:${pid}` → userId (송출자 찾기) */
    this.byPid = new Map();
  }

  async api(path, method = 'POST', body) {
    const r = await this.fetcher(`${API}${encodeURIComponent(this.appId)}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.secret}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(path.endsWith('/tracks/new') ? 12000 : 8000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.errorCode) {
      const e = new Error(`SFU ${method} ${path.replace(/sessions\/[^/]+/, 'sessions/*')} 실패: ${r.status} ${j.errorCode ?? ''} ${j.errorDescription ?? ''}`);
      e.status = r.status;
      throw e;
    }
    return j;
  }

  /** 사용자 상태 (방이 바뀌었으면 예전 연결은 정리) */
  state(userId, perm) {
    let u = this.users.get(userId);
    if (u && perm && (u.roomId !== perm.roomId || u.pid !== perm.pid)) {
      this.drop(userId);
      u = null;
    }
    if (!u && perm) {
      u = { userId, roomId: perm.roomId, pid: perm.pid, session: null, pub: null, pubSeq: 0, subs: new Map(), queue: Promise.resolve(), perm, waiting: null, syncQueued: false, retries: 0, retryTimer: null };
      this.users.set(userId, u);
      this.byPid.set(`${perm.roomId}:${perm.pid}`, userId);
    }
    if (u && perm) u.perm = perm;
    return u;
  }

  /** 사용자별 작업을 차례대로 (SDP 교환이 겹치지 않게) */
  run(u, fn) {
    u.queue = u.queue.then(fn).catch((e) => {
      this.log.warn?.(`[voice] ${u.roomId}:${u.pid} ${e.message}`);
      if (this.users.get(u.userId) !== u) return; // 이미 버린 연결의 실패는 새 연결에 알리지 않는다
      this.send(u.userId, { t: 'voice', op: 'error', reason: 'sfu' });
    });
    return u.queue;
  }

  async ensureSession(u) {
    if (!u.session) u.session = (await this.api('/sessions/new')).sessionId;
    return u.session;
  }

  /** SFU 가 offer 를 주면 브라우저 answer 를 받아 renegotiate */
  async negotiate(u, res) {
    if (!res?.requiresImmediateRenegotiation || res.sessionDescription?.type !== 'offer') return;
    const answer = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('브라우저 answer 시간 초과')), ANSWER_TIMEOUT_MS);
      u.waiting = (sdp) => {
        clearTimeout(timer);
        resolve(sdp);
      };
    });
    this.send(u.userId, { t: 'voice', op: 'offer', sdp: res.sessionDescription.sdp });
    const sdp = await answer;
    u.waiting = null;
    await this.api(`/sessions/${u.session}/renegotiate`, 'PUT', { sessionDescription: { type: 'answer', sdp } });
  }

  async closeTracks(u, mids) {
    if (!u.session || !mids.length) return;
    const res = await this.api(`/sessions/${u.session}/tracks/close`, 'PUT', { tracks: mids.map((mid) => ({ mid })), force: true });
    await this.negotiate(u, res);
  }

  /** 브라우저에서 온 음성 메시지 */
  handle(userId, msg, perm) {
    if (msg.op === 'answer') {
      // 기다리던 answer (큐 밖에서 바로 전달해야 막히지 않는다)
      this.users.get(userId)?.waiting?.(String(msg.sdp ?? ''));
      return;
    }
    if (msg.op === 'reset') {
      const old = this.users.get(userId);
      const at = Date.now();
      if (old && at - (old.resetAt ?? 0) < 2000) return; // 연타 방지
      this.drop(userId);
      const fresh = this.state(userId, perm);
      if (!fresh) return;
      fresh.resetAt = at;
      this.sync(userId, perm);
      return;
    }
    const u = this.state(userId, perm);
    if (!u) return;
    if (msg.op === 'publish') {
      this.run(u, async () => {
        if (!u.perm?.publish) return this.send(userId, { t: 'voice', op: 'error', reason: 'not-allowed' });
        if (u.pub) await this.closeTracks(u, [u.pub.mid]);
        await this.ensureSession(u);
        // 송출할 때마다 새 트랙 이름 (같은 이름을 다시 쓰면 SFU 가 빈 트랙으로 본다)
        const name = `${u.pid}_${++u.pubSeq}`;
        const res = await this.api(`/sessions/${u.session}/tracks/new`, 'POST', {
          sessionDescription: { type: 'offer', sdp: String(msg.sdp ?? '') },
          tracks: [{ location: 'local', mid: String(msg.mid), trackName: name }],
        });
        if (res.tracks?.[0]?.errorCode) throw new Error(`송출 트랙 실패 ${res.tracks[0].errorCode}`);
        u.pub = { mid: String(msg.mid), name };
        this.send(userId, { t: 'voice', op: 'answer', sdp: res.sessionDescription.sdp });
        this.syncRoom(u.roomId); // 이 사람을 들어야 하는 사람들이 구독을 시작하게
      });
    } else if (msg.op === 'unpublish') {
      this.run(u, async () => {
        if (!u.pub) return;
        const mid = u.pub.mid;
        u.pub = null;
        await this.closeTracks(u, [mid]);
        this.syncRoom(u.roomId);
      });
    }
  }

  /** 권한이 바뀌었을 수 있을 때마다 (상태를 보낼 때) 부른다. 바뀐 게 없으면 SFU 호출 없음 */
  sync(userId, perm) {
    const u = this.state(userId, perm);
    if (!u || u.syncQueued) return;
    u.syncQueued = true;
    this.run(u, async () => {
      u.syncQueued = false;
      await this.reconcile(u);
    });
  }

  syncRoom(roomId) {
    for (const u of this.users.values()) if (u.roomId === roomId) this.sync(u.userId, u.perm);
  }

  publisher(roomId, pid) {
    const u = this.users.get(this.byPid.get(`${roomId}:${pid}`));
    return u?.pub && u.session ? u : null;
  }

  async reconcile(u) {
    const perm = u.perm ?? { publish: false, subscribe: [] };
    // 송출 권한이 없어졌으면 송출 트랙을 닫는다
    if (!perm.publish && u.pub) {
      const mid = u.pub.mid;
      u.pub = null;
      this.send(u.userId, { t: 'voice', op: 'stop' });
      await this.closeTracks(u, [mid]);
      this.syncRoom(u.roomId);
    }
    // 들어야 할 사람 = 권한이 있고 실제로 송출 중인 사람
    const want = new Map();
    for (const pid of perm.subscribe ?? []) {
      const p = this.publisher(u.roomId, pid);
      if (p) want.set(pid, p);
    }
    const remove = [...u.subs].filter(([pid, s]) => !want.has(pid) || want.get(pid).session !== s.session || want.get(pid).pub.name !== s.pubName);
    const add = [...want].filter(([pid]) => !u.subs.has(pid) || remove.some(([r]) => r === pid));
    if (!remove.length && !add.length) return;
    if (remove.length) {
      for (const [pid] of remove) u.subs.delete(pid);
      await this.closeTracks(u, remove.map(([, s]) => s.mid));
    }
    let failed = false;
    if (add.length) {
      await this.ensureSession(u);
      const res = await this.api(`/sessions/${u.session}/tracks/new`, 'POST', {
        tracks: add.map(([, p]) => ({ location: 'remote', sessionId: p.session, trackName: p.pub.name })),
      });
      (res.tracks ?? []).forEach((t, i) => {
        if (t.errorCode || !t.mid) {
          failed = true;
          return this.log.warn?.(`[voice] ${u.roomId}:${u.pid} ← ${add[i][0]} 구독 실패 ${t.errorCode} (재시도 ${u.retries + 1})`);
        }
        u.subs.set(add[i][0], { mid: t.mid, session: add[i][1].session, pubName: add[i][1].pub.name });
      });
      await this.negotiate(u, res);
    }
    // 송출자 연결이 아직 덜 됐으면(transport_unavailable · not_found_track 등) 잠시 뒤 다시 시도 (최대 약 1분)
    clearTimeout(u.retryTimer);
    if (failed && u.retries < 24) {
      u.retries++;
      u.retryTimer = setTimeout(() => this.users.get(u.userId) === u && this.sync(u.userId, u.perm), Math.min(3000, 700 + u.retries * 300));
    } else if (!failed) u.retries = 0;
    this.send(u.userId, { t: 'voice', op: 'map', tracks: Object.fromEntries([...u.subs].map(([pid, s]) => [s.mid, pid])) });
  }

  /** 연결이 끊겼거나 방을 떠났을 때: 세션의 트랙을 모두 닫는다 */
  drop(userId) {
    const u = this.users.get(userId);
    if (!u) return;
    this.users.delete(userId);
    clearTimeout(u.retryTimer);
    if (this.byPid.get(`${u.roomId}:${u.pid}`) === userId) this.byPid.delete(`${u.roomId}:${u.pid}`);
    if (u.waiting) u.waiting('');
    const mids = [...(u.pub ? [u.pub.mid] : []), ...[...u.subs.values()].map((s) => s.mid)];
    u.queue.then(async () => {
      if (u.session && mids.length) await this.api(`/sessions/${u.session}/tracks/close`, 'PUT', { tracks: mids.map((mid) => ({ mid })), force: true }).catch(() => {});
    });
    if (u.pub) this.syncRoom(u.roomId); // 이 사람을 듣던 사람들도 정리
  }

  dropRoom(roomId) {
    for (const u of [...this.users.values()]) if (u.roomId === roomId) this.drop(u.userId);
  }
}
