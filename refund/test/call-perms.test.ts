import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callVoicePerms } from '../src/voice/call-perms.ts';
// @ts-expect-error 나솔너솔에서 가져온 JS 모듈 (타입 없음)
import { RealtimeVoice } from '../src/voice/realtime-voice.js';

const base = { callId: 'C', participants: ['u1', 'u2'] as [string, string], listeners: ['L1', 'L2'] };

test('통화 전에는 아무도 송출하지 않는다', () => {
  const p = callVoicePerms({ ...base, phase: 'confirming', isPublic: true });
  for (const v of p.values()) {
    assert.equal(v.publish, false);
    assert.deepEqual(v.subscribe, []);
  }
});

test('공개 통화: 참여자는 서로, 청취자는 두 사람을 듣기만', () => {
  const p = callVoicePerms({ ...base, phase: 'live', isPublic: true });
  assert.deepEqual(p.get('u1'), { roomId: 'C', pid: 'a', publish: true, subscribe: ['b'] });
  assert.deepEqual(p.get('u2'), { roomId: 'C', pid: 'b', publish: true, subscribe: ['a'] });
  assert.deepEqual(p.get('L1'), { roomId: 'C', pid: 'l:L1', publish: false, subscribe: ['a', 'b'] });
});

test('비공개로 바꾸면 청취자는 아무것도 듣지 않고, 참여자 권한은 그대로', () => {
  const p = callVoicePerms({ ...base, phase: 'live', isPublic: false });
  assert.deepEqual(p.get('L1')!.subscribe, []);
  assert.deepEqual(p.get('u1')!.subscribe, ['b']);
});

test('SFU 연동: 비공개 전환 시 청취자 구독만 닫고 참여자 연결은 건드리지 않는다', async () => {
  const calls: { path: string; body: any }[] = [];
  let n = 0;
  const fetcher = async (url: string, init: any) => {
    const path = url.replace(/^.*\/apps\/[^/]+/, '');
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ path, body });
    let res: any = {};
    if (path === '/sessions/new') res = { sessionId: `s${++n}` };
    else if (path.endsWith('/tracks/new') && body.tracks[0].location === 'local') res = { sessionDescription: { type: 'answer', sdp: 'ANS' }, tracks: body.tracks };
    else if (path.endsWith('/tracks/new')) res = { requiresImmediateRenegotiation: true, sessionDescription: { type: 'offer', sdp: 'OFFER' }, tracks: body.tracks.map((_: any, i: number) => ({ mid: `r${++n}${i}` })) };
    else if (path.endsWith('/tracks/close')) res = { tracks: body.tracks };
    return { ok: true, status: 200, json: async () => res };
  };
  let rv: any;
  const send = (uid: string, msg: any) => {
    if (msg.op === 'offer') queueMicrotask(() => rv.handle(uid, { op: 'answer', sdp: 'ANS' }));
  };
  rv = new RealtimeVoice({ appId: 'app', secret: 'sec', send, fetcher, log: { warn() {} } });
  const idle = async () => {
    for (let i = 0; i < 20; i++) {
      await Promise.all([...rv.users.values()].map((u: any) => u.queue));
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  const apply = (isPublic: boolean) => {
    for (const [uid, perm] of callVoicePerms({ ...base, phase: 'live', isPublic })) rv.sync(uid, perm);
  };
  apply(true);
  const perms = callVoicePerms({ ...base, phase: 'live', isPublic: true });
  rv.handle('u1', { op: 'publish', sdp: 'X', mid: '0' }, perms.get('u1'));
  rv.handle('u2', { op: 'publish', sdp: 'X', mid: '0' }, perms.get('u2'));
  await idle();
  assert.equal(rv.users.get('L1').subs.size, 2);
  assert.equal(rv.users.get('u1').subs.size, 1);
  const before = calls.length;
  apply(false);
  await idle();
  const closes = calls.slice(before).filter((c) => c.path.endsWith('/tracks/close'));
  assert.equal(closes.length, 2, '청취자 두 명의 구독만 닫는다');
  assert.equal(rv.users.get('L1').subs.size, 0);
  assert.equal(rv.users.get('u1').subs.size, 1);
  assert.ok(rv.users.get('u1').pub, '참여자 송출은 그대로');
});
