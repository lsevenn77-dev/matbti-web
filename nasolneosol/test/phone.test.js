// 폰에서 튕기지 않게 하는 도구: 튕김 흔적, 그래픽 단계, 화면 꺼짐 방지, 그림 줄이기
import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
const on = {};
const listen = (ev, f) => (on[ev] ??= []).push(f);
const fire = (ev) => { for (const f of on[ev] ?? []) f({}); };
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.addEventListener = listen;
globalThis.document = { visibilityState: 'visible', addEventListener: listen };
const locks = { asked: 0, last: null };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { wakeLock: { request: async () => {
  locks.asked++;
  const l = new EventTarget();
  l.release = async () => l.dispatchEvent(new Event('release'));
  return (locks.last = l);
} } } });
const ph = await import('../client/public/phone.js');
const tick = () => new Promise((r) => setTimeout(r, 5));

test('게임 중 갑자기 사라진 화면만 튕김으로 본다', () => {
  ph.markAlive('game:date1', { heap: 200 });
  const c = ph.takeCrash(Date.now() + 5000);
  assert.equal(c.where, 'game:date1');
  assert.equal(c.hidden, false);
  assert.equal(ph.takeCrash(), null, '한 번 읽으면 지워진다');
  ph.markAlive('game:date1');
  assert.equal(ph.takeCrash(Date.now() + 10 * 60_000), null, '오래된 흔적은 튕김이 아니다');
  // 새로고침: pagehide 다음에 가려짐 신호가 와도 흔적을 남기지 않는다
  ph.markAlive('game:date1');
  fire('pagehide');
  ph.markAlive('game:date1');
  assert.equal(ph.takeCrash(), null);
  fire('pageshow');
});

test('튕길 때마다 한 단계씩 가볍게, 14일 뒤에는 원래대로. PC 는 늘 원래 화질', () => {
  assert.equal(ph.gfxLevel(), 0);
  assert.deepEqual([ph.raiseGfxLevel(), ph.raiseGfxLevel(), ph.raiseGfxLevel()], [1, 2, 2]);
  assert.equal(ph.gfxLevel(Date.now() + 15 * 86400_000), 0);
  assert.equal(ph.gfxOptions(true, 0, 3).dpr, 1.5);
  assert.equal(ph.gfxOptions(true, 1, 3).shadows, false);
  assert.equal(ph.gfxOptions(false, 2, 3).dpr, 2);
  assert.equal(ph.gfxOptions(false, 2, 3).slim, false);
});

test('화면 꺼짐 방지: 가렸다 돌아오면 다시 잡고, 대기실로 가면 놓는다', async () => {
  ph.keepAwake(true);
  await tick();
  assert.equal(ph.isAwake(), true);
  await locks.last.release(); // 화면을 가리면 브라우저가 스스로 푼다
  assert.equal(ph.isAwake(), false);
  fire('visibilitychange');
  await tick();
  assert.equal(ph.isAwake(), true);
  assert.equal(locks.asked, 2);
  ph.keepAwake(false);
  assert.equal(ph.isAwake(), false);
  fire('visibilitychange');
  await tick();
  assert.equal(locks.asked, 2);
});

test('모델 그림: 압축 그림은 큰 단계를 버리고, 일반 그림은 줄인다', async () => {
  let closed = false;
  globalThis.createImageBitmap = async (img, o) => ({ width: o.resizeWidth, height: o.resizeHeight });
  const ktx = { isTexture: true, isCompressedTexture: true, mipmaps: [2048, 1024, 512].map((w) => ({ width: w, height: w })), image: { width: 2048, height: 2048 } };
  const source = { data: { width: 1024, height: 512, close: () => (closed = true) } };
  const img = { isTexture: true, source, get image() { return this.source.data; } };
  const gltf = { scene: { traverse: (f) => [{ material: { map: ktx } }, { material: { map: img } }].forEach(f) } };
  await ph.slimTextures(gltf);
  assert.equal(ktx.mipmaps[0].width, 1024);
  assert.equal(ktx.image.width, 1024);
  assert.deepEqual([img.image.width, img.image.height, closed], [512, 256, true]);
});

test('한꺼번에 정한 수까지만 처리한다', async () => {
  let now = 0, most = 0, done = 0;
  await ph.eachLimit([1, 2, 3, 4, 5, 6, 7], 3, async () => { most = Math.max(most, ++now); await tick(); now--; done++; });
  assert.deepEqual([most, done], [3, 7]);
});
