import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from '../src/db/pool.ts';
import { Scenes, SCENE_LANGS, pickHints } from '../src/scenes/scenes.ts';
import { freshDb } from './helpers.ts';

let db: Db | null;
let s: Scenes;
before(async () => {
  db = await freshDb();
  if (db) {
    s = new Scenes(db);
    await s.seed();
  }
});
after(async () => db?.end());

test('65개: 언어마다 공통 15 + 그 언어 특화 10 = 25개가 보인다', async (t) => {
  if (!db) return t.skip('DB 없음');
  assert.equal(Number((await db.query('SELECT count(*) FROM scenes')).rows[0].count), 65);
  for (const lang of SCENE_LANGS) {
    const list = await s.list(lang);
    assert.equal(list.length, 25, lang);
    assert.equal(list.filter((x) => x.group === 'common').length, 15);
    assert.ok(list.filter((x) => x.group !== 'common').every((x) => x.group === lang), `${lang} 에 다른 나라 특화가 섞이면 안 됨`);
    assert.ok(list.every((x) => x.icon && x.place && x.roleCustomer && x.roleStaff));
  }
  assert.equal((await s.list('ja'))[0].place, 'カフェ', '공통 장면은 그 언어로 번역되어 나온다');
  assert.equal((await s.list('ko'))[0].place, '카페');
});

test('목록 카드에는 첫 대사 · 힌트가 없다', async (t) => {
  if (!db) return t.skip('DB 없음');
  const card = (await s.list('en'))[0] as unknown as Record<string, unknown>;
  assert.equal(card.hints, undefined);
  assert.equal(card.openingLine, undefined);
});

test('역할별: 진상은 힌트 3개만, 응대는 첫 대사만', async (t) => {
  if (!db) return t.skip('DB 없음');
  const id = (await s.list('ko'))[0].id;
  const c = (await s.forRole(id, 'ko', 'customer'))!;
  const st = (await s.forRole(id, 'ko', 'staff'))!;
  assert.equal(c.hints!.length, 3);
  assert.equal(c.openingLine, undefined);
  assert.equal(c.myRole, '손님');
  assert.equal(c.otherRole, '카페 직원');
  assert.equal(st.openingLine, '안녕하세요, 따뜻한 걸로 드릴까요?');
  assert.equal(st.hints, undefined);
  assert.equal(st.myRole, '카페 직원');
});

test('다른 언어권 특화 장면은 고를 수 없다', async (t) => {
  if (!db) return t.skip('DB 없음');
  const ja = (await s.list('ja')).find((x) => x.group === 'ja')!;
  assert.equal(await s.isAvailable(ja.id, 'ja'), true);
  assert.equal(await s.isAvailable(ja.id, 'ko'), false);
  for (let i = 0; i < 30; i++) {
    const id = (await s.randomId('es'))!;
    assert.equal(await s.isAvailable(id, 'es'), true);
  }
});

test('힌트가 4개 이상이면 3개를 무작위로 고른다', () => {
  const all = ['a', 'b', 'c', 'd', 'e'];
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const p = pickHints(all);
    assert.equal(p.length, 3);
    assert.equal(new Set(p).size, 3);
    p.forEach((x) => seen.add(x));
  }
  assert.equal(seen.size, 5);
  assert.deepEqual(pickHints(['a', 'b']), ['a', 'b']);
});

test('다시 넣어도 어드민이 고친 내용 · 비활성화는 그대로', async (t) => {
  if (!db) return t.skip('DB 없음');
  const id = (await s.list('ko'))[0].id;
  await db.query(`UPDATE scene_translations SET opening_line = '바뀐 첫 대사' WHERE scene_id = $1 AND locale = 'ko'`, [id]);
  await db.query(`UPDATE scenes SET active = false WHERE code = 'ko_01'`);
  assert.equal(await s.seed(), 0);
  assert.equal((await s.forRole(id, 'ko', 'staff'))!.openingLine, '바뀐 첫 대사');
  assert.equal((await s.list('ko')).length, 24);
});
