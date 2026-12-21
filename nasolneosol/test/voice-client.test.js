// 브라우저 쪽 음성: 마이크가 막혔다가 '다시 연결'로 풀리는 흐름 (브라우저 기능은 흉내)
import test from 'node:test';
import assert from 'node:assert/strict';
import { VoiceClient } from '../client/public/voice.js';

function fakeBrowser() {
  const b = { allow: false, asks: 0, perm: { state: 'denied', onchange: null } };
  const track = () => ({ stop() {}, enabled: true });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    mediaDevices: {
      enumerateDevices: async () => [],
      getUserMedia: async () => {
        b.asks++;
        if (!b.allow) throw Object.assign(new Error('x'), { name: 'NotAllowedError' });
        const t = track();
        return { getTracks: () => [t], getAudioTracks: () => [t] };
      },
    },
    permissions: { query: async () => b.perm },
  } });
  globalThis.RTCPeerConnection = class {
    connectionState = 'new';
    signalingState = 'stable';
    addTransceiver() { return { mid: '0', sender: { replaceTrack: async () => {} } }; }
    async createOffer() { return { sdp: 'o' }; }
    async setLocalDescription(d) { this.localDescription = d; }
    async setRemoteDescription() {}
    close() { this.connectionState = 'closed'; }
  };
  return b;
}
const flush = () => new Promise((r) => setTimeout(r, 20));
function client() {
  const sent = [];
  const v = new VoiceClient({ send: (m) => {
    sent.push(m.op);
    if (m.op === 'publish') queueMicrotask(() => v.onMessage({ op: 'answer', sdp: 'a' }));
  } });
  v.enabled = true;
  return { v, sent };
}
const PUB = { publish: true, subscribe: ['p2'] };

test('막힌 마이크: 저절로 다시 묻지 않고, 다시 연결을 누르면 허용된 뒤 바로 송출한다', async () => {
  const b = fakeBrowser();
  const { v, sent } = client();
  v.update(PUB);
  await flush();
  assert.equal(v.micDenied, true);
  v.update(PUB);
  await flush();
  assert.equal(b.asks, 1);
  assert.equal(await v.reconnect(), false); // 아직 차단
  assert.equal(v.micError, 'NotAllowedError');
  b.allow = true;
  assert.equal(await v.reconnect(), true);
  await flush();
  assert.equal(v.publishing, true);
  assert.deepEqual(sent, ['publish']); // 연결은 멀쩡했으니 reset 은 보내지 않는다
});

test('브라우저 설정에서 허용하면 버튼을 안 눌러도 다시 연결된다', async () => {
  const b = fakeBrowser();
  const { v } = client();
  await v.askPermission();
  await flush();
  assert.equal(v.micDenied, true);
  v.update(PUB);
  b.allow = true;
  b.perm.state = 'granted';
  b.perm.onchange();
  await flush();
  assert.equal(v.micDenied, false);
  assert.equal(v.publishing, true);
});

test('연결이 끊긴 경우: 다시 연결하면 서버에 reset 을 보낸 뒤 새로 송출한다', async () => {
  const b = fakeBrowser();
  b.allow = true;
  const { v, sent } = client();
  v.update(PUB);
  await flush();
  const old = v.pc;
  old.connectionState = 'failed';
  v.error = '음성 연결이 끊겼어';
  await v.reconnect();
  await flush();
  assert.notEqual(v.pc, old);
  assert.equal(v.error, null);
  assert.equal(v.publishing, true);
  assert.deepEqual(sent, ['publish', 'reset', 'publish']);
});
