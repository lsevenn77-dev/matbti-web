import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { createServer } from '../server/index.js';

const signup = { gender: 'male', job: '개발자', region: '서울', birthDate: '1995-06-15', adultConsent: true };
async function start(env = {}) {
  const app = createServer({ dataDir: null, env: { DEV_TOOLS: '0', ...env } });
  const base = `http://127.0.0.1:${await app.listen(0)}`;
  const post = (path, body, type = 'application/json') => fetch(base + path, { method: 'POST', headers: { 'Content-Type': type }, body });
  return { app, post };
}
const bigPhoto = () => sharp({ create: { width: 4000, height: 3000, channels: 3, background: '#c86478' } }).jpeg().toBuffer();

test('폰 사진 줄이기: 큰 사진을 360px 로 돌려주고 그대로 가입에 쓸 수 있다', async () => {
  const { app, post } = await start();
  try {
    const r = await post('/api/photo/shrink', await bigPhoto(), 'application/octet-stream');
    assert.equal(r.status, 200);
    const { photo } = await r.json();
    assert.match(photo, /^data:image\/webp;base64,/);
    const meta = await sharp(Buffer.from(photo.split(',')[1], 'base64')).metadata();
    assert.deepEqual([meta.width, meta.height], [360, 360]);
    assert.equal((await post('/api/signup', JSON.stringify({ ...signup, photo }))).status, 200);
  } finally { await app.close(); }
});

test('폰 사진 줄이기: 사진이 아니거나 너무 크면 거절, 많이 보내면 잠깐 막는다', async () => {
  const { app, post } = await start();
  try {
    assert.equal((await post('/api/photo/shrink', 'hello', 'application/octet-stream')).status, 415);
    assert.equal((await post('/api/photo/shrink', '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>', 'application/octet-stream')).status, 415);
    let last = 0;
    for (let i = 0; i < 19; i++) last = (await post('/api/photo/shrink', 'x', 'application/octet-stream')).status;
    assert.equal(last, 429);
  } finally { await app.close(); }
});

test('간편 로그인을 쓰는 서버: 로그인 없이는 가입할 수 없다 (개발 모드는 예외)', async () => {
  const photo = `data:image/png;base64,${(await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } }).png().toBuffer()).toString('base64')}`;
  const body = JSON.stringify({ ...signup, photo });
  for (const [dev, status] of [['0', 401], ['1', 200]]) {
    const { app, post } = await start({ GOOGLE_OAUTH_CLIENT_IDS: 'test-client', DEV_TOOLS: dev });
    try { assert.equal((await post('/api/signup', body)).status, status); } finally { await app.close(); }
  }
});
