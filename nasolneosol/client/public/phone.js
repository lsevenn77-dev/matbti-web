// 폰에서 게임이 꺼지거나 튕기지 않게 돕는 것들
//  1) 화면 꺼짐 방지: 듣기만 하는 시간이 길어도 화면이 저절로 잠기지 않게
//  2) 그래픽 단계: 메모리가 모자라 화면이 죽은 적이 있는 기기는 다음부터 더 가볍게 그린다
//  3) 죽은 흔적 찾기: 게임 중에 화면이 갑자기 사라졌다 다시 열렸으면 그 사실을 서버 기록에 남긴다
export const PHONE = globalThis.matchMedia?.('(pointer: coarse)').matches ?? false;

const LEVEL_KEY = 'nsns_gfx';
const ALIVE_KEY = 'nsns_alive';
const LEVEL_KEEP_MS = 14 * 24 * 3600 * 1000; // 이 기간 동안 문제가 없으면 원래 화질로
const CRASH_WINDOW_MS = 90 * 1000; // 마지막 흔적 뒤 이 시간 안에 다시 열렸을 때만 '튕김'으로 본다
export const MAX_LEVEL = 2;

const read = (k) => {
  try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; }
};
const write = (k, v) => {
  try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* 저장 불가 환경 */ }
};

/** 0 = 보통, 1 = 가볍게, 2 = 가장 가볍게 (폰에서만 올라간다) */
export function gfxLevel(now = Date.now()) {
  const g = read(LEVEL_KEY);
  if (!g || !(now - g.at < LEVEL_KEEP_MS)) return 0;
  return Math.max(0, Math.min(MAX_LEVEL, Number(g.lv) || 0));
}
export function raiseGfxLevel(now = Date.now()) {
  const lv = Math.min(MAX_LEVEL, gfxLevel(now) + 1);
  write(LEVEL_KEY, { lv, at: now });
  return lv;
}

/** 3D 화면 설정값 */
export function gfxOptions(phone = PHONE, level = gfxLevel(), dpr = globalThis.devicePixelRatio || 1) {
  if (!phone) return { level: 0, dpr: Math.min(dpr, 2), antialias: true, shadows: true, shadowMap: 1024, minFrameMs: 0, slim: false, parallel: Infinity };
  return [
    { level: 0, dpr: Math.min(dpr, 1.5), antialias: true, shadows: true, shadowMap: 1024, minFrameMs: 15, slim: true, parallel: 3 },
    { level: 1, dpr: Math.min(dpr, 1.25), antialias: false, shadows: false, shadowMap: 512, minFrameMs: 30, slim: true, parallel: 2 },
    { level: 2, dpr: 1, antialias: false, shadows: false, shadowMap: 512, minFrameMs: 30, slim: true, parallel: 1 },
  ][level];
}

/** 게임 화면이 살아 있다는 흔적 (몇 초마다 부른다) */
let leaving = false; // 정상적으로 나가는 중 (나가면서 오는 '가려짐' 신호가 흔적을 다시 남기지 않게)
export function markAlive(where, extra = {}) {
  if (leaving) return;
  write(ALIVE_KEY, { where, at: Date.now(), hidden: document.visibilityState === 'hidden', ...extra });
}
export function clearAlive() {
  write(ALIVE_KEY, null);
}
/** 페이지를 열 때 한 번: 지난번 화면이 정리 없이 사라졌으면 그 정보를, 아니면 null */
export function takeCrash(now = Date.now()) {
  const a = read(ALIVE_KEY);
  clearAlive();
  if (!a || !(now - a.at < CRASH_WINDOW_MS)) return null;
  return { ...a, ago: now - a.at };
}
// 새로고침·닫기처럼 정상적으로 나가면 흔적을 지운다. 메모리 부족으로 죽으면 이 신호가 오지 않는다
globalThis.addEventListener?.('pagehide', () => { leaving = true; clearAlive(); });
globalThis.addEventListener?.('pageshow', () => { leaving = false; });

// ───────── 화면 꺼짐 방지 ─────────
let awakeWanted = false;
let lock = null;
let asking = false;
async function holdScreen() {
  if (!awakeWanted || lock || asking || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
  asking = true;
  try {
    const l = await navigator.wakeLock.request('screen');
    l.addEventListener('release', () => { if (lock === l) lock = null; }); // 화면을 가리면 브라우저가 스스로 푼다
    if (awakeWanted) lock = l;
    else l.release().catch(() => {});
  } catch { /* 절전 모드 등에서는 거절될 수 있다. 다음 터치 때 다시 시도 */ } finally {
    asking = false;
  }
}
export function keepAwake(on) {
  awakeWanted = !!on;
  if (on) return void holdScreen();
  const l = lock;
  lock = null;
  l?.release().catch(() => {});
}
export const isAwake = () => !!lock;
globalThis.document?.addEventListener?.('visibilitychange', holdScreen);
globalThis.document?.addEventListener?.('pointerdown', holdScreen, true);

// ───────── 무거운 그림 줄이기 ─────────
/** 한 번에 n개까지만 처리 (한꺼번에 풀면 메모리가 순간적으로 크게 늘어난다) */
export async function eachLimit(list, n, fn) {
  const it = list[Symbol.iterator]();
  const work = async () => {
    for (let x = it.next(); !x.done; x = it.next()) await fn(x.value);
  };
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, work));
}

/** 모델의 그림을 폰 화면에 맞게 줄인다: 압축 그림은 가장 큰 단계를 버리고(1/4), 일반 그림은 max 이하로 다시 만든다 */
export async function slimTextures(gltf, { compressedMax = 1024, max = 512 } = {}) {
  const texs = new Set();
  gltf.scene.traverse((o) => {
    for (const m of [].concat(o.material ?? [])) for (const v of Object.values(m)) if (v?.isTexture) texs.add(v);
  });
  const done = new Map(); // 같은 그림을 여러 텍스처가 함께 쓰는 경우
  for (const t of texs) {
    if (t.isCompressedTexture) {
      while (t.mipmaps.length > 1 && Math.max(t.mipmaps[0].width, t.mipmaps[0].height) > compressedMax) t.mipmaps.shift();
      t.image = { ...t.image, width: t.mipmaps[0].width, height: t.mipmaps[0].height };
      continue;
    }
    if (done.has(t.source)) { await done.get(t.source); t.needsUpdate = true; continue; }
    const img = t.image;
    const big = Math.max(img?.width ?? 0, img?.height ?? 0);
    if (big <= max || !globalThis.createImageBitmap) continue;
    const k = max / big;
    const job = createImageBitmap(img, { resizeWidth: Math.max(1, Math.round(img.width * k)), resizeHeight: Math.max(1, Math.round(img.height * k)), resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
      .then((small) => { t.source.data = small; img.close?.(); })
      .catch(() => {}); // 못 줄이면 원래 그림 그대로
    done.set(t.source, job);
    await job;
    t.needsUpdate = true;
  }
}

/** 3D 화면 하나를 통째로 정리하고 그래픽 메모리를 돌려준다 (이 캔버스는 다시 쓸 수 없다) */
export function freeScene(renderer, scene) {
  renderer.setAnimationLoop(null);
  scene.traverse((o) => {
    o.geometry?.dispose();
    o.skeleton?.dispose();
    for (const m of [].concat(o.material ?? [])) {
      for (const v of Object.values(m)) if (v?.isTexture) v.dispose();
      m.dispose();
    }
  });
  scene.background?.dispose?.();
  scene.clear();
  renderer.dispose();
  renderer.forceContextLoss();
}
