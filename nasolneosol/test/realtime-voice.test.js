// 실제 음성(Cloudflare SFU) 연동: 권한대로만 송출·구독하고, 권한이 바뀌면 이전 구독을 실제로 닫는지
import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeVoice, loadSfuConfig } from '../server/realtime-voice.js';

/** 가짜 SFU: 호출 기록 + 그럴듯한 응답 */
function fakeSfu() {
  const calls = [];
  let n = 0;
  const fetcher = async (url, init) => {
    const path = url.replace(/^.*\/apps\/[^/]+/, '');
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ path, method: init.method, body, auth: init.headers.authorization });
    let res = {};
    if (path === '/sessions/new') res = { sessionId: `s${++n}` };
    else if (path.endsWith('/tracks/new') && body.tracks[0].location === 'local') res = { sessionDescription: { type: 'answer', sdp: 'ANS' }, tracks: body.tracks.map((t) => ({ mid: t.mid, trackName: t.trackName })) };
    else if (path.endsWith('/tracks/new')) res = { requiresImmediateRenegotiation: true, sessionDescription: { type: 'offer', sdp: 'OFFER' }, tracks: body.tracks.map((t, i) => ({ mid: `r${++n}${i}`, trackName: t.trackName })) };
    else if (path.endsWith('/tracks/close')) res = { tracks: body.tracks };
    return { ok: true, status: 200, json: async () => res };
  };
  return { calls, fetcher };
}

function setup() {
  const sfu = fakeSfu();
  const out = [];
  let rv;
  const send = (uid, msg) => {
    out.push({ uid, ...msg });
    // 브라우저 흉내: offer 가 오면 바로 answer
    if (msg.op === 'offer') queueMicrotask(() => rv.handle(uid, { op: 'answer', sdp: 'BROWSER-ANS' }));
  };
  rv = new RealtimeVoice({ appId: 'app', secret: 'sec', send, fetcher: sfu.fetcher, log: { warn() {} } });
  const idle = async () => {
    for (let i = 0; i < 20; i++) {
      await Promise.all([...rv.users.values()].map((u) => u.queue));
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  return { rv, out, calls: sfu.calls, idle };
}

const perm = (pid, publish, subscribe) => ({ roomId: 'R', pid, publish, subscribe });

test('키 파일 없으면 실제 음성은 꺼진다', () => {
  assert.equal(loadSfuConfig({}), null);
  assert.deepEqual(loadSfuConfig({ REALTIME_SFU_APP_ID: 'a', REALTIME_SFU_APP_SECRET: 'b' }), { appId: 'a', secret: 'b' });
});

test('권한 없으면 송출 거절', async () => {
  const { rv, out, calls, idle } = setup();
  rv.handle('u1', { op: 'publish', sdp: 'X', mid: '0' }, perm('p1', false, []));
  await idle();
  assert.equal(calls.length, 0);
  assert.equal(out.at(-1).reason, 'not-allowed');
});

test('송출 → 듣는 사람 구독 → 권한 바뀌면 구독을 닫는다', async () => {
  const { rv, out, calls, idle } = setup();
  // 데이트 그룹: p1 · p2 서로 듣기
  rv.sync('u2', perm('p2', true, ['p1']));
  rv.handle('u1', { op: 'publish', sdp: 'OFF1', mid: '0' }, perm('p1', true, ['p2']));
  await idle();
  assert.ok(calls.every((c) => c.auth === 'Bearer sec'));
  const local = calls.find((c) => c.path.endsWith('/tracks/new') && c.body.tracks[0].location === 'local');
  assert.equal(local.body.tracks[0].trackName, 'p1_1');
  assert.equal(out.find((m) => m.uid === 'u1' && m.op === 'answer').sdp, 'ANS');
  // u2 는 p1 을 구독하고 SFU offer 에 answer 해서 renegotiate
  const remote = calls.find((c) => c.path.endsWith('/tracks/new') && c.body.tracks[0].location === 'remote');
  assert.equal(remote.body.tracks[0].trackName, 'p1_1');
  assert.ok(calls.some((c) => c.path.endsWith('/renegotiate') && c.body.sessionDescription.sdp === 'BROWSER-ANS'));
  const map = out.filter((m) => m.uid === 'u2' && m.op === 'map').at(-1);
  assert.deepEqual(Object.values(map.tracks), ['p1']);

  // 다음 단계: p2 는 더 이상 p1 을 듣지 않고, p1 은 송출 권한이 없어진다
  const before = calls.length;
  rv.sync('u2', perm('p2', false, []));
  rv.sync('u1', perm('p1', false, []));
  await idle();
  const after = calls.slice(before);
  assert.ok(after.some((c) => c.path.endsWith('/tracks/close') && c.body.force));
  assert.ok(out.some((m) => m.uid === 'u1' && m.op === 'stop'));
  assert.deepEqual(out.filter((m) => m.uid === 'u2' && m.op === 'map').at(-1).tracks, {});
  assert.equal(rv.users.get('u1').pub, null);
});

test('바뀐 게 없으면 SFU 호출 없음, 나가면 트랙 정리', async () => {
  const { rv, calls, idle } = setup();
  rv.handle('u1', { op: 'publish', sdp: 'OFF1', mid: '0' }, perm('p1', true, []));
  await idle();
  const n = calls.length;
  for (let i = 0; i < 5; i++) rv.sync('u1', perm('p1', true, []));
  await idle();
  assert.equal(calls.length, n);
  rv.dropRoom('R');
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(calls.slice(n).some((c) => c.path.endsWith('/tracks/close')));
  assert.equal(rv.users.size, 0);
});

test('다시 송출하면 새 트랙 이름으로, 듣는 사람도 새 트랙을 구독 (자기소개 뒤 데이트 먹통 수정)', async () => {
  const { rv, calls, idle } = setup();
  rv.sync('u2', perm('p2', false, ['p1']));
  rv.handle('u1', { op: 'publish', sdp: 'OFF1', mid: '0' }, perm('p1', true, []));
  await idle();
  rv.sync('u1', perm('p1', false, [])); // 차례 끝
  await idle();
  rv.handle('u1', { op: 'publish', sdp: 'OFF2', mid: '1' }, perm('p1', true, ['p2'])); // 데이트
  await idle();
  const locals = calls.filter((c) => c.path.endsWith('/tracks/new') && c.body.tracks[0].location === 'local').map((c) => c.body.tracks[0].trackName);
  assert.deepEqual(locals, ['p1_1', 'p1_2']);
  const remotes = calls.filter((c) => c.path.endsWith('/tracks/new') && c.body.tracks[0].location === 'remote').map((c) => c.body.tracks[0].trackName);
  assert.deepEqual(remotes, ['p1_1', 'p1_2']);
});

test('구독이 실패하면(송출자 연결 전) 잠시 뒤 다시 시도', async () => {
  const { rv, calls, idle } = setup();
  const base = rv.fetcher;
  let fails = 1;
  rv.fetcher = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    if (url.endsWith('/tracks/new') && body.tracks[0].location === 'remote' && fails-- > 0) {
      calls.push({ path: 'fail' });
      return { ok: true, status: 200, json: async () => ({ tracks: [{ errorCode: 'not_found_track_error' }] }) };
    }
    return base(url, init);
  };
  rv.sync('u2', perm('p2', false, ['p1']));
  rv.handle('u1', { op: 'publish', sdp: 'OFF1', mid: '0' }, perm('p1', true, []));
  await idle();
  assert.ok(calls.some((c) => c.path === 'fail'));
  await new Promise((r) => setTimeout(r, 2500));
  await idle();
  assert.equal(rv.users.get('u2').subs.has('p1'), true);
  rv.dropRoom('R');
});

test('다시 연결(reset): 예전 세션을 버리고 새 세션으로 지금 들어야 할 사람을 다시 구독한다', async () => {
  const { rv, out, calls, idle } = setup();
  rv.handle('u1', { op: 'publish', sdp: 'X', mid: '0' }, perm('p1', true, ['p2']));
  rv.handle('u2', { op: 'publish', sdp: 'Y', mid: '0' }, perm('p2', true, ['p1']));
  await idle();
  const old = rv.users.get('u1').pub.session;
  rv.handle('u1', { op: 'reset' }, perm('p1', true, ['p2']));
  await idle();
  const now = rv.users.get('u1');
  assert.equal(now.pub, null); // 다시 송출은 브라우저가 보낸다
  assert.ok(now.rxSession);
  assert.ok(calls.some((c) => c.path === `/sessions/${old}/tracks/close`)); // 예전 트랙은 닫음
  assert.deepEqual([...now.subs.keys()], ['p2']); // 듣기 복구
  rv.handle('u1', { op: 'publish', sdp: 'Z', mid: '0' }, perm('p1', true, ['p2']));
  await idle();
  assert.equal(out.filter((o) => o.uid === 'u1' && o.op === 'answer').length, 2); // 송출도 다시 됨
  assert.equal([...rv.users.get('u2').subs.values()][0].session, now.pub.session); // 상대도 새 세션을 듣는다
  rv.handle('u1', { op: 'reset' }, perm('p1', true, ['p2'])); // 연타는 무시
  await idle();
  assert.equal(rv.users.get('u1'), now);
});

/** 한 계정에 여러 화면: 화면마다 자기에게 온 offer 에만 답한다 */
function multi() {
  const sfu = fakeSfu();
  const out = [];
  const open = { u1: ['pc', 'phone'], u2: ['x'] };
  let rv;
  const send = (uid, msg, sock) => {
    for (const s of open[uid]) if (sock === undefined || s === sock) {
      out.push({ uid, sock: s, ...msg });
      if (msg.op === 'offer') queueMicrotask(() => rv.handle(uid, { op: 'answer', sdp: `ANS-${s}` }, null, s));
    }
  };
  rv = new RealtimeVoice({ appId: 'app', secret: 'sec', send, current: (uid) => open[uid].at(-1), fetcher: sfu.fetcher, log: { warn() {} } });
  const idle = async () => {
    for (let i = 0; i < 20; i++) {
      await Promise.all([...rv.users.values()].map((u) => u.queue));
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  return { rv, out, open, calls: sfu.calls, idle };
}
const answers = (calls) => calls.filter((c) => c.path.endsWith('/renegotiate')).map((c) => c.body.sessionDescription.sdp);

test('같은 계정이 PC 와 폰에 열려 있어도 음성 offer 는 한 화면에만 가고, 다른 화면의 답은 무시한다', async () => {
  const { rv, out, calls, idle } = multi();
  rv.handle('u2', { op: 'publish', sdp: 'Y', mid: '0' }, perm('p2', true, ['p1']), 'x');
  rv.sync('u1', perm('p1', true, ['p2']));
  rv.handle('u1', { op: 'answer', sdp: 'ANS-pc' }, null, 'pc');
  rv.handle('u1', { op: 'publish', sdp: 'X', mid: '0' }, perm('p1', true, ['p2']), 'phone');
  await idle();
  assert.ok(!out.some((m) => m.sock === 'pc'));
  assert.ok(!answers(calls).includes('ANS-pc'));
  assert.deepEqual([...rv.users.get('u1').subs.keys()], ['p2']);
  assert.deepEqual([...rv.users.get('u2').subs.keys()], ['p1']);
});

test('다른 화면에서 말하기 시작하면 그 화면이 음성을 가져가고, 닫으면 남은 화면이 이어받는다', async () => {
  const { rv, out, open, idle } = multi();
  rv.handle('u2', { op: 'publish', sdp: 'Y', mid: '0' }, perm('p2', true, ['p1']), 'x');
  rv.handle('u1', { op: 'publish', sdp: 'X', mid: '0' }, perm('p1', true, ['p2']), 'phone');
  await idle();
  const first = rv.users.get('u1').pub.session;
  rv.handle('u1', { op: 'publish', sdp: 'X2', mid: '0' }, perm('p1', true, ['p2']), 'pc');
  await idle();
  assert.ok(out.some((m) => m.sock === 'phone' && m.op === 'elsewhere'));
  const u = rv.users.get('u1');
  assert.equal(u.sock, 'pc');
  assert.notEqual(u.pub.session, first);
  assert.equal([...rv.users.get('u2').subs.values()][0].session, u.pub.session);
  open.u1 = ['phone'];
  rv.leave('u1', 'pc');
  await idle();
  assert.equal(rv.users.get('u1').sock, 'phone');
  assert.ok(out.some((m) => m.sock === 'phone' && m.op === 'resume'));
  assert.deepEqual([...rv.users.get('u1').subs.keys()], ['p2']);
});

test('세션이 끊기면(410) 새로 연결하라고 알린다', async () => {
  const { rv, out, idle } = setup();
  rv.fetcher = async () => ({ ok: false, status: 410, json: async () => ({ errorCode: 'session_error' }) });
  rv.handle('u1', { op: 'publish', sdp: 'X', mid: '0' }, perm('p1', true, []));
  await idle();
  assert.equal(out.at(-1).reason, 'lost');
});

test('말하기와 듣기는 다른 세션을 쓰고, 다음 데이트에서는 둘 다 새 세션으로 시작한다', async () => {
  const { rv, out, idle } = setup();
  const date = async (n) => {
    rv.sync('u1', perm('p1', true, ['p2']));
    rv.sync('u2', perm('p2', true, ['p1']));
    rv.handle('u1', { op: 'publish', sdp: 'X', mid: '0', n }, perm('p1', true, ['p2']));
    rv.handle('u2', { op: 'publish', sdp: 'Y', mid: '0', n }, perm('p2', true, ['p1']));
    await idle();
    return ['u1', 'u2'].flatMap((id) => [rv.users.get(id).pub.session, rv.users.get(id).rxSession]);
  };
  const a = await date(1);
  assert.equal(new Set(a).size, 4);
  rv.sync('u1', perm('p1', false, []));
  rv.sync('u2', perm('p2', false, []));
  await idle();
  assert.deepEqual(out.filter((m) => m.op === 'map').at(-1).tracks, {});
  assert.equal(rv.users.get('u1').rxSession, null);
  const b = await date(2);
  assert.equal(new Set([...a, ...b]).size, 8);
  assert.deepEqual([...rv.users.get('u1').subs.keys()], ['p2']);
  const rx = out.filter((m) => m.uid === 'u1' && m.op === 'offer').map((m) => m.rx);
  assert.equal(new Set(rx).size, 2);
});
