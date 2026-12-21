import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createServer } from '../server/index.js';

test('대기 공원: 같은 모드이고 서로 나이 조건이 맞는 사람만 같은 방 가능으로 알려 준다', async () => {
  const app = createServer({ dataDir: null, env: { DEV_TOOLS: '0' } });
  const port = await app.listen(0);
  const all = [];
  const join = (gender, age, ageUp, ageDown, mode = 'full') => new Promise((res) => {
    const u = app.store.createUser({ birthDate: `${new Date().getUTCFullYear() - age}-01-01`, gender, age, ageUp, ageDown, job: 'a', region: 'b', photoUrl: '/x' });
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const me = { id: u.id, ws, status: null };
    all.push(me);
    ws.on('message', (d) => {
      const m = JSON.parse(d);
      if (m.t === 'welcome') ws.send(JSON.stringify({ t: 'queue.join', mode }));
      if (m.t !== 'queue') return;
      me.status = m.status;
      if (m.status.inQueue) res(me);
    });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', token: u.token })));
  });
  const wait = () => new Promise((r) => setTimeout(r, 80));
  try {
    const m42 = await join('male', 42, 4, 30);
    const f23 = await join('female', 23, 15, 15); // 42살은 받지 않는다
    const f40 = await join('female', 40, 5, 5);
    const m25 = await join('male', 25, 5, 5);
    const mini = await join('female', 40, 5, 5, 'mini');
    await wait();
    assert.deepEqual(m42.status.roommates.sort(), [f40.id, m25.id].sort());
    assert.deepEqual(f23.status.roommates.sort(), [f40.id, m25.id].sort());
    assert.deepEqual(mini.status.roommates, []);
    assert.ok(!JSON.stringify(m42.status).includes('"age"'));
    f40.ws.send(JSON.stringify({ t: 'queue.leave' }));
    await wait();
    assert.deepEqual(m42.status.roommates, [m25.id]);
    assert.equal(f40.status.roommates, undefined);
  } finally {
    for (const x of all) x.ws.close();
    app.close();
  }
});
