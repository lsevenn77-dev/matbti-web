import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { Metrics } from '../server/metrics.js';
import { createServer } from '../server/index.js';

test('지표: 하루 판수 분포 · 입장권 벽 → 결제 · 방 채우는 시간(사람만 모인 방)', () => {
  let now = Date.parse('2026-12-01T12:00:00+09:00');
  const m = new Metrics(null, { now: () => now });
  m.roomStarted({ humans: [{ userId: 'a', at: now - 90000 }, { userId: 'b', at: now - 30000 }], bots: 0 });
  m.roomStarted({ humans: [{ userId: 'a', at: now - 10000 }], bots: 11 });
  m.entryWall('a');
  m.entryWall('a');
  m.entryWall('c');
  m.paid('a', 't5');
  m.paid('d', 'sub30'); // 벽을 안 보고 결제
  const [d] = m.summary();
  assert.equal(d.day, '2026-12-01');
  assert.equal(d.players, 2);
  assert.equal(d.games, 3);
  assert.deepEqual(d.perUser, { one: 1, two: 1, threePlus: 0 });
  assert.equal(d.wallUsers, 2);
  assert.equal(d.wallPaid, 1);
  assert.equal(d.wallLeft, 1);
  assert.equal(d.payers, 2);
  assert.equal(d.realRooms, 1);
  assert.equal(d.fillMedianMs, 90000); // 봇 섞인 방은 제외
  // 한국 자정이 지나면 새 날
  now = Date.parse('2026-12-02T00:10:00+09:00');
  m.entryWall('a');
  assert.equal(m.summary()[0].day, '2026-12-02');
});

test('지표: 입장권 없이 대기열에 들어가려 하면 벽으로 기록되고 관리자 API 로 보인다', async () => {
  const key = 'k'.repeat(32);
  const app = createServer({ dataDir: null, env: { DEV_TOOLS: '0', ADMIN_KEY: key } });
  const port = await app.listen(0);
  try {
    const u = app.store.createUser({ birthDate: '1995-06-15', gender: 'male', age: 30, ageUp: 40, ageDown: 40, job: 'a', region: 'b', photoUrl: '/x' });
    u.wallet = { tickets: 0, subUntil: 0, freeDay: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), freeUsed: 1, subDay: null, subUsed: 0 };
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise((r) => ws.on('open', r));
    ws.send(JSON.stringify({ t: 'hello', token: u.token }));
    await new Promise((r) => setTimeout(r, 80));
    ws.send(JSON.stringify({ t: 'queue.join' }));
    await new Promise((r) => setTimeout(r, 80));
    ws.close();
    const r = await fetch(`http://127.0.0.1:${port}/api/admin/metrics`, { headers: { 'x-admin-key': key } });
    const [d] = await r.json();
    assert.equal(d.wallUsers, 1);
    assert.equal(d.wallLeft, 1);
  } finally {
    app.close();
  }
});
