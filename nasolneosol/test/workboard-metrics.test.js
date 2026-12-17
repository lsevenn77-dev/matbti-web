import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Metrics, detectPlatform, isBotUserAgent } from '../server/metrics.js';
import { createServer } from '../server/index.js';

const UA_AND = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/30.0 Chrome/143.0.0.0 Mobile Safari/537.36';
const UA_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
const UA_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

test('detectPlatform and isBotUserAgent classify browsers and bots', () => {
  assert.equal(detectPlatform(UA_AND), 'android');
  assert.equal(detectPlatform(UA_IOS), 'ios');
  assert.equal(detectPlatform(UA_PC), 'pc');
  assert.equal(detectPlatform('CustomApp/1.0'), 'other');

  assert.equal(isBotUserAgent(UA_AND), false);
  assert.equal(isBotUserAgent(UA_IOS), false);
  assert.equal(isBotUserAgent(UA_PC), false);
  assert.equal(isBotUserAgent(''), true);
  assert.equal(isBotUserAgent('curl/8.5.0'), true);
  assert.equal(isBotUserAgent('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'), true);
  assert.equal(isBotUserAgent('Mozilla/5.0 AppleWebKit/537.36; compatible; OAI-SearchBot/1.4'), true);
});

test('Metrics tracks unique daily visitors, excludes bots/loopback, and aggregates 7d/30d', () => {
  let clock = Date.parse('2026-12-17T22:00:00+09:00');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nasol-metrics-'));
  try {
    const m = new Metrics(dir, { now: () => clock });
    const req = (ip, ua, extra = {}) => ({ headers: { 'cf-connecting-ip': ip, 'user-agent': ua, ...extra }, socket: { remoteAddress: '127.0.0.1' } });

    // Loopback, bot, prefetch, admin referer, navigate are ignored
    m.recordVisit(req('127.0.0.1', UA_PC), { countView: true });
    m.recordVisit(req('203.0.113.1', 'curl/8.0.0'), { countView: true });
    m.recordVisit(req('203.0.113.1', UA_PC, { 'sec-purpose': 'prefetch' }), { countView: true });
    m.recordVisit(req('203.0.113.1', UA_PC, { referer: 'https://nasol.dasi-on.co.kr/admin.html' }), { countView: true });
    m.recordVisit(req('203.0.113.1', UA_PC, { 'sec-fetch-mode': 'navigate' }), { countView: true });

    // Real visits
    m.recordVisit(req('203.0.113.10', UA_AND), { countView: true });
    m.recordVisit(req('203.0.113.10', UA_AND), { countView: true }); // reload: same UV, +1 view
    m.recordVisit(req('203.0.113.11', UA_IOS), { countView: true });
    m.recordVisit(req('203.0.113.12', UA_PC), { countView: true });
    m.recordMember('u1', UA_AND);
    m.recordMember('u1', UA_AND);

    // Same Android visitor returns next day (deduped in 7d)
    clock = Date.parse('2026-12-18T10:00:00+09:00');
    m.recordVisit(req('203.0.113.10', UA_AND), { countView: true });

    const snap = m.workboardSnapshot({
      users: [
        { id: 'u1', isBot: false, createdAt: Date.parse('2026-12-18T01:00:00+09:00') },
        { id: 'u2', isBot: false, createdAt: Date.parse('2026-12-01T01:00:00+09:00') },
        { id: 'b1', isBot: true, createdAt: Date.parse('2026-12-18T02:00:00+09:00') },
      ],
      onlineMembers: 1,
      connections: 2,
      queue: 0,
      rooms: 0,
      reportsOpen: 0,
    });

    assert.equal(snap.today, '2026-12-18');
    assert.deepEqual(snap.today_visitors, { total: 1, android: 1, ios: 0, pc: 0, other: 0, members: 0, views: 1 });
    assert.deepEqual(snap.yesterday_visitors, { total: 3, android: 1, ios: 1, pc: 1, other: 0, members: 1, views: 4 });
    assert.deepEqual(snap.visitors_7d, { total: 3, android: 1, ios: 1, pc: 1, other: 0, members: 1, views: 5 });
    assert.deepEqual(snap.users, { total: 2, new_today: 1, new_7d: 1 });

    // Persist and verify no raw IP leaks in metrics.json
    m.flush();
    const raw = fs.readFileSync(path.join(dir, 'metrics.json'), 'utf8');
    assert.equal(raw.includes('203.0.113'), false);
    const m2 = new Metrics(dir, { now: () => clock });
    assert.equal(m2.workboardSnapshot().visitors_7d.total, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('nasol workboard metrics endpoint requires bearer token and counts /api/info visits', async (t) => {
  const s1 = createServer({ dataDir: null, voice: 'mock', env: { WORKBOARD_METRICS_TOKEN: '' } });
  const p1 = await s1.listen(0);
  t.after(() => s1.close());
  assert.equal((await fetch(`http://127.0.0.1:${p1}/api/workboard-metrics/v1`)).status, 503);

  const token = 'b'.repeat(40);
  const s2 = createServer({ dataDir: null, voice: 'mock', env: { WORKBOARD_METRICS_TOKEN: token } });
  const p2 = await s2.listen(0);
  t.after(() => s2.close());
  const base = `http://127.0.0.1:${p2}`;

  assert.equal((await fetch(`${base}/api/workboard-metrics/v1`)).status, 401);
  assert.equal((await fetch(`${base}/api/workboard-metrics/v1`, { headers: { authorization: 'Bearer bad' } })).status, 401);
  assert.equal((await fetch(`${base}/api/workboard-metrics/v1`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })).status, 405);

  await fetch(`${base}/api/info`, { headers: { 'user-agent': UA_AND, 'cf-connecting-ip': '198.51.100.1' } });
  await fetch(`${base}/api/info`, { headers: { 'user-agent': UA_IOS, 'cf-connecting-ip': '198.51.100.2' } });
  await fetch(`${base}/api/info`, { headers: { 'user-agent': 'curl/8.0.0', 'cf-connecting-ip': '198.51.100.3' } });

  const res = await fetch(`${base}/api/workboard-metrics/v1`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  assert.equal(body.today_visitors.total, 2);
  assert.equal(body.today_visitors.android, 1);
  assert.equal(body.today_visitors.ios, 1);
  assert.equal(body.today_visitors.views, 2);
});
