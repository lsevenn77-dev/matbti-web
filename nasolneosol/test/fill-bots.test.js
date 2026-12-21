import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createServer } from '../server/index.js';

const wait = (ms = 100) => new Promise((r) => setTimeout(r, ms));
async function setup() {
  const app = createServer({ dataDir: null, env: { DEV_TOOLS: '1', BOT_FILL: '1' } });
  const port = await app.listen(0);
  const sockets = [];
  const mk = (gender, age, ageUp, ageDown) => app.store.createUser({ birthDate: `${new Date().getUTCFullYear() - age}-01-01`, gender, age, ageUp, ageDown, job: 'a', region: 'b', photoUrl: '/x' });
  const open = (u) => new Promise((res) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.msgs = [];
    ws.on('message', (d) => {
      const m = JSON.parse(d);
      ws.msgs.push(m);
      if (m.t === 'welcome') res(ws);
    });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', token: u.token })));
    sockets.push(ws);
  });
  const fill = async () => (await fetch(`http://127.0.0.1:${port}/api/dev/fill-bots`, { method: 'POST' })).json();
  const queue = (ws) => [...ws.msgs].reverse().find((m) => m.t === 'queue').status;
  return { app, mk, open, fill, queue, close: () => { for (const w of sockets) w.close(); app.close(); } };
}

test('봇 채우기: 두 사람의 나이 조건이 서로 안 맞아도 같은 방에서 바로 시작한다', async () => {
  for (const mode of ['full', 'mini']) {
    const t = await setup();
    try {
      const a = t.mk('male', 42, 4, 30);
      const b = t.mk('female', 23, 15, 15); // 42살은 받지 않는다
      for (const u of [a, b]) (await t.open(u)).send(JSON.stringify({ t: 'queue.join', mode }));
      await wait();
      assert.equal(t.app.rooms.size, 0);
      assert.equal((await t.fill()).started, true);
      assert.equal(t.app.rooms.size, 1);
      const users = [...[...t.app.rooms.values()][0].room.participants.values()].map((p) => p.userId);
      assert.ok(users.includes(a.id) && users.includes(b.id));
      assert.equal(users.length, mode === 'full' ? 12 : 6);
      assert.equal(a.profile.ageUp, 4); // 회원이 정한 나이 조건은 그대로
    } finally { t.close(); }
  }
});

test('봇 채우기: 시작하지 못하면 알려 주고, 사람이 모두 나가면 봇도 대기열에서 빠진다', async () => {
  const t = await setup();
  try {
    const a = t.mk('male', 30, 5, 5);
    const ws = await t.open(a);
    ws.send(JSON.stringify({ t: 'queue.join' }));
    await wait();
    a.wallet = { tickets: 0, subUntil: 0, freeDay: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), freeUsed: 3, subDay: null, subUsed: 0 };
    assert.equal((await t.fill()).started, false);
    assert.equal(t.app.rooms.size, 0);
    ws.send(JSON.stringify({ t: 'queue.leave' }));
    await wait();
    assert.deepEqual([t.queue(ws).total.male, t.queue(ws).total.female], [0, 0]);
  } finally { t.close(); }
});
