import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from '../src/db/pool.ts';
import { Scenes } from '../src/scenes/scenes.ts';
import { freshDb } from './helpers.ts';

let db: Db | null;
before(async () => {
  db = await freshDb();
});
after(async () => db?.end());

test('장면 50개를 넣고, 다시 넣어도 어드민이 고친 내용은 그대로', async (t) => {
  if (!db) return t.skip('DB 없음');
  const s = new Scenes(db, () => 'https://cdn.test/scenes/');
  assert.equal(await s.seed(), 50);
  const list = await s.list('ko');
  assert.equal(list.length, 50);
  assert.equal(list[0].place, '치킨집');
  assert.equal(list[0].imageUrl, 'https://cdn.test/scenes/scene_01.webp?v=1');
  assert.ok(list[0].situation.length > 10);
  await db.query(`UPDATE scene_translations SET situation = '바뀐 상황' WHERE scene_id = $1 AND locale = 'ko'`, [list[0].id]);
  await db.query(`UPDATE scenes SET active = false WHERE code = 'scene_02'`);
  assert.equal(await s.seed(), 0);
  const again = await s.list('ko');
  assert.equal(again.length, 49);
  assert.equal(again[0].situation, '바뀐 상황');
});

test('번역이 없는 언어는 영어, 그다음 한국어로', async (t) => {
  if (!db) return t.skip('DB 없음');
  const s = new Scenes(db, () => 'https://cdn.test/scenes');
  const id = (await s.list('ko'))[0].id;
  assert.equal((await s.get(id, 'ja'))!.locale, 'ko');
  await db.query(`INSERT INTO scene_translations VALUES ($1, 'en', 'Chicken shop', 'Customer', 'Owner', 'Cold chicken.')`, [id]);
  assert.equal((await s.get(id, 'ja'))!.place, 'Chicken shop');
  assert.equal((await s.get(id, 'ko'))!.place, '치킨집');
});
