import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../server/room.js';
import { makeConfig, modeConfig, estimateMinutes } from '../server/config.js';
import { MockVoiceAdapter } from '../server/voice.js';
import { BotDriver } from '../server/bots.js';

function seeded(seed = 1) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

function miniRoom(seed = 5) {
  let t = 1_000_000;
  const clock = { now: () => t, add: (ms) => (t += ms) };
  const cfg = modeConfig(makeConfig({ firstVote: { voterGender: 'female' } }), 'mini');
  const members = [];
  for (const g of ['male', 'female']) for (let i = 0; i < 3; i++) members.push({ userId: `${g}${i}`, isBot: true, profile: { gender: g, age: 25 + i, job: 'J', region: 'R', photoUrl: '/p' } });
  const room = new Room({ id: 'm1', config: cfg, members, now: clock.now, rng: seeded(seed), voice: new MockVoiceAdapter() });
  for (const p of room.participants.values()) room.setConnected(p.id, true);
  room.start();
  return { room, clock, cfg };
}

test('3:3 미니: 남녀 3명씩, 캐릭터는 성별 캐릭터(남 c01~c03, 여 c07~c09), 자기소개 1인 3분', () => {
  const { room, cfg } = miniRoom();
  const ps = [...room.participants.values()];
  assert.equal(ps.length, 6);
  assert.deepEqual(ps.filter((p) => p.gender === 'male').map((p) => p.characterId), ['c01', 'c02', 'c03']);
  assert.deepEqual(ps.filter((p) => p.gender === 'female').map((p) => p.characterId), ['c07', 'c08', 'c09']);
  assert.deepEqual(ps.filter((p) => p.gender === 'female').map((p) => p.alias), ['이슬', '장미', '보라']);
  const full = makeConfig();
  assert.equal(cfg.durations.introPerSpeaker + cfg.durations.introQnA, full.durations.introPerSpeaker + full.durations.introQnA);
  assert.equal(cfg.durations.introPerSpeaker + cfg.durations.introQnA, 180);
  assert.equal(cfg.durations.date1, full.durations.date1); // 나머지 진행은 같다
  assert.ok(estimateMinutes(cfg) < estimateMinutes(full));
});

test('3:3 미니: 봇 6명이 데이트 4회·최종 선택까지 끝까지 진행된다', () => {
  const { room, clock } = miniRoom(9);
  const bots = new BotDriver(room, { introSec: null, realistic: true, rng: seeded(4) });
  const seen = new Set();
  let guard = 0;
  while (room.phase !== 'ended' && guard++ < 40_000) {
    clock.add(500);
    bots.tick();
    room.tick();
    seen.add(room.phase);
  }
  assert.equal(room.phase, 'ended');
  for (const ph of ['firstVote', 'date1', 'selfIntro', 'date2', 'minigame', 'date3Pick', 'date3', 'randomAssign', 'date4', 'finalChoice']) assert.ok(seen.has(ph), ph);
});
