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
    async createAnswer() { return { sdp: 'n' }; }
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
    if (m.op === 'publish' && !v.hold) queueMicrotask(() => v.onMessage({ op: 'answer', sdp: 'a', n: m.n }));
    if (m.op === 'reset') queueMicrotask(() => v.onMessage({ op: 'ready' }));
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
  const old = v.tx;
  old.connectionState = 'failed';
  v.error = '음성 연결이 끊겼어';
  await v.reconnect();
  await flush();
  assert.notEqual(v.tx, old);
  assert.equal(v.error, null);
  assert.equal(v.publishing, true);
  assert.deepEqual(sent, ['publish', 'reset', 'publish']);
});

test('연결이 끊기면 버튼 없이 저절로 다시 만들고, 계속 실패하면 1분에 3번에서 멈춰 버튼을 보여 준다', async () => {
  const b = fakeBrowser();
  b.allow = true;
  const { v, sent } = client();
  v.update(PUB);
  await flush();
  for (let i = 0; i < 4; i++) {
    v.tx.connectionState = 'failed';
    v.tx.onconnectionstatechange();
    await flush();
  }
  assert.equal(sent.filter((x) => x === 'reset').length, 3);
  assert.equal(v.error, '음성 연결이 끊겼어');
  await v.reconnect();
  await flush();
  assert.equal(v.error, null);
  assert.equal(v.publishing, true);
});

test('같은 계정의 다른 화면이 음성을 가져가면 멈추고, 여기서 연결을 누르면 다시 가져온다', async () => {
  const b = fakeBrowser();
  b.allow = true;
  const { v, sent } = client();
  v.update(PUB);
  await flush();
  v.onMessage({ op: 'elsewhere' });
  assert.equal(v.tx, null);
  v.update(PUB);
  v.onMessage({ op: 'offer', sdp: 'x' });
  await flush();
  assert.deepEqual(sent, ['publish']); // 뺏긴 뒤에는 저절로 보내지 않는다
  b.allow = false;
  await v.reconnect();
  await flush();
  assert.deepEqual(sent, ['publish']); // 마이크가 안 되는 화면은 가져오지 않는다
  b.allow = true;
  await v.reconnect();
  await flush();
  assert.deepEqual(sent, ['publish', 'reset', 'publish']);
  assert.equal(v.elsewhere, false);
  assert.equal(v.publishing, true);
});

test('말하기와 듣기는 연결이 따로라, 송출 응답을 기다리는 중에 듣기 offer 가 와도 서로 막지 않는다', async () => {
  const b = fakeBrowser();
  b.allow = true;
  const { v, sent } = client();
  v.hold = true;
  v.update(PUB);
  await flush();
  v.onMessage({ op: 'offer', sdp: 'x', rx: 1 });
  await flush();
  assert.deepEqual(sent, ['publish', 'answer']);
  v.onMessage({ op: 'answer', sdp: 'late', n: 99 }); // 다른 송출의 답은 거른다
  await flush();
  assert.equal(v.publishing, false);
  v.onMessage({ op: 'answer', sdp: 'a', n: v.pubN });
  await flush();
  assert.equal(v.publishing, true);
  assert.notEqual(v.tx, v.rx);
});

test('송출을 끝냈다 다시 하면 새 연결을 쓰고, 들을 사람이 없어지면 듣기 연결도 닫는다', async () => {
  const b = fakeBrowser();
  b.allow = true;
  const { v } = client();
  v.update(PUB);
  v.onMessage({ op: 'offer', sdp: 'x', rx: 1 });
  v.onMessage({ op: 'map', tracks: { r0: 'p2' } });
  await flush();
  const { tx, rx } = v;
  v.update({ publish: false, subscribe: [] });
  v.onMessage({ op: 'map', tracks: {} });
  await flush();
  assert.equal(tx.connectionState, 'closed');
  assert.equal(rx.connectionState, 'closed');
  v.update(PUB);
  v.onMessage({ op: 'offer', sdp: 'y', rx: 2 });
  await flush();
  v.onMessage({ op: 'stop', n: 1 }); // 늦게 온 예전 stop 은 거른다
  await flush();
  assert.equal(v.publishing, true);
  assert.notEqual(v.tx, tx);
  assert.notEqual(v.rx, rx);
});

test('말하기가 실패하면 다음 상태를 기다리지 않고 저절로 다시 연결한다', async () => {
  const b = fakeBrowser();
  b.allow = true;
  const { v, sent } = client();
  v.hold = true;
  v.update(PUB);
  await flush();
  v.hold = false;
  v.onMessage({ op: 'error', reason: 'sfu' });
  await flush();
  await flush();
  assert.deepEqual(sent, ['publish', 'reset', 'publish']);
  assert.equal(v.publishing, true);
  assert.equal(v.error, null);
});
