import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { toWebp } from '../server/photo.js';
import { sniffImage } from '../server/store.js';
import { createServer } from '../server/index.js';

const jpeg = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: '#e98a5d' } }).jpeg().toBuffer();
const dataUrl = (buf, mime) => `data:${mime};base64,${buf.toString('base64')}`;

test('프로필 사진: JPEG·PNG 는 WebP 로 바꾸고, 가운데 정사각형 512px 이하로 줄인다', async () => {
  const out = await toWebp({ buf: await jpeg(1200, 800), mime: 'image/jpeg' });
  assert.equal(out.mime, 'image/webp');
  assert.equal(sniffImage(out.buf), 'image/webp');
  const meta = await sharp(out.buf).metadata();
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 512);
  // 작은 사진은 키우지 않는다
  const png = await sharp({ create: { width: 200, height: 200, channels: 4, background: '#5b8e7d' } }).png().toBuffer();
  const small = await toWebp({ buf: png, mime: 'image/png' });
  assert.equal(small.mime, 'image/webp');
  assert.equal((await sharp(small.buf).metadata()).width, 200);
});

test('프로필 사진: 깨진 이미지는 변환하지 않고 원본 그대로 (가입이 막히지 않게)', async () => {
  const broken = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(40)]);
  const out = await toWebp({ buf: broken, mime: 'image/jpeg' });
  assert.equal(out.mime, 'image/jpeg');
  assert.equal(out.buf, broken);
});

test('가입·프로필 수정 때 올린 JPEG 사진이 WebP 로 저장되어 image/webp 로 나간다', async () => {
  const app = createServer({ dataDir: null, env: { DEV_TOOLS: '0' } });
  const port = await app.listen(0);
  const base = `http://127.0.0.1:${port}`;
  const post = async (path, body, token, method = 'POST') => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  try {
    const su = await post('/api/signup', { gender: 'female', job: '디자이너', region: '서울', birthDate: '1995-06-15', adultConsent: true, photo: dataUrl(await jpeg(600, 900), 'image/jpeg') });
    assert.equal(su.status, 200, JSON.stringify(su.body));
    const r1 = await fetch(base + su.body.me.profile.photoUrl);
    assert.equal(r1.headers.get('content-type'), 'image/webp');
    assert.equal(sniffImage(Buffer.from(await r1.arrayBuffer())), 'image/webp');

    const up = await post('/api/me', { photo: dataUrl(await jpeg(300, 300), 'image/jpeg') }, su.body.token, 'PUT');
    assert.equal(up.status, 200, JSON.stringify(up.body));
    const r2 = await fetch(base + up.body.profile.photoUrl);
    assert.equal(r2.headers.get('content-type'), 'image/webp');
  } finally {
    app.close();
  }
});
