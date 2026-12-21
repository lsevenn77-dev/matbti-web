// 실제 음성 (Cloudflare Realtime SFU) — 브라우저 쪽
// - 서버가 보낸 권한(view.voice)대로: 송출 권한이 생기면 마이크를 켜서 SFU 로 보내고, 없어지면 끈다
// - 듣기(구독)는 서버가 정한다: 서버가 보낸 offer 에 answer 로 응답하면 상대 목소리 트랙이 들어온다
// - 연결(RTCPeerConnection)은 하나. 모든 SDP 교환은 차례대로 처리한다 (겹치면 연결이 깨진다)
// 서버 쪽은 server/realtime-voice.js

const ICE = [{ urls: 'stun:stun.cloudflare.com:3478' }];
const LEVEL_ON = 0.035; // 말하는 중으로 볼 음량 (0~1)
const VOICE_BITRATE = 64000; // Opus 64kbps 모노 (브라우저 기본 약 32kbps 보다 또렷하게)
const MIC = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, sampleRate: 48000 };

/** SDP 의 Opus 설정을 고음질 음성용으로: 비트레이트↑, 손실 보정(FEC) 켜기, 무음 압축(DTX) 끄기 */
export function tuneOpus(sdp) {
  const m = /a=rtpmap:(\d+) opus\/48000(?:\/2)?/i.exec(sdp);
  if (!m) return sdp;
  const pt = m[1];
  const want = { maxaveragebitrate: String(VOICE_BITRATE), maxplaybackrate: '48000', useinbandfec: '1', usedtx: '0', stereo: '0', 'sprop-stereo': '0' };
  const re = new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`);
  const line = (params) => `a=fmtp:${pt} ${Object.entries(params).map(([k, v]) => `${k}=${v}`).join(';')}`;
  if (re.test(sdp)) {
    return sdp.replace(re, (_, p) => {
      const kv = Object.fromEntries(p.split(';').map((s) => s.trim()).filter(Boolean).map((s) => [s.slice(0, s.indexOf('=')), s.slice(s.indexOf('=') + 1)]));
      return line({ ...kv, ...want });
    });
  }
  return sdp.replace(m[0], `${m[0]}\r\n${line(want)}`);
}

export class VoiceClient {
  /**
   * @param {object} o
   * @param {(msg: object) => void} o.send  서버로 (t: 'voice' 는 여기서 붙인다)
   * @param {() => void} [o.onChange]       상태가 바뀌면 (배지 다시 그리기)
   */
  constructor({ send, onChange = () => {} }) {
    this.sendRaw = send;
    this.onChange = onChange;
    this.enabled = false;
    this.pc = null;
    this.mic = null; // MediaStreamTrack
    this.tx = null; // 송출 transceiver
    this.publishing = false;
    this.starting = false;
    this.muted = false;
    this.micDenied = false;
    this.micError = null; // 마이크를 못 켠 까닭 (NotAllowedError · NotFoundError · NotReadableError …)
    this.retrying = false;
    this.error = null;
    this.queue = Promise.resolve();
    this.pendingAnswer = null;
    this.midToPid = {};
    this.remote = new Map(); // mid → { el, analyser, data }
    this.myAnalyser = null;
    this.ctx = null;
    this.needGesture = false;
  }

  send(o) {
    this.sendRaw({ t: 'voice', ...o });
  }

  run(fn) {
    this.queue = this.queue.then(fn).catch((e) => {
      console.warn('[voice]', e);
      this.error = String(e?.message ?? e);
      this.onChange();
    });
    return this.queue;
  }

  /** 서버 상태가 올 때마다: 송출 권한에 맞춰 마이크를 켜고 끈다 */
  update(voice) {
    this.perm = voice;
    if (!this.enabled) return;
    const canPublish = !!voice?.publish;
    if (canPublish && !this.publishing && !this.starting && !this.micDenied) {
      this.starting = true;
      this.run(() => this.startPublish()).finally(() => (this.starting = false));
    } else if (!canPublish && (this.publishing || this.mic)) {
      this.run(() => this.stopPublish(false));
    }
  }

  /** 마이크 권한: 'granted' | 'denied' | 'prompt' | 'unknown' (권한 조회를 못 하는 브라우저) */
  async permissionState() {
    try {
      return (await navigator.mediaDevices.enumerateDevices()).some((d) => d.kind === 'audioinput' && d.label)
        ? 'granted'
        : (await navigator.permissions.query({ name: 'microphone' })).state;
    } catch {
      return 'unknown';
    }
  }

  /** 대기실 마이크 테스트: 마이크를 켜고 소리 크기를 onLevel(0~1) 로 알려 준다. 끄는 함수를 돌려준다 */
  async startTest(onLevel) {
    let s;
    try {
      s = await navigator.mediaDevices.getUserMedia({ audio: MIC });
    } catch (e) {
      this.micDenied = true;
      throw e;
    }
    this.asked = true;
    this.micDenied = false;
    const an = this.analyser(s);
    let raf = 0;
    const tick = () => {
      onLevel(Math.min(1, this.level(an) * 6));
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(raf);
      for (const t of s.getTracks()) t.stop();
      onLevel(0);
    };
  }

  /**
   * 게임 시작 때 한 번: 마이크 허용 창만 미리 띄우고 바로 끈다.
   * 실제로 마이크가 켜지는 건 송출 권한이 있을 때(자기소개 내 차례·데이트)뿐이다
   */
  askPermission() {
    if (!this.enabled || this.asked) return;
    this.asked = true;
    this.watchPermission();
    return this.run(async () => {
      if ((await this.permissionState()) === 'granted') return; // 대기실에서 이미 허용함
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        for (const t of s.getTracks()) t.stop();
        this.micDenied = false;
      } catch (e) {
        this.micDenied = true;
        this.micError = e?.name ?? null;
      }
      this.onChange();
    });
  }

  /** 막혀 있던 마이크를 브라우저 설정에서 허용하면 버튼을 안 눌러도 바로 다시 연결한다 */
  async watchPermission() {
    if (this.watching) return;
    this.watching = true;
    try {
      const p = await navigator.permissions.query({ name: 'microphone' });
      p.onchange = () => {
        if (p.state === 'granted' && this.enabled && this.micDenied) this.reconnect();
      };
    } catch { /* 권한 조회를 못 하는 브라우저 */ }
  }

  /**
   * '다시 연결' 버튼: 마이크를 다시 요청하고(차단이 아니면 허용 창이 다시 뜬다), 음성 연결이 망가졌으면 새로 만든다.
   * @returns {Promise<boolean>} 마이크를 쓸 수 있게 됐으면 true
   */
  async reconnect() {
    if (this.retrying) return false;
    this.retrying = true;
    this.onChange();
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const t of s.getTracks()) t.stop();
      this.micDenied = false;
      this.micError = null;
      this.asked = true;
    } catch (e) {
      this.micDenied = true;
      this.micError = e?.name ?? null;
    }
    if (this.enabled && (this.error || ['failed', 'closed'].includes(this.pc?.connectionState))) {
      const q = this.queue;
      this.closePc();
      await Promise.race([q, new Promise((r) => setTimeout(r, 1000))]); // 하던 작업이 실패로 끝나길 기다린다
      this.queue = Promise.resolve();
      this.starting = false;
      this.error = null;
      this.send({ op: 'reset' });
    }
    this.retrying = false;
    this.onChange();
    this.update(this.perm);
    return !this.micDenied;
  }

  ensurePc() {
    if (this.pc) return this.pc;
    const pc = new RTCPeerConnection({ iceServers: ICE, bundlePolicy: 'max-bundle' });
    pc.ontrack = (e) => this.attach(e.transceiver.mid, e.track);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        this.error = '음성 연결이 끊겼어';
        this.onChange();
      }
    };
    this.pc = pc;
    return pc;
  }

  audioCtx() {
    try {
      this.ctx ??= new AudioContext();
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch { /* 없음 */ }
    return this.ctx;
  }

  analyser(stream) {
    const ctx = this.audioCtx();
    if (!ctx) return null;
    const a = ctx.createAnalyser();
    a.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(a);
    return { a, data: new Uint8Array(a.fftSize) };
  }

  async startPublish() {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: MIC });
    } catch (e) {
      this.micDenied = true; // 저절로 다시 묻지 않는다 (배지 옆 '다시 연결' 버튼)
      this.micError = e?.name ?? null;
      this.onChange();
      return;
    }
    this.mic = stream.getAudioTracks()[0];
    this.mic.enabled = !this.muted;
    this.myAnalyser = this.analyser(stream);
    const pc = this.ensurePc();
    // 송출할 때마다 새 송출 칸 (예전 칸을 다시 쓰면 SFU 가 빈 트랙으로 본다)
    this.retireTx();
    this.tx = pc.addTransceiver(this.mic, { direction: 'sendonly', sendEncodings: [{ maxBitrate: VOICE_BITRATE, priority: 'high', networkPriority: 'high' }] });
    const offer = await pc.createOffer();
    await pc.setLocalDescription({ type: 'offer', sdp: tuneOpus(offer.sdp) });
    const answer = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('음성 서버 응답 없음')), 12000);
      this.pendingAnswer = {
        resolve: (sdp) => { clearTimeout(timer); resolve(sdp); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      };
    });
    this.send({ op: 'publish', sdp: pc.localDescription.sdp, mid: this.tx.mid });
    let sdp;
    try {
      sdp = await answer;
    } catch (e) {
      // 서버가 거절했거나 응답이 없으면 보낸 offer 를 되돌리고 마이크를 끈다 (다음 상태 때 다시 시도)
      this.pendingAnswer = null;
      if (pc.signalingState === 'have-local-offer') await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
      this.retireTx();
      this.mic?.stop();
      this.mic = null;
      throw e;
    }
    this.pendingAnswer = null;
    // 상대(SFU) answer 의 Opus 설정이 내 인코더 비트레이트를 정한다
    await pc.setRemoteDescription({ type: 'answer', sdp: tuneOpus(sdp) });
    this.publishing = true;
    this.error = null;
    this.onChange();
  }

  async stopPublish(tellServer = true) {
    if (this.mic) {
      this.mic.stop();
      this.mic = null;
    }
    this.myAnalyser = null;
    this.retireTx();
    if (this.publishing && tellServer) this.send({ op: 'unpublish' });
    this.publishing = false;
    this.onChange();
  }

  /** 다 쓴 송출 칸: 트랙을 빼고 비활성으로 (다음 협상 때 SFU 에도 반영) */
  retireTx() {
    const tx = this.tx;
    this.tx = null;
    if (!tx) return;
    tx.sender.replaceTrack(null).catch(() => {});
    try {
      if (!tx.stopped && tx.currentDirection !== 'stopped') tx.direction = 'inactive';
    } catch { /* 이미 닫힘 */ }
  }

  /** 서버에서 온 음성 메시지 */
  onMessage(m) {
    if (m.op === 'answer') {
      this.pendingAnswer?.resolve(m.sdp);
      this.pendingAnswer = null;
    } else if (m.op === 'offer') {
      this.run(async () => {
        const pc = this.ensurePc();
        await pc.setRemoteDescription({ type: 'offer', sdp: tuneOpus(m.sdp) });
        const ans = await pc.createAnswer();
        await pc.setLocalDescription({ type: 'answer', sdp: tuneOpus(ans.sdp) });
        this.send({ op: 'answer', sdp: pc.localDescription.sdp });
      });
    } else if (m.op === 'map') {
      this.midToPid = m.tracks ?? {};
      for (const mid of [...this.remote.keys()]) if (!(mid in this.midToPid)) this.detach(mid);
      this.onChange();
    } else if (m.op === 'stop') {
      this.run(() => this.stopPublish(false));
    } else if (m.op === 'error') {
      this.pendingAnswer?.reject(new Error(m.reason === 'not-allowed' ? '송출 권한 없음' : '음성 서버 연결 문제'));
      this.pendingAnswer = null;
      this.error = m.reason === 'not-allowed' ? null : '음성 서버 연결 문제';
      this.onChange();
    }
  }

  attach(mid, track) {
    this.detach(mid);
    const stream = new MediaStream([track]);
    const el = new Audio();
    el.autoplay = true;
    el.srcObject = stream;
    el.play().catch(() => (this.needGesture = true));
    this.remote.set(mid, { el, ...(this.analyser(stream) ?? {}) });
    track.onended = () => this.detach(mid);
  }

  detach(mid) {
    const r = this.remote.get(mid);
    if (!r) return;
    r.el.srcObject = null;
    this.remote.delete(mid);
  }

  /** 브라우저 정책상 소리가 막혔으면 화면을 누를 때 다시 재생 */
  unlock() {
    this.audioCtx();
    if (!this.needGesture) return;
    this.needGesture = false;
    for (const r of this.remote.values()) r.el.play().catch(() => (this.needGesture = true));
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.mic) this.mic.enabled = !muted;
    this.onChange();
  }

  level(an) {
    if (!an?.a) return 0;
    an.a.getByteTimeDomainData(an.data);
    let sum = 0;
    for (const v of an.data) sum += ((v - 128) / 128) ** 2;
    return Math.sqrt(sum / an.data.length);
  }

  /** 지금 실제로 말하고 있는 참가자 id (나 포함) */
  speakers(myId) {
    const s = new Set();
    if (this.publishing && !this.muted && this.level(this.myAnalyser) > LEVEL_ON) s.add(myId);
    for (const [mid, r] of this.remote) if (this.level(r) > LEVEL_ON && this.midToPid[mid]) s.add(this.midToPid[mid]);
    return s;
  }

  /** 연결(PeerConnection)과 마이크를 모두 닫는다 */
  closePc() {
    this.pendingAnswer?.reject(new Error('연결 종료'));
    this.pendingAnswer = null;
    this.mic?.stop();
    this.mic = null;
    this.myAnalyser = null;
    for (const mid of [...this.remote.keys()]) this.detach(mid);
    this.pc?.close();
    this.pc = null;
    this.tx = null;
    this.publishing = false;
    this.midToPid = {};
  }

  /** 게임 화면을 떠날 때 */
  reset() {
    this.closePc();
    this.starting = false;
    this.error = null;
    this.micDenied = false;
    this.micError = null;
    this.asked = false;
    this.perm = null;
    this.queue = Promise.resolve();
  }
}
