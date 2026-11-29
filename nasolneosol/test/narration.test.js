import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../server/room.js';
import { makeConfig } from '../server/config.js';

function room() {
  const now = { t: 1e6 };
  const members = [];
  for (let i = 0; i < 12; i++) members.push({ userId: `u${i}`, isBot: true, profile: { gender: i < 6 ? 'male' : 'female', age: 30, ageUp: 40, ageDown: 40 } });
  const r = new Room({ id: 'r', config: makeConfig({ firstVote: { voterGender: 'male' } }), members, now: () => now.t, rng: () => 0.3 });
  for (const p of r.participants.values()) r.setConnected(p.id, true);
  r.start();
  const ps = [...r.participants.values()];
  return { r, now, ms: ps.filter((p) => p.gender === 'male'), fs: ps.filter((p) => p.gender === 'female') };
}
const texts = (r) => r.captions.map((c) => c.text);

test('방송 자막: 몰표 · 첫인상 서로 고른 커플 · 몰표 주인공 자기소개', () => {
  const { r, ms, fs } = room();
  r.advance(); // 첫인상
  // 남자 5명이 이슬(f0)에게 몰표, f0 은 강산(m2)을 고름 → m2 와 f0 은 서로 고른 사이
  for (const m of ms) r.handle(m.id, { type: 'vote', target: m === ms[5] ? fs[1].id : fs[0].id });
  for (const f of fs) r.handle(f.id, { type: 'vote', target: f === fs[0] ? ms[2].id : ms[0].id });
  r.advance(); // 1차 데이트
  assert.ok(texts(r).some((t) => t.includes('**이슬**에게 무려 5표')));
  r.advance(); // 자유 구경
  r.advance(); // 자기소개 (첫 발표자부터)
  while (r.phase === 'selfIntro' && r.intro.speakerId !== fs[0].id && !r.intro.finished) r.nextSpeaker(r.now(), false);
  assert.ok(texts(r).some((t) => t.startsWith('아 이게 뭔가요… 너무 강한 분이 나왔는데요?')));
  while (r.phase === 'selfIntro') r.advance();
  assert.equal(r.phase, 'date2');
  assert.ok(texts(r).some((t) => t.includes('**강산**·**이슬**') || t.includes('**이슬**·**강산**')), texts(r).join(' / '));
});

test('방송 자막: 데이트권 첫 번째 확보, 이름 뒤 을/를', async () => {
  const { narrate } = await import('../server/narration.js');
  const { r, ms } = room();
  r.minigame = { type: 'treasure', total: { male: 2, female: 2 }, found: [{ pid: ms[0].id, gender: 'male' }] };
  assert.deepEqual(narrate(r, 'treasure', { pid: ms[0].id }), ['**태양**, 데이트권 첫 번째로 확보!!']);
  r.minigame.found.push({ pid: ms[1].id, gender: 'male' });
  assert.match(narrate(r, 'treasure', { pid: ms[1].id })[0], /우주\*\*까지! 남자 데이트권 마감/);
  // 받침 있는 이름(강산)은 '을', 없는 이름(우주)은 '를'
  r.dates.date1 = [{ members: [ms[2].id, 'x', 'y'], focus: ms[2].id }];
  r.dates.date2 = [];
  assert.match(narrate(r, 'phase', { phase: 'date1' })[0], /\*\*강산\*\*을 둘러싼/);
  r.dates.date1 = [{ members: [ms[1].id, 'x', 'y'], focus: ms[1].id }];
  assert.match(narrate(r, 'phase', { phase: 'date1' })[0], /\*\*우주\*\*를 둘러싼/);
});
