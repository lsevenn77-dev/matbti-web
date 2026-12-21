// 실제 음성: Cloudflare Realtime SFU 연동
//
// 게임 서버(room.js)가 계산한 권한(voicePerms: 누가 송출하고 누구를 듣는지)대로만 SFU 에 송출·구독을 요청한다.
// - 말하기와 듣기는 연결(SFU 세션 = 브라우저 RTCPeerConnection)을 따로 쓴다. 하나로 같이 쓰면
//   듣기가 먼저 연결된 뒤 말하기 offer 가 거절되거나, 트랙이 모두 닫힌 연결이 죽어 다음 데이트에서 안 들린다
//   · 말하기: 시작할 때마다 새 세션 (재협상 없음)
//   · 듣기: 듣는 사람이 있는 동안 한 세션, 아무도 안 듣게 되면 버리고 다음에 새로 (rx 번호로 구분)
// - 송출: 브라우저가 마이크 트랙 offer 를 보내면, 서버가 권한을 확인한 뒤 tracks/new(local) 을 호출하고 answer 를 돌려준다
// - 구독: 서버가 권한 변화에 맞춰 tracks/new(remote) · tracks/close 를 호출하고, SFU 가 준 offer 를 브라우저로 보내
//         answer 를 받아 renegotiate 한다. 단계·그룹이 바뀌면 이전 구독을 볼륨 0 이 아니라 실제로 닫는다
// - App Secret 은 서버에만 둔다 (브라우저에는 SDP 만 오간다)
//
// 브라우저 ↔ 서버 메시지 (WebSocket, t: 'voice')
//   → publish {sdp, mid, n} 마이크 송출 시작 (offer). n 은 몇 번째 송출인지
//   → answer  {sdp}        서버가 보낸 offer 에 대한 answer
//   → unpublish            마이크를 껐다 (송출 트랙 닫기)
//   → reset                연결을 새로 시작. 세션을 버리고 ready 를 보낸 뒤 지금 권한대로 다시 구독
//   ← answer  {sdp, n}     publish 에 대한 answer
//   ← offer   {sdp, rx}    구독 변경 offer (브라우저가 answer 로 응답). rx 가 바뀌면 새 듣기 연결
//   ← map     {tracks: {mid: pid}}  지금 듣는 트랙 → 참가자 (비었으면 듣기 연결을 닫는다)
//   ← stop    {n}          송출 권한이 없어졌다 (마이크 끄기)
//   ← ready                reset 처리됨 (이 뒤로 오는 것이 새 연결의 메시지)
//   ← elsewhere            같은 계정의 다른 화면이 음성을 가져갔다 (연결을 닫는다)
//   ← resume               음성을 쓰던 다른 화면이 나가서 이 화면이 이어받는다
//   ← error   {reason}     lost 면 연결을 새로 만든다
//
// 같은 계정이 폰과 PC 에 함께 열려 있어도 음성은 한 화면(sock)만 쓴다.
// 여러 화면에 offer 를 보내면 엉뚱한 화면이 먼저 답해서 연결이 깨진다.
// 처음엔 가장 나중에 연 화면, 그 뒤로는 말하기(publish)나 '다시 연결'을 한 화면이 가져간다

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
   * @param {(userId: string, msg: object, sock?: string) => void} o.send  브라우저로 보내기 (sock 화면에만)
   * @param {(userId: string) => string|undefined} [o.current]  지금 연결된 화면 중 가장 나중에 연 것
   * @param {typeof fetch} [o.fetcher]
   */
  constructor({ appId, secret, send, current = () => undefined, fetcher = fetch, log = console }) {
    this.appId = appId;
    this.secret = secret;
    this.send = send;
    this.current = current;
    this.fetcher = fetcher;
    this.log = log;
    /** userId → 상태 */
    this.users = new Map();
    /** `${roomId}:${pid}` → userId (송출자 찾기) */
    this.byPid = new Map();
    this.rxSeq = 0; // 듣기 세션 번호 (겹치지 않게 전체에서 하나씩)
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

  /** 음성을 쓰는 화면에만 보낸다 */
  emit(u, msg) {
    this.send(u.userId, { t: 'voice', ...msg }, u.sock);
  }

  /** 음성을 이 화면으로 옮긴다 (예전 연결은 버린다) */
  takeOver(userId, perm, sock) {
    const old = this.users.get(userId);
    if (old && old.sock !== sock) this.emit(old, { op: 'elsewhere' });
    this.drop(userId);
    return this.state(userId, perm, sock);
  }

  /** 화면 하나가 닫혔다: 음성을 쓰던 화면이면 정리하고, 남은 화면이 있으면 넘긴다 */
  leave(userId, sock) {
    const u = this.users.get(userId);
    if (!u || u.sock !== sock) return;
    this.drop(userId);
    const next = this.current(userId);
    if (next === undefined) return;
    const fresh = this.state(userId, u.perm, next);
    if (!fresh) return;
    this.emit(fresh, { op: 'resume' });
    this.sync(userId, u.perm);
  }

  /** 사용자 상태 (방이 바뀌었으면 예전 연결은 정리) */
  state(userId, perm, sock) {
    let u = this.users.get(userId);
    if (u && perm && (u.roomId !== perm.roomId || u.pid !== perm.pid)) {
      this.drop(userId);
      u = null;
    }
    if (!u && perm) {
      u = { userId, sock: sock ?? this.current(userId), pubReq: null, roomId: perm.roomId, pid: perm.pid, pub: null, pubSeq: 0, rxSession: null, rx: 0, subs: new Map(), queue: Promise.resolve(), perm, waiting: null, syncQueued: false, retries: 0, retryTimer: null };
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
      // 세션이 끊겼거나(410) 브라우저가 답하지 않았으면 이 세션은 더 못 쓴다 → 브라우저가 새로 연결하게
      this.emit(u, { op: 'error', reason: e.status === 410 || e.lost ? 'lost' : 'sfu' });
    });
    return u.queue;
  }

  /** SFU 가 offer 를 주면 브라우저 answer 를 받아 renegotiate */
  async negotiate(u, res) {
    if (!res?.requiresImmediateRenegotiation || res.sessionDescription?.type !== 'offer') return;
    const answer = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Object.assign(new Error('브라우저 answer 시간 초과'), { lost: true })), ANSWER_TIMEOUT_MS);
      u.waiting = (sdp) => {
        clearTimeout(timer);
        resolve(sdp);
      };
    });
    this.emit(u, { op: 'offer', sdp: res.sessionDescription.sdp, rx: u.rx });
    const sdp = await answer;
    u.waiting = null;
    await this.api(`/sessions/${u.rxSession}/renegotiate`, 'PUT', { sessionDescription: { type: 'answer', sdp } });
  }

  /** 다 쓴 세션의 트랙을 닫는다 (브라우저 쪽 연결은 이미 닫혔거나 닫히는 중이라 재협상하지 않고, 실패해도 그만) */
  discard(session, mids) {
    if (!session || !mids.length) return Promise.resolve();
    return this.api(`/sessions/${session}/tracks/close`, 'PUT', { tracks: mids.map((mid) => ({ mid })), force: true }).catch(() => {});
  }

  /** 송출을 끝낸다 */
  endPub(u) {
    const p = u.pub;
    u.pub = null;
    if (p) this.discard(p.session, [p.mid]);
    return p;
  }

  /** 브라우저에서 온 음성 메시지 */
  handle(userId, msg, perm, sock) {
    const mine = this.users.get(userId);
    if (msg.op === 'answer') {
      // 기다리던 answer (큐 밖에서 바로 전달해야 막히지 않는다)
      if (mine?.sock === sock) mine.waiting?.(String(msg.sdp ?? ''));
      return;
    }
    if (msg.op === 'reset') {
      const at = Date.now();
      const left = mine ? 2000 - (at - (mine.resetAt ?? 0)) : 0;
      if (left > 0) {
        // 연타 방지: 바로 또 오면 조금 뒤에 한 번만
        mine.resetTimer ??= setTimeout(() => this.users.get(userId) === mine && this.handle(userId, msg, mine.perm, sock), left);
        mine.resetTimer.unref?.();
        return;
      }
      if (perm) this.log.warn?.(`[voice] ${perm.roomId}:${perm.pid} 다시 연결 (${String(msg.why ?? '').replace(/[^\w가-힣 .:_-]/g, '').slice(0, 60)})`);
      const fresh = this.takeOver(userId, perm, sock);
      this.send(userId, { t: 'voice', op: 'ready' }, sock);
      if (!fresh) return;
      fresh.resetAt = at;
      this.sync(userId, perm);
      return;
    }
    let u = this.state(userId, perm);
    if (!u) return;
    if (u.sock !== sock) {
      if (msg.op !== 'publish') return;
      if (!u.perm?.publish) return this.send(userId, { t: 'voice', op: 'error', reason: 'not-allowed' }, sock);
      u = this.takeOver(userId, perm, sock);
    }
    if (msg.op === 'publish') {
      const req = (u.pubReq = {});
      this.run(u, async () => {
        if (u.pubReq !== req) return; // 그 사이 그만두었거나 새로 보냄
        if (!u.perm?.publish) return this.emit(u, { op: 'error', reason: 'not-allowed' });
        this.endPub(u);
        const session = (await this.api('/sessions/new')).sessionId;
        const name = `${u.pid}_${++u.pubSeq}`;
        const res = await this.api(`/sessions/${session}/tracks/new`, 'POST', {
          sessionDescription: { type: 'offer', sdp: String(msg.sdp ?? '') },
          tracks: [{ location: 'local', mid: String(msg.mid), trackName: name }],
        });
        if (res.tracks?.[0]?.errorCode) throw new Error(`송출 트랙 실패 ${res.tracks[0].errorCode}`);
        if (u.pubReq !== req || this.users.get(userId) !== u) return void this.discard(session, [String(msg.mid)]);
        u.pub = { session, mid: String(msg.mid), name, n: msg.n };
        this.emit(u, { op: 'answer', sdp: res.sessionDescription.sdp, n: msg.n });
        this.syncRoom(u.roomId); // 이 사람을 들어야 하는 사람들이 구독을 시작하게
      });
    } else if (msg.op === 'unpublish') {
      u.pubReq = null;
      if (this.endPub(u)) this.syncRoom(u.roomId);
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
    return u?.pub ? u : null;
  }

  async reconcile(u) {
    const perm = u.perm ?? { publish: false, subscribe: [] };
    // 송출 권한이 없어졌으면 송출 트랙을 닫는다
    if (!perm.publish && u.pub) {
      this.emit(u, { op: 'stop', n: this.endPub(u).n });
      this.syncRoom(u.roomId);
    }
    // 들어야 할 사람 = 권한이 있고 실제로 송출 중인 사람
    const want = new Map();
    for (const pid of perm.subscribe ?? []) {
      const p = this.publisher(u.roomId, pid);
      if (p) want.set(pid, p);
    }
    const remove = [...u.subs].filter(([pid, s]) => !want.has(pid) || want.get(pid).pub.session !== s.session);
    let add = [...want].filter(([pid]) => !u.subs.has(pid) || remove.some(([r]) => r === pid));
    if (!remove.length && !add.length) return;
    if (remove.length) {
      for (const [pid] of remove) u.subs.delete(pid);
      const mids = remove.map(([, s]) => s.mid);
      if (!u.subs.size) {
        // 듣던 사람이 모두 빠졌다: 트랙이 하나도 없는 연결은 되살릴 수 없으므로 버리고 다음엔 새로 만든다
        this.discard(u.rxSession, mids);
        u.rxSession = null;
      } else {
        await this.negotiate(u, await this.api(`/sessions/${u.rxSession}/tracks/close`, 'PUT', { tracks: mids.map((mid) => ({ mid })), force: true }));
      }
    }
    let failed = false;
    add = add.filter(([, p]) => p.pub); // 앞 단계를 기다리는 사이 송출을 그만둔 사람은 뺀다
    if (add.length) {
      const from = add.map(([, p]) => p.pub);
      if (!u.rxSession) {
        u.rxSession = (await this.api('/sessions/new')).sessionId;
        u.rx = ++this.rxSeq;
      }
      const res = await this.api(`/sessions/${u.rxSession}/tracks/new`, 'POST', {
        tracks: from.map((p) => ({ location: 'remote', sessionId: p.session, trackName: p.name })),
      });
      (res.tracks ?? []).forEach((t, i) => {
        if (t.errorCode || !t.mid) {
          failed = true;
          return this.log.warn?.(`[voice] ${u.roomId}:${u.pid} ← ${add[i][0]} 구독 실패 ${t.errorCode} (재시도 ${u.retries + 1})`);
        }
        u.subs.set(add[i][0], { mid: t.mid, session: from[i].session });
      });
      await this.negotiate(u, res);
      if (!u.subs.size) u.rxSession = null; // 하나도 못 들었으면 다음 시도는 새 세션으로
    }
    // 송출자 연결이 아직 덜 됐으면(transport_unavailable · not_found_track 등) 잠시 뒤 다시 시도 (최대 약 1분)
    clearTimeout(u.retryTimer);
    if (failed && u.retries < 24) {
      u.retries++;
      u.retryTimer = setTimeout(() => this.users.get(u.userId) === u && this.sync(u.userId, u.perm), Math.min(3000, 700 + u.retries * 300));
    } else if (!failed) u.retries = 0;
    this.emit(u, { op: 'map', rx: u.rx, tracks: Object.fromEntries([...u.subs].map(([pid, s]) => [s.mid, pid])) });
  }

  /** 연결이 끊겼거나 방을 떠났을 때: 세션의 트랙을 모두 닫는다 */
  drop(userId) {
    const u = this.users.get(userId);
    if (!u) return;
    this.users.delete(userId);
    clearTimeout(u.retryTimer);
    clearTimeout(u.resetTimer);
    if (this.byPid.get(`${u.roomId}:${u.pid}`) === userId) this.byPid.delete(`${u.roomId}:${u.pid}`);
    if (u.waiting) u.waiting('');
    const had = !!this.endPub(u);
    u.queue.then(() => this.discard(u.rxSession, [...u.subs.values()].map((x) => x.mid)));
    if (had) this.syncRoom(u.roomId); // 이 사람을 듣던 사람들도 정리
  }

  dropRoom(roomId) {
    for (const u of [...this.users.values()]) if (u.roomId === roomId) this.drop(u.userId);
  }
}
