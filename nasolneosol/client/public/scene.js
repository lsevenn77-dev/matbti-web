// 나솔너솔 3D 공간 (코드로 만든 저폴리 임시 자산)
// - 시안(따뜻한 저폴리 마을, SD 캐릭터) 방향을 따르되, 최종 3D 자산(GLB)이 오면 makeCharacter 만 교체한다.
// - 서버가 정한 구역(zone)에 따라 자리 배치, 자유 구경에서는 위치 동기화.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { Winter, isWinter } from './winter.js?v=3';
import { makeAdBoard } from './adboard.js?v=3';
import { gfxOptions, modelUrl, dropAfterUpload, eachLimit } from './phone.js?v=2';

// ───────── 캐릭터 3D 모델 미리 받기 · 기기에 보관 ─────────
// 모델(GLB, 개당 약 3.5MB)을 게임 화면이 열린 뒤에 받기 시작하면 몇 초 동안 캐릭터가 늦게 나온다.
// 대기열에 들어갈 때 prefetchModels() 로 미리 받아 두고, 게임 화면은 받아 둔 파일을 그대로 쓴다.
// 받은 파일은 브라우저 저장소(Cache Storage, MODEL_CACHE)에 보관해 다음에 앱을 열어도 다시 받지 않는다.
// 모델 주소는 파일마다 고유한 ID 라 주소가 같으면 내용도 같다. 모델을 바꾸면 주소가 바뀌어 새로 받는다.
const MODEL_WAIT_MS = 15000; // 이 시간 안에 모델을 못 받으면 코드 캐릭터를 대신 보인다
// 서비스 워커는 'nsns-models' 로 시작하는 캐시를 버전 교체 때 지우지 않는다 (sw.js)
export const MODEL_CACHE = 'nsns-models'; //        캐릭터 모델
const PROP_CACHE = 'nsns-models-props'; //         건물·소품 모델 (목록이 달라 정리를 따로 한다)
let modelPrefetch = null;

async function openModelCache(name = MODEL_CACHE) {
  try {
    return 'caches' in self ? await caches.open(name) : null;
  } catch {
    return null; // 사생활 보호 모드 등 저장소를 못 쓰면 매번 받는다
  }
}

/** 목록에 없는 예전 파일은 기기에서 지운다 */
function pruneCache(cache, urls) {
  const keep = new Set(urls.map((u) => new URL(u, location.href).href)); // 저장소의 주소는 늘 전체 주소다
  if (cache && keep.size) cache.keys().then((ks) => ks.forEach((req) => keep.has(req.url) || cache.delete(req))).catch(() => {});
}

/** 보관해 둔 파일이 있으면 그것을, 없으면 받아서 보관한 뒤 돌려준다 */
async function modelFile(url, cache) {
  const hit = cache && (await cache.match(url).catch(() => null));
  if (hit) return hit.arrayBuffer();
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  if (cache) await cache.put(url, r.clone()).catch(() => {}); // 저장 공간이 모자라면 보관만 건너뛴다
  return r.arrayBuffer();
}

/**
 * 캐릭터 모델 목록을 읽고 파일을 기기에 미리 받아 둔다.
 * 돌려주는 값: { 캐릭터: { spec, load() } }. load() 를 부를 때만 메모리로 읽는다
 * (12명분 약 40MB 를 들고 있으면 메모리가 적은 폰은 화면이 꺼진다)
 */
export function prefetchModels(mode) {
  modelPrefetch ??= Promise.all([
    fetch('/models/manifest.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
    openModelCache(),
  ]).then(([manifest, cache]) => {
    const light = gfxOptions().light;
    const files = {};
    for (const [cid, entry] of Object.entries(manifest)) {
      if (cid.startsWith('_')) continue;
      const spec = typeof entry === 'string' ? { url: entry } : entry;
      const url = modelUrl(spec, light);
      let stored = null;
      const store = () => (stored ??= cache ? storeModel(url, cache).catch(() => {}) : Promise.resolve()); // 실패하면 load() 에서 다시 받는다
      files[cid] = { spec, url, store, load: async () => { await stored; return modelFile(url, cache); } };
    }
    pruneCache(cache, Object.values(files).map((f) => f.url));
    return files;
  });
  // 이번 게임에 나올 캐릭터만 받아 둔다 (3:3 미니는 성별마다 앞의 3명: 서버 room.js 의 배정 순서). 공원에 나온 캐릭터는 그때 받는다
  if (mode) modelPrefetch.then((files) => Object.entries(files).forEach(([cid, f]) => (mode !== 'mini' || MINI_CAST.has(cid)) && f.store()));
  return modelPrefetch;
}
const MINI_CAST = new Set(['c01', 'c02', 'c03', 'c07', 'c08', 'c09']);
/** 메모리에 올리지 않고 기기 저장소에만 넣는다 */
async function storeModel(url, cache) {
  if (await cache.match(url)) return;
  const r = await fetch(url);
  if (r.ok) await cache.put(url, r);
}

// ───────── 월드 배치 (화면 위쪽이 -z) ─────────
// 마을 크기: 예전 배치의 1.5배 (집·길·개울·데이트 장소·울타리). 가운데 자기소개 마당과 가구·캐릭터 크기는 그대로
export const WORLD = { minX: -36, maxX: 36, minZ: -39, maxZ: 15 };
/** 개울 중심선 z (x 위치마다) */
export const streamZ = (x) => 1.5 * (-15.6 + Math.sin((x / 1.5) * 0.18) * 1.6);
export const ZONES = {
  lounge: { x: 0, z: 0, r: 4, label: '자기소개 마당' },
  stage: { x: 0, z: 2.2, r: 0.1, label: '자기소개 마당' },
  dorm_male: { x: -21, z: -2.2, r: 1.8, label: '남자 숙소' },
  dorm_female: { x: 21, z: -2.2, r: 1.8, label: '여자 숙소' },
};
// 데이트 그룹은 앞 번호부터 쓴다 (그룹이 적으면 앞쪽 장소만). zx·zz: 사람이 서는 자리(장소 중심과 다를 때)
const DATE_SPOTS = [
  { x: -31, z: -12, label: '캠프파이어', kind: 'campfire', rot: 0, zz: -13.2 }, // 불 뒤에 서서 불빛을 받는다
  { x: 31, z: -12, label: '벚꽃 벤치', kind: 'blossom', rot: 0 },
  { x: 24, z: -31.5, label: '그네', kind: 'swing', rot: 0 },
  { x: -24, z: -31.5, label: '테라스', kind: 'table', rot: 0 },
  { x: 0, z: -33, label: '언덕 정원', kind: 'table', rot: 0 },
  { x: 0, z: streamZ(0), label: '나무 다리', kind: 'bridge', rot: 0 },
];
DATE_SPOTS.forEach((s, i) => (ZONES[`date:${i}`] = { x: s.zx ?? s.x, z: s.zz ?? s.z, r: 1.4, label: s.label }));

export function zoneLabel(zone) {
  if (zone === 'free') return '숙소 마을';
  return ZONES[zone]?.label ?? '숙소 마을';
}

// ───────── 캐릭터 12종 외형 (시안 시트 기준, 슬롯 순서 = 가명 순서) ─────────
const SKIN = '#f6c7a1';
const LOOKS = {
  c01: { hair: 'spiky', hairC: '#7a4a2a', top: 'hoodie', topC: '#f2b829', bottom: 'pants', botC: '#27355a' }, // 태양
  c02: { hair: 'round', hairC: '#232020', top: 'jacket', topC: '#26324f', inner: '#f4f1ea', bottom: 'pants', botC: '#a9a49c', glasses: true }, // 우주
  c03: { hair: 'flat', hairC: '#262220', top: 'vest', topC: '#6f8a5b', inner: '#f4f1ea', bottom: 'pants', botC: '#2f5a33', brows: 'thick' }, // 강산
  c04: { hair: 'cap', hairC: '#262220', hatC: '#5b93d6', top: 'tee', topC: '#6fa3e0', bottom: 'pants', botC: '#27355a' }, // 하늘
  c05: { hair: 'curly', hairC: '#2b2420', top: 'stripe', topC: '#1f8079', inner: '#f4f1ea', bottom: 'shorts', botC: '#d8c7a5', smile: 'closed' }, // 바다
  c06: { hair: 'beanie', hairC: '#3a2a22', hatC: '#a8533a', top: 'tee', topC: '#b9583f', bottom: 'pants', botC: '#7d7a4f' }, // 노을
  c07: { hair: 'bob', hairC: '#2a2422', clip: '#f3a3b8', top: 'pinafore', topC: '#8fb2df', inner: '#f8f5ef', bottom: 'dress', botC: '#8fb2df' }, // 이슬
  c08: { hair: 'long', hairC: '#8a5434', top: 'tee', topC: '#d07a74', bottom: 'dress', botC: '#d07a74' }, // 장미
  c09: { hair: 'ponytail', hairC: '#262220', top: 'zip', topC: '#b79be0', bottom: 'pants', botC: '#4a474a', brows: 'sharp' }, // 보라
  c10: { hair: 'short', hairC: '#262220', top: 'overall', topC: '#e8b33f', inner: '#e8b33f', bottom: 'pants', botC: '#6f8f4f', overallC: '#6f8f4f' }, // 나래
  c11: { hair: 'buns', hairC: '#7a4a2a', top: 'tee', topC: '#f1e6cf', bottom: 'skirt', botC: '#7c7f3e', glasses: true }, // 미소
  c12: { hair: 'bunvisor', hairC: '#262220', hatC: '#f5c93a', top: 'tee', topC: '#f8e08a', bottom: 'shorts', botC: '#3d63a5', smile: 'closed' }, // 여름
};

const matCache = new Map();
function M(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, flatShading: true, ...opts }));
  return matCache.get(key);
}
function mesh(geo, color, { cast = true, receive = false, ...opts } = {}) {
  const m = new THREE.Mesh(geo, typeof color === 'string' ? M(color, opts) : color);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

export class GameScene {
  constructor(canvas, { onTapCharacter, onTapFloor, styles = null }) {
    this.canvas = canvas;
    this.styles = styles; // 꾸미기 색표 (서버 /api/info styles: 머리색·옷 색 아이디 → 색)
    this.onTapCharacter = onTapCharacter;
    this.onTapFloor = onTapFloor;
    // 폰(터치 기기)은 발열·배터리를 위해 해상도·그림자·프레임을 낮춘다
    this.mobile = matchMedia('(pointer: coarse)').matches;
    this.gfx = gfxOptions(this.mobile);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.gfx.antialias });
    this.renderer.setPixelRatio(this.gfx.dpr);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = this.gfx.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 220);
    this.camTarget = new THREE.Vector3(0, 0, 0);
    this.camLook = new THREE.Vector3(0, 0, 4);
    this.chars = new Map();
    this.raycaster = new THREE.Raycaster();
    this.clock = new THREE.Clock();
    this.speaking = new Set();
    this.localPos = null; // 자유 구경 중 내 예측 위치
    window.__nsnsScene = this; // 진단용
    this.models = {}; // characterId → gltf (최종 3D 자산). 없으면 코드 캐릭터 사용
    this.modelState = {}; // characterId → 'loading' | 'ready' | 'failed'
    this.manifestReady = false;
    this.buildWorld();
    if (isWinter()) {
      // 겨울: 쌓인 눈·내리는 눈·발자국·입김 (하늘은 시간대 색에 차갑게 섞음)
      this.winter = new Winter(this.scene);
      this.fpState = {};
      this.breathAt = new Map();
      this.syncWinterIndoor();
    }
    this.bindInput();
    this.loadModels();
    this.loadProps();
    this.resize();
    addEventListener('resize', () => this.resize());
    // 발열 줄이기 (화질은 그대로):
    //  1) 90·120Hz 화면 폰에서도 초당 60프레임까지만 그린다 (60Hz 폰은 변화 없음)
    //  2) 폰에서는 그림자 계산을 두 프레임에 한 번 한다 (그림자 모양·해상도는 같음)
    if (this.mobile) this.renderer.shadowMap.autoUpdate = false;
    let lastFrame = 0;
    this.frameNo = 0;
    this.tick = (now) => {
      if (this.mobile && now - lastFrame < this.gfx.minFrameMs) return;
      lastFrame = now;
      if (this.mobile && this.frameNo++ % 2 === 0) this.renderer.shadowMap.needsUpdate = true;
      this.frame();
    };
    this.running = false;
    this.resume();
  }

  /** 게임 화면을 떠나면 3D 그리기를 멈춘다 (대기 화면 뒤에서 계속 그리면 폰·PC가 매우 느려진다) */
  pause() {
    if (!this.running) return;
    this.running = false;
    this.renderer.setAnimationLoop(null);
  }
  resume() {
    if (this.running) return;
    this.running = true;
    this.clock.getDelta(); // 멈춰 있던 시간만큼 한꺼번에 움직이지 않게
    this.renderer.setAnimationLoop(this.tick);
  }

  /** GLTF 로더 (압축 텍스처 KTX2 지원: 폰 그래픽 메모리·발열 감소) */
  gltfLoader() {
    const l = new GLTFLoader();
    if (!this.ktx2) {
      this.ktx2 = new KTX2Loader().setTranscoderPath('/vendor/three-addons/libs/basis/').detectSupport(this.renderer);
    }
    l.setKTX2Loader(this.ktx2);
    l.setMeshoptDecoder(MeshoptDecoder); // 폰용 모델은 메시도 압축되어 있다
    return l;
  }

  // ───────── 월드 ─────────
  buildWorld() {
    const s = this.scene;
    // 하늘 그라데이션 + 노을빛 지평선 띠(마을 뒤쪽) + 밤하늘 별
    const sky = new THREE.Mesh(new THREE.SphereGeometry(160, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        top: { value: new THREE.Color('#5aa7ec') }, bottom: { value: new THREE.Color('#d9eefc') },
        glow: { value: new THREE.Color('#ff9a5a') }, glowI: { value: 0 }, stars: { value: 0 }, time: { value: 0 },
      },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: `uniform vec3 top; uniform vec3 bottom; uniform vec3 glow; uniform float glowI; uniform float stars; uniform float time; varying vec3 vDir;
        float hash(vec3 p){ p = fract(p*0.3183099+0.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
        void main(){
          float h = vDir.y;
          vec3 col = mix(bottom, top, clamp(h*2.2, 0.0, 1.0));
          // 노을: 지평선 근처가 해 지는 쪽(마을 뒤, -z)으로 갈수록 진하게
          float toward = max(dot(normalize(vec3(vDir.x, 0.0, vDir.z) + 1e-5), normalize(vec3(0.35, 0.0, -1.0))), 0.0);
          float band = exp(-max(h, 0.0) * 5.5) * smoothstep(-0.15, 0.02, h);
          col += glow * glowI * band * (0.3 + 0.7 * pow(toward, 2.5));
          // 별: 방향을 격자로 나눠 일부 칸에만 작은 점, 천천히 반짝임
          if (stars > 0.01) {
            vec3 p = vDir * 140.0;
            vec3 cell = floor(p);
            float r = hash(cell);
            float d = length(fract(p) - 0.5);
            float tw = 0.65 + 0.35 * sin(time * (1.5 + r * 3.0) + r * 40.0);
            float s = step(0.992, r) * smoothstep(0.16, 0.0, d) * tw * smoothstep(0.04, 0.3, h);
            col += vec3(1.0, 0.96, 0.88) * s * stars * 1.6;
          }
          gl_FragColor = vec4(col, 1.0);
        }`,
    }));
    s.add(sky);
    this.sky = sky;
    // 달 (밤에만)
    const moonTex = radialTexture('rgba(255,255,248,1)', 'rgba(220,230,255,0.35)');
    this.moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: moonTex, color: '#f4f2ff', transparent: true, opacity: 0, depthWrite: false, fog: false, toneMapped: false }));
    this.moon.position.set(-45, 62, -110);
    this.moon.scale.setScalar(16);
    s.add(this.moon);
    s.fog = new THREE.Fog('#d9eefc', 60, 140);

    this.hemi = new THREE.HemisphereLight('#fff6e8', '#7f9a62', 1.6);
    s.add(this.hemi);
    const sun = new THREE.DirectionalLight('#fff3dd', 2.4);
    sun.position.set(12, 22, 14);
    sun.castShadow = true;
    sun.shadow.mapSize.set(this.gfx.shadowMap, this.gfx.shadowMap);
    sun.shadow.camera.left = -22;
    sun.shadow.camera.right = 22;
    sun.shadow.camera.top = 22;
    sun.shadow.camera.bottom = -22;
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.04;
    s.add(sun, sun.target);
    this.sun = sun;

    // 잔디
    const ground = mesh(new THREE.PlaneGeometry(220, 200, 1, 1), '#8fc163', { cast: false, receive: true });
    ground.rotation.x = -Math.PI / 2;
    ground.name = 'floor';
    s.add(ground);
    this.floor = ground;
    // 블렌더로 구운 땅 그림자(AO): 집·나무·소품 둘레가 은은하게 어두워져 땅에 붙어 보인다 (해 방향과 무관)
    ground.material = ground.material.clone();
    new THREE.ImageLoader().load('/img/village-ao.png?v=2', (img) => {
      ground.material.aoMap = grayTexture(img);
      ground.material.aoMapIntensity = 1;
      ground.material.needsUpdate = true;
    });

    this.buildPath();
    // 집은 예전의 1.5배 (가구는 그대로라 안이 넉넉해진다). 3D 건물 모델이 붙으면 실제 안쪽 벽에 맞춰 가구·벽 충돌을 다시 잡는다 (refitHouse)
    this.buildHouse(-21, -3.3, '#3f5f97', '남자 숙소', { kind: 'dorm', accent: '#9fb7da', W: 13.5, D: 8.1 });
    this.buildHouse(21, -3.3, '#d9665a', '여자 숙소', { kind: 'dorm', accent: '#eab0bd', W: 13.5, D: 8.1 });
    this.buildHouse(0, -13.8, '#4f8a5b', '공용 라운지', { kind: 'lounge', W: 18, D: 9.9, backDoor: true });
    this.buildPlaza();
    this.buildFestoon();
    this.buildStream();
    this.buildFireflies();
    DATE_SPOTS.forEach((d) => this.buildDateSpot(d));
    this.buildNature();
  }

  buildPath() {
    // 불규칙 돌판 깔기
    const rng = mulberry(7);
    const stoneGeo = new THREE.CylinderGeometry(0.5, 0.52, 0.08, 6);
    const pts = [];
    const line = (ax, az, bx, bz, w) => {
      const len = Math.hypot(bx - ax, bz - az);
      for (let t = 0; t < len; t += 0.75) {
        for (let k = -w; k <= w; k += 0.95) {
          const nx = -(bz - az) / len;
          const nz = (bx - ax) / len;
          pts.push([ax + ((bx - ax) * t) / len + nx * k + (rng() - 0.5) * 0.3, az + ((bz - az) * t) / len + nz * k + (rng() - 0.5) * 0.3]);
        }
      }
    };
    line(-21, 2.4, 0, 0, 1);
    line(21, 2.4, 0, 0, 1);
    line(0, -4.5, 0, -21, 0.9);
    line(0, -25.8, 0, -33, 0.9);
    line(0, -27, -24, -25.5, 0.6);
    line(0, -27, 24, -25.5, 0.6);
    line(-24, -25.5, -24, -30, 0.5);
    line(24, -25.5, 24, -30, 0.5);
    // 숙소 앞을 돌아 캠프파이어·벚꽃 벤치로
    line(-21, 2.4, -31, 3, 0.6);
    line(-31, 3, -31, -9.2, 0.6);
    line(21, 2.4, 31, 3, 0.6);
    line(31, 3, 31, -9.2, 0.6);
    // 광장 원
    for (let r = 0; r <= 5.2; r += 0.85) {
      const n = Math.max(1, Math.round((r * Math.PI * 2) / 0.9));
      for (let i = 0; i < n; i++) pts.push([Math.cos((i / n) * 6.28) * r + (rng() - 0.5) * 0.2, Math.sin((i / n) * 6.28) * r + (rng() - 0.5) * 0.2]);
    }
    const shades = ['#c9b8a6', '#bfae9b', '#d3c3b1', '#b8a795'];
    const inst = new THREE.InstancedMesh(stoneGeo, M('#ffffff'), pts.length);
    inst.receiveShadow = true;
    const m4 = new THREE.Matrix4();
    const c = new THREE.Color();
    // 돌끼리 겹치는 곳에서 윗면 높이가 똑같으면 카메라가 움직일 때 두 색이 번갈아 깜빡인다(z-fighting).
    // 돌마다 높이를 0~1.5cm 씩 다르게 해서 겹친 면이 같은 평면에 놓이지 않게 한다. (배치는 그대로 두려고 난수는 따로)
    const lift = mulberry(91);
    pts.forEach(([x, z], i) => {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * 6.28);
      const sc = 0.85 + rng() * 0.35;
      m4.compose(new THREE.Vector3(x, 0.03 + lift() * 0.015, z), q, new THREE.Vector3(sc, 1, sc));
      inst.setMatrixAt(i, m4);
      inst.setColorAt(i, c.set(shades[Math.floor(rng() * shades.length)]));
    });
    this.scene.add(inst);
    // 돌길 아래 흙 바탕
    const dirt = mesh(new THREE.CircleGeometry(5.6, 28), '#cdbba3', { cast: false, receive: true });
    dirt.rotation.x = -Math.PI / 2;
    dirt.position.y = 0.01;
    this.scene.add(dirt);
  }

  /**
   * 들어갈 수 있는 건물 (숙소·공용 라운지).
   * - 앞벽에 문 틈, 안에 가구. 벽은 충돌 처리.
   * - 내 캐릭터가 안이나 뒤에 있으면 지붕·앞벽(cover)이 반투명해져 내부가 보인다.
   */
  buildHouse(x, z, roofC, sign, { kind = 'dorm', W = 9, D = 5.4, backDoor = false, accent = '#9fb7da' } = {}) {
    const g = new THREE.Group(); // 항상 보이는 부분 (바닥·뒷벽·옆벽·가구)
    const cover = new THREE.Group(); // 반투명 처리 대상 (지붕·앞벽·간판)
    const H = 2.6;
    const T = 0.24; // 벽 두께
    const doorW = 2.0;
    const colliders = [];
    const wallBox = (grp, cx, cz, w, d, color = '#f4e6cc', h = H) => {
      const m = mesh(new THREE.BoxGeometry(w, h, d), color, { receive: true });
      m.position.set(cx, h / 2 + 0.06, cz);
      grp.add(m);
      colliders.push({ minX: x + cx - w / 2, maxX: x + cx + w / 2, minZ: z + cz - d / 2, maxZ: z + cz + d / 2 });
      return m;
    };
    // 바닥 (나무)
    const floorM = mesh(new THREE.BoxGeometry(W, 0.08, D), '#d9b07c', { cast: false, receive: true });
    floorM.position.y = 0.04;
    g.add(floorM);
    for (let i = -Math.floor(W / 2); i <= Math.floor(W / 2); i++) {
      const line = mesh(new THREE.BoxGeometry(0.03, 0.005, D - 0.1), '#c49764', { cast: false });
      line.position.set(i, 0.085, 0);
      line.userData.plank = true;
      g.add(line);
    }
    // 벽
    // 벽은 모두 cover: 안이나 뒤에 있으면 벽 전체가 반투명해져 캐릭터가 가려지지 않는다
    if (backDoor) {
      const sw = (W - doorW) / 2;
      wallBox(cover, -(doorW / 2 + sw / 2), -D / 2, sw, T);
      wallBox(cover, doorW / 2 + sw / 2, -D / 2, sw, T);
    } else {
      wallBox(cover, 0, -D / 2, W, T);
    }
    wallBox(cover, -W / 2, 0, T, D);
    wallBox(cover, W / 2, 0, T, D);
    const fw = (W - doorW) / 2;
    wallBox(cover, -(doorW / 2 + fw / 2), D / 2, fw, T);
    wallBox(cover, doorW / 2 + fw / 2, D / 2, fw, T);
    const lintel = mesh(new THREE.BoxGeometry(doorW, 0.5, T), '#f4e6cc');
    lintel.position.set(0, H - 0.19, D / 2);
    cover.add(lintel);
    // 모서리 기둥
    for (const [px, pz] of [[-W / 2, D / 2], [W / 2, D / 2], [-W / 2, -D / 2], [W / 2, -D / 2], [-doorW / 2 - 0.1, D / 2], [doorW / 2 + 0.1, D / 2]]) {
      const post = mesh(new THREE.BoxGeometry(0.3, H + 0.1, 0.3), '#a8693a');
      post.position.set(px, (H + 0.1) / 2, pz);
      cover.add(post);
    }
    // 창문 (밤에는 불빛)
    const winMat = new THREE.MeshStandardMaterial({ color: '#a9d2ea', roughness: 0.3, emissive: '#ffd58a', emissiveIntensity: 0 });
    (this.windowMats ??= []).push(winMat);
    for (const wx of [-W / 2 + fw / 2 + 0.1, W / 2 - fw / 2 - 0.1]) {
      const frame = mesh(new THREE.BoxGeometry(1.5, 1.0, T + 0.04), '#5a3d28');
      frame.position.set(wx, 1.55, D / 2);
      const glass = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.78, T + 0.06), winMat);
      glass.position.copy(frame.position);
      cover.add(frame, glass);
    }
    // 지붕 (박공)
    const roofShape = new THREE.Shape();
    roofShape.moveTo(-D / 2 - 0.8, 0);
    roofShape.lineTo(0, 1.8);
    roofShape.lineTo(D / 2 + 0.8, 0);
    roofShape.lineTo(-D / 2 - 0.8, 0);
    const roof = mesh(new THREE.ExtrudeGeometry(roofShape, { depth: W + 1.2, bevelEnabled: false }), roofC);
    roof.rotation.y = Math.PI / 2;
    roof.position.set(-(W + 1.2) / 2, H + 0.06, 0);
    cover.add(roof);
    // 간판
    const signTex = labelTexture(sign, { size: 64, bg: '#6b4428', color: '#fbeedd', pad: 26, radius: 14 });
    const signM = new THREE.Mesh(new THREE.PlaneGeometry(2.1, (2.1 * signTex.image.height) / signTex.image.width), new THREE.MeshBasicMaterial({ map: signTex, transparent: true }));
    signM.position.set(0, H + 0.45, D / 2 + 0.14);
    cover.add(signM);
    // 문 옆 등 (밤에 켜짐)
    for (const lx of [-doorW / 2 - 0.45, doorW / 2 + 0.45]) {
      const lamp = mesh(new THREE.BoxGeometry(0.26, 0.4, 0.26), '#fff1c9', { emissive: '#ffd27a', emissiveIntensity: 0.4 });
      lamp.position.set(lx, 1.95, D / 2 + 0.25);
      cover.add(lamp);
      lamp.userData.isLamp = true;
    }
    // 가구
    if (kind === 'dorm') {
      const n = 3;
      for (let i = 0; i < n; i++) {
        const bx = -W / 2 + 1.3 + i * ((W - 2.6) / (n - 1));
        const frame = mesh(new THREE.BoxGeometry(1.3, 0.35, 2.1), '#a8693a');
        frame.position.set(bx, 0.25, -D / 2 + 1.25);
        const mat = mesh(new THREE.BoxGeometry(1.2, 0.18, 2.0), '#fbf7ee');
        mat.position.set(bx, 0.5, -D / 2 + 1.25);
        const blanket = mesh(new THREE.BoxGeometry(1.24, 0.1, 1.3), i % 2 ? accent : '#f2c57c');
        blanket.position.set(bx, 0.62, -D / 2 + 1.6);
        const pillow = mesh(new THREE.BoxGeometry(0.8, 0.14, 0.35), '#ffffff');
        pillow.position.set(bx, 0.66, -D / 2 + 0.5);
        for (const m of [frame, mat, blanket, pillow]) m.userData.furn = 'bed';
        g.add(frame, mat, blanket, pillow);
        colliders.push({ minX: x + bx - 0.65, maxX: x + bx + 0.65, minZ: z - D / 2, maxZ: z - D / 2 + 2.3 });
      }
      const rug = mesh(new THREE.CylinderGeometry(1.5, 1.5, 0.02, 24), accent, { cast: false, receive: true });
      rug.position.set(0, 0.1, 0.7);
      rug.scale.z = 0.6;
      g.add(rug);
    } else {
      // 공용 라운지: 양옆 소파 + 테이블 + 화분 (가운데 통로는 비움)
      for (const sx of [-1, 1]) {
        const base = mesh(new THREE.BoxGeometry(1.0, 0.45, 2.6), '#e98a5d');
        base.position.set(sx * (W / 2 - 0.9), 0.3, 0);
        const back = mesh(new THREE.BoxGeometry(0.3, 0.6, 2.6), '#d9774c');
        back.position.set(sx * (W / 2 - 0.45), 0.7, 0);
        const table = mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.06, 12), '#fff8ec');
        table.position.set(sx * (W / 2 - 2.0), 0.55, 0);
        const leg = mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.5, 6), '#7d4c27');
        leg.position.set(sx * (W / 2 - 2.0), 0.28, 0);
        base.userData.furn = back.userData.furn = 'sofa';
        table.userData.furn = leg.userData.furn = 'table';
        g.add(base, back, table, leg);
        colliders.push({ minX: x + sx * (W / 2 - 0.9) - 0.5, maxX: x + sx * (W / 2 - 0.9) + 0.5, minZ: z - 1.3, maxZ: z + 1.3 });
        const pot = mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.35, 8), '#c97b63');
        pot.position.set(sx * (W / 2 - 0.5), 0.2, -D / 2 + 0.5);
        const plant = mesh(new THREE.IcosahedronGeometry(0.45, 0), '#5f9b43');
        plant.position.set(sx * (W / 2 - 0.5), 0.75, -D / 2 + 0.5);
        g.add(pot, plant);
      }
      const rug = mesh(new THREE.BoxGeometry(2.2, 0.02, D - 0.6), '#f3d9c4', { cast: false, receive: true });
      rug.position.y = 0.1;
      g.add(rug);
    }
    // 화단 (밖)
    for (const fx of [-W / 2 + 1.4, W / 2 - 1.4]) {
      const box = mesh(new THREE.BoxGeometry(1.8, 0.45, 0.7), '#a8693a');
      box.position.set(fx, 0.22, D / 2 + 0.8);
      box.userData.planter = true;
      g.add(box);
      for (let i = -1; i <= 1; i++) {
        const b2 = mesh(new THREE.IcosahedronGeometry(0.36, 0), '#5e9d4a');
        b2.position.set(fx + i * 0.5, 0.6, D / 2 + 0.8);
        b2.userData.planter = true;
        g.add(b2);
      }
      (this.planterSpots ??= []).push({ g, x: fx, z: D / 2 + 0.8 });
      colliders.push({ minX: x + fx - 0.9, maxX: x + fx + 0.9, minZ: z + D / 2 + 0.45, maxZ: z + D / 2 + 1.15 });
    }
    g.position.set(x, 0, z);
    cover.position.set(x, 0, z);
    cover.traverse((o) => {
      if (o.material && !this.windowMats.includes(o.material)) {
        o.material = o.material.clone();
        o.material.transparent = true;
      }
    });
    this.scene.add(g, cover);
    cover.traverse((o) => o.userData.isLamp && (this.lampMats ??= new Set()).add(o.material));
    (this.colliders ??= []).push(...colliders);
    (this.houses ??= []).push({ cover, g, floorM, colliders, backDoor, sign: signM, kind, W, D, H, name: sign, x, z, minX: x - W / 2, maxX: x + W / 2, minZ: z - D / 2, maxZ: z + D / 2, fade: 1 });
  }

  buildPlaza() {
    // 자기소개용 의자 반원 (12석)
    this.chairs = [];
    for (let i = 0; i < 12; i++) {
      const a = Math.PI * (0.06 + (0.88 * i) / 11);
      const x = -Math.cos(a) * 4.6;
      const z = 1.6 - Math.sin(a) * 3.4;
      const ch = new THREE.Group();
      const seat = mesh(new THREE.BoxGeometry(0.7, 0.1, 0.65), '#a8693a');
      seat.position.y = 0.45;
      const back = mesh(new THREE.BoxGeometry(0.7, 0.6, 0.08), '#a8693a');
      back.position.set(0, 0.8, 0.3);
      ch.add(seat, back);
      for (const [lx, lz] of [[-0.3, -0.27], [0.3, -0.27], [-0.3, 0.27], [0.3, 0.27]]) {
        const leg = mesh(new THREE.BoxGeometry(0.07, 0.45, 0.07), '#8a5530');
        leg.position.set(lx, 0.22, lz);
        ch.add(leg);
      }
      ch.position.set(x, 0, z);
      ch.rotation.y = Math.atan2(0 - x, 2.2 - z) + Math.PI;
      this.scene.add(ch);
      this.chairs.push({ x, z });
    }
    // 이정표
    const post = mesh(new THREE.BoxGeometry(0.18, 2.2, 0.18), '#8a5530');
    post.position.set(5.6, 1.1, -4);
    this.scene.add(post);
    ['개울 · 다리 →', '테라스 · 그네 →'].forEach((t, i) => {
      const tex = labelTexture(t, { size: 40, bg: '#c58a52', color: '#fff8ec', pad: 14, radius: 6 });
      const sgn = new THREE.Mesh(new THREE.PlaneGeometry(1.7, (1.7 * tex.image.height) / tex.image.width), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
      sgn.position.set(5.6, 1.85 - i * 0.5, -3.88);
      this.scene.add(sgn);
    });
    // 가로등
    for (const [x, z] of [[-5.5, -3], [5.5, 2.5], [-5.5, 2.5], [-7.8, -19.6], [7.8, -19.6], [-3, -27.6], [3, -27.6], [-13.5, 1.9], [13.5, 1.9], [-34.2, -10.6], [34.2, -10.6], [-21.5, -28.5], [21.5, -28.5]]) this.lampPost(x, z);
    // 광고 배너 간판 2개: 자기소개 마당 뒤 양쪽, 마당 가운데를 바라보게
    for (const [slot, ax] of [[1, -9.2], [2, 9.2]]) {
      const ad = makeAdBoard({ slot });
      const az = -5.8, ar = Math.atan2(-ax, -az);
      ad.position.set(ax, 0, az);
      ad.rotation.y = ar;
      this.scene.add(ad);
      for (const lx of [-1.65, 0, 1.65]) {
        const cx = ax + Math.cos(ar) * lx, cz = az - Math.sin(ar) * lx;
        (this.colliders ??= []).push({ minX: cx - 0.45, maxX: cx + 0.45, minZ: cz - 0.45, maxZ: cz + 0.45 });
      }
    }
  }

  /** 자기소개 마당 둘레 전구줄: 해가 지면 따뜻한 색 전구가 켜진다 (실제 조명 대신 가산 합성 번짐) */
  buildFestoon() {
    const poles = [[-6.4, -3.6], [6.4, -3.6], [6.6, 4.2], [-6.6, 4.2]];
    for (const [x, z] of poles) {
      const p = mesh(new THREE.CylinderGeometry(0.06, 0.08, 3.0, 6), '#4a3a30');
      p.position.set(x, 1.5, z);
      this.scene.add(p);
    }
    // 전구줄 아래 마당을 비추는 따뜻한 불빛 (밤에만 켜짐, 장면 전체에 하나)
    this.plazaLight = new THREE.PointLight('#ffbb77', 0, 15, 1.4);
    this.plazaLight.position.set(0, 3.6, 0.4);
    this.scene.add(this.plazaLight);
    // 엔딩 커플 스포트라이트 (조명 개수가 바뀌면 셰이더를 다시 만들어 끊기므로 처음부터 두고 꺼 둔다)
    this.stageSpot = new THREE.SpotLight('#fff0d8', 0, 18, 0.5, 0.55, 1.2);
    this.stageSpot.position.set(0, 10, 4);
    this.stageSpot.target.position.set(0, 0, 2);
    // 커플 얼굴을 앞에서 부드럽게 채우는 빛 (위 스포트라이트만 있으면 얼굴이 하얗게 뜨고 평평해 보인다)
    this.stageFill = new THREE.PointLight('#ffe9d6', 0, 9, 1.5);
    this.stageFill.position.set(0, 2.2, 5.5);
    this.scene.add(this.stageSpot, this.stageSpot.target, this.stageFill);
    const halo = radialTexture('rgba(255,240,200,1)', 'rgba(255,190,120,0.5)');
    const colors = ['#ffe6a8', '#ffc27a', '#ffb3c4', '#ffe6a8', '#fff2cf'];
    this.festoon = [];
    const wireMat = new THREE.LineBasicMaterial({ color: '#3b302a' });
    const bulbGeo = new THREE.SphereGeometry(0.07, 8, 6);
    // 뒤쪽 · 왼쪽 · 오른쪽 세 줄 (앞쪽은 카메라 시야를 가리지 않게 비움)
    for (const [a, b] of [[0, 1], [0, 3], [1, 2]]) {
      const [x1, z1] = poles[a];
      const [x2, z2] = poles[b];
      const pts = [];
      const N = 28;
      for (let i = 0; i <= N; i++) {
        const f = i / N;
        pts.push(new THREE.Vector3(x1 + (x2 - x1) * f, 2.95 - Math.sin(Math.PI * f) * 0.55, z1 + (z2 - z1) * f));
      }
      this.scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), wireMat));
      for (let i = 2; i < N; i += 2) {
        const c = colors[(i / 2) % colors.length];
        const bulb = new THREE.Mesh(bulbGeo, new THREE.MeshBasicMaterial({ color: '#6e6050', toneMapped: false }));
        bulb.position.copy(pts[i]).y -= 0.08;
        const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, color: c, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
        glow.position.copy(bulb.position);
        glow.scale.setScalar(0.75);
        glow.renderOrder = 6;
        glow.visible = false;
        this.scene.add(bulb, glow);
        this.festoon.push({ bulb, glow, on: new THREE.Color(c), off: new THREE.Color('#6e6050'), k: this.festoon.length });
      }
    }
  }

  /** 개울가·정원 반딧불: 밤에만 천천히 떠다닌다 */
  buildFireflies() {
    const N = this.mobile ? 36 : 60;
    const rng = mulberry(29);
    const pos = new Float32Array(N * 3);
    this.flies = [];
    for (let i = 0; i < N; i++) {
      // 개울(z≈-15) 둘레와 데이트 장소 쪽에 모이게
      const x = -39 + rng() * 78;
      const z = -36 + rng() * 21;
      this.flies.push({ x, z, y: 0.4 + rng() * 1.6, p: rng() * 10, s: 0.3 + rng() * 0.5 });
      pos.set([x, 1, z], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.fireflies = new THREE.Points(geo, new THREE.PointsMaterial({
      map: radialTexture('rgba(255,255,210,1)', 'rgba(210,255,140,0.55)'), color: '#d8ff9a', size: 0.32, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
    }));
    this.fireflies.visible = false;
    this.fireflies.renderOrder = 7;
    this.scene.add(this.fireflies);
  }

  lampPost(x, z) {
    const p = mesh(new THREE.CylinderGeometry(0.07, 0.09, 1.8, 6), '#3c3530');
    p.position.set(x, 0.9, z);
    const head = mesh(new THREE.BoxGeometry(0.32, 0.4, 0.32), '#fff2c6', { emissive: '#ffd27a', emissiveIntensity: 0.5 });
    head.position.set(x, 1.95, z);
    (this.lampMats ??= new Set()).add(head.material);
    const cap = mesh(new THREE.ConeGeometry(0.28, 0.2, 4), '#3c3530');
    cap.position.set(x, 2.25, z);
    cap.rotation.y = Math.PI / 4;
    this.scene.add(p, head, cap);
    const glow = this.lampGlow(x, z, 1.95);
    (this.lampPosts ??= []).push({ x, z, pole: p, head, cap, ...glow, order: this.lampPosts?.length ?? 0 });
  }

  /** 가로등 불빛: 등 둘레 번짐(halo) + 바닥에 떨어지는 따뜻한 빛 웅덩이. 실제 조명 대신 가산 합성(모바일 부담 없이) */
  lampGlow(x, z, y) {
    this.lampTex ??= {
      halo: radialTexture('rgba(255,236,190,1)', 'rgba(255,196,110,0.45)'),
      pool: radialTexture('rgba(255,214,150,0.9)', 'rgba(255,190,110,0.35)'),
    };
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.lampTex.halo, color: '#ffc77e', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    halo.position.set(x, y, z);
    halo.scale.setScalar(1.9);
    halo.renderOrder = 6;
    halo.visible = false;
    const pool = new THREE.Mesh(
      new THREE.CircleGeometry(2.6, 40),
      new THREE.MeshBasicMaterial({ map: this.lampTex.pool, color: '#ffb468', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(x, 0.045, z);
    pool.renderOrder = 2;
    pool.visible = false;
    this.scene.add(halo, pool);
    return { halo, pool };
  }

  /** 랜턴 모델(텍스처 한 장)의 유리 부분만 밤에 빛나게: 랜턴 높이대 + 밝은 텍스처 픽셀에만 발광을 더한다 */
  makeLanternGlow(prop) {
    this.lampUniform ??= { value: 0 };
    const u = this.lampUniform;
    prop.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox;
      const h = Math.max(1e-4, bb.max.y - bb.min.y);
      // 등이 있는 높이: 모델 높이의 약 76%~93% 구간
      const lo = bb.min.y + h * 0.74;
      const hi = bb.min.y + h * 0.93;
      o.material.onBeforeCompile = (sh) => {
        sh.uniforms.uLamp = u;
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nvarying float vLampY;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLampY = position.y;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>\nvarying float vLampY;\nuniform float uLamp;`)
          .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            float lampBand = smoothstep(${lo.toFixed(4)}, ${(lo + h * 0.04).toFixed(4)}, vLampY) * (1.0 - smoothstep(${(hi - h * 0.03).toFixed(4)}, ${hi.toFixed(4)}, vLampY));
            float lampLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
            float lampGlass = lampBand * smoothstep(0.32, 0.62, lampLum) * uLamp;
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.0, 0.82, 0.55), lampGlass);
            totalEmissiveRadiance += vec3(1.0, 0.66, 0.28) * lampGlass * 2.2;`);
      };
      o.material.customProgramCacheKey = () => 'lantern-glow';
      o.material.needsUpdate = true;
    });
  }

  /** 가로등 켜기: 어두워지면 하나씩 차례로 켜지고, 밤에는 은은하게 살짝 일렁인다 */
  updateLamps(level, t) {
    if (this.lampUniform) this.lampUniform.value = Math.max(0, Math.min(1, (level - 0.7) / 1.5));
    for (const l of this.lampPosts ?? []) {
      const on = Math.max(0, Math.min(1, (level - 0.75 - (l.order % 5) * 0.07) / 1.3));
      const flick = on > 0 ? 0.96 + 0.04 * Math.sin(t * 2.3 + l.order * 1.7) : 1;
      l.halo.visible = l.pool.visible = on > 0.01;
      l.halo.material.opacity = on * 0.8 * flick;
      l.pool.material.opacity = on * 0.95 * flick;
    }
    // 전구줄: 가로등보다 조금 먼저, 한 알씩 차례로 켜지고 은은하게 숨 쉬듯
    for (const f of this.festoon ?? []) {
      const on = Math.max(0, Math.min(1, (level - 0.6 - (f.k % 7) * 0.05) / 1.1));
      const pulse = 0.85 + 0.15 * Math.sin(t * 1.6 + f.k * 0.9);
      f.bulb.material.color.lerpColors(f.off, f.on, on);
      f.glow.visible = on > 0.01;
      f.glow.material.opacity = on * 0.9 * pulse;
    }
    if (this.plazaLight) this.plazaLight.intensity = Math.max(0, Math.min(1, (level - 0.6) / 1.6)) * 20;
    // 반딧불
    const night = this.nightLevel ?? 0;
    if (this.fireflies) {
      this.fireflies.visible = night > 0.05;
      if (this.fireflies.visible) {
        this.fireflies.material.opacity = Math.min(1, night * 1.2) * (0.75 + 0.25 * Math.sin(t * 0.7));
        const arr = this.fireflies.geometry.attributes.position.array;
        this.flies.forEach((f, i) => {
          arr[i * 3] = f.x + Math.sin(t * f.s + f.p) * 1.2;
          arr[i * 3 + 1] = f.y + Math.sin(t * f.s * 1.7 + f.p * 2) * 0.35;
          arr[i * 3 + 2] = f.z + Math.cos(t * f.s * 0.8 + f.p) * 1.2;
        });
        this.fireflies.geometry.attributes.position.needsUpdate = true;
      }
    }
    this.sky.material.uniforms.time.value = t;
    // 캠프파이어: 늘 타오르고, 어두울수록 불빛이 세다
    const dark = Math.max(0, Math.min(1, (level - 0.3) / 2.5));
    for (const f of this.campfires ?? []) {
      const fl = 0.85 + 0.15 * Math.sin(t * 9.1) * Math.sin(t * 5.3 + 1);
      f.flames.forEach((m, i) => {
        m.scale.set(1, fl + 0.06 * Math.sin(t * (7 + i * 2)), 1);
        m.rotation.y = t * (0.6 + i * 0.4);
      });
      f.light.intensity = (3 + dark * 14) * fl;
      f.glow.material.opacity = (0.35 + dark * 0.55) * fl;
    }
    // 벚꽃잎: 천천히 흔들리며 떨어진다
    for (const ps of this.petalSets ?? []) {
      const arr = ps.pts.geometry.attributes.position.array;
      ps.petals.forEach((q, i) => {
        q.y -= 0.004 + 0.003 * Math.sin(q.p);
        if (q.y < 0.05) q.y = 3.6;
        arr[i * 3] = q.x + Math.sin(t * 0.9 + q.p) * 0.35;
        arr[i * 3 + 1] = q.y;
        arr[i * 3 + 2] = q.z + Math.cos(t * 0.7 + q.p) * 0.25;
      });
      ps.pts.geometry.attributes.position.needsUpdate = true;
    }
  }

  buildStream() {
    // 굽이치는 개울 (z ≈ -15 근처)
    const pts = [];
    for (let x = -60; x <= 60; x += 2) pts.push(new THREE.Vector3(x, 0.02, streamZ(x)));
    const curve = new THREE.CatmullRomCurve3(pts);
    const geo = new THREE.BufferGeometry();
    const pos = [];
    const N = 120;
    for (let i = 0; i < N; i++) {
      const a = curve.getPoint(i / N);
      const b = curve.getPoint((i + 1) / N);
      const w = 1.5;
      pos.push(a.x, 0.04, a.z - w, b.x, 0.04, b.z - w, a.x, 0.04, a.z + w, b.x, 0.04, b.z - w, b.x, 0.04, b.z + w, a.x, 0.04, a.z + w);
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    const water = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: isWinter() ? '#a9d4ee' : '#4c9ee8', roughness: 0.25, metalness: 0.05, side: THREE.DoubleSide }));
    water.material.userData.noSnow = true; // 겨울엔 언 개울 색 그대로
    water.receiveShadow = true;
    this.scene.add(water);
    this.water = water;
    // 돌 둑
    const rng = mulberry(11);
    for (let i = 0; i < 70; i++) {
      const t = i / 70;
      const p = curve.getPoint(t);
      for (const side of [-1, 1]) {
        if (Math.abs(p.x) < 1.8) continue;
        const rz = p.z + side * 1.9;
        // 데이트 장소(데크·의자)와 겹치는 돌은 두지 않는다
        if (DATE_SPOTS.some((d) => d.kind !== 'bridge' && Math.hypot(d.x - p.x, d.z - rz) < 3.2)) continue;
        const r = mesh(new THREE.DodecahedronGeometry(0.35 + rng() * 0.3, 0), rng() < 0.5 ? '#9a9a96' : '#a9a7a1', { receive: true });
        r.position.set(p.x + (rng() - 0.5) * 0.6, 0.12, p.z + side * (1.75 + rng() * 0.3));
        r.scale.y = 0.55;
        r.rotation.set(rng(), rng() * 6, rng());
        this.scene.add(r);
        (this.rockMeshes ??= []).push(r);
      }
    }
  }

  buildDateSpot(d) {
    const g = new THREE.Group();
    if (d.kind === 'campfire') {
      // 돌 둘레 + 장작 + 불꽃(밤에 더 밝게, 일렁임) + 양옆 통나무 의자
      const ring = new THREE.Group();
      for (let k = 0; k < 10; k++) {
        const st = mesh(new THREE.DodecahedronGeometry(0.22, 0), k % 2 ? '#8e8a84' : '#a3a09a', { receive: true });
        st.position.set(Math.cos(k * 0.628) * 0.85, 0.12, Math.sin(k * 0.628) * 0.85);
        st.userData.codePit = true; // 3D 모닥불 모델이 오면 숨김
        ring.add(st);
      }
      for (let k = 0; k < 4; k++) {
        const log = mesh(new THREE.CylinderGeometry(0.09, 0.09, 1.1, 6), '#6b4426');
        log.rotation.z = Math.PI / 2 - 0.35;
        log.rotation.y = (k * Math.PI) / 4;
        log.position.y = 0.25;
        log.userData.codePit = true;
        ring.add(log);
      }
      const flames = [];
      for (const [r, h, c, y] of [[0.42, 1.1, '#ff8a2a', 0.65], [0.28, 0.9, '#ffc23d', 0.6], [0.16, 0.6, '#fff1a6', 0.5]]) {
        const f = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.9, toneMapped: false }));
        f.position.y = y;
        f.userData.keep = true;
        ring.add(f);
        flames.push(f);
      }
      for (const o of ring.children) o.userData.keep = true;
      g.add(ring);
      for (const sx of [-1, 1]) {
        const seat = mesh(new THREE.CylinderGeometry(0.3, 0.3, 1.9, 8), '#8a5a33');
        seat.rotation.x = Math.PI / 2;
        seat.position.set(sx * 1.7, 0.3, 0.2);
        seat.userData.keep = true;
        g.add(seat);
      }
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture('rgba(255,220,150,1)', 'rgba(255,140,60,0.5)'), color: '#ffae5c', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
      glow.position.y = 0.9;
      glow.scale.setScalar(3.2);
      glow.userData.keep = true;
      g.add(glow);
      const light = new THREE.PointLight('#ff9a4a', 6, 9, 1.6);
      light.position.y = 1.2;
      g.add(light);
      (this.campfires ??= []).push({ flames, glow, light });
      (this.colliders ??= []).push({ minX: d.x - 0.95, maxX: d.x + 0.95, minZ: d.z - 0.95, maxZ: d.z + 0.95 });
    } else if (d.kind === 'blossom') {
      // 벚꽃나무 + 벤치(소품이 있으면 소품으로) + 떨어지는 꽃잎
      const tree = new THREE.Group();
      const trunk = mesh(new THREE.CylinderGeometry(0.2, 0.32, 2.8, 7), '#6e4a32');
      trunk.position.y = 1.4;
      tree.add(trunk);
      for (const [rz, ry] of [[0.7, 0], [-0.75, 1.2], [0.6, 2.4]]) {
        const br = mesh(new THREE.CylinderGeometry(0.08, 0.12, 1.4, 6), '#6e4a32');
        br.position.set(Math.sin(ry) * 0.35, 2.6, Math.cos(ry) * 0.2);
        br.rotation.set(0, ry, rz);
        tree.add(br);
      }
      // 작은 꽃송이 여러 개로 풍성하게 (색을 조금씩 다르게)
      const pinks = ['#f7b6c9', '#f9c8d6', '#f3a3bd', '#fbd5e0', '#ffe1ea'];
      const rr = mulberry(57);
      for (let k = 0; k < 16; k++) {
        const a = rr() * Math.PI * 2;
        const rad = 0.4 + rr() * 1.4;
        const leaf = mesh(new THREE.IcosahedronGeometry(0.5 + rr() * 0.35, 0), pinks[k % pinks.length], { emissive: '#ff9ec0', emissiveIntensity: 0.15 });
        leaf.position.set(Math.cos(a) * rad, 2.9 + rr() * 1.1 - rad * 0.25, Math.sin(a) * rad * 0.8);
        leaf.rotation.set(rr(), rr(), rr());
        tree.add(leaf);
      }
      const carpet = new THREE.Mesh(new THREE.CircleGeometry(2.4, 32), new THREE.MeshStandardMaterial({ color: '#f6b8cb', transparent: true, opacity: 0.55, roughness: 1, depthWrite: false }));
      carpet.rotation.x = -Math.PI / 2;
      carpet.position.set(0, 0.03, 0.4);
      tree.add(carpet);
      tree.position.set(0, 0, -1.9);
      tree.traverse((o) => (o.userData.keep = true));
      for (const o of tree.children) if (o !== carpet) o.userData.codeTree = true; // 3D 벚꽃나무 모델이 오면 숨김
      g.add(tree);
      const seat = mesh(new THREE.BoxGeometry(2.4, 0.12, 0.7), '#a8693a');
      seat.position.y = 0.5;
      const back = mesh(new THREE.BoxGeometry(2.4, 0.5, 0.1), '#a8693a');
      back.position.set(0, 0.85, -0.32);
      g.add(seat, back);
      const N = 40;
      const pos = new Float32Array(N * 3);
      const petals = [];
      for (let i = 0; i < N; i++) petals.push({ x: (Math.random() - 0.5) * 4, y: Math.random() * 3.6, z: -1.9 + (Math.random() - 0.5) * 3, p: Math.random() * 6 });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: '#ffc6d6', size: 0.2, transparent: true, opacity: 0.95, depthWrite: false }));
      pts.userData.keep = true;
      g.add(pts);
      (this.petalSets ??= []).push({ pts, petals });
      (this.colliders ??= []).push({ minX: d.x - 0.5, maxX: d.x + 0.5, minZ: d.z - 2.6 - 0.6, maxZ: d.z - 1.2 - 0.6 });
    } else if (d.kind === 'bench' || d.kind === 'swing') {
      const seat = mesh(new THREE.BoxGeometry(2.4, 0.12, 0.7), '#a8693a');
      seat.position.y = 0.5;
      const back = mesh(new THREE.BoxGeometry(2.4, 0.5, 0.1), '#a8693a');
      back.position.set(0, 0.85, -0.32);
      g.add(seat, back);
      for (const lx of [-1, 1]) {
        const leg = mesh(new THREE.BoxGeometry(0.12, 0.5, 0.6), '#7d4c27');
        leg.position.set(lx, 0.25, 0);
        g.add(leg);
      }
      if (d.kind === 'swing') {
        seat.position.y = 0.6;
        back.position.y = 0.95;
        for (const lx of [-1.5, 1.5]) {
          const pole = mesh(new THREE.BoxGeometry(0.16, 3, 0.16), '#7d4c27');
          pole.position.set(lx, 1.5, -0.1);
          g.add(pole);
        }
        const top = mesh(new THREE.BoxGeometry(3.3, 0.18, 0.2), '#7d4c27');
        top.position.set(0, 3, -0.1);
        g.add(top);
      }
    } else if (d.kind === 'bridge') {
      const deck = mesh(new THREE.BoxGeometry(3, 0.2, 4.2), '#b37643');
      deck.position.y = 0.45;
      g.add(deck);
      for (const lx of [-1.45, 1.45]) {
        const rail = mesh(new THREE.BoxGeometry(0.1, 0.1, 4.2), '#8a5530');
        rail.position.set(lx, 1.15, 0);
        g.add(rail);
        for (let k = -2; k <= 2; k++) {
          const p = mesh(new THREE.BoxGeometry(0.14, 0.75, 0.14), '#8a5530');
          p.position.set(lx, 0.8, k);
          g.add(p);
        }
      }
    } else {
      const deck = mesh(new THREE.CylinderGeometry(2.4, 2.4, 0.15, 8), '#c79b6a', { receive: true });
      deck.userData.keep = true;
      deck.position.y = 0.07;
      const top = mesh(new THREE.CylinderGeometry(0.65, 0.65, 0.08, 10), '#fff8ec');
      top.position.y = 0.78;
      const leg = mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.7, 6), '#7d4c27');
      leg.position.y = 0.4;
      g.add(deck, top, leg);
      for (let k = 0; k < 6; k++) {
        const pot = mesh(new THREE.IcosahedronGeometry(0.28, 0), k % 2 ? '#f2a585' : '#6faa4d');
        pot.userData.keep = true;
        pot.position.set(Math.cos(k * 1.05) * 2.2, 0.3, Math.sin(k * 1.05) * 2.2 - 0.4);
        if (Math.sin(k * 1.05) > 0.3) continue; // 카메라 쪽은 비워 둔다
        g.add(pot);
      }
    }
    g.position.set(d.x, 0, d.z - (d.kind === 'bench' || d.kind === 'swing' || d.kind === 'blossom' ? 0.6 : 0));
    g.rotation.y = d.rot;
    this.scene.add(g);
    (this.dateSpotGroups ??= []).push({ g, d });
  }

  buildNature() {
    const rng = mulberry(3);
    const tree = (x, z, s = 1) => {
      const g = new THREE.Group();
      const trunk = mesh(new THREE.CylinderGeometry(0.18 * s, 0.28 * s, 1.6 * s, 6), '#7a5232');
      trunk.position.y = 0.8 * s;
      g.add(trunk);
      const greens = ['#6faa4d', '#7fb85a', '#5f9b43'];
      for (let k = 0; k < 3; k++) {
        const leaf = mesh(new THREE.IcosahedronGeometry((0.95 + rng() * 0.4) * s, 0), greens[k % 3]);
        leaf.position.set((rng() - 0.5) * 0.9 * s, (1.9 + k * 0.55) * s, (rng() - 0.5) * 0.9 * s);
        leaf.rotation.set(rng(), rng(), rng());
        g.add(leaf);
      }
      g.position.set(x, 0, z);
      // 카메라 시야를 가릴 때 반투명하게 하려고 나무마다 재질을 따로 둔다
      g.traverse((o) => {
        if (o.material) {
          o.material = o.material.clone();
          o.material.transparent = true;
        }
      });
      this.scene.add(g);
      (this.trees ??= []).push({ g, x, z, s, r: 1.4 * s, fade: 1 });
    };
    const spots = [[-22, -6], [-20, 6], [22, -6], [20, 6], [-9, -6], [9, -6], [-12, -12], [12, -12], [-24, -14], [24, -14],
      [-6, -20], [6, -20], [-11, -23], [11, -23], [-20, -24], [20, -24], [-4, -27], [4, -27], [-26, 0], [26, 0], [-7, 8], [7, 8]];
    for (const [x0, z0] of spots) {
      const x = x0 * 1.5 + (rng() - 0.5) * 1.5;
      const z = z0 * 1.5 + (rng() - 0.5) * 1.5;
      const sc = 0.9 + rng() * 0.5;
      if (DATE_SPOTS.some((d) => Math.hypot(d.x - x, d.z - z) < 5)) continue; // 데이트 장소를 가리지 않게
      tree(x, z, sc);
    }
    for (let i = 0; i < 70; i++) {
      const x = (rng() - 0.5) * 84;
      const z = (-30 + rng() * 42) * 1.5;
      if (Math.hypot(x, z) < 7 || Math.abs(z - streamZ(x)) < 3 || DATE_SPOTS.some((d) => Math.hypot(d.x - x, d.z - z) < 4.5)) continue;
      const b = mesh(new THREE.IcosahedronGeometry(0.35 + rng() * 0.35, 0), rng() < 0.5 ? '#5e9d4a' : '#6faa4d');
      b.position.set(x, 0.25, z);
      b.scale.y = 0.75;
      this.scene.add(b);
    }
    // 울타리
    for (let x = -45; x <= 45; x += 2.2) {
      if (Math.abs(x) < 1.6) continue;
      const p = mesh(new THREE.BoxGeometry(0.14, 0.9, 0.14), '#8a5530');
      p.position.set(x, 0.45, -42);
      this.scene.add(p);
      (this.fenceMeshes ??= []).push(p);
    }
    const rail = mesh(new THREE.BoxGeometry(90, 0.1, 0.1), '#8a5530');
    rail.position.set(0, 0.7, -42);
    this.scene.add(rail);
    this.fenceMeshes.push(rail);
    // 먼 언덕·구름
    for (const [x, z, r, c] of [[-40, -60, 22, '#86b27a'], [0, -70, 28, '#79a86f'], [42, -62, 24, '#86b27a'], [-70, -40, 20, '#8cb880'], [70, -40, 20, '#8cb880']]) {
      const h = mesh(new THREE.ConeGeometry(r, r * 0.55, 7), c, { cast: false });
      h.position.set(x * 1.4, r * 0.2, z * 1.4);
      this.scene.add(h);
    }
    this.clouds = [];
    for (let i = 0; i < 6; i++) {
      const cl = new THREE.Group();
      for (let k = 0; k < 4; k++) {
        this.cloudMat ??= new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, metalness: 0, flatShading: true, emissive: '#ffffff', emissiveIntensity: 0.35 });
        const p = mesh(new THREE.IcosahedronGeometry(1.4 + rng(), 0), this.cloudMat, { cast: false });
        p.position.set(k * 1.6 - 2.4, rng() * 0.6, rng());
        p.scale.y = 0.6;
        cl.add(p);
      }
      cl.position.set(-60 + i * 22, 24 + rng() * 6, -50 - rng() * 20);
      this.scene.add(cl);
      this.clouds.push(cl);
    }
  }

  // ───────── 캐릭터 ─────────
  makeCharacter(p) {
    const L = { ...(LOOKS[p.characterId] ?? LOOKS.c01) };
    // 상점 꾸미기: 코드 캐릭터(모델을 못 받았을 때)도 머리색·윗옷 색을 바꿔 보인다
    const hairHex = this.styles?.hair?.[p.style?.hair]?.color;
    const topHex = this.styles?.outfit?.[p.style?.outfit]?.color;
    if (hairHex) L.hairC = hairHex;
    if (topHex) {
      L.topC = topHex;
      if (L.bottom === 'dress') L.botC = topHex;
    }
    const botHex = this.styles?.pants?.[p.style?.pants]?.color;
    if (botHex && L.bottom !== 'dress') L.botC = botHex;
    const root = new THREE.Group();
    const body = new THREE.Group(); // 앉기·통통 효과용
    root.add(body);
    const female = ['dress', 'skirt'].includes(L.bottom);

    // 다리
    const legs = [];
    for (const sx of [-0.15, 0.15]) {
      const leg = new THREE.Group();
      leg.position.set(sx, 0.62, 0);
      const bare = L.bottom === 'shorts' || L.bottom === 'dress' || L.bottom === 'skirt';
      const thigh = mesh(new THREE.CylinderGeometry(0.12, 0.11, 0.44, 7), bare ? SKIN : L.botC);
      thigh.position.y = -0.22;
      leg.add(thigh);
      if (L.bottom === 'shorts') {
        const sh = mesh(new THREE.CylinderGeometry(0.15, 0.14, 0.22, 7), L.botC);
        sh.position.y = -0.08;
        leg.add(sh);
      }
      const shoe = mesh(new THREE.SphereGeometry(0.16, 8, 6), '#f3ede0');
      shoe.scale.set(1, 0.6, 1.35);
      shoe.position.set(0, -0.47, 0.05);
      leg.add(shoe);
      body.add(leg);
      legs.push(leg);
    }
    // 몸통
    const torso = mesh(new THREE.CylinderGeometry(0.3, 0.36, 0.55, 8), L.topC);
    torso.position.y = 0.92;
    body.add(torso);
    if (L.bottom === 'pants' || L.bottom === 'shorts') {
      const hip = mesh(new THREE.CylinderGeometry(0.34, 0.33, 0.14, 8), L.botC);
      hip.position.y = 0.64;
      body.add(hip);
    }
    if (L.bottom === 'dress' || L.bottom === 'skirt') {
      const skirt = mesh(new THREE.CylinderGeometry(0.3, L.bottom === 'dress' ? 0.5 : 0.46, 0.42, 8), L.botC);
      skirt.position.y = L.bottom === 'dress' ? 0.58 : 0.55;
      body.add(skirt);
    }
    const front = (geo, color, y, z = 0.31) => {
      const m = mesh(geo, color);
      m.position.set(0, y, z);
      body.add(m);
      return m;
    };
    if (L.top === 'hoodie') {
      const hood = mesh(new THREE.TorusGeometry(0.26, 0.09, 6, 10), L.topC);
      hood.position.set(0, 1.18, -0.1);
      hood.rotation.x = Math.PI / 2.4;
      body.add(hood);
      front(new THREE.BoxGeometry(0.02, 0.18, 0.02), '#d99a12', 1.08, 0.33);
    }
    if (L.top === 'jacket') front(new THREE.BoxGeometry(0.2, 0.5, 0.06), L.inner, 0.94, 0.3);
    if (L.top === 'vest') {
      torso.material = M(L.inner);
      const v = mesh(new THREE.CylinderGeometry(0.32, 0.375, 0.48, 8, 1, true, 0.45, Math.PI * 2 - 0.9), L.topC);
      v.material = M(L.topC, { side: THREE.DoubleSide });
      v.position.y = 0.9;
      body.add(v);
    }
    if (L.top === 'stripe') {
      const band = mesh(new THREE.CylinderGeometry(0.335, 0.345, 0.1, 8), L.inner);
      band.position.y = 0.95;
      body.add(band);
    }
    if (L.top === 'pinafore') {
      torso.material = M(L.inner);
      front(new THREE.BoxGeometry(0.3, 0.3, 0.06), L.topC, 0.88, 0.32);
    }
    if (L.top === 'overall') {
      front(new THREE.BoxGeometry(0.34, 0.3, 0.06), L.overallC, 0.86, 0.32);
      for (const sx of [-0.12, 0.12]) {
        const strap = mesh(new THREE.BoxGeometry(0.05, 0.3, 0.05), L.overallC);
        strap.position.set(sx, 1.08, 0.3);
        body.add(strap);
      }
    }
    if (L.top === 'zip') front(new THREE.BoxGeometry(0.02, 0.5, 0.02), '#8f74bd', 0.93, 0.34);

    // 팔
    const arms = [];
    for (const sx of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(sx * 0.36, 1.12, 0);
      const sleeve = mesh(new THREE.CylinderGeometry(0.1, 0.09, 0.3, 6), L.top === 'pinafore' ? L.inner : L.topC);
      sleeve.position.y = -0.14;
      const hand = mesh(new THREE.SphereGeometry(0.1, 7, 5), SKIN);
      hand.position.y = -0.36;
      arm.add(sleeve, hand);
      arm.rotation.z = sx * 0.18;
      body.add(arm);
      arms.push(arm);
    }

    // 머리
    const head = new THREE.Group();
    head.position.y = 1.62;
    body.add(head);
    const skull = mesh(new THREE.IcosahedronGeometry(0.52, 1), SKIN);
    skull.scale.set(1.08, 0.98, 1);
    head.add(skull);
    for (const sx of [-1, 1]) {
      const ear = mesh(new THREE.SphereGeometry(0.09, 6, 5), SKIN);
      ear.position.set(sx * 0.55, -0.02, 0);
      head.add(ear);
    }
    // 얼굴
    const eyeMat = '#2a2320';
    for (const sx of [-0.17, 0.17]) {
      if (L.smile === 'closed') {
        const e = mesh(new THREE.TorusGeometry(0.055, 0.018, 4, 8, Math.PI), eyeMat, { cast: false });
        e.position.set(sx, 0.02, 0.5);
        head.add(e);
      } else {
        const e = mesh(new THREE.SphereGeometry(0.06, 8, 6), eyeMat, { cast: false });
        e.scale.set(0.85, 1.25, 0.5);
        e.position.set(sx, 0.02, 0.49);
        head.add(e);
        const hl = mesh(new THREE.SphereGeometry(0.018, 5, 4), '#ffffff', { cast: false });
        hl.position.set(sx + 0.02, 0.06, 0.52);
        head.add(hl);
      }
      const brow = mesh(new THREE.BoxGeometry(L.brows === 'thick' ? 0.16 : 0.12, L.brows === 'thick' ? 0.04 : 0.025, 0.02), eyeMat, { cast: false });
      brow.position.set(sx, 0.17, 0.48);
      brow.rotation.z = (L.brows === 'sharp' || L.hair === 'spiky' ? -0.3 : 0.1) * Math.sign(sx);
      head.add(brow);
    }
    const mouth = mesh(new THREE.TorusGeometry(0.07, 0.018, 4, 8, Math.PI), '#7a3528', { cast: false });
    mouth.rotation.z = Math.PI;
    mouth.position.set(0, -0.16, 0.48);
    head.add(mouth);
    for (const sx of [-0.3, 0.3]) {
      const blush = mesh(new THREE.CircleGeometry(0.06, 8), '#f4a99a', { cast: false, transparent: true, opacity: 0.6 });
      blush.position.set(sx, -0.08, 0.47);
      head.add(blush);
    }
    if (L.glasses) {
      for (const sx of [-0.17, 0.17]) {
        const ring = mesh(new THREE.TorusGeometry(0.1, 0.018, 5, 14), '#2a2320', { cast: false });
        ring.position.set(sx, 0.02, 0.52);
        head.add(ring);
      }
      const bridge = mesh(new THREE.BoxGeometry(0.12, 0.02, 0.02), '#2a2320', { cast: false });
      bridge.position.set(0, 0.04, 0.53);
      head.add(bridge);
    }
    this.addHair(head, L);

    // 바닥 링 (성별 / 나) + 말하는 표시
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.6, 28), new THREE.MeshBasicMaterial({ color: p.gender === 'male' ? '#6f95c9' : '#e0849a', transparent: true, opacity: 0.75, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.1; // 돌판 윗면(최대 8.5cm)보다 위
    root.add(ring);
    const voiceRing = new THREE.Mesh(new THREE.RingGeometry(0.7, 0.82, 28), new THREE.MeshBasicMaterial({ color: '#59c27a', transparent: true, opacity: 0, depthWrite: false }));
    voiceRing.rotation.x = -Math.PI / 2;
    voiceRing.position.y = 0.105;
    root.add(voiceRing);
    // 이름은 옷(가슴·등)에 명찰로. 머리 위는 채팅 말풍선 자리
    const badges = makeBadges(p.alias, p.gender, p.style?.name, p.style?.frame);
    badges.front.position.set(0, 0.98, 0.36);
    badges.back.position.set(0, 0.98, -0.36);
    body.add(badges.front, badges.back);
    const label = { material: { opacity: 1 } }; // (호환용)

    // 몸 어디를 눌러도 프로필이 열리게: 몸 크기의 보이지 않는 터치 영역 (3D 모델 뼈대 메쉬는 터치 판정이 잘 안 잡힌다)
    const hitbox = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 2.3, 8), new THREE.MeshBasicMaterial({ visible: false }));
    hitbox.position.y = 1.15;
    root.add(hitbox);
    root.traverse((o) => (o.userData.pid = p.id));
    root.scale.setScalar(1.05);
    void female;
    return { group: root, body, legs, arms, head, target: new THREE.Vector3(), face: 0, voiceRing, ring, label, badges, alias: p.alias, gender: p.gender, nameStyle: p.style?.name, frameStyle: p.style?.frame, style: p.style ?? null, sit: false, phase: Math.random() * 6 };
  }

  addHair(head, L) {
    const c = L.hairC;
    // 머리카락 덮개: 두피(각진 구, 가로 0.56)보다 확실히 크게 + 앞쪽으로 그려지게(polygonOffset).
    // 크기가 거의 같으면 면 사이로 피부색이 비쳐 '흰 갈라짐'처럼 보인다 (특히 검은 머리)
    const cap = (s = 1.06, cut = 2.05) => {
      const m = mesh(new THREE.SphereGeometry(0.54 * s, 16, 9, 0, Math.PI * 2, 0, Math.PI / cut), c, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      m.position.y = 0.04;
      m.rotation.x = -0.25;
      m.scale.set(1.1, 1.06, 1.08);
      head.add(m);
      return m;
    };
    switch (L.hair) {
      case 'spiky':
        cap();
        for (let i = 0; i < 7; i++) {
          const sp = mesh(new THREE.ConeGeometry(0.14, 0.38, 5), c);
          const a = (i / 7) * Math.PI * 2;
          sp.position.set(Math.cos(a) * 0.28, 0.48, Math.sin(a) * 0.24 - 0.02);
          sp.rotation.set(Math.sin(a) * 0.6, 0, -Math.cos(a) * 0.6);
          head.add(sp);
        }
        break;
      case 'round': {
        const m = cap(1.12, 1.8);
        m.scale.set(1.05, 1.05, 1.05);
        break;
      }
      case 'flat': {
        const t = mesh(new THREE.BoxGeometry(1.0, 0.32, 0.95), c);
        t.position.set(0, 0.42, -0.04);
        head.add(t);
        cap(1.04, 2.3);
        break;
      }
      case 'cap': {
        cap(1.04, 2.2);
        const dome = mesh(new THREE.SphereGeometry(0.58, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2.2), L.hatC);
        dome.position.y = 0.1;
        head.add(dome);
        const brim = mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.05, 10, 1, false, -Math.PI / 2, Math.PI), L.hatC);
        brim.position.set(0, 0.2, 0.42);
        brim.rotation.x = 0.12;
        head.add(brim);
        break;
      }
      case 'curly':
        cap(1.05, 2.1);
        for (let i = 0; i < 10; i++) {
          const b = mesh(new THREE.IcosahedronGeometry(0.17, 0), c);
          const a = (i / 10) * Math.PI * 2;
          b.position.set(Math.cos(a) * 0.36, 0.38 + (i % 2) * 0.08, Math.sin(a) * 0.32);
          head.add(b);
        }
        break;
      case 'beanie': {
        cap(1.03, 2.4);
        const hat = mesh(new THREE.SphereGeometry(0.6, 10, 7, 0, Math.PI * 2, 0, Math.PI / 2), L.hatC);
        hat.position.y = 0.1;
        hat.scale.y = 1.05;
        const fold = mesh(new THREE.CylinderGeometry(0.61, 0.61, 0.16, 12), L.hatC);
        fold.position.y = 0.14;
        head.add(hat, fold);
        break;
      }
      case 'bob': {
        cap(1.1, 1.9);
        const back = mesh(new THREE.CylinderGeometry(0.6, 0.58, 0.62, 10, 1, true, Math.PI * 0.55, Math.PI * 0.9), c);
        back.material = M(c, { side: THREE.DoubleSide });
        back.position.y = -0.12;
        head.add(back);
        const clip = mesh(new THREE.BoxGeometry(0.2, 0.07, 0.05), L.clip);
        clip.position.set(0.3, 0.3, 0.42);
        clip.rotation.z = 0.5;
        head.add(clip);
        break;
      }
      case 'long': {
        cap(1.1, 1.9);
        const back = mesh(new THREE.BoxGeometry(1.05, 1.0, 0.4), c);
        back.position.set(0, -0.25, -0.28);
        head.add(back);
        for (const sx of [-0.5, 0.5]) {
          const side = mesh(new THREE.BoxGeometry(0.16, 0.8, 0.4), c);
          side.position.set(sx, -0.2, 0.05);
          head.add(side);
        }
        break;
      }
      case 'ponytail': {
        cap(1.08, 2);
        const tail = mesh(new THREE.ConeGeometry(0.22, 0.95, 7), c);
        tail.position.set(0.1, 0.25, -0.62);
        tail.rotation.x = -2.6;
        head.add(tail);
        break;
      }
      case 'short': {
        cap(1.1, 1.85);
        break;
      }
      case 'buns':
        cap(1.08, 2);
        for (const sx of [-0.36, 0.36]) {
          const b = mesh(new THREE.IcosahedronGeometry(0.2, 1), c);
          b.position.set(sx, 0.5, -0.05);
          head.add(b);
        }
        break;
      case 'bunvisor': {
        cap(1.06, 2);
        const bun = mesh(new THREE.IcosahedronGeometry(0.22, 1), c);
        bun.position.set(0, 0.62, -0.12);
        head.add(bun);
        const band = mesh(new THREE.CylinderGeometry(0.57, 0.57, 0.1, 12), L.hatC);
        band.position.y = 0.18;
        head.add(band);
        const visor = mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.04, 10, 1, false, -Math.PI / 2, Math.PI), L.hatC);
        visor.position.set(0, 0.2, 0.45);
        visor.rotation.x = 0.15;
        head.add(visor);
        break;
      }
    }
  }

  // ───────── GLB 소품·건물 (있으면 코드 도형 대신 사용) ─────────
  async loadProps() {
    let list = {};
    try {
      list = await fetch('/models/props.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : {}));
    } catch { /* 없음 */ }
    const loader = this.gltfLoader();
    this.props = {};
    // 건물·소품 모델도 기기에 보관해 다음에 열 때 다시 받지 않는다
    const cache = await openModelCache(PROP_CACHE);
    pruneCache(cache, Object.entries(list).filter(([id]) => !id.startsWith('_')).map(([, s]) => modelUrl(s, this.gfx.light)));
    const load = async (spec) => {
      const gltf = await loader.parseAsync(await modelFile(modelUrl(spec, this.gfx.light), cache), '');
      if (this.gfx.light) dropAfterUpload(gltf);
      return gltf;
    };
    // 가장 가벼운 단계에서는 소품 모델을 빼고 코드로 그린 도형을 쓴다
    if (this.gfx.level >= 2) list = {};
    await eachLimit(Object.entries(list), this.gfx.parallel, async ([id, spec]) => {
      if (id.startsWith('_') || spec.winterOnly) return; // 겨울 장식은 아래에서 따로 (집·소품 배치를 늦추지 않게)
      try {
        const gltf = await load(spec);
        if (spec.mipmaps === false) disableMipmaps(gltf);
        this.props[id] = { gltf, spec };
      } catch (e) {
        console.warn('prop load failed', id, e);
      }
    });
    this.placeProps();
    if (this.winter) {
      await eachLimit(Object.entries(list).filter(([, sp]) => sp?.winterOnly), this.gfx.parallel, async ([id, spec]) => {
        try {
          this.props[id] = { gltf: await load(spec), spec };
        } catch (e) {
          console.warn('prop load failed', id, e);
        }
      });
      this.placeWinterDecor();
    }
  }

  /** 소품 하나를 정규화해서 만든다: 회전(spec.rot) → 지정 축 크기에 맞춤 → 바닥(y=0)·중앙 정렬 */
  makeProp(id, { fit = 'x', size = 1, rotY = 0, opaqueShadow = true, box: fitBox = null } = {}) {
    const p = this.props?.[id];
    if (!p) return null;
    const inner = p.gltf.scene.clone(true);
    inner.rotation.y = THREE.MathUtils.degToRad(p.spec.rot ?? 0);
    const holder = new THREE.Group();
    holder.add(inner);
    holder.updateMatrixWorld(true);
    let box = new THREE.Box3().setFromObject(holder);
    const dims = box.getSize(new THREE.Vector3());
    let k = size / Math.max(1e-4, fit === 'x' ? dims.x : fit === 'z' ? dims.z : dims.y);
    if (fitBox) k = Math.min(fitBox.x / Math.max(1e-4, dims.x), fitBox.z / Math.max(1e-4, dims.z));
    holder.scale.setScalar(k);
    holder.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(holder);
    const c = box.getCenter(new THREE.Vector3());
    const out = new THREE.Group();
    holder.position.set(-c.x, -box.min.y, -c.z);
    out.add(holder);
    out.rotation.y = rotY;
    out.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = opaqueShadow;
        o.receiveShadow = true;
        o.material = o.material.clone();
      }
    });
    return out;
  }

  placeProps() {
    const P = this.props ?? {};
    // 건물 외관
    const houseId = { '남자 숙소': 'house_m', '여자 숙소': 'house_f', '공용 라운지': 'lounge' };
    for (const h of this.houses ?? []) {
      const id = houseId[h.name];
      if (!P[id]) continue;
      // 벽 충돌 범위(W×D) 밖으로 건물이 튀어나오지 않게: 처마 포함 W+0.6 × D+0.9 안에 맞춤
      const m = this.makeProp(id, { box: { x: h.W + 0.6, z: h.D + 0.9 } });
      if (!m) continue;
      for (const ch of h.cover.children) if (ch !== h.sign) ch.visible = false;
      m.traverse((o) => o.material && (o.material.transparent = true));
      h.cover.add(m);
      h.sign.position.y = Math.max(h.sign.position.y, new THREE.Box3().setFromObject(m).max.y * 0 + h.H + 0.55);
      this.refitHouse(h, m, P);
    }
    // 데이트 장소
    for (const { g, d } of this.dateSpotGroups ?? []) {
      let m = null;
      if ((d.kind === 'bench' || d.kind === 'blossom') && P.bench) m = this.makeProp('bench', { fit: 'x', size: 2.4 });
      if (d.kind === 'swing' && P.swing) m = this.makeProp('swing', { fit: 'x', size: 3.4 });
      if (d.kind === 'bridge' && P.bridge) m = this.makeProp('bridge', { fit: 'z', size: 5.2 });
      if (d.kind === 'table' && P.cafe) m = this.makeProp('cafe', { fit: 'x', size: 2.4 });
      // 벚꽃나무·모닥불: 코드 도형 대신 3D 모델 (꽃잎·불꽃·불빛은 그대로)
      if (d.kind === 'blossom' && P.sakura) {
        const t = this.makeProp('sakura', { fit: 'y', size: 4.8, rotY: 0.3 });
        if (t) {
          g.traverse((o) => o.userData.codeTree && (o.visible = false));
          t.position.set(0, 0, -1.9);
          t.userData.keep = true;
          g.add(t);
        }
      }
      if (d.kind === 'campfire' && P.campfire) {
        const t = this.makeProp('campfire', { fit: 'x', size: 2.0 });
        if (t) {
          g.traverse((o) => o.userData.codePit && (o.visible = false));
          t.userData.keep = true;
          g.add(t);
        }
      }
      if (!m) continue;
      for (const ch of g.children) if (!ch.userData.keep) ch.visible = false;
      if (d.kind === 'table') m.position.y += 0.15;
      g.add(m);
    }
    // 자기소개 마당 뒤(라운지 가는 길) 하트 꽃 아치: 지나다닐 수 있고 기둥만 막힘
    if (P.arch) {
      const a = this.makeProp('arch', { fit: 'x', size: 3.0 });
      if (a) {
        a.position.set(0, 0, -4.3);
        this.scene.add(a);
        for (const sx of [-1, 1]) (this.colliders ??= []).push({ minX: sx * 1.35 - 0.2, maxX: sx * 1.35 + 0.2, minZ: -4.5, maxZ: -4.1 });
      }
    }
    this.placeBackgroundProps();
  }

  /**
   * 3D 건물 모델의 실제 안쪽 벽(높이 1~1.6m 에서 가운데로부터 쏜 광선)을 재서
   * 가구 배치·벽 충돌·바닥·눕기/앉기 자리·앞 화단을 그 안에 맞춘다. 건물 모델마다 비율이 달라도 가구가 벽 밖으로 나가지 않는다.
   */
  refitHouse(h, m, P) {
    h.cover.updateMatrixWorld(true);
    const meshes = [];
    m.traverse((o) => o.isMesh && meshes.push(o));
    const ray = new THREE.Raycaster();
    const origin = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const ext = new THREE.Box3().setFromObject(m);
    // 방향마다 여러 높이·옆 위치에서 재고 가장 먼 벽을 쓴다 (안쪽 기둥·들보에 걸린 광선은 버린다).
    // 단, 건물 바깥 크기보다 0.3m 안쪽까지만 (창문 틈으로 빠져 처마·기둥에 맞은 경우)
    const wall = (dx, dz, outer) => {
      const ds = [];
      for (const y of [1.0, 1.3, 1.6]) for (const off of [-1.2, -0.6, 0, 0.6, 1.2]) {
        origin.set(h.x + (dz ? off : 0), y, h.z + (dx ? off : 0));
        ray.set(origin, dir.set(dx, 0, dz));
        ray.far = 30;
        const hit = ray.intersectObjects(meshes, true)[0];
        if (hit && hit.distance < outer - 0.3) ds.push(hit.distance);
      }
      return ds.length ? Math.max(...ds) : outer - 0.6;
    };
    const L = -wall(-1, 0, h.x - ext.min.x) + 0.15; // 안쪽 왼쪽 (집 가운데 기준)
    const R = wall(1, 0, ext.max.x - h.x) - 0.15;
    const B = -wall(0, -1, h.z - ext.min.z) + 0.15; // 안쪽 뒤
    const F = wall(0, 1, ext.max.z - h.z) - 0.15; // 안쪽 앞 (문 쪽)
    h.inner = { L, R, B, F };
    h.sign.position.z = F + 0.55; // 간판은 실제 앞벽에
    // 들어가 있는지 판단·미니맵은 실제 건물 크기로
    Object.assign(h, { minX: ext.min.x, maxX: ext.max.x, minZ: ext.min.z, maxZ: ext.max.z });

    // 벽 충돌: 안쪽 벽부터 건물 바깥까지 (앞문, 라운지는 뒷문도 비움)
    this.colliders = this.colliders.filter((c) => !h.colliders.includes(c));
    const cs = [];
    const box = (x0, x1, z0, z1) => cs.push({ minX: h.x + Math.min(x0, x1), maxX: h.x + Math.max(x0, x1), minZ: h.z + Math.min(z0, z1), maxZ: h.z + Math.max(z0, z1) });
    const eL = Math.min(ext.min.x - h.x, L - 0.3);
    const eR = Math.max(ext.max.x - h.x, R + 0.3);
    const eB = Math.min(ext.min.z - h.z, B - 0.3);
    const eF = Math.max(ext.max.z - h.z, F + 0.3);
    const door = 1.0;
    box(eL, L, eB, eF); // 왼쪽 벽
    box(R, eR, eB, eF); // 오른쪽 벽
    box(L, -door, F, eF); // 앞벽 (문 왼쪽)
    box(door, R, F, eF); // 앞벽 (문 오른쪽)
    if (h.backDoor) {
      box(L, -door, eB, B);
      box(door, R, eB, B);
    } else box(L, R, eB, B);
    // 코드 바닥은 실제 안쪽 크기로 줄이고 판자 줄은 숨긴다 (벽 밖으로 바닥이 삐져나오지 않게)
    h.floorM.scale.set((R - L + 0.3) / h.W, 1, (F - B + 0.3) / h.D);
    h.floorM.position.set((L + R) / 2, 0.04, (B + F) / 2);
    h.g.traverse((o) => o.userData.plank && (o.visible = false));

    const furnHide = (tag) => h.g.traverse((o) => o.userData.furn === tag && (o.visible = false));
    const add = (mm, x, z) => {
      if (!mm) return;
      mm.position.x += x;
      mm.position.z += z;
      mm.position.y += 0.08;
      h.g.add(mm);
    };
    const block = (x, z, hw, hd) => cs.push({ minX: h.x + x - hw, maxX: h.x + x + hw, minZ: h.z + z - hd, maxZ: h.z + z + hd });
    h.bedSpots = [];
    h.sofaSeats = [];
    if (h.kind === 'dorm') {
      // 침대 3개: 뒷벽에 붙여 고르게
      const bxs = [0, 1, 2].map((i) => L + 1.0 + i * ((R - L - 2.0) / 2));
      const bz = B + 1.12;
      furnHide('bed');
      for (const bx of bxs) {
        if (P.bed) add(this.makeProp('bed', { fit: 'z', size: 2.1 }), bx, bz);
        block(bx, bz, 0.65, 1.12);
        h.bedSpots.push({ x: h.x + bx, z: h.z + bz + 1.0 });
      }
      if (!P.bed) h.g.traverse((o) => { if (o.userData.furn === 'bed') { o.visible = true; } });
      // 침대 사이 협탁
      if (P.nightstand) for (const nx of [(bxs[0] + bxs[1]) / 2, (bxs[1] + bxs[2]) / 2]) {
        add(this.makeProp('nightstand', { fit: 'y', size: 1.0 }), nx, B + 0.4);
        block(nx, B + 0.4, 0.3, 0.4);
      }
      // 옷장: 왼쪽 벽 앞쪽, 낮은 탁자: 오른쪽 앞
      if (P.wardrobe) {
        add(this.makeProp('wardrobe', { fit: 'y', size: 2.0, rotY: Math.PI / 2 }), L + 0.5, F - 1.2);
        block(L + 0.5, F - 1.2, 0.45, 0.6);
      }
      if (P.lowtable) {
        add(this.makeProp('lowtable', { fit: 'x', size: 1.8 }), R - 1.4, F - 1.4);
        block(R - 1.4, F - 1.4, 0.7, 0.6);
      }
    } else {
      const midZ = (B + F) / 2;
      furnHide('sofa');
      furnHide('table');
      if (P.sofa) {
        // 양옆 벽에 소파 (안쪽을 보게), 뒷벽 양쪽에 소파 (앞을 보게, 가운데 뒷문은 비움)
        add(this.makeProp('sofa', { fit: 'x', size: 2.6, rotY: Math.PI / 2 }), L + 0.7, midZ);
        add(this.makeProp('sofa', { fit: 'x', size: 2.6, rotY: -Math.PI / 2 }), R - 0.7, midZ);
        block(L + 0.7, midZ, 0.55, 1.3);
        block(R - 0.7, midZ, 0.55, 1.3);
        for (const sz of [-0.6, 0.6]) {
          h.sofaSeats.push({ x: h.x + L + 1.0, z: h.z + midZ + sz, face: Math.PI / 2 });
          h.sofaSeats.push({ x: h.x + R - 1.0, z: h.z + midZ + sz, face: -Math.PI / 2 });
        }
        const bx = Math.max(2.0, Math.min(3.2, (R - L) / 2 - 2.2));
        if (R - L > 7.5) for (const sx of [-1, 1]) {
          add(this.makeProp('sofa', { fit: 'x', size: 2.6, rotY: 0 }), sx * bx, B + 0.7);
          block(sx * bx, B + 0.6, 1.3, 0.6);
          for (const ox of [-0.6, 0.6]) h.sofaSeats.push({ x: h.x + sx * bx + ox, z: h.z + B + 1.0, face: 0 });
        }
      }
      if (P.lowtable) {
        add(this.makeProp('lowtable', { fit: 'x', size: 1.6 }), 0, midZ + 0.2);
        // 소파 앞 탁자는 방이 넉넉할 때만 (가운데 탁자와 겹치지 않게)
        if (R - L > 8) {
          add(this.makeProp('lowtable', { fit: 'x', size: 1.4 }), L + 2.1, midZ);
          add(this.makeProp('lowtable', { fit: 'x', size: 1.4 }), R - 2.1, midZ);
        }
      }
    }
    // 앞 화단: 실제 건물 앞에 붙여서
    const fz = eF + 0.7;
    const fxs = [L + 1.4, R - 1.4];
    (this.planterSpots ?? []).filter((sp) => sp.g === h.g).forEach((sp, i) => {
      sp.x = fxs[i] ?? sp.x;
      sp.z = fz;
      sp.g.traverse((o) => o.userData.planter && (o.visible = false));
      block(sp.x, fz, 0.9, 0.35);
    });
    h.colliders = cs;
    this.colliders.push(...cs);
    this.seats = null; // 앉기·눕기 자리 다시 계산
  }

  /** 겨울 장식: 라운지 앞 크리스마스 트리, 마당·숙소 앞 눈사람 (원래 색 그대로, 위에 눈 덮지 않음) */
  placeWinterDecor() {
    const P = this.props ?? {};
    for (const [id, x, z, size, rotY, r] of [
      ['xmas_tree', -3.4, -6.2, 3.3, 0.5, 0.9],
      ['snowman', 3.6, -6.0, 1.6, -0.5, 0.45],
      ['snowman', -12, 4.8, 1.5, 0.4, 0.45],
      ['snowman', 12, 4.8, 1.5, -0.4, 0.45],
    ]) {
      const m = P[id] && this.makeProp(id, { fit: 'y', size, rotY });
      if (!m) continue;
      m.position.set(x, 0, z);
      m.userData.winterDecor = true; // 땅 그림자 굽기에서 뺌 (겨울에만 있으니까)
      m.traverse((o) => o.material && (o.material.userData.noSnow = true));
      this.scene.add(m);
      (this.colliders ??= []).push({ minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r });
    }
  }

  /** 나무·가로등·화단·울타리·바위 (배경) */
  placeBackgroundProps() {
    const P = this.props ?? {};
    const rnd = mulberry(21);
    if (P.tree) {
      for (const t of this.trees ?? []) {
        const m = this.makeProp('tree', { fit: 'y', size: 3.7 * t.s, rotY: rnd() * Math.PI * 2 });
        if (!m) continue;
        for (const ch of t.g.children) ch.visible = false;
        m.traverse((o) => o.material && (o.material.transparent = true));
        t.g.add(m);
      }
    }
    if (P.lamp) {
      for (const l of this.lampPosts ?? []) {
        const m = this.makeProp('lamp', { fit: 'y', size: 2.5 });
        if (!m) continue;
        m.position.set(l.x, 0, l.z);
        this.scene.add(m);
        l.pole.visible = l.cap.visible = false;
        // 밤 불빛: 코드 등(발광)을 랜턴 안쪽으로 옮겨 작게 + 유리 부분 발광, 번짐도 랜턴 높이로
        l.head.scale.setScalar(0.55);
        l.head.position.y = 2.5 * 0.86;
        l.halo.position.y = 2.5 * 0.86;
        this.makeLanternGlow(m);
      }
    }
    if (P.planter) {
      for (const sp of this.planterSpots ?? []) {
        const m = this.makeProp('planter', { fit: 'x', size: 1.9 });
        if (!m) continue;
        sp.g.traverse((o) => o.userData.planter && (o.visible = false));
        m.position.set(sp.x, 0, sp.z);
        sp.g.add(m);
      }
    }
    if (P.fence && this.fenceMeshes) {
      const tf = [];
      for (let x = -45; x < 45; x += 3) {
        if (Math.abs(x + 1.5) < 2) continue; // 길 자리 비움
        tf.push({ x: x + 1.5, z: -42, rot: 0, s: 1 });
      }
      const inst = this.instancedProp('fence', tf, { fit: 'x', size: 3.05 });
      if (inst) {
        for (const m of this.fenceMeshes) m.visible = false;
        this.scene.add(inst);
      }
    }
    if (P.rocks && this.rockMeshes) {
      const tf = this.rockMeshes.filter((_, i) => i % 2 === 0).map((r) => ({ x: r.position.x, z: r.position.z, rot: rnd() * Math.PI * 2, s: 0.75 + rnd() * 0.6 }));
      const inst = this.instancedProp('rocks', tf, { fit: 'x', size: 1.3 });
      if (inst) {
        for (const m of this.rockMeshes) m.visible = false;
        this.scene.add(inst);
      }
    }
  }

  /** 같은 소품을 여러 개 한 번에 그린다 (InstancedMesh). 소품의 메쉬마다 하나씩 */
  instancedProp(id, transforms, { fit = 'x', size = 1 } = {}) {
    const p = this.props?.[id];
    if (!p || !transforms.length) return null;
    const src = p.gltf.scene;
    src.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(src);
    const dims = box.getSize(new THREE.Vector3());
    const k = size / Math.max(1e-4, fit === 'x' ? dims.x : fit === 'z' ? dims.z : dims.y);
    const c = box.getCenter(new THREE.Vector3());
    const base = new THREE.Matrix4().makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z));
    const group = new THREE.Group();
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    src.traverse((o) => {
      if (!o.isMesh) return;
      const local = base.clone().multiply(o.matrixWorld);
      const im = new THREE.InstancedMesh(o.geometry, o.material, transforms.length);
      transforms.forEach((t, i) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.rot ?? 0);
        m4.compose(new THREE.Vector3(t.x, 0, t.z), q, new THREE.Vector3(t.s ?? 1, t.s ?? 1, t.s ?? 1)).multiply(local);
        im.setMatrixAt(i, m4);
      });
      im.castShadow = true;
      im.receiveShadow = true;
      group.add(im);
    });
    return group;
  }

  // ───────── GLB 캐릭터 (있으면 코드 캐릭터 대신 사용) ─────────
  // 모델을 받는 동안 예전 코드 캐릭터가 잠깐 보였다가 바뀌지 않도록, 모델이 있는 캐릭터는 받을 때까지 숨긴다.
  // 모델이 없거나(목록에 없음) 받기에 실패했거나 MODEL_WAIT_MS 가 지나도 못 받으면 코드 캐릭터를 대신 보인다.
  // 이번 방에 나오는 캐릭터만 올린다 (3:3 이면 6명. 12명을 다 올리면 폰 메모리가 모자란다)
  async loadModels() {
    this.modelFiles = await prefetchModels(); // 대기열에 들어갈 때 이미 받기 시작했으면 그것을 이어 쓴다
    this.manifestReady = true;
    for (const c of this.chars.values()) this.wantModel(c.characterId);
    this.refreshBodies();
  }

  /** 이 캐릭터의 모델이 필요하다: 아직이면 받기 시작한다 */
  wantModel(cid) {
    const f = this.modelFiles?.[cid];
    if (!f || (this.modelState[cid] && this.modelState[cid] !== 'failed')) return;
    this.modelState[cid] = 'loading';
    setTimeout(() => {
      if (this.modelState[cid] !== 'loading') return;
      this.modelState[cid] = 'late'; // 너무 늦으면 코드 캐릭터를 먼저 보이고, 다 받으면 바꾼다
      this.refreshBodies();
    }, MODEL_WAIT_MS);
    (this.modelQueue ??= []).push(cid);
    this.modelJobs ??= 0;
    while (this.modelJobs < this.gfx.parallel && this.modelQueue.length) this.runModelJob();
  }
  async runModelJob() {
    const cid = this.modelQueue.shift();
    const { spec, load } = this.modelFiles[cid];
    this.modelJobs++;
    try {
      const gltf = await this.gltfLoader().parseAsync(await load(), '');
      gltf.spec = spec;
      if (this.gfx.light) dropAfterUpload(gltf);
      // UV 섬 재배치(여백)를 거친 모델은 밉맵을 켠다. 처리 안 한 원본(mipmaps:false)만 끈다.
      if (spec.mipmaps === false) disableMipmaps(gltf);
      this.models[cid] = gltf;
      this.modelState[cid] = 'ready';
      for (const c of this.chars.values()) if (c.characterId === cid) this.attachModel(c);
    } catch (e) {
      this.modelState[cid] = 'failed';
      this.refreshBodies();
      console.warn('model load failed', cid, e);
    }
    this.modelJobs--;
    if (this.modelQueue.length) this.runModelJob();
  }

  /** 예전(코드) 캐릭터 몸체를 보일지: 모델이 붙었으면 숨김, 모델을 받는 중이면 숨김(시간 초과 전까지), 모델이 없거나 실패면 보임 */
  codeBodyVisible(c) {
    if (c.model) return false;
    if (!this.manifestReady) return false;
    return this.modelState[c.characterId] !== 'loading';
  }

  refreshBodies() {
    for (const c of this.chars.values()) c.body.visible = this.codeBodyVisible(c);
  }

  attachModel(c) {
    const gltf = this.models[c.characterId];
    if (!gltf || c.model) return;
    const model = SkeletonUtils.clone(gltf.scene);
    // 높이를 코드 캐릭터와 비슷하게(약 2.3) 맞추고 발을 바닥에.
    // 뼈대 모델은 뼈 행렬을 먼저 갱신해야 실제(스키닝된) 크기가 나온다. (Armature 0.01 배율 등)
    const measure = () => {
      model.updateMatrixWorld(true);
      model.traverse((o) => {
        if (o.isSkinnedMesh) {
          o.skeleton.update();
          o.computeBoundingBox();
        }
      });
      return new THREE.Box3().setFromObject(model, true);
    };
    const box = measure();
    const size = box.getSize(new THREE.Vector3());
    const k = 2.3 / Math.max(size.y, 0.001);
    model.scale.multiplyScalar(k);
    const box2 = measure();
    const center = box2.getCenter(new THREE.Vector3());
    model.position.set(-center.x, -box2.min.y, -center.z);
    // 진단용 정보 (콘솔에서 window.__nsnsScene 으로 확인 가능)
    const meshes = [];
    model.traverse((o) => o.isMesh && meshes.push({ name: o.name, skinned: !!o.isSkinnedMesh, verts: o.geometry.attributes.position.count, mat: o.material?.type, transparent: o.material?.transparent, opacity: o.material?.opacity, visible: o.visible }));
    const r2 = (v) => v.toArray().map((x) => Math.round(x * 1000) / 1000);
    c.modelDebug = { sizeBefore: r2(size), k: Math.round(k * 10000) / 10000, boxAfter: [r2(box2.min), r2(box2.max)], rootScale: r2(gltf.scene.scale), meshes };
    console.info('model debug', JSON.stringify(c.modelDebug));
    model.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.frustumCulled = false;
      }
      o.userData.pid = c.pid;
    });
    const wrap = new THREE.Group();
    wrap.add(model);
    c.group.add(wrap);
    c.body.visible = false;
    c.model = wrap;
    // 캐릭터별 머리 비율 보정 (생성 모델마다 머리:몸 비율이 달라서)
    // 팔 뼈가 비틀려 만들어진 모델(c08): 다른 캐릭터와 같은 방향 축으로 팔을 돌린다 (안 그러면 박수 때 손이 얼굴로)
    c.armFix = !!gltf.spec?.armFix;
    c.armAxes = null;
    const hs = gltf.spec?.headScale;
    if (hs) model.traverse((o) => o.isBone && o.name === 'Head' && o.scale.multiplyScalar(hs));
    {
      const h = box2.max.y - box2.min.y;
      const nb = makeBadges(c.alias, c.gender, c.nameStyle, c.frameStyle);
      const fz = box2.max.z - center.z;
      const bz = box2.min.z - center.z;
      nb.front.position.set(0, h * 0.42, fz * 0.62 + 0.02);
      nb.back.position.set(0, h * 0.42, bz * 0.62 - 0.02);
      wrap.add(nb.front, nb.back);
      // 앉으면 허벅지가 이름표 높이로 올라오므로 가슴 쪽으로 올린다
      c.mBadges = { nb, y: h * 0.42, lift: h * 0.1, fz: fz * 0.62 + 0.02, bz: bz * 0.62 - 0.02 };
    }
    // 뼈대가 있으면 다리·팔 뼈를 찾아 걷기 흔들기에 사용
    const bones = [];
    model.traverse((o) => o.isBone && bones.push(o));
    const find = (re, not) => bones.find((b) => re.test(b.name) && !(not && not.test(b.name)));
    const L = (side) => new RegExp(`(^|[^a-z])(${side}|${side[0]}[_.]?)`, 'i');
    const pick = (side, re, not) => bones.find((b) => L(side).test(b.name) && re.test(b.name) && !(not && not.test(b.name))) ?? find(new RegExp(`${side}.*${re.source}`, 'i'), not);
    const legs = ['left', 'right'].map((sd) => pick(sd, /(up.?leg|thigh|upperleg)/i)).filter(Boolean);
    const arms = ['left', 'right'].map((sd) => pick(sd, /(arm|upperarm)/i, /(fore|lower|hand)/i)).filter(Boolean);
    c.boneLegs = legs.map((b) => ({ b, rest: b.quaternion.clone() }));
    const knees = bones.filter((b) => /^(mixamorig:)?(Left|Right)Leg$/i.test(b.name));
    c.boneKnees = knees.map((b) => ({ b, rest: b.quaternion.clone() }));
    c.boneArms = arms.map((b) => ({ b, rest: b.quaternion.clone() }));
    // 녹화된 춤 동작(클립)을 틀었다 끝나면 원래 자세로 되돌리기 위해 모든 뼈의 기본 자세를 기억
    c.boneRest = bones.map((b) => ({ b, q: b.quaternion.clone(), p: b.position.clone() }));
    c.modelRoot = model;
    if (gltf.animations?.length) {
      c.mixer = new THREE.AnimationMixer(model);
      c.clips = gltf.animations;
    }
    this.applyLook(c);
    console.info('model attached', c.characterId, 'bones', bones.length, 'legs', legs.map((b) => b.name), 'arms', arms.map((b) => b.name), 'clips', gltf.animations.map((a) => a.name));
  }

  /** 상점 꾸미기(머리색·윗옷 색)를 3D 모델에 입힌다 */
  applyLook(c) {
    const gltf = this.models[c.characterId];
    if (!gltf || !c.modelRoot) return;
    const hair = this.styles?.hair?.[c.style?.hair]?.color ?? null;
    const top = this.styles?.outfit?.[c.style?.outfit]?.color ?? null;
    const bot = this.styles?.pants?.[c.style?.pants]?.color ?? null;
    if (!hair && !top && !bot && !c.tint) return;
    tintModel(c, gltf, this.renderer, LOOKS[c.characterId] ?? LOOKS.c01, hair, top, bot);
  }

  /** 새 게임: 지난 게임의 캐릭터를 모두 치운다 (참가자 번호 p1·p2… 는 게임마다 다시 쓰이므로 남기면 다른 사람 모습으로 보인다) */
  clearRoom(roomId) {
    for (const c of this.chars.values()) {
      this.scene.remove(c.group);
      c.mixer?.stopAllAction();
      c.group.traverse((o) => {
        if (o.isSkinnedMesh) o.skeleton.dispose();
        if (o.isSprite) {
          o.material.map?.dispose();
          o.material.dispose();
        }
      });
      c.body.traverse((o) => o.isMesh && o.geometry.dispose());
      const badge = c.mBadges?.nb.front.material; // 이름표 그림
      badge?.map?.dispose();
      badge?.dispose();
    }
    this.chars.clear();
    this.breathAt?.clear();
    if (this.fpState) this.fpState = {};
    this.localPos = null;
    this.phase = null;
    this.roomId = roomId;
  }

  // ───────── 서버 상태 반영 ─────────
  update(view) {
    if (this.roomId !== view.roomId) this.clearRoom(view.roomId);
    this.meId = view.me.id;
    this.todTarget = timeOfPhase(view.phase);
    const phaseChanged = this.phase !== view.phase;
    if (phaseChanged) this.localPos = null; // 새 단계는 정해진 자리에서 시작
    this.phase = view.phase;
    const roaming = new Set(view.roaming ?? []);
    const byZone = new Map();
    for (const p of view.participants) {
      const z = view.zones[p.id];
      if (!byZone.has(z)) byZone.set(z, []);
      byZone.get(z).push(p.id);
    }
    for (const p of view.participants) {
      let c = this.chars.get(p.id);
      if (!c) {
        c = this.makeCharacter(p);
        c.characterId = p.characterId;
        c.pid = p.id;
        this.chars.set(p.id, c);
        c.group.userData.noSnowTree = true; // 겨울 눈은 캐릭터에 안 쌓임
        this.scene.add(c.group);
        c.fresh = true;
        this.wantModel(c.characterId);
        this.attachModel(c);
        c.body.visible = this.codeBodyVisible(c);
      }
      const zone = view.zones[p.id];
      c.sit = false;
      c.lookAt = null;
      if (!roaming.has(p.id) || phaseChanged) c.freePose = null;
      c.roam = roaming.has(p.id);
      let pos;
      if (zone === 'free') {
        const sv = p.id === this.meId && this.localPos ? this.localPos : view.positions[p.id];
        pos = sv ? new THREE.Vector3(sv.x, 0, sv.z) : this.circle(ZONES.lounge, view.participants.map((x) => x.id).indexOf(p.id), view.participants.length);
        if (p.id === this.meId && !this.localPos) this.localPos = { x: pos.x, z: pos.z };
      } else if (view.phase === 'selfIntro' && zone === 'lounge') {
        // 자기소개: 청중은 의자에 앉는다
        const order = view.intro?.order ?? view.participants.map((x) => x.id);
        const seatIdx = order.indexOf(p.id);
        const ch = this.chairs[seatIdx % 12];
        pos = new THREE.Vector3(ch.x, 0, ch.z);
        c.sit = true;
        c.lookAt = new THREE.Vector3(ZONES.stage.x, 0, ZONES.stage.z);
      } else if (zone === 'stage') {
        pos = new THREE.Vector3(ZONES.stage.x, 0, ZONES.stage.z);
        c.lookAt = new THREE.Vector3(0, 0, 30); // 발표자는 카메라(앞)를 본다
      } else {
        const members = byZone.get(zone);
        const z = ZONES[zone] ?? ZONES.lounge;
        if (members.length > 1) {
          // 카메라(앞, +z) 쪽으로 열린 반원에 서서, 서로와 카메라를 함께 보게 한다
          pos = this.arc(z, members.indexOf(p.id), members.length);
          c.lookAt = new THREE.Vector3(z.x, 0, z.z + 2.4);
        } else {
          pos = this.circle(z, 0, 1);
        }
      }
      if (roaming.has(p.id) && zone !== 'free') {
        // 숙소 대기 중에도 돌아다닐 수 있다: 움직였으면 그 위치, 아니면 숙소 자리
        const sv = p.id === this.meId && this.localPos ? this.localPos : view.positions?.[p.id];
        if (sv) {
          pos = new THREE.Vector3(sv.x, 0, sv.z);
          c.lookAt = null;
        }
        if (p.id === this.meId && !this.localPos) this.localPos = { x: pos.x, z: pos.z };
      }
      if (!roaming.has(p.id) && p.id === this.meId) this.localPos = null;
      c.target.copy(pos);
      if (c.fresh) {
        c.group.position.copy(pos);
        c.fresh = false;
      }
      c.connected = p.connected;
      c.ring.material.color.set(p.id === this.meId ? '#f08a3c' : p.gender === 'male' ? '#6f95c9' : '#e0849a');
      c.ring.material.opacity = p.id === this.meId ? 1 : 0.6;
    }
    this.speaking = new Set(view.speakingIds);
    const myZone = view.zones[view.me.id];
    this.freeRoam = roaming.has(view.me.id);
    // 데이트 중인 장소는 대기 인원이 들어가지 못하게 (방해 금지)
    this.busySpots = [...byZone.keys()].filter((k) => k.startsWith('date:')).map((k) => ZONES[k]).filter(Boolean);
    this.myZone = myZone;
    if (!this.freeRoam) {
      const f = myZone === 'stage' || view.phase === 'selfIntro' ? { x: 0, z: 1.2 } : ZONES[myZone] ?? ZONES.lounge;
      this.camTarget.set(f.x, 0, f.z);
    }
    this.closeUp = /^date\d$/.test(view.phase) && !!view.myDate;
    // 엔딩 (결과 발표 ~ 끝): 화살표 → 커플 스포트라이트 → 박수
    if (['result', 'contact', 'ended'].includes(view.phase)) {
      const r = view.result ?? {};
      if (!this.ending) this.startEnding(view.phase === 'result' ? 0 : 30); // 중간에 들어왔으면 연출은 건너뛰고 결과 장면부터
      const E = this.ending;
      E.me = view.me.id;
      E.couples = r.couples ?? (r.matchedWith ? [[view.me.id, r.matchedWith]] : []);
      E.myChoice = r.myChoice ?? null;
      E.gender = Object.fromEntries(view.participants.map((p) => [p.id, p.gender]));
    } else if (this.ending) this.stopEnding();
  }

  // ───────── 엔딩 연출 ─────────
  startEnding(skip = 0) {
    this.ending = { t0: performance.now() - skip * 1000, couples: [], arrows: null, fx: new THREE.Group(), hearts: [], confetti: null, lights: [] };
    this.scene.add(this.ending.fx);
  }

  stopEnding() {
    const E = this.ending;
    this.ending = null;
    this.endingCam = false;
    E.fx.traverse((o) => {
      o.geometry?.dispose?.();
      if (o.material?.map && o.material.map !== this.heartTex && o.material.map !== this._beamTex) o.material.map.dispose();
      o.material?.dispose?.();
    });
    this.scene.remove(E.fx);
    for (const c of this.chars.values()) c.clap = c.cheer = false;
    this.stageSpot.intensity = 0;
    this.stageFill.intensity = 0;
    this._lastTod = null; // 어둡게 했던 조명 되돌리기
  }

  /** 엔딩 자리: 커플은 마당 앞 가운데(남자 왼쪽), 나머지는 뒤쪽 반원에 서서 커플을 본다 */
  coupleSpots() {
    const E = this.ending;
    const n = E.couples.length;
    return E.couples.map((pair, i) => {
      const [m, f] = E.gender[pair[0]] === 'male' ? pair : [pair[1], pair[0]];
      const cx = (i - (n - 1) / 2) * 2.7;
      return { m, f, x: cx, z: 2.0 };
    });
  }

  /** 머리 위로 휘어지는 화살표 (from → to). 그려지는 길이는 grow(0~1) 로 늘린다 */
  makeArrow(from, to, color) {
    const a = new THREE.Vector3(from.x, 2.15, from.z);
    const b = new THREE.Vector3(to.x, 2.15, to.z);
    const mid = a.clone().lerp(b, 0.5);
    mid.y += 1.2 + a.distanceTo(b) * 0.12;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b.clone().lerp(a, 0.08));
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, toneMapped: false, depthTest: false });
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.06, 6, false), mat);
    tube.renderOrder = 12;
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.4, 10), mat);
    head.renderOrder = 12;
    const end = curve.getPoint(1);
    const dir = curve.getTangent(1).normalize();
    head.position.copy(end);
    head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    const g = new THREE.Group();
    g.add(tube, head);
    return { g, tube, head, total: tube.geometry.index.count, mat };
  }

  heartSprite() {
    if (!this.heartTex) {
      const { c, ctx } = textCanvas(64, 64);
      ctx.font = '52px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('💗', 32, 35);
      this.heartTex = textTexture(c);
    }
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.heartTex, transparent: true, depthWrite: false, toneMapped: false }));
    s.renderOrder = 13;
    return s;
  }

  /** 녹화된 춤 동작(클립) 불러오기: 한 번 받으면 기억해 둔다 */
  loadDanceClip(kind) {
    this.danceClips ??= {};
    this.danceClips[kind] ??= this.gltfLoader().loadAsync(DANCES[kind].clip).then((g) => g.animations[0]).catch((e) => {
      console.warn('dance clip load failed', kind, e);
      delete this.danceClips[kind];
      return null;
    });
    return this.danceClips[kind];
  }

  /** 녹화된 춤: 모든 캐릭터가 같은 뼈대 이름이라 한 클립을 그대로 쓴다. 골반 높이만 캐릭터마다 맞춘다 */
  async startClipDance(c, kind) {
    const clip = await this.loadDanceClip(kind);
    if (!clip || !c.modelRoot || !c.boneRest) return;
    this.stopClipDance(c);
    const mine = clip.clone();
    const hipsRest = c.boneRest.find((r) => r.b.name === 'Hips')?.p;
    const tr = mine.tracks.find((t) => t.name === 'Hips.position');
    if (tr && hipsRest) {
      const v = tr.values;
      const [x0, y0, z0] = [v[0], v[1], v[2]];
      for (let i = 0; i < v.length; i += 3) {
        v[i] = hipsRest.x + (v[i] - x0);
        v[i + 1] = hipsRest.y + (v[i + 1] - y0);
        v[i + 2] = hipsRest.z + (v[i + 2] - z0);
      }
    }
    c.mixer ??= new THREE.AnimationMixer(c.modelRoot);
    const action = c.mixer.clipAction(mine);
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = false;
    action.reset().fadeIn(0.25).play();
    c.dance = { kind, t: 0, dur: Math.min(DANCES[kind].dur, mine.duration), clip: true, action };
  }

  stopClipDance(c) {
    const a = c.dance?.action;
    if (!a) return;
    a.stop();
    c.mixer?.uncacheAction(a.getClip());
    for (const r of c.boneRest ?? []) {
      r.b.quaternion.copy(r.q);
      r.b.position.copy(r.p);
    }
    c.dance = null;
  }

  /** 하트 뿅 춤: 머리 위로 하트 몇 개가 차례로 떠오른다 */
  showHearts(c) {
    c.hearts ??= [];
    for (let i = 0; i < 5; i++) {
      const h = this.heartSprite();
      h.position.set((Math.random() - 0.5) * 0.5, 2.3, 0);
      h.userData = { delay: i * 0.45, age: 0, sway: Math.random() * 6 };
      h.visible = false;
      c.group.add(h);
      c.hearts.push(h);
    }
  }

  updateHearts(c, dt, t) {
    if (!c.hearts?.length) return;
    for (const h of [...c.hearts]) {
      const u = h.userData;
      u.age += dt;
      const a = u.age - u.delay;
      if (a < 0) continue;
      h.visible = true;
      h.position.y = 2.3 + a * 0.8;
      h.position.x += Math.sin(t * 3 + u.sway) * dt * 0.25;
      h.scale.setScalar(0.22 + Math.min(a, 0.25));
      h.material.opacity = Math.max(0, 1 - a / 1.8);
      if (a > 1.8) {
        c.group.remove(h);
        h.material.dispose();
        c.hearts.splice(c.hearts.indexOf(h), 1);
      }
    }
  }

  endingTick(t, dt) {
    const E = this.ending;
    if (!E) return;
    const el = (performance.now() - E.t0) / 1000;
    const spots = this.coupleSpots();
    const inCouple = new Set(E.couples.flat());
    const REVEAL = 4.6; // 화살표를 보여 준 뒤 커플이 앞으로 나오는 시각
    // 1) 화살표: 커플끼리 서로 (분홍), 커플이 아니면 내가 고른 사람에게 (하늘색, 나에게만 보임)
    if (!E.arrows && el > 0.8 && el < REVEAL) {
      E.arrows = [];
      const pos = (id) => this.chars.get(id)?.group.position;
      for (const [a, b] of E.couples) {
        if (!pos(a) || !pos(b)) continue;
        E.arrows.push(this.makeArrow(pos(a), pos(b), '#ff5f8f'), this.makeArrow(pos(b), pos(a), '#ff5f8f'));
      }
      if (E.myChoice && !inCouple.has(E.me) && pos(E.me) && pos(E.myChoice)) E.arrows.push(this.makeArrow(pos(E.me), pos(E.myChoice), '#7fb2ff'));
      for (const ar of E.arrows) E.fx.add(ar.g);
    }
    if (E.arrows) {
      const grow = Math.min(1, (el - 0.8) / 0.9);
      const fade = el > REVEAL - 0.6 ? Math.max(0, (REVEAL - el) / 0.6) : 1;
      for (const ar of E.arrows) {
        ar.tube.geometry.setDrawRange(0, Math.floor((ar.total * grow) / 3) * 3);
        ar.head.visible = grow >= 1;
        ar.mat.opacity = 0.95 * fade;
      }
      if (fade <= 0) {
        for (const ar of E.arrows) {
          E.fx.remove(ar.g);
          ar.tube.geometry.dispose();
          ar.head.geometry.dispose();
          ar.mat.dispose();
        }
        E.arrows = [];
      }
    }
    // 2) 커플이 앞으로: 스포트라이트 · 하트 · 꽃가루, 나머지는 박수
    const revealed = el > REVEAL;
    for (const s of spots) {
      for (const [id, dx] of [[s.m, -0.5], [s.f, 0.5]]) {
        const c = this.chars.get(id);
        if (!c || !revealed) continue;
        c.target.set(s.x + dx, 0, s.z);
        c.lookAt = el > REVEAL + 2.2 ? new THREE.Vector3(s.x, 0, s.z + 20) : new THREE.Vector3(s.x - dx * 4, 0, s.z); // 서로 마주 봤다가 카메라 쪽으로
        c.cheer = el > REVEAL + 1.6;
      }
    }
    const center = spots.length ? new THREE.Vector3(0, 0, 2.0) : new THREE.Vector3(0, 0, 1.5);
    for (const [id, c] of this.chars) {
      if (inCouple.has(id)) continue;
      if (revealed) c.lookAt = center;
      c.clap = revealed && el < REVEAL + (spots.length ? 9 : 4);
    }
    if (revealed && !E.lights.length && spots.length) {
      for (const s of spots) {
        const beam = new THREE.Mesh(
          new THREE.CylinderGeometry(0.35, 1.7, 9, 32, 1, true),
          new THREE.MeshBasicMaterial({ map: this.beamTex(), color: '#fff1d6', transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false }),
        );
        beam.position.set(s.x, 4.5, s.z);
        beam.renderOrder = 8;
        const pool = new THREE.Mesh(new THREE.CircleGeometry(1.8, 48), new THREE.MeshBasicMaterial({ map: radialTexture('rgba(255,250,235,1)', 'rgba(255,230,190,0.6)'), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
        pool.rotation.x = -Math.PI / 2;
        pool.position.set(s.x, 0.05, s.z);
        pool.renderOrder = 3;
        E.fx.add(beam, pool);
        E.lights.push({ beam, pool, s });
      }
      // 꽃가루
      const N = 140;
      const pos = new Float32Array(N * 3);
      const col = new Float32Array(N * 3);
      const pal = ['#ff7aa2', '#ffd166', '#8ecae6', '#b5e48c', '#f4acb7', '#ffffff'].map((h) => new THREE.Color(h));
      E.conf = [];
      for (let i = 0; i < N; i++) {
        const s = spots[i % spots.length];
        E.conf.push({ x: s.x + (Math.random() - 0.5) * 4, y: 5 + Math.random() * 3, z: s.z + (Math.random() - 0.5) * 3, vy: 0.9 + Math.random() * 0.8, p: Math.random() * 6 });
        const cc = pal[i % pal.length];
        col.set([cc.r, cc.g, cc.b], i * 3);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      E.confetti = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.13, vertexColors: true, transparent: true, depthWrite: false, toneMapped: false }));
      E.fx.add(E.confetti);
    }
    for (const L of E.lights) {
      const on = Math.min(1, (el - REVEAL) / 0.8);
      L.beam.material.opacity = 0.34 * on;
      L.pool.material.opacity = 0.9 * on;
    }
    if (E.lights.length) {
      const on = Math.min(1, (el - REVEAL) / 0.8);
      const xs = spots.map((s) => s.x);
      const spread = Math.max(...xs) - Math.min(...xs);
      this.stageSpot.angle = Math.min(1.0, 0.35 + spread * 0.06);
      this.stageSpot.intensity = 45 * on;
      this.stageFill.position.set(0, 2.2, spots[0].z + 4.5);
      this.stageFill.intensity = 9 * on;
    }
    if (E.confetti) {
      const arr = E.confetti.geometry.attributes.position.array;
      E.conf.forEach((p, i) => {
        p.y -= p.vy * dt;
        if (p.y < 0.05) p.y = 0.05;
        arr.set([p.x + Math.sin(t * 2 + p.p) * 0.25, p.y, p.z + Math.cos(t * 1.7 + p.p) * 0.2], i * 3);
      });
      E.confetti.geometry.attributes.position.needsUpdate = true;
      E.confetti.material.opacity = Math.max(0, Math.min(1, (REVEAL + 14 - el) / 3));
    }
    // 커플 머리 위로 하트가 계속 떠오른다
    if (revealed && spots.length) {
      E.heartT = (E.heartT ?? 0) - dt;
      if (E.heartT <= 0) {
        E.heartT = 0.35;
        const s = spots[Math.floor(Math.random() * spots.length)];
        const h = this.heartSprite();
        h.position.set(s.x + (Math.random() - 0.5) * 1.6, 2.7, s.z - 0.2 + (Math.random() - 0.5) * 0.4); // 머리 위에서 (얼굴을 가리지 않게)
        h.userData = { born: el, sway: Math.random() * 6 };
        E.fx.add(h);
        E.hearts.push(h);
      }
      for (const h of [...E.hearts]) {
        const age = el - h.userData.born;
        h.position.y += dt * 0.7;
        h.position.x += Math.sin(t * 2 + h.userData.sway) * dt * 0.2;
        h.scale.setScalar(0.28 + Math.min(age, 0.3));
        h.material.opacity = Math.max(0, 1 - age / 2.6);
        if (age > 2.6) {
          E.fx.remove(h);
          h.material.dispose();
          E.hearts.splice(E.hearts.indexOf(h), 1);
        }
      }
    }
    // 카메라: 커플이 나오면 앞으로 다가간다
    // 커플·스포트라이트·뒤에서 박수 치는 사람들이 한 화면에 들어오게
    this.endingCam = revealed && spots.length > 0;
    if (this.endingCam) this.camTarget.set(0, 0, 1.0);
    E.dim = revealed && spots.length ? Math.min(1, (el - REVEAL) / 1.2) : 0;
  }

  /** 스포트라이트 빛기둥: 위는 진하고 아래로 갈수록 옅게 */
  beamTex() {
    if (!this._beamTex) {
      const c = document.createElement('canvas');
      c.width = 4;
      c.height = 128;
      const g = c.getContext('2d');
      const gr = g.createLinearGradient(0, 0, 0, 128);
      gr.addColorStop(0, 'rgba(255,255,255,0.9)');
      gr.addColorStop(0.7, 'rgba(255,255,255,0.35)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 4, 128);
      this._beamTex = new THREE.CanvasTexture(c);
    }
    return this._beamTex;
  }

  // ── 보물찾기: 땅 위에 희미하게 반짝이는 빛 ──
  /** tr = { id, x, z } 또는 null(숨김) */
  setTreasure(tr) {
    if (!this.treasure) {
      const g = new THREE.Group();
      const glowTex = radialTexture('rgba(255,250,215,1)', 'rgba(255,214,120,0.35)');
      const starTex = starTexture();
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
      glow.scale.set(1.1, 1.1, 1);
      glow.position.y = 0.22;
      g.add(glow);
      // 바닥에 깔리는 옅은 원 (가까이 가야 겨우 보이는 정도)
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.55, 24), new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = 0.11;
      g.add(disc);
      const stars = [];
      for (let i = 0; i < 6; i++) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: starTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
        s.userData = { a: (i / 6) * Math.PI * 2, r: 0.18 + (i % 3) * 0.12, sp: 0.6 + (i % 4) * 0.25, ph: i * 1.7 };
        g.add(s);
        stars.push(s);
      }
      g.visible = false;
      this.scene.add(g);
      this.treasure = { g, glow, disc, stars, id: null, appear: 0 };
    }
    const T = this.treasure;
    if (!tr) {
      T.id = null;
      return;
    }
    if (T.id !== tr.id) {
      T.id = tr.id;
      T.appear = 0;
      T.g.position.set(tr.x, 0, tr.z);
    }
  }

  animateTreasure(t, dt) {
    const T = this.treasure;
    if (!T) return;
    const on = T.id != null;
    T.appear += ((on ? 1 : 0) - T.appear) * Math.min(1, dt * (on ? 1.2 : 6));
    T.g.visible = T.appear > 0.02;
    if (!T.g.visible) return;
    // 희미하게: 대부분 은은하다가 가끔 반짝
    const pulse = 0.55 + 0.45 * Math.sin(t * 2.2);
    const twinkle = Math.max(0, Math.sin(t * 0.9) * Math.sin(t * 3.7)) ** 6;
    T.glow.material.opacity = T.appear * (0.16 + 0.16 * pulse + 0.5 * twinkle);
    T.glow.scale.setScalar(0.9 + 0.25 * pulse + 0.5 * twinkle);
    T.disc.material.opacity = T.appear * (0.12 + 0.1 * pulse);
    for (const s of T.stars) {
      const u = s.userData;
      const k = (t * u.sp + u.ph) % 1.6;
      s.position.set(Math.cos(u.a + t * 0.6) * u.r, 0.15 + k * 0.45, Math.sin(u.a + t * 0.6) * u.r);
      s.scale.setScalar(0.12 + 0.08 * Math.sin(t * 5 + u.ph));
      s.material.opacity = T.appear * Math.max(0, Math.sin((k / 1.6) * Math.PI)) * (0.35 + 0.5 * twinkle);
    }
  }

  /** 채팅 말풍선: 보낸 사람 머리 위에 몇 초간 */
  showBubble(pid, text, color) {
    const c = this.chars.get(pid);
    if (!c) return;
    if (c.bubble) {
      c.group.remove(c.bubble);
      c.bubble.material.map.dispose();
      c.bubble.material.dispose();
    }
    const sp = bubbleSprite(text, color);
    sp.position.y = 2.5;
    c.group.add(sp);
    c.bubble = sp;
    c.bubbleUntil = performance.now() + Math.min(9000, 3500 + text.length * 120);
  }

  setRemotePos(id, x, z) {
    const c = this.chars.get(id);
    if (c && id !== this.meId) c.target.set(x, 0, z);
  }

  /** 조이스틱 이동 (자유 구경). dx, dz 는 -1..1 */
  moveLocal(dx, dz, dt) {
    if (!this.freeRoam || !this.localPos) return null;
    const meC = this.chars.get(this.meId);
    if (meC?.freePose) {
      meC.freePose = null;
      this.onPoseCleared?.();
    }
    const sp = 5.2;
    this.localPos.x = clamp(this.localPos.x + dx * sp * dt, WORLD.minX, WORLD.maxX);
    this.localPos.z = clamp(this.localPos.z + dz * sp * dt, WORLD.minZ, WORLD.maxZ);
    this.pushOutOfHouses(this.localPos);
    if (this.phase !== 'freeRoam') {
      for (const b of this.busySpots ?? []) {
        const ddx = this.localPos.x - b.x;
        const ddz = this.localPos.z - b.z;
        const d = Math.hypot(ddx, ddz);
        const R = 3.2;
        if (d < R) {
          const k = d > 1e-3 ? R / d : 0;
          this.localPos.x = k ? b.x + ddx * k : b.x + R;
          this.localPos.z = k ? b.z + ddz * k : b.z;
        }
      }
    }
    const c = this.chars.get(this.meId);
    if (c) {
      c.target.set(this.localPos.x, 0, this.localPos.z);
      // 내 캐릭터는 조이스틱 방향을 본다 (멈춘 뒤에도 마지막 방향 유지. 위치를 따라잡는 동안 엉뚱한 쪽을 보지 않게)
      if (Math.abs(dx) + Math.abs(dz) > 0.15) c.joyFace = Math.atan2(dx, dz);
    }
    return this.localPos;
  }

  /** 벽·가구와 겹치지 않게 밀어낸다 (캐릭터 반지름 0.35). 문으로는 드나들 수 있다 */
  pushOutOfHouses(p) {
    const r = 0.35;
    for (let iter = 0; iter < 3; iter++) {
      for (const c of this.colliders ?? []) {
        const minX = c.minX - r;
        const maxX = c.maxX + r;
        const minZ = c.minZ - r;
        const maxZ = c.maxZ + r;
        if (p.x > minX && p.x < maxX && p.z > minZ && p.z < maxZ) {
          const opts = [[minX - p.x, 0], [maxX - p.x, 0], [0, minZ - p.z], [0, maxZ - p.z]];
          opts.sort((u, v) => Math.abs(u[0] + u[1]) - Math.abs(v[0] + v[1]));
          p.x += opts[0][0];
          p.z += opts[0][1];
        }
      }
    }
    return p;
  }

  /** 겨울: 건물 안(바닥·가구)에는 눈이 안 쌓이게 집 범위를 알려 준다 (3D 건물이 붙으면 범위가 바뀜) */
  syncWinterIndoor() {
    const hs = this.houses ?? [];
    this.winter.setIndoor(hs.map((h) => ({ minX: h.minX - 0.05, minZ: h.minZ - 0.05, maxX: h.maxX + 0.05, maxZ: h.maxZ + 0.05 })), Math.max(2.4, ...hs.map((h) => h.H ?? 2.6)) + 0.25);
  }

  applyTimeOfDay(t) {
    if (this._lastTod != null && Math.abs(this._lastTod - t) < 0.0005) return;
    this._lastTod = t;
    const k = sampleTod(t);
    const su = this.sky.material.uniforms;
    su.top.value.copy(k.top);
    su.bottom.value.copy(k.bottom);
    su.glow.value.copy(k.glow);
    su.glowI.value = k.glowI;
    su.stars.value = k.stars;
    this.moon.material.opacity = Math.min(1, k.stars * 1.1);
    this.moon.visible = k.stars > 0.02;
    this.nightLevel = k.stars;
    // 안개는 지평선 색에 노을 띠를 조금 섞어 먼 언덕까지 노을빛이 번지게
    this.scene.fog.color.copy(k.bottom).lerp(k.glow, Math.min(0.5, k.glowI * 0.45));
    this.hemi.color.copy(k.hemiSky);
    this.hemi.groundColor.copy(k.hemiGround);
    this.hemi.intensity = this.hemiBase = k.hemi;
    this.sun.color.copy(k.sun);
    this.sun.intensity = this.sunBase = k.sunI;
    this.sunAngle = k.sunAngle;
    for (const m of this.lampMats ?? []) m.emissiveIntensity = k.lamp;
    this.lampLevel = k.lamp;
    for (const m of this.windowMats ?? []) m.emissiveIntensity = k.window;
    if (this.cloudMat) {
      this.cloudMat.emissiveIntensity = 0.35 * k.cloud;
      this.cloudMat.emissive.copy(k.cloudC);
      this.cloudMat.color.copy(k.cloudC);
    }
    if (this.winter) {
      // 겨울 하늘: 낮엔 회청색으로, 땅에서 올라오는 빛은 눈빛으로
      const day = 1 - k.stars;
      const W = (this._wc ??= { top: new THREE.Color('#9fb6cc'), bot: new THREE.Color('#e3ebf3'), ground: new THREE.Color('#c9d6e4') });
      su.top.value.lerp(W.top, 0.45 * day);
      su.bottom.value.lerp(W.bot, 0.5 * day);
      this.scene.fog.color.lerp(W.bot, 0.4 * day);
      this.hemi.groundColor.lerp(W.ground, 0.6);
    }
  }

  /** 앉기·눕기 가능한 자리 (자유 구경용) */
  buildSeats() {
    const seats = [];
    for (const ch of this.chairs ?? []) seats.push({ kind: 'sit', label: '앉기', x: ch.x, z: ch.z, face: Math.atan2(0 - ch.x, 2.2 - ch.z), y: 0.05 });
    for (const { d } of this.dateSpotGroups ?? []) {
      if (d.kind === 'table') {
        // 카페 탁자 양옆 의자
        for (const sx of [-1, 1]) {
          const ox = sx * 1.0;
          seats.push({ kind: 'sit', label: '앉기', x: d.x + Math.cos(d.rot) * ox, z: d.z - Math.sin(d.rot) * ox, face: d.rot + (sx < 0 ? Math.PI / 2 : -Math.PI / 2), y: 0.2 });
        }
        continue;
      }
      if (d.kind === 'campfire') {
        for (const sx of [-1, 1]) seats.push({ kind: 'sit', label: '앉기', x: d.x + sx * 1.7, z: d.z + 0.2, face: sx < 0 ? Math.PI / 2 : -Math.PI / 2, y: 0.02 });
        continue;
      }
      if (d.kind !== 'bench' && d.kind !== 'swing' && d.kind !== 'blossom') continue;
      const cx = d.x;
      const cz = d.z - 0.6;
      for (const off of [-0.55, 0.55]) {
        seats.push({ kind: 'sit', label: '앉기', x: cx + Math.cos(d.rot) * off, z: cz - Math.sin(d.rot) * off + 0.15, face: d.rot, y: d.kind === 'swing' ? 0.12 : 0.05 });
      }
    }
    for (const h of this.houses ?? []) {
      if (h.bedSpots?.length || h.sofaSeats?.length) {
        for (const b of h.bedSpots ?? []) seats.push({ kind: 'lie', label: '눕기', x: b.x, z: b.z, face: 0 });
        for (const c of h.sofaSeats ?? []) seats.push({ kind: 'sit', label: '앉기', x: c.x, z: c.z, face: c.face, y: 0.05 });
        continue;
      }
      if (h.kind === 'dorm') {
        for (let i = 0; i < 3; i++) {
          const bx = h.x - h.W / 2 + 1.3 + i * ((h.W - 2.6) / 2);
          // 누우면 발이 침대 발치, 머리가 머리판 쪽
          seats.push({ kind: 'lie', label: '눕기', x: bx, z: h.z - h.D / 2 + 2.25, face: 0 });
        }
      } else {
        for (const sx of [-1, 1]) for (const sz of [-0.6, 0.6]) {
          seats.push({ kind: 'sit', label: '앉기', x: h.x + sx * (h.W / 2 - 1.0), z: h.z + sz, face: sx < 0 ? Math.PI / 2 : -Math.PI / 2, y: 0.05 });
        }
        if (h.W >= 11) for (const sx of [-1, 1]) for (const ox of [-0.6, 0.6]) {
          seats.push({ kind: 'sit', label: '앉기', x: h.x + sx * 3.2 + ox, z: h.z - h.D / 2 + 1.0, face: 0, y: 0.05 });
        }
      }
    }
    this.seats = seats;
  }

  /** 내 근처 자리 (1.3 이내) */
  nearestSeat() {
    if (!this.freeRoam || !this.localPos) return null;
    this.seats ?? this.buildSeats();
    let best = null;
    let bd = 1.6;
    for (const st of this.seats) {
      const dd = Math.hypot(st.x - this.localPos.x, st.z - this.localPos.z);
      if (dd < bd) {
        bd = dd;
        best = st;
      }
    }
    return best;
  }

  /** 포즈 적용 (나 또는 다른 사람). kind: sit | lie | stand | jump */
  applyPose(id, { kind, x, z, face, y }) {
    const c = this.chars.get(id);
    if (!c) return;
    if (kind === 'jump') {
      if (!c.jumpT) c.jumpT = 0.6;
      return;
    }
    if (DANCES[kind]?.clip) {
      this.startClipDance(c, kind);
      return;
    }
    if (DANCES[kind]) {
      // 춤: 제자리에서 몇 초 동안 (걷기 시작하면 멈춤)
      this.stopClipDance(c);
      c.dance = { kind, t: 0, dur: DANCES[kind].dur };
      return;
    }
    if (kind === 'stand') {
      c.freePose = null;
      return;
    }
    c.freePose = { kind, x, z, face, y };
    // 버튼을 누르면 걸어가지 않고 바로 그 자리에 앉거나 눕는다
    c.group.position.x = x;
    c.group.position.z = z;
    c.target.set(x, 0, z);
    c.group.rotation.y = face;
    if (id === this.meId && this.localPos) {
      this.localPos.x = x;
      this.localPos.z = z;
    }
  }

  /** 지금 내 위치 이름 (자유 구경 HUD 용) */
  placeOf(pos) {
    for (const h of this.houses ?? []) if (pos.x > h.minX && pos.x < h.maxX && pos.z > h.minZ && pos.z < h.maxZ) return h.name;
    if (Math.hypot(pos.x, pos.z - 0.5) < 6) return '자기소개 마당';
    for (const d of DATE_SPOTS) if (d.kind !== 'bridge' && Math.hypot(pos.x - d.x, pos.z - d.z) < 4) return d.label;
    if (pos.z < -19) return '개울가';
    return '숙소 마을';
  }

  /** 뒤쪽 반원 배치 (앞이 열려 있음) */
  arc(z, i, n) {
    const r = Math.max(1.1, 0.55 * n);
    const span = Math.min(Math.PI * 0.85, 0.75 * (n - 1));
    const a = -Math.PI / 2 - span / 2 + (n > 1 ? (span * i) / (n - 1) : span / 2);
    return new THREE.Vector3(z.x + Math.cos(a) * r, 0, z.z + 0.4 + Math.sin(a) * r * 0.55);
  }

  circle(z, i, n) {
    if (n <= 1) return new THREE.Vector3(z.x, 0, z.z + 0.6);
    const r = Math.max(z.r * 0.55, (0.62 * n) / Math.PI);
    const a = (i / n) * Math.PI * 2 + Math.PI / 2;
    return new THREE.Vector3(z.x + Math.cos(a) * r, 0, z.z + Math.sin(a) * r * 0.85);
  }

  resize() {
    const w = this.canvas.clientWidth || innerWidth;
    const h = this.canvas.clientHeight || innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  frame() {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    const t = this.clock.elapsedTime;
    if (this.freeRoam && this.meId && this.chars.get(this.meId)) {
      const me = this.chars.get(this.meId).group.position;
      this.camTarget.set(me.x, 0, me.z);
    }
    this.endingTick(t, dt);
    for (const [id, c] of this.chars) {
      const g = c.group;
      if (c.freePose) {
        c.target.set(c.freePose.x, 0, c.freePose.z);
        c.lookAt = null;
      }
      const d = c.target.clone().sub(g.position);
      d.y = 0;
      const dist = d.length();
      const moving = dist > 0.05;
      if (moving) {
        const step = Math.min(dist, Math.max(dt * 5.5, dist * dt * 3));
        const ox = g.position.x;
        const oz = g.position.z;
        g.position.addScaledVector(d.normalize(), step);
        // 돌아다니는 다른 사람(봇 포함)도 벽·가구를 통과하지 않게. 오래 막히면 목적지로 순간이동
        if (c.roam && id !== this.meId && !c.freePose) {
          this.pushOutOfHouses(g.position);
          const moved = Math.hypot(g.position.x - ox, g.position.z - oz);
          c.stuckT = moved < step * 0.25 ? (c.stuckT ?? 0) + dt : 0;
          if (c.stuckT > 1.2) {
            g.position.set(c.target.x, g.position.y, c.target.z);
            c.stuckT = 0;
          }
        }
        c.face = id === this.meId && this.freeRoam && c.joyFace != null ? c.joyFace : Math.atan2(d.x, d.z);
      } else if (id === this.meId && this.freeRoam && c.joyFace != null) {
        c.face = c.joyFace;
      } else if (c.lookAt) {
        c.face = Math.atan2(c.lookAt.x - g.position.x, c.lookAt.z - g.position.z);
      } else if (c.faceFixed != null && !moving) {
        c.face = c.faceFixed;
      }
      if (c.freePose && !moving) c.face = c.freePose.face;
      // 부드러운 회전
      let diff = c.face - g.rotation.y;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      g.rotation.y += diff * Math.min(1, dt * 8);
      // 걷기·앉기·숨쉬기
      const w = t * 10 + c.phase;
      const lying = c.freePose?.kind === 'lie' && !moving;
      const seated = (c.sit || c.freePose?.kind === 'sit') && !moving;
      // 눕기: 몸을 뒤로 눕힘 (머리는 침대 머리판 쪽)
      const tilt = lying ? -Math.PI / 2 : 0;
      g.rotation.x += (tilt - g.rotation.x) * Math.min(1, dt * 8);
      c.ring.visible = c.voiceRing.visible = !lying;
      // 엔딩 커플: 신나서 가끔 폴짝
      if (c.cheer && !moving) {
        c.cheerT = (c.cheerT ?? Math.random()) - dt;
        if (c.cheerT <= 0 && !c.jumpT) {
          c.jumpT = 0.6;
          c.cheerT = 1.3 + Math.random() * 1.2;
        }
      }
      // 점프
      let jumpY = 0;
      if (c.jumpT > 0) {
        c.jumpT = Math.max(0, c.jumpT - dt);
        const u = 1 - c.jumpT / 0.6;
        jumpY = Math.sin(Math.PI * u) * 1.1;
      }
      // 가구에 앉을 때는 앉은 자세(아래로 0.15 내려감)만큼 올려 의자·소파에 파묻히지 않게
      g.position.y = (lying ? 0.95 : seated && c.freePose ? (c.freePose.y ?? 0) + SIT_LIFT : 0) + jumpY;
      if (this.winter && !lying && !seated && !this.winter.isIndoor(g.position.x, g.position.z)) {
        const nowMs = performance.now();
        this.winter.walkPrints(id, { x: g.position.x, z: g.position.z, y: 0 }, c.face ?? 0, jumpY === 0, nowMs, this.fpState);
        // 입김: 화면 근처 사람만, 사람마다 2~3.5초 간격
        const next = this.breathAt.get(id);
        if (next == null) this.breathAt.set(id, nowMs + Math.random() * 2500);
        else if (nowMs >= next) {
          if (Math.abs(g.position.x - this.camLook.x) < 16 && Math.abs(g.position.z - this.camLook.z) < 14) this.winter.breath(g.position.x, g.position.y + 1.45, g.position.z, c.face ?? 0);
          this.breathAt.set(id, nowMs + 2000 + Math.random() * 1500);
        }
      }
      c.legs.forEach((leg, i) => {
        const goal = seated ? -1.45 : moving ? Math.sin(w + i * Math.PI) * 0.6 : 0;
        leg.rotation.x += (goal - leg.rotation.x) * Math.min(1, dt * 12);
      });
      c.arms.forEach((arm, i) => {
        const goal = moving ? Math.sin(w + (1 - i) * Math.PI) * 0.7 : seated ? -0.5 : Math.sin(t * 1.6 + c.phase) * 0.04;
        arm.rotation.x += (goal - arm.rotation.x) * Math.min(1, dt * 12);
      });
      if (c.model) {
        const q = new THREE.Quaternion();
        const X = new THREE.Vector3(1, 0, 0);
        c.boneLegs?.forEach(({ b, rest }, i) => {
          // 생성 모델 리그: 허벅지는 -X 로 돌려야 앞으로 든다 (+X 면 뒤로 꺾임)
          const a = seated ? -1.45 : moving ? Math.sin(w + i * Math.PI) * 0.55 : 0;
          b.quaternion.copy(rest).multiply(q.setFromAxisAngle(X, a));
        });
        c.boneKnees?.forEach(({ b, rest }, i) => {
          const a = seated ? 1.45 : moving ? Math.max(0, Math.sin(w + i * Math.PI + 0.6)) * 0.5 : 0;
          b.quaternion.copy(rest).multiply(q.setFromAxisAngle(X, a));
        });
        const clapping = c.clap && !moving && !seated;
        const CL = this.clapTune ?? CLAP;
        if (c.armFix && !c.armAxes && c.boneArms) c.armAxes = armAxesFor(c);
        const AX = (i) => c.armAxes?.[i]?.x ?? X;
        const AZ = (i) => c.armAxes?.[i]?.z ?? Z_AXIS;
        // 춤 (걷거나 앉으면 바로 멈춤)
        if (c.dance && (moving || seated)) {
          if (c.dance.clip) this.stopClipDance(c);
          c.dance = null;
        }
        const dn = c.dance && !c.dance.clip ? dancePose(c.dance.kind, c.dance.t, this.danceTune) : null;
        if (c.dance) {
          c.dance.t += dt;
          if (c.dance.t >= c.dance.dur) {
            if (c.dance.clip) this.stopClipDance(c);
            c.dance = null;
          }
        }
        if (dn) {
          c.boneLegs?.forEach(({ b, rest }, i) => b.quaternion.copy(rest).multiply(q.setFromAxisAngle(X, dn.legs[i] ?? 0)));
          c.boneKnees?.forEach(({ b, rest }, i) => b.quaternion.copy(rest).multiply(q.setFromAxisAngle(X, dn.knees[i] ?? 0)));
        }
        c.boneArms?.forEach(({ b, rest }, i) => {
          if (dn) {
            // 팔: 앞뒤(x) + 옆으로 벌리기(out, 양수면 바깥으로)
            b.quaternion.copy(rest).multiply(q.setFromAxisAngle(AX(i), dn.armX[i]));
            b.quaternion.multiply(q.setFromAxisAngle(AZ(i), (i === 0 ? 1 : -1) * -CL.side * dn.armOut[i]));
            return;
          }
          const a = moving ? Math.sin(w + (1 - i) * Math.PI) * 0.5 : clapping ? CL.x : 0;
          b.quaternion.copy(rest).multiply(q.setFromAxisAngle(AX(i), a));
          if (clapping) b.quaternion.multiply(q.setFromAxisAngle(CL.axis === 'y' ? Y_AXIS : AZ(i), (i === 0 ? 1 : -1) * CL.side * (CL.z0 + CL.z1 * Math.abs(Math.sin(t * 13 + c.phase)))));
        });
        // 몸 전체: 좌우 흔들기·회전·통통 (모델 안쪽 묶음만 돌려서 바라보는 방향은 그대로)
        c.model.rotation.z = dn ? dn.sway : 0;
        c.model.rotation.y = dn ? dn.spin : 0;
        this.updateHearts(c, dt, t);
        if (c.mBadges) {
          const mb = c.mBadges;
          const goal = seated ? mb.y + mb.lift : mb.y;
          const y = mb.nb.front.position.y + (goal - mb.nb.front.position.y) * Math.min(1, dt * 10);
          const sc = seated ? 0.82 : 1;
          mb.nb.front.position.set(0, y, mb.fz + (seated ? 0.04 : 0));
          mb.nb.back.position.set(0, y, mb.bz);
          mb.nb.front.scale.setScalar(sc);
          mb.nb.back.scale.setScalar(sc);
          // 흔들흔들 말고 다른 춤(크게 움직이는 녹화 춤)을 출 때는 명찰이 몸에서 떠 보이니 잠깐 숨긴다
          mb.nb.front.visible = mb.nb.back.visible = !hideBadgeWhileDancing(c);
        }
        c.model.position.y = seated ? -0.15 : moving ? Math.abs(Math.sin(w)) * 0.07 : dn ? dn.bounce : Math.sin(t * 2 + c.phase) * 0.012;
        c.mixer?.update(dt);
      }
      const sp = (this.speakingLive ?? this.speaking).has(id); // 실제 음성이면 실제 목소리 크기로
      c.body.position.y = seated ? -0.12 : moving ? Math.abs(Math.sin(w)) * 0.07 : Math.sin(t * 2 + c.phase) * 0.012 + (sp ? Math.abs(Math.sin(t * 7)) * 0.03 : 0);
      if (sp && !moving) c.arms[1].rotation.z = -0.18 - Math.abs(Math.sin(t * 2.4)) * 0.6; // 말할 때 손짓
      else c.arms[1].rotation.z = -0.18;
      if (c.clap && !moving) {
        // 박수: 두 팔을 앞으로 모아 빠르게 맞부딪친다
        c.arms.forEach((arm, i) => {
          arm.rotation.x = -1.25;
          arm.rotation.z = (i === 0 ? 1 : -1) * (0.12 + 0.32 * Math.abs(Math.sin(t * 13 + c.phase)));
        });
      }
      c.voiceRing.material.opacity = sp ? 0.45 + Math.sin(t * 6) * 0.35 : 0;
      c.group.visible = true;
      // 말풍선 표시 시간
      if (c.bubble) {
        const left = c.bubbleUntil - performance.now();
        c.bubble.material.opacity = Math.max(0, Math.min(1, left / 400));
        if (left <= 0) {
          c.group.remove(c.bubble);
          c.bubble.material.map.dispose();
          c.bubble.material.dispose();
          c.bubble = null;
        }
      }
    }
    // 내 캐릭터가 건물 안이나 뒤에 있으면 지붕·앞벽을 반투명하게
    const me = this.chars.get(this.meId)?.group.position;
    for (const h of this.houses ?? []) {
      const inside = me && me.x > h.minX - 0.3 && me.x < h.maxX + 0.3 && me.z > h.minZ - 0.3 && me.z < h.maxZ + 0.3;
      const behind = me && me.x > h.minX - 1 && me.x < h.maxX + 1 && me.z < h.minZ && me.z > h.minZ - 9;
      const goal = inside ? 0.07 : behind ? 0.2 : 1;
      if (Math.abs(h.fade - goal) > 0.01) {
        h.fade += (goal - h.fade) * Math.min(1, dt * 6);
        h.cover.traverse((o) => {
          if (o.material) {
            o.material.opacity = h.fade;
            o.material.transparent = h.fade < 0.99;
            o.material.depthWrite = h.fade > 0.95;
            o.castShadow = h.fade > 0.95;
          }
        });
      }
    }
    // 카메라와 보고 있는 지점 사이에 있는 나무는 반투명하게 (데이트 장소 등을 가리지 않게)
    {
      const cx = this.camera.position.x;
      const cz = this.camera.position.z;
      const tx = this.camLook.x;
      const tz = this.camLook.z;
      const dx = tx - cx;
      const dz = tz - cz;
      const len2 = dx * dx + dz * dz || 1;
      for (const tr of this.trees ?? []) {
        const t = ((tr.x - cx) * dx + (tr.z - cz) * dz) / len2;
        const px = cx + dx * t - tr.x;
        const pz = cz + dz * t - tr.z;
        const blocks = t > 0 && t < 1.08 && px * px + pz * pz < (tr.r + 1.2) ** 2;
        const goal = blocks ? 0 : 1; // 흐릿한 잔상 대신 완전히 숨김
        if (Math.abs(tr.fade - goal) > 0.01) {
          tr.fade += (goal - tr.fade) * Math.min(1, dt * 6);
          tr.g.visible = tr.fade > 0.03;
          tr.g.traverse((o) => {
            if (o.material) {
              o.material.opacity = tr.fade;
              o.material.depthWrite = tr.fade > 0.95;
            }
          });
          tr.g.traverse((o) => (o.castShadow = tr.fade > 0.95));
        }
      }
    }
    this.animateTreasure(t, dt);
    // 시간대 (아침→밤) 부드럽게 전환
    this.tod ??= this.todTarget ?? 0.4;
    this.tod += ((this.todTarget ?? 0.4) - this.tod) * Math.min(1, dt * 0.8);
    this.applyTimeOfDay(this.tod);
    // 엔딩 스포트라이트가 켜지면 주변을 살짝 어둡게
    const dim = 1 - 0.3 * (this.ending?.dim ?? 0);
    this.hemi.intensity = this.hemiBase * dim;
    this.sun.intensity = this.sunBase * dim;
    this.updateLamps(this.lampLevel ?? 0, t);
    for (const cl of this.clouds) {
      cl.position.x += dt * 0.6;
      if (cl.position.x > 70) cl.position.x = -70;
    }
    // 카메라
    this.camLook.lerp(this.camTarget, Math.min(1, dt * 3));
    const portrait = this.camera.aspect < 0.8;
    let dist = this.freeRoam ? 10.5 : this.ending && this.endingCam ? 8.5 : this.closeUp ? 7 : this.phase === 'selfIntro' ? 11 : 11;
    if (portrait) dist *= 1.35;
    this.camera.position.set(this.camLook.x, dist * 0.62, this.camLook.z + dist);
    this.camera.lookAt(this.camLook.x, 0.8, this.camLook.z - 0.5);
    if (this.winter) {
      if ((this._wIn = (this._wIn ?? 0) + dt) > 2) {
        this._wIn = 0;
        this.syncWinterIndoor();
      }
      this.winter.update(dt, t, this.camLook);
    }
    const sa = this.sunAngle ?? 1.2; // 0=동쪽 지평선, π=서쪽
    this.sun.position.set(this.camLook.x + Math.cos(sa) * 20, 6 + Math.sin(sa) * 18, this.camLook.z + 12);
    this.sun.target.position.set(this.camLook.x, 0, this.camLook.z);
    this.renderer.render(this.scene, this.camera);
  }

  /** 미니맵: 월드 배치 + 참가자 점 */
  drawMinimap(cv) {
    const ctx = cv.getContext('2d');
    const W = cv.width;
    const H = cv.height;
    const sx = (x) => ((x - WORLD.minX) / (WORLD.maxX - WORLD.minX)) * W;
    const sz = (z) => ((z - WORLD.minZ) / (WORLD.maxZ - WORLD.minZ)) * H;
    ctx.fillStyle = '#8fc163';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#4c9ee8';
    ctx.lineWidth = W * 0.06;
    ctx.beginPath();
    for (let x = WORLD.minX; x <= WORLD.maxX; x += 2) ctx.lineTo(sx(x), sz(streamZ(x)));
    ctx.stroke();
    ctx.strokeStyle = '#e4d6c2';
    ctx.lineWidth = W * 0.04;
    ctx.beginPath();
    ctx.moveTo(sx(-31), sz(-9));
    ctx.lineTo(sx(-31), sz(3));
    ctx.lineTo(sx(31), sz(3));
    ctx.lineTo(sx(31), sz(-9));
    ctx.moveTo(sx(0), sz(0));
    ctx.lineTo(sx(0), sz(-33));
    ctx.stroke();
    ctx.fillStyle = '#e4d6c2';
    ctx.beginPath();
    ctx.arc(sx(0), sz(0), W * 0.1, 0, 7);
    ctx.fill();
    for (const h of this.houses ?? []) {
      ctx.fillStyle = h.kind === 'lounge' ? '#4f8a5b' : h.x < 0 ? '#3f5f97' : '#d9665a';
      ctx.fillRect(sx(h.minX), sz(h.minZ), sx(h.maxX) - sx(h.minX), sz(h.maxZ) - sz(h.minZ));
    }
    for (const [id, c] of this.chars) {
      const p = c.group.position;
      const me = id === this.meId;
      ctx.fillStyle = me ? '#f08a3c' : c.ring.material.color.getStyle();
      ctx.beginPath();
      ctx.arc(sx(p.x), sz(p.z), me ? W * 0.05 : W * 0.03, 0, 7);
      ctx.fill();
      if (me) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  }

  bindInput() {
    let down = null;
    this.canvas.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }));
    this.canvas.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10) return;
      const r = this.canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      this.raycaster.setFromCamera(ndc, this.camera);
      const hit = this.raycaster.intersectObjects([...this.chars.values()].map((c) => c.group), true)[0];
      if (hit) return this.onTapCharacter(hit.object.userData.pid);
      const fh = this.raycaster.intersectObject(this.floor)[0];
      if (fh) {
        if (this.freeRoam && this.localPos) {
          this.localPos = { x: clamp(fh.point.x, WORLD.minX, WORLD.maxX), z: clamp(fh.point.z, WORLD.minZ, WORLD.maxZ) };
          this.pushOutOfHouses(this.localPos);
          const meC = this.chars.get(this.meId);
          meC?.target.set(this.localPos.x, 0, this.localPos.z);
          // 마지막 키보드·조이스틱 방향을 지워야 누른 곳을 향해 걷는다 (안 지우면 예전 방향만 보고 걸음)
          if (meC) meC.joyFace = null;
        }
        this.onTapFloor(fh.point.x, fh.point.z);
      }
    });
  }
}

// ───────── 시간대 (게임 단계 → 하루 중 시각, 연출 전용) ─────────
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const SIT_LIFT = 0.17; // 가구에 앉을 때 몸을 올리는 높이
const Y_AXIS = new THREE.Vector3(0, 1, 0);
// 보통 캐릭터의 팔 뼈 축 방향 (캐릭터 기준). 0 = LeftArm, 1 = RightArm
const ARM_REF = [
  { x: new THREE.Vector3(-0.72, -0.56, 0.4).normalize(), z: new THREE.Vector3(0.3, 0.25, 0.92).normalize() },
  { x: new THREE.Vector3(-0.71, 0.59, -0.37).normalize(), z: new THREE.Vector3(-0.27, 0.24, 0.93).normalize() },
];
/** 비틀린 팔 뼈: 보통 캐릭터 축(ARM_REF)을 이 뼈의 기본 자세 기준 축으로 바꿔 둔다 */
function armAxesFor(c) {
  c.group.updateMatrixWorld(true);
  const inv = c.group.getWorldQuaternion(new THREE.Quaternion()).invert();
  return c.boneArms.map(({ b, rest }, i) => {
    const mq = inv.clone().multiply(b.parent.getWorldQuaternion(new THREE.Quaternion())).multiply(rest).invert();
    return { x: ARM_REF[i].x.clone().applyQuaternion(mq), z: ARM_REF[i].z.clone().applyQuaternion(mq) };
  });
}

// 3D 모델 박수 자세 (팔 뼈 회전): x 앞으로 드는 각, axis·side 안쪽으로 모으는 축·방향, z0+z1·|sin| 손뼉 폭
const CLAP = { x: 1.35, axis: 'z', side: -1, z0: 0.45, z1: 0.35 };
// 춤 (3D 모델 뼈를 코드로 움직임, 외부 동작 파일 없이). 서버 room.js act_emote 의 종류와 같은 이름
export const DANCES = {
  dance1: { label: '흔들흔들', dur: 4.2 },
  // 녹화된 춤 동작 (캐릭터 생성기 동작 라이브러리에서 뽑음: scripts/extract_anim.cjs)
  dance4: { label: '러브유 팝', dur: 10, clip: '/models/dances/love.glb' },
  dance5: { label: '붐 댄스', dur: 7.2, clip: '/models/dances/boom.glb' },
  dance6: { label: '올나잇', dur: 8.2, clip: '/models/dances/allnight.glb' },
  dance7: { label: '버블 댄스', dur: 8.1, clip: '/models/dances/bubble.glb' },
  dance8: { label: '데님 팝', dur: 12, clip: '/models/dances/denim.glb' },
  dance9: { label: '돈트 유 데어', dur: 6.0, clip: '/models/dances/dontyoudare.glb' },
  dance10: { label: '팝 댄스', dur: 11.1, clip: '/models/dances/pop.glb' },
  dance11: { label: '유 그루브', dur: 12, clip: '/models/dances/yougroove.glb' },
};
/** 명찰을 잠깐 숨길 춤인가 (흔들흔들 외의 춤) */
function hideBadgeWhileDancing(c) {
  return !!c?.dance && c.dance.kind !== 'dance1';
}
/** 춤 시간 t(초)의 자세: 팔(armX 앞으로, armOut 옆으로), 다리, 몸 흔들기·회전·높이 */
function dancePose(kind, t, tune) {
  const k = tune ?? {};
  const ease = Math.min(1, t / 0.25); // 처음 0.25초는 부드럽게 들어감
  const beat = t * Math.PI * 2 * (k.bpm ?? 2.1); // 1초에 약 2박
  const out = { armX: [0, 0], armOut: [0, 0], legs: [0, 0], knees: [0, 0], sway: 0, spin: 0, bounce: 0 };
  if (kind === 'dance1') {
    // 흔들흔들: 좌우로 몸을 흔들며 두 팔을 번갈아 머리 옆까지 (SD 비율이라 팔이 머리 위로는 못 감)
    const s = Math.sin(beat / 2);
    out.sway = s * 0.16 * ease;
    out.armOut = [(0.9 + Math.max(0, s) * (k.up ?? 0.6)) * ease, (0.9 + Math.max(0, -s) * (k.up ?? 0.6)) * ease];
    out.armX = [0.15 * ease, 0.15 * ease];
    out.knees = [Math.abs(Math.sin(beat)) * 0.35 * ease, Math.abs(Math.sin(beat)) * 0.35 * ease];
    out.legs = [-out.knees[0] * 0.5, -out.knees[1] * 0.5];
    out.bounce = -Math.abs(Math.sin(beat)) * 0.05;
  }
  return out;
} // 가슴 앞에서 두 손이 모였다 벌어진다 (예전엔 -X 라 팔이 뒤로 젖혀졌다)
const TOD_COLORS = ['top', 'bottom', 'sun', 'hemiSky', 'hemiGround', 'glow', 'cloudC'];
// 오후 → 노을(보물찾기·3차 데이트 무렵 가장 진함) → 해 진 직후 보랏빛 → 밤(최종 선택·결과)
const PHASE_TOD = {
  waiting: 0.3, intro: 0.22, firstVote: 0.28, date1: 0.34, freeRoam: 0.42, selfIntro: 0.5, date2: 0.57, minigame: 0.64,
  date3Pick: 0.68, date3: 0.72, randomAssign: 0.77, date4: 0.82, finalChoice: 0.9, result: 0.94, contact: 0.95, ended: 0.96,
};
export function timeOfPhase(phase) {
  return PHASE_TOD[phase] ?? 0.4;
}
export function timeLabel(t) {
  if (t < 0.33) return '🌅 아침';
  if (t < 0.52) return '☀️ 낮';
  if (t < 0.62) return '🌤 오후';
  if (t < 0.8) return '🌇 노을';
  if (t < 0.86) return '🌆 저녁';
  return '🌙 밤';
}
// glow: 지평선 노을 띠, cloudC: 구름 빛깔, stars: 별·달, string: 광장 전구줄 · 반딧불
const TOD_KEYS = [
  { t: 0.2, top: '#86bdf0', bottom: '#fde3c8', sun: '#ffdcae', sunI: 2.0, hemiSky: '#fff0e0', hemiGround: '#86a06a', hemi: 1.4, lamp: 0.2, window: 0, cloud: 1, sunAngle: 0.5, glow: '#ffc79a', glowI: 0.15, cloudC: '#ffffff', stars: 0 },
  { t: 0.45, top: '#5aa7ec', bottom: '#d9eefc', sun: '#fff3dd', sunI: 2.4, hemiSky: '#fff6e8', hemiGround: '#7f9a62', hemi: 1.6, lamp: 0.2, window: 0, cloud: 1, sunAngle: 1.45, glow: '#ffffff', glowI: 0, cloudC: '#ffffff', stars: 0 },
  // 늦은 오후: 햇빛이 금빛으로
  { t: 0.58, top: '#6d9fe0', bottom: '#ffe0b0', sun: '#ffcf8a', sunI: 2.3, hemiSky: '#ffe6c8', hemiGround: '#82995c', hemi: 1.45, lamp: 0.3, window: 0.1, cloud: 1, sunAngle: 2.2, glow: '#ffb067', glowI: 0.35, cloudC: '#ffe3c0', stars: 0 },
  // 노을 절정: 주황·분홍 하늘, 낮게 깔린 주황 햇빛, 분홍 구름
  { t: 0.7, top: '#5a5cb4', bottom: '#ff946a', sun: '#ff8a48', sunI: 2.3, hemiSky: '#ffb48e', hemiGround: '#8a6e58', hemi: 1.2, lamp: 0.9, window: 0.5, cloud: 1, sunAngle: 2.75, glow: '#ff6f48', glowI: 0.75, cloudC: '#ffa184', stars: 0 },
  // 해 진 직후(매직 아워): 보랏빛 하늘에 분홍 띠, 가로등이 하나둘
  { t: 0.8, top: '#2c2f72', bottom: '#d96f86', sun: '#f08aa6', sunI: 1.0, hemiSky: '#a98ad6', hemiGround: '#4e4f5c', hemi: 0.95, lamp: 2.3, window: 1.2, cloud: 0.8, sunAngle: 3.0, glow: '#ff6a7a', glowI: 0.55, cloudC: '#c78ab0', stars: 0.25 },
  // 밤: 짙은 남색, 달빛은 푸르게, 불빛은 따뜻하게
  { t: 0.93, top: '#0a1030', bottom: '#2a2c5e', sun: '#a9bbff', sunI: 0.7, hemiSky: '#8090e0', hemiGround: '#2e3446', hemi: 0.85, lamp: 3.2, window: 1.8, cloud: 0.2, sunAngle: 1.9, glow: '#5a4a9a', glowI: 0.25, cloudC: '#5a6290', stars: 1 },
].map((k) => ({ ...k, ...Object.fromEntries(TOD_COLORS.map((c) => [c, new THREE.Color(k[c])])) }));
const _tod = Object.fromEntries(TOD_COLORS.map((c) => [c, new THREE.Color()]));
function sampleTod(t) {
  let i = 0;
  while (i < TOD_KEYS.length - 2 && t > TOD_KEYS[i + 1].t) i++;
  const a = TOD_KEYS[i];
  const b = TOD_KEYS[i + 1];
  const f = Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t)));
  const out = {};
  for (const c of TOD_COLORS) out[c] = _tod[c].lerpColors(a[c], b[c], f);
  for (const n of ['sunI', 'hemi', 'lamp', 'window', 'cloud', 'sunAngle', 'glowI', 'stars']) out[n] = a[n] + (b[n] - a[n]) * f;
  return out;
}

// ───────── 유틸 ─────────
function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
function mulberry(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// 글씨 텍스처는 2.5배 해상도로 그린다 (폰 고해상도 화면에서 이름표·말풍선이 뭉개지지 않게). 크기 계산은 비율만 쓰므로 그대로
const TEXT_RES = 2.5;
function textCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w * TEXT_RES);
  c.height = Math.ceil(h * TEXT_RES);
  const ctx = c.getContext('2d');
  ctx.scale(c.width / w, c.height / h);
  return { c, ctx };
}
function textTexture(c) {
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}
function labelTexture(text, { size = 40, bg, color, pad = 16, radius = 999 }) {
  const font = `800 ${size}px "Pretendard","Apple SD Gothic Neo","Noto Sans KR",sans-serif`;
  const m = document.createElement('canvas').getContext('2d');
  m.font = font;
  const w = Math.ceil(m.measureText(text).width) + pad * 2;
  const h = Math.ceil(size * 1.5);
  const { c, ctx } = textCanvas(w, h);
  ctx.font = font;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, Math.min(radius, h / 2));
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(text, w / 2, h / 2 + size * 0.05);
  return textTexture(c);
}
/**
 * AI 생성 모델(Meshy 등)은 텍스처 조각(UV 섬)이 여백 없이 촘촘히 붙어 있어,
 * 축소판(밉맵)에서 옆 조각 색이 섞여 머리에 노란 줄, 바지에 흰 줄 같은 금이 생긴다.
 * 밉맵을 끄면 사라진다 (Higgsfield 샌드박스 렌더 비교로 확인).
 */
export function disableMipmaps(gltf) {
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      for (const k of ['map', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) {
        const t = m?.[k];
        if (t && t.generateMipmaps !== false) {
          t.generateMipmaps = false;
          t.minFilter = THREE.LinearFilter;
          t.needsUpdate = true;
        }
      }
    }
  });
}

// 명찰 색 (서버 cosmetics.js 의 NAME_STYLES 와 같은 값)
export const NAME_STYLE_COLORS = {
  pink: { bg: '#ffd6e5', fg: '#9a2f5a' },
  sky: { bg: '#d6ecff', fg: '#1f4f86' },
  gold: { bg: '#ffe08a', fg: '#6b4a00' },
  lavender: { bg: '#e5d9ff', fg: '#4b2f8f' },
  mint: { bg: '#c9f2e3', fg: '#1d6b52' },
  coral: { bg: '#ffc9b8', fg: '#8a3218' },
};
/**
 * 명찰 그림 (캔버스). frame 이 있으면 고급 테두리·장식을 함께 그린다.
 * 장식(왕관·날개)이 들어갈 자리만큼 캔버스를 넓히고, 실제 이름표 부분의 비율(inner)을 돌려준다
 */
export function badgeCanvas(alias, gender, nameStyle, frame) {
  const st = NAME_STYLE_COLORS[nameStyle];
  const size = 56;
  const font = `800 ${size}px "Pretendard","Apple SD Gothic Neo","Noto Sans KR",sans-serif`;
  const m = document.createElement('canvas').getContext('2d');
  m.font = font;
  const pad = 18;
  const w = Math.ceil(m.measureText(alias).width) + pad * 2;
  const h = Math.ceil(size * 1.5);
  const F = BADGE_FRAMES[frame];
  const mx = F ? (F.side ?? 10) : 0;
  const top = F ? (F.top ?? 10) : 0;
  const bottom = F ? (F.bottom ?? 10) : 0;
  const W = w + mx * 2;
  const H = h + top + bottom;
  const { c, ctx } = textCanvas(W, H);
  const x = mx;
  const y = top;
  ctx.font = font;
  ctx.fillStyle = st?.bg ?? '#fffaf2';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 14);
  ctx.fill();
  if (F) drawBadgeFrame(ctx, frame, x, y, w, h);
  ctx.fillStyle = st?.fg ?? (gender === 'male' ? '#2f4f7f' : '#9a3f55');
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(alias, x + w / 2, y + h / 2 + size * 0.05);
  return { c, innerW: w / W };
}
function makeBadges(alias, gender, nameStyle, frame) {
  const { c, innerW } = badgeCanvas(alias, gender, nameStyle, frame);
  const tex = textTexture(c);
  // 이름표 부분 너비는 예전과 같게, 장식만큼 판을 넓힌다
  const w = Math.min(0.72, 0.195 * alias.length + 0.2) / innerW; // 폰에서도 읽히게 조금 크게
  const h = (w * tex.image.height) / tex.image.width;
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, polygonOffset: true, polygonOffsetFactor: -2, toneMapped: false });
  const front = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  back.rotation.y = Math.PI;
  return { front, back };
}

// 명찰 테두리 (서버 cosmetics.js FRAME_STYLES 와 같은 아이디). side/top/bottom: 장식이 들어갈 여백(px)
const BADGE_FRAMES = {
  gold: { side: 10, top: 10, bottom: 10 },
  silver: { side: 10, top: 10, bottom: 10 },
  rosegold: { side: 10, top: 26, bottom: 10 },
  pearl: { side: 12, top: 12, bottom: 12 },
  crown: { side: 10, top: 46, bottom: 10 },
  wings: { side: 46, top: 12, bottom: 12 },
  lace: { side: 14, top: 14, bottom: 14 },
  neon: { side: 16, top: 16, bottom: 16 },
};
function metal(ctx, x, y, h, stops) {
  const g = ctx.createLinearGradient(x, y, x, y + h);
  stops.forEach((col, i) => g.addColorStop(i / (stops.length - 1), col));
  return g;
}
const GOLD = ['#fff3b0', '#f4c542', '#c98a10', '#f7d56a', '#a8700a'];
const SILVER = ['#ffffff', '#d9dde3', '#9aa3ae', '#e9edf2', '#7d8794'];
const ROSE = ['#ffe3da', '#f2b3a3', '#c9786b', '#f5c3b6', '#a85d52'];
function star(ctx, cx, cy, r, col) {
  ctx.save();
  ctx.fillStyle = col;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const rr = i % 2 ? r * 0.32 : r;
    ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
function heartPath(ctx, cx, cy, s) {
  ctx.beginPath();
  ctx.moveTo(cx, cy + s * 0.35);
  ctx.bezierCurveTo(cx - s, cy - s * 0.3, cx - s * 0.45, cy - s * 0.95, cx, cy - s * 0.45);
  ctx.bezierCurveTo(cx + s * 0.45, cy - s * 0.95, cx + s, cy - s * 0.3, cx, cy + s * 0.35);
  ctx.closePath();
}
/** 이름표(x,y,w,h) 둘레에 테두리·장식 */
function drawBadgeFrame(ctx, kind, x, y, w, h) {
  const r = 14;
  const ring = (stops, lw, inset = 0) => {
    ctx.lineWidth = lw;
    ctx.strokeStyle = metal(ctx, x, y - lw, h + lw * 2, stops);
    ctx.beginPath();
    ctx.roundRect(x - lw / 2 + inset, y - lw / 2 + inset, w + lw - inset * 2, h + lw - inset * 2, r + lw / 2 - inset);
    ctx.stroke();
  };
  ctx.save();
  if (kind === 'gold' || kind === 'silver' || kind === 'crown') {
    const s = kind === 'silver' ? SILVER : GOLD;
    ring(s, 9);
    ctx.lineWidth = 2;
    ctx.strokeStyle = kind === 'silver' ? 'rgba(90,100,115,.55)' : 'rgba(150,95,10,.55)';
    ctx.beginPath();
    ctx.roundRect(x + 6, y + 6, w - 12, h - 12, r - 5);
    ctx.stroke();
    // 네 귀퉁이 반짝
    const sc = kind === 'silver' ? '#ffffff' : '#fff8d6';
    for (const [cx, cy] of [[x + 4, y + 4], [x + w - 4, y + 4], [x + 4, y + h - 4], [x + w - 4, y + h - 4]]) star(ctx, cx, cy, 9, sc);
  }
  if (kind === 'crown') {
    // 가운데 위 왕관
    const cx = x + w / 2;
    const by = y - 2;
    const cw = 64;
    ctx.fillStyle = metal(ctx, cx, by - 42, 42, GOLD);
    ctx.strokeStyle = '#9a6406';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx - cw / 2, by);
    ctx.lineTo(cx - cw / 2 - 4, by - 30);
    ctx.lineTo(cx - cw / 4, by - 16);
    ctx.lineTo(cx, by - 40);
    ctx.lineTo(cx + cw / 4, by - 16);
    ctx.lineTo(cx + cw / 2 + 4, by - 30);
    ctx.lineTo(cx + cw / 2, by);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    for (const [dx, dy, col] of [[0, -40, '#ff5f9a'], [-cw / 2 - 4, -30, '#7fd1ff'], [cw / 2 + 4, -30, '#7fd1ff']]) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(cx + dx, by + dy, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#ff5f9a';
    ctx.beginPath();
    ctx.arc(cx, by - 12, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  if (kind === 'rosegold') {
    ring(ROSE, 9);
    // 위 가운데 다이아몬드
    const cx = x + w / 2;
    const cy = y - 6;
    const g = ctx.createLinearGradient(cx - 14, cy - 18, cx + 14, cy + 10);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.5, '#cdeeff');
    g.addColorStop(1, '#8fc9ff');
    ctx.fillStyle = g;
    ctx.strokeStyle = '#a85d52';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 15, cy - 10);
    ctx.lineTo(cx - 8, cy - 18);
    ctx.lineTo(cx + 8, cy - 18);
    ctx.lineTo(cx + 15, cy - 10);
    ctx.lineTo(cx, cy + 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    star(ctx, cx + 16, cy - 18, 6, '#ffffff');
  }
  if (kind === 'pearl') {
    ring(['#fbf6ee', '#e8dccb', '#fbf6ee'], 3);
    // 둘레를 따라 진주 알
    const pts = [];
    const step = 15;
    for (let px = x + r; px <= x + w - r; px += step) pts.push([px, y - 4], [px, y + h + 4]);
    for (let py = y + r; py <= y + h - r; py += step) pts.push([x - 4, py], [x + w + 4, py]);
    for (const [cx, cy] of [[x + 4, y + 4], [x + w - 4, y + 4], [x + 4, y + h - 4], [x + w - 4, y + h - 4]]) pts.push([cx - 3, cy - 3]);
    for (const [px, py] of pts) {
      const g = ctx.createRadialGradient(px - 2, py - 2, 1, px, py, 7);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.6, '#f3ece2');
      g.addColorStop(1, '#cbbfae');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, 6.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (kind === 'wings') {
    ring(GOLD, 6);
    // 양옆 천사 날개 (깃털 3겹)
    for (const side of [-1, 1]) {
      const ax = side < 0 ? x - 2 : x + w + 2;
      const ay = y + h / 2;
      for (let k = 0; k < 4; k++) {
        const len = 52 - k * 9;
        const yy = ay - 16 + k * 11;
        ctx.fillStyle = k % 2 ? '#f6f3ff' : '#ffffff';
        ctx.strokeStyle = '#c9c1e6';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(ax, yy);
        ctx.quadraticCurveTo(ax + side * len * 0.6, yy - 16, ax + side * len, yy - 6 + k * 2);
        ctx.quadraticCurveTo(ax + side * len * 0.55, yy + 6, ax, yy + 9);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
  }
  if (kind === 'lace') {
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ff8fb3';
    ctx.setLineDash([2, 6]);
    ctx.beginPath();
    ctx.roundRect(x - 6, y - 6, w + 12, h + 12, r + 6);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ff6f9f';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.stroke();
    const hearts = [[x + 2, y + 2], [x + w - 2, y + 2], [x + 2, y + h - 2], [x + w - 2, y + h - 2], [x + w / 2, y - 6]];
    for (const [cx, cy] of hearts) {
      heartPath(ctx, cx, cy, 11);
      ctx.fillStyle = '#ff5f9a';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  if (kind === 'neon') {
    for (const [col, blur, lw] of [['#ff4fd8', 18, 5], ['#53e3ff', 10, 3]]) {
      ctx.shadowColor = col;
      ctx.shadowBlur = blur;
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.roundRect(x - 4, y - 4, w + 8, h + 8, r + 4);
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
  }
  ctx.restore();
}

function bubbleSprite(text, color) {
  const t = String(text).slice(0, 40);
  // 한 줄 최대 14자, 최대 2줄
  const lines = [];
  for (let i = 0; i < t.length && lines.length < 2; i += 14) lines.push(t.slice(i, i + 14));
  if (t.length > 28) lines[1] = lines[1].slice(0, 13) + '…';
  const size = 40;
  const font = `700 ${size}px "Pretendard","Apple SD Gothic Neo","Noto Sans KR",sans-serif`;
  const meas = document.createElement('canvas').getContext('2d');
  meas.font = font;
  const w = Math.ceil(Math.max(...lines.map((l) => meas.measureText(l).width))) + 44;
  const lh = size * 1.3;
  const bh = Math.ceil(lh * lines.length + 26);
  // 크기 계산은 논리 크기(cw×ch)로, 실제 캔버스는 TEXT_RES 배
  const cw = Math.max(w, 90);
  const ch = bh + 22;
  const { c, ctx } = textCanvas(cw, ch);
  ctx.font = font;
  ctx.fillStyle = 'rgba(255,255,255,0.97)';
  ctx.strokeStyle = 'rgba(58,46,37,0.25)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(2, 2, cw - 4, bh - 2, 22);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath(); // 꼬리
  ctx.moveTo(cw / 2 - 14, bh - 2);
  ctx.lineTo(cw / 2, bh + 18);
  ctx.lineTo(cw / 2 + 14, bh - 2);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = color || '#3a2e25';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((l, i) => ctx.fillText(l, cw / 2, 13 + lh * i + lh / 2));
  const tex = textTexture(c);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, toneMapped: false }));
  const H = 0.26 * (ch / 60);
  sp.scale.set((H * cw) / ch, H, 1);
  sp.center.set(0.5, 0);
  sp.renderOrder = 11;
  return sp;
}

function labelSprite(text) {
  const tex = labelTexture(text, { size: 44, bg: 'rgba(255,252,246,0.95)', color: '#3a2e25', pad: 22 });
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, toneMapped: false }));
  const h = 0.34;
  sp.scale.set((h * tex.image.width) / tex.image.height, h, 1);
  sp.renderOrder = 10;
  return sp;
}

/** 가운데가 밝고 바깥으로 사라지는 원 (보물 빛) */
function radialTexture(inner, mid) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, inner);
  gr.addColorStop(0.35, mid);
  gr.addColorStop(1, 'rgba(255,214,120,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 작은 십자 반짝이 */
function starTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(255,255,240,1)');
  gr.addColorStop(0.25, 'rgba(255,240,180,0.6)');
  gr.addColorStop(1, 'rgba(255,240,180,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 32, 32);
  g.fillStyle = 'rgba(255,255,240,0.9)';
  g.fillRect(15, 2, 2, 28);
  g.fillRect(2, 15, 28, 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ───────── 상점 꾸미기: 머리색·윗옷 색 바꾸기 ─────────
// 생성 모델은 메시 1개 + 텍스처 1장이라 머리카락·옷이 따로 나뉘어 있지 않다. 그래서
//  1) 뼈 가중치로 영역을 나눈다: 머리 뼈 → 머리카락 후보(얼굴 앞쪽은 뺌), 몸통·어깨·팔·골반·허벅지 뼈 → 윗옷 후보
//  2) 텍스처를 작은 화면에 한 번 그려 색을 읽고, 영역 안에서 넓게 쓰인 색 중 시안 색(LOOKS)과 가까운 색을 '원래 색'으로 정한다
//  3) 셰이더에서 영역 안 + 원래 색과 가까운 픽셀만 새 색으로 바꾼다 (밝기 차이는 남겨 음영·결이 보이게)
// 모델(gltf)마다 한 번만 계산해 기억한다. 같은 모델을 쓰는 캐릭터는 영역 정보를 같이 쓰고 재질만 따로 갖는다.
const TINT_TEX = 256;

/** 흑백 그림은 한 색만 올린다: 화질은 같고 그래픽 메모리는 1/4 */
function grayTexture(img) {
  const { width, height } = img;
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.translate(0, height); // 데이터 텍스처는 위아래를 직접 뒤집어야 한다
  g.scale(1, -1);
  g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, width, height).data;
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) gray[i] = px[i * 4];
  c.width = c.height = 0;
  const tex = new THREE.DataTexture(gray, width, height, THREE.RedFormat);
  tex.unpackAlignment = 1;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function readTexturePixels(renderer, tex, size = TINT_TEX) {
  const rt = new THREE.WebGLRenderTarget(size, size);
  const mat = new THREE.ShaderMaterial({
    uniforms: { map: { value: tex } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    // 텍스처는 sRGB 로 읽혀 선형 값이 되므로 다시 sRGB 로 바꿔 저장 (8비트에서 어두운 색이 뭉개지지 않게)
    fragmentShader: 'uniform sampler2D map; varying vec2 vUv; void main() { vec3 c = texture2D(map, vUv).rgb; gl_FragColor = vec4(pow(max(c, vec3(0.0)), vec3(1.0 / 2.2)), 1.0); }',
    depthTest: false,
    depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  const sc = new THREE.Scene();
  sc.add(quad);
  const prev = renderer.getRenderTarget();
  const px = new Uint8Array(size * size * 4);
  try {
    renderer.setRenderTarget(rt);
    renderer.render(sc, new THREE.Camera());
    renderer.readRenderTargetPixels(rt, 0, 0, size, size, px);
  } finally {
    renderer.setRenderTarget(prev);
    rt.dispose();
    mat.dispose();
    quad.geometry.dispose();
  }
  return px;
}

const hexRgb = (hex) => {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** 후보 픽셀 색들에서 '원래 색' 찾기: 16단계로 묶어 넓게 쓰인 묶음 중 시안 색과 가장 가까운 것 → 그 근처 평균 */
function pickRefColor(cols, hint) {
  if (cols.length < 20) return null;
  const bins = new Map();
  for (const c of cols) {
    const k = ((c[0] * 15.99) | 0) * 256 + ((c[1] * 15.99) | 0) * 16 + ((c[2] * 15.99) | 0);
    bins.set(k, (bins.get(k) ?? 0) + 1);
  }
  const top = [...bins.entries()].sort((a, b) => b[1] - a[1]).filter(([, n], i) => i === 0 || n >= cols.length * 0.06).slice(0, 5);
  const center = (k) => [((k >> 8) + 0.5) / 16, (((k >> 4) & 15) + 0.5) / 16, ((k & 15) + 0.5) / 16];
  const h = hint ? hexRgb(hint) : null;
  let best = top[0][0];
  if (h) best = top.reduce((a, [k]) => (dist3(center(k), h) < dist3(center(a), h) ? k : a), best);
  // 묶음 경계에 걸친 색까지 포함해 평균
  let ref = center(best);
  for (let it = 0; it < 2; it++) {
    const near = cols.filter((c) => dist3(c, ref) < 0.12);
    if (!near.length) break;
    ref = [0, 1, 2].map((i) => near.reduce((s, c) => s + c[i], 0) / near.length);
  }
  // 원래 색 근처 픽셀이 퍼진 정도로 허용 폭을 정한다 (결·음영이 많은 머리는 넓게)
  const ds = cols.map((c) => dist3(c, ref)).filter((d) => d < 0.3).sort((a, b) => a - b);
  const tol = Math.min(0.26, Math.max(0.14, (ds[Math.floor(ds.length * 0.7)] ?? 0.1) * 1.6));
  return { ref, tol, share: ds.length / cols.length };
}

/**
 * 머리색을 바꾸지 않을 텍스처 부분(눈썹·눈·안경·입) 표시.
 * 얼굴 피부 위에 그려진 점·선은 머리카락과 색이 같아도 머리카락이 아니다. 텍스처는 삼각형마다 조각나 있어
 * 텍스처 위에서는 이웃을 알 수 없으므로, 얼굴을 앞에서 찍은 사진처럼 펼쳐서 본다:
 *  1) 머리 뼈 삼각형을 텍스처 좌표에 펼쳐 그려 텍스처 칸마다 3D 위치를 안다
 *  2) 앞에서 본 격자(가장 앞에 있는 면만)에 머리카락 색인지 아닌지 표시하고
 *  3) 격자에서 머리카락 색 덩어리를 나눠, 바깥 머리와 이어지지 않고 둘레가 피부인 작은 덩어리(눈썹·눈)를 뺀다
 * 결과: 1 = 바꿔도 됨, 0 = 그대로 (DataTexture, 셰이더에서 머리 영역에 곱한다)
 */
const MASK_TEX = 512;
const FACE_GRID = 120;
function buildFaceMask(renderer, mesh, A, dom, hb, hair, skin) {
  const N = MASK_TEX;
  let px;
  try {
    px = readTexturePixels(renderer, mesh.material.map, N);
  } catch {
    return null;
  }
  const hs = hb.getSize(new THREE.Vector3());
  // 1) 머리 삼각형을 텍스처 위에 펼쳐 칸마다 3D 위치 기록
  const has = new Uint8Array(N * N);
  const X = new Float32Array(N * N);
  const Y = new Float32Array(N * N);
  const Z = new Float32Array(N * N);
  const idx = mesh.geometry.index;
  const triCount = idx ? idx.count / 3 : A.position.count / 3;
  const vi = (k) => (idx ? idx.getX(k) : k);
  const P = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const U = [[0, 0], [0, 0], [0, 0]];
  for (let t = 0; t < triCount; t++) {
    const ids = [vi(t * 3), vi(t * 3 + 1), vi(t * 3 + 2)];
    if (dom[ids[0]] !== 1 && dom[ids[1]] !== 1 && dom[ids[2]] !== 1) continue;
    for (let k = 0; k < 3; k++) {
      P[k].fromBufferAttribute(A.position, ids[k]);
      const u = A.uv.getX(ids[k]);
      const w = A.uv.getY(ids[k]);
      U[k][0] = (u - Math.floor(u)) * N;
      U[k][1] = (w - Math.floor(w)) * N;
    }
    if (Math.max(U[0][0], U[1][0], U[2][0]) - Math.min(U[0][0], U[1][0], U[2][0]) > N / 2) continue;
    if (Math.max(U[0][1], U[1][1], U[2][1]) - Math.min(U[0][1], U[1][1], U[2][1]) > N / 2) continue;
    const x0 = Math.max(0, Math.floor(Math.min(U[0][0], U[1][0], U[2][0])) - 1);
    const x1 = Math.min(N - 1, Math.ceil(Math.max(U[0][0], U[1][0], U[2][0])) + 1);
    const y0 = Math.max(0, Math.floor(Math.min(U[0][1], U[1][1], U[2][1])) - 1);
    const y1 = Math.min(N - 1, Math.ceil(Math.max(U[0][1], U[1][1], U[2][1])) + 1);
    const [ax, ay] = U[0];
    const [bx, by] = U[1];
    const [cx, cy] = U[2];
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-9) continue;
    const e = -0.75 / Math.sqrt(Math.abs(den)); // 경계 칸(반 칸 정도)도 포함
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const qx = x + 0.5;
        const qy = y + 0.5;
        const l0 = ((by - cy) * (qx - cx) + (cx - bx) * (qy - cy)) / den;
        const l1 = ((cy - ay) * (qx - cx) + (ax - cx) * (qy - cy)) / den;
        const l2 = 1 - l0 - l1;
        if (l0 < e || l1 < e || l2 < e) continue;
        const o = y * N + x;
        has[o] = 1;
        X[o] = l0 * P[0].x + l1 * P[1].x + l2 * P[2].x;
        Y[o] = l0 * P[0].y + l1 * P[1].y + l2 * P[2].y;
        Z[o] = l0 * P[0].z + l1 * P[1].z + l2 * P[2].z;
      }
    }
  }
  // 머리카락 색으로 보이는 칸 (셰이더와 같은 판정)
  const ref = hair.ref;
  const tol = hair.tol;
  const lum = (c) => c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114;
  const lr = Math.max(lum(ref), 0.03);
  const hairLike = new Uint8Array(N * N);
  const col = [0, 0, 0];
  const shade = [0, 0, 0];
  for (let o = 0; o < N * N; o++) {
    if (!has[o]) continue;
    col[0] = px[o * 4] / 255;
    col[1] = px[o * 4 + 1] / 255;
    col[2] = px[o * 4 + 2] / 255;
    let d = dist3(col, ref);
    const lc = lum(col);
    if (lc < lr) {
      const lcc = Math.max(lc, 0.03);
      const hueGap = Math.hypot(col[0] / lcc - ref[0] / lr, col[1] / lcc - ref[1] / lr, col[2] / lcc - ref[2] / lr);
      if (hueGap < 0.35) {
        for (let i = 0; i < 3; i++) shade[i] = ref[i] * (lc / lr);
        d = Math.min(d, dist3(col, shade) * 1.25);
      }
    }
    if (d < tol * 1.35 && dist3(col, skin) - d > 0.015) hairLike[o] = 1;
  }
  // 2) 앞에서 본 격자: 칸마다 가장 앞(z 가 큰) 면만 본다
  const G = FACE_GRID;
  const cellOf = new Int32Array(N * N).fill(-1);
  const maxZ = new Float32Array(G * G).fill(-Infinity);
  for (let o = 0; o < N * N; o++) {
    if (!has[o]) continue;
    const gx = Math.min(G - 1, Math.max(0, Math.floor(((X[o] - hb.min.x) / Math.max(hs.x, 1e-4)) * G)));
    const gy = Math.min(G - 1, Math.max(0, Math.floor(((Y[o] - hb.min.y) / Math.max(hs.y, 1e-4)) * G)));
    const c = gy * G + gx;
    cellOf[o] = c;
    if (Z[o] > maxZ[c]) maxZ[c] = Z[o];
  }
  const eps = hs.z * 0.03;
  const hairVote = new Float32Array(G * G);
  const allVote = new Float32Array(G * G);
  for (let o = 0; o < N * N; o++) {
    const c = cellOf[o];
    if (c < 0 || Z[o] < maxZ[c] - eps) continue;
    allVote[c]++;
    if (hairLike[o]) hairVote[c]++;
  }
  // 0 비어 있음, 1 다른 색(피부·흰자), 2 머리카락 색
  const cls = new Uint8Array(G * G);
  for (let c = 0; c < G * G; c++) if (allVote[c]) cls[c] = hairVote[c] * 2 > allVote[c] ? 2 : 1;
  // 빈 칸 메우기: 이웃 다수결로 (텍스처 칸이 성기게 떨어진 곳)
  for (let pass = 0; pass < 2; pass++) {
    const prev = cls.slice();
    for (let gy = 1; gy < G - 1; gy++) {
      for (let gx = 1; gx < G - 1; gx++) {
        const c = gy * G + gx;
        if (prev[c]) continue;
        let h = 0;
        let s = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const v = prev[c + dy * G + dx];
          if (v === 2) h++;
          else if (v === 1) s++;
        }
        if (h + s >= 3) cls[c] = h > s ? 2 : 1;
      }
    }
  }
  // 3) 머리카락 색 덩어리 나누기. 격자 가장자리(머리 바깥 윤곽)에 닿거나 큰 덩어리는 진짜 머리카락
  const drop = new Uint8Array(G * G);
  const seen = new Uint8Array(G * G);
  const stack = new Int32Array(G * G);
  let faceCells = 0;
  for (let c = 0; c < G * G; c++) if (cls[c]) faceCells++;
  let dropped = 0;
  const comps = [];
  for (let s0 = 0; s0 < G * G; s0++) {
    if (cls[s0] !== 2 || seen[s0]) continue;
    let sp = 0;
    stack[sp++] = s0;
    seen[s0] = 1;
    const cells = [];
    let skinB = 0;
    let border = 0;
    let rySum = 0;
    let rxSum = 0;
    while (sp) {
      const c = stack[--sp];
      cells.push(c);
      const gx = c % G;
      const gy = (c / G) | 0;
      rySum += (gy + 0.5) / G;
      rxSum += Math.abs((gx + 0.5) / G - 0.5) * 2;
      for (let k = 0; k < 4; k++) {
        const nx = gx + (k === 0 ? 1 : k === 1 ? -1 : 0);
        const ny = gy + (k === 2 ? 1 : k === 3 ? -1 : 0);
        if (nx < 0 || ny < 0 || nx >= G || ny >= G) {
          border++;
          continue;
        }
        const q = ny * G + nx;
        if (cls[q] === 2) {
          if (!seen[q]) {
            seen[q] = 1;
            stack[sp++] = q;
          }
          continue;
        }
        border++;
        if (cls[q] === 1) skinB++;
      }
    }
    const n = cells.length;
    const cc = { n, ry: rySum / n, rx: rxSum / n, skin: skinB / Math.max(1, border) };
    // 얼굴 피부 위에 그려진 작은 덩어리: 둘레 대부분이 피부, 얼굴 가운데 쪽, 눈썹~입 높이
    cc.drop = n < faceCells * 0.04 && cc.skin > 0.7 && cc.ry > 0.12 && cc.ry < 0.75 && cc.rx < 0.75;
    comps.push(cc);
    if (cc.drop) {
      for (const c of cells) drop[c] = 1;
      dropped += n;
    }
  }
  // 빠진 덩어리 둘레 한 칸까지 (눈썹 가장자리 번짐)
  const dropG = drop.slice();
  for (let c = 0; c < G * G; c++) {
    if (!drop[c]) continue;
    const gx = c % G;
    const gy = (c / G) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = gx + dx;
      const ny = gy + dy;
      if (nx >= 0 && ny >= 0 && nx < G && ny < G) dropG[ny * G + nx] = 1;
    }
  }
  const mask = new Uint8Array(N * N).fill(255);
  for (let o = 0; o < N * N; o++) {
    const c = cellOf[o];
    if (c >= 0 && dropG[c] && Z[o] >= maxZ[c] - eps * 2) mask[o] = 0;
  }
  const tex = new THREE.DataTexture(mask, N, N, THREE.RedFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  tex.userData.comps = comps;
  tex.userData.dropped = dropped / Math.max(1, faceCells);
  return tex;
}

function buildTintInfo(gltf, renderer, look) {
  if (gltf.userData.tint !== undefined) return gltf.userData.tint;
  gltf.userData.tint = null;
  let mesh = null;
  gltf.scene.traverse((o) => o.isSkinnedMesh && !mesh && (mesh = o));
  const g = mesh?.geometry;
  const A = g?.attributes;
  if (!mesh?.material?.map || !A?.uv || !A.skinIndex || !A.skinWeight || !A.normal) return null;
  let px;
  try {
    px = readTexturePixels(renderer, mesh.material.map);
  } catch (e) {
    console.warn('tint: texture read failed', e);
    return null;
  }
  const names = mesh.skeleton.bones.map((b) => b.name);
  // 윗옷 아랫단은 골반·허벅지 뼈에 붙어 있어서 함께 넣는다 (바지·치마는 색이 달라 원래 색 비교에서 빠진다)
  const grp = names.map((n) => {
    if (/^(head|head_end|headfront)$/i.test(n)) return 'head';
    if (/spine|shoulder|^(left|right)arm$|forearm|hips/i.test(n)) return 'top';
    if (/upleg/i.test(n)) return 'leg';
    if (/^(left|right)leg$/i.test(n)) return 'shin';
    return null;
  });
  const n = A.position.count;
  const dom = new Int8Array(n); // 0 없음, 1 머리, 2 윗옷, 3 허벅지, 4 정강이
  const v = new THREE.Vector3();
  const hb = new THREE.Box3();
  for (let i = 0; i < n; i++) {
    let bi = 0;
    let bw = -1;
    for (let k = 0; k < 4; k++) {
      const w = A.skinWeight.getComponent(i, k);
      if (w > bw) {
        bw = w;
        bi = A.skinIndex.getComponent(i, k);
      }
    }
    const gname = grp[bi];
    dom[i] = gname === 'head' ? 1 : gname === 'top' ? 2 : gname === 'leg' ? 3 : gname === 'shin' ? 4 : 0;
    if (dom[i] === 1) hb.expandByPoint(v.fromBufferAttribute(A.position, i));
  }
  // 얼굴 앞쪽(눈·눈썹·입)은 머리카락 후보에서 뺀다: 머리 상자의 앞쪽 가운데, 이마 아래
  const hs = hb.getSize(new THREE.Vector3());
  const hc = hb.getCenter(new THREE.Vector3());
  const nv = new THREE.Vector3();
  const sample = (i) => {
    const u = A.uv.getX(i);
    const w = A.uv.getY(i);
    const x = Math.min(TINT_TEX - 1, Math.max(0, Math.floor((u - Math.floor(u)) * TINT_TEX)));
    const y = Math.min(TINT_TEX - 1, Math.max(0, Math.floor((w - Math.floor(w)) * TINT_TEX)));
    const o = (y * TINT_TEX + x) * 4;
    return [px[o] / 255, px[o + 1] / 255, px[o + 2] / 255];
  };
  // 허벅지 뼈: 원피스가 아니면 윗옷 아랫단이 닿는 위쪽만 (아래는 맨다리·치마)
  const legBox = new THREE.Box3();
  for (let i = 0; i < n; i++) if (dom[i] === 3) legBox.expandByPoint(v.fromBufferAttribute(A.position, i));
  const legCut = look?.bottom === 'dress' ? -Infinity : legBox.min.y + (legBox.max.y - legBox.min.y) * 0.6;
  // x: 머리, y: 윗옷, z: 바지(허벅지 아래쪽 + 정강이, 원피스는 없음)
  const region = new Float32Array(n * 3);
  const hairCols = [];
  const botCols = [];
  const topCols = [];
  const skinCols = [];
  const topIdx = [];
  for (let i = 0; i < n; i++) {
    if (dom[i] === 1) {
      v.fromBufferAttribute(A.position, i);
      nv.fromBufferAttribute(A.normal, i);
      const ry = (v.y - hb.min.y) / Math.max(hs.y, 1e-4);
      // 앞머리는 이마 위라 남기고, 눈썹 아래 얼굴만 뺀다
      const face = nv.z > 0.2 && v.z > hc.z + hs.z * 0.1 && ry < 0.5 && Math.abs(v.x - hc.x) < hs.x * 0.2; // 눈·안경만 빼고, 얼굴 양옆으로 내려온 머리는 머리로
      if (face) {
        skinCols.push(sample(i));
        continue;
      }
      region[i * 3] = 1;
      hairCols.push(sample(i));
      // 목 둘레(후드·옷깃)는 머리 뼈에 붙어 있어도 윗옷 후보
      if (ry < 0.2) region[i * 3 + 1] = 1;
    } else if (dom[i] === 2 || (dom[i] === 3 && v.fromBufferAttribute(A.position, i).y > legCut)) {
      topIdx.push(i);
      // 골반·허벅지 위쪽은 윗옷 아랫단과 바지 윗부분이 섞여 있다: 바지 후보로도 넣고, 색으로 어느 옷인지 가린다
      // (0.5 = 몸통 쪽이라 '더 어두운 같은 계열' 판정은 하지 않음: 짙은 윗옷이 바지로 잘못 잡히지 않게)
      if (look?.bottom !== 'dress') region[i * 3 + 2] = 0.5;
    } else if (look?.bottom !== 'dress' && (dom[i] === 3 || dom[i] === 4)) {
      region[i * 3 + 2] = 1;
      botCols.push(sample(i));
    }
  }
  const hair = pickRefColor(hairCols, look?.hairC);
  // 어깨·등으로 내려온 긴 머리는 몸통 뼈에 붙어 있다: 머리색에 훨씬 가까운 점은 머리카락으로
  // (짧은 머리 캐릭터는 하지 않는다: 어두운 재킷 그늘이 검은 머리로 잘못 잡힘)
  const topHint = look?.topC ? hexRgb(look.topC) : null;
  const longHair = ['long', 'ponytail', 'bob', 'short', 'curly'].includes(look?.hair);
  for (const i of topIdx) {
    const col = sample(i);
    const dh = hair ? dist3(col, hair.ref) : 9;
    if (longHair && hair && topHint && dh < hair.tol && dh < dist3(col, topHint) * 0.6) {
      region[i * 3] = 1;
      continue;
    }
    region[i * 3 + 1] = 1;
    topCols.push(col);
  }
  const top = pickRefColor(topCols, look?.topC);
  const bottom = look?.bottom === 'dress' ? null : pickRefColor(botCols, look?.botC);
  const skin = pickRefColor(skinCols, SKIN);
  g.setAttribute('tintRegion', new THREE.BufferAttribute(region, 3));
  const info = { hair, top, bottom, skin: skin?.ref ?? hexRgb(SKIN) };
  // 눈썹·눈 가리개는 머리색을 처음 바꿀 때 만든다 (계산이 조금 무거움)
  info.makeFaceMask = () => (info.faceMask ??= hair ? buildFaceMask(renderer, mesh, A, dom, hb, hair, info.skin) : null);
  console.info('tint info', look?.hair, JSON.stringify({ hair: hair && { ref: hair.ref.map((x) => +x.toFixed(3)), tol: +hair.tol.toFixed(3) }, top: top && { ref: top.ref.map((x) => +x.toFixed(3)), tol: +top.tol.toFixed(3) } }));
  gltf.userData.tint = info;
  return info;
}

const TINT_GLSL = /* glsl */ `
uniform vec3 tHairRef; uniform vec3 tHairTo; uniform float tHairOn; uniform float tHairTol;
uniform vec3 tTopRef; uniform vec3 tTopTo; uniform float tTopOn; uniform float tTopTol;
uniform vec3 tBotRef; uniform vec3 tBotTo; uniform float tBotOn; uniform float tBotTol;
uniform vec3 tSkin;
uniform sampler2D tFaceMask;
varying vec3 vTintRegion;
// shade: 1 이면 원래 색보다 어두운 같은 계열(머리 결 사이 그늘진 줄)도 같은 부분으로 본다
vec4 nsnsTint(vec3 c, float region, vec3 refS, vec3 toS, float tol, float shade) {
  vec3 cs = pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  float d = distance(cs, refS);
  if (shade > 0.5) {
    float lr0 = dot(refS, vec3(0.299, 0.587, 0.114));
    float lc0 = dot(cs, vec3(0.299, 0.587, 0.114));
    // 색 계열(밝기를 뺀 색 방향)이 같을 때만: 회색 바지의 어두운 주름은 잡고, 남색 재킷 자락은 잡지 않게
    float hueGap = distance(cs / max(lc0, 0.03), refS / max(lr0, 0.03));
    if (lc0 < lr0 && hueGap < 0.35) d = min(d, distance(cs, refS * (lc0 / max(lr0, 0.03))) * 1.25);
  }
  float m = region * (1.0 - smoothstep(tol, tol * 1.7, d));
  m *= smoothstep(-0.01, 0.04, distance(cs, tSkin) - d); // 피부색에 더 가까운 픽셀(팔·다리·목)은 그대로
  float lc = dot(cs, vec3(0.299, 0.587, 0.114));
  float lr = dot(refS, vec3(0.299, 0.587, 0.114));
  vec3 ns = clamp(toS + (lc - lr) * 0.85, 0.0, 1.0);
  return vec4(pow(ns, vec3(2.2)), m);
}
`;

let whiteMask = null;
const WHITE_MASK = () => {
  if (!whiteMask) {
    whiteMask = new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType);
    whiteMask.needsUpdate = true;
  }
  return whiteMask;
};

/** 캐릭터 c 의 모델에 머리색(hairHex)·윗옷 색(topHex)·바지 색(botHex)을 입힌다. null 이면 원래 색 */
export function tintModel(c, gltf, renderer, look, hairHex, topHex, botHex = null) {
  const info = buildTintInfo(gltf, renderer, look);
  if (!info || !c.modelRoot) return;
  let mesh = null;
  c.modelRoot.traverse((o) => o.isSkinnedMesh && !mesh && (mesh = o));
  if (!mesh) return;
  if (!c.tint) {
    const V = (a) => new THREE.Vector3(...(a ?? [0, 0, 0]));
    const u = {
      tHairRef: { value: V(info.hair?.ref) }, tHairTo: { value: V() }, tHairOn: { value: 0 }, tHairTol: { value: info.hair?.tol ?? 0.15 },
      tTopRef: { value: V(info.top?.ref) }, tTopTo: { value: V() }, tTopOn: { value: 0 }, tTopTol: { value: info.top?.tol ?? 0.15 },
      tBotRef: { value: V(info.bottom?.ref) }, tBotTo: { value: V() }, tBotOn: { value: 0 }, tBotTol: { value: info.bottom?.tol ?? 0.15 },
      tSkin: { value: V(info.skin) },
      tFaceMask: { value: WHITE_MASK() },
    };
    const m = mesh.material.clone();
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = 'attribute vec3 tintRegion;\nvarying vec3 vTintRegion;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vTintRegion = tintRegion;');
      sh.fragmentShader = TINT_GLSL + sh.fragmentShader.replace(
        '#include <map_fragment>',
        // 두 색 모두 원래 텍스처 색으로 판단한다 (바꾼 머리색이 옷의 원래 색과 비슷해 한 번 더 바뀌지 않게)
        `#include <map_fragment>
  vec3 tint0 = diffuseColor.rgb;
  if (tHairOn > 0.5) { vec4 h = nsnsTint(tint0, vTintRegion.x * texture2D(tFaceMask, vMapUv).r, tHairRef, tHairTo, tHairTol, 1.0); diffuseColor.rgb = mix(diffuseColor.rgb, h.rgb, h.a); }
  if (tTopOn > 0.5) { vec4 o = nsnsTint(tint0, vTintRegion.y, tTopRef, tTopTo, tTopTol, 0.0); diffuseColor.rgb = mix(diffuseColor.rgb, o.rgb, o.a); }
  if (tBotOn > 0.5) { vec4 b = nsnsTint(tint0, step(0.25, vTintRegion.z), tBotRef, tBotTo, tBotTol, step(0.75, vTintRegion.z)); diffuseColor.rgb = mix(diffuseColor.rgb, b.rgb, b.a); }`,
      );
    };
    m.customProgramCacheKey = () => 'nsns-tint';
    mesh.material = m;
    c.tint = u;
  }
  const set = (on, to, hex, ok) => {
    on.value = hex && ok ? 1 : 0;
    if (hex) to.value.set(...hexRgb(hex));
  };
  if (hairHex && info.hair) c.tint.tFaceMask.value = info.makeFaceMask() ?? WHITE_MASK();
  set(c.tint.tHairOn, c.tint.tHairTo, hairHex, !!info.hair);
  set(c.tint.tTopOn, c.tint.tTopTo, topHex, !!info.top);
  set(c.tint.tBotOn, c.tint.tBotTo, botHex, !!info.bottom);
}

/** 캐릭터 모델 하나만 받아 해석 (상점 미리보기용). 받아 둔 파일이 기기에 있으면 그것을 쓴다 */
async function loadOneModel(cid, loader) {
  const manifest = await fetch('/models/manifest.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : {}));
  const entry = manifest[cid];
  if (!entry) throw new Error(`모델 없음 ${cid}`);
  const spec = typeof entry === 'string' ? { url: entry } : entry;
  const data = await modelFile(modelUrl(spec, gfxOptions().light), await openModelCache());
  const gltf = await loader.parseAsync(data, '');
  gltf.spec = spec;
  if (spec.mipmaps === false) disableMipmaps(gltf);
  return gltf;
}

// ───────── 상점 미리보기: 캐릭터 한 명을 띄워 명찰·머리색·옷 색·춤을 바로 보여준다 ─────────
export class CharacterPreview {
  constructor(canvas, { styles }) {
    this.canvas = canvas;
    this.styles = styles;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight('#fff6e8', '#b59f86', 1.7));
    const sun = new THREE.DirectionalLight('#fff3dd', 2.2);
    sun.position.set(2.5, 5, 4);
    this.scene.add(sun);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(1.25, 40), new THREE.MeshBasicMaterial({ color: '#f1dcc4', transparent: true, opacity: 0.8 }));
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
    this.camera.position.set(0, 1.55, 6.4);
    this.camera.lookAt(0, 1.2, 0);
    this.models = {};
    this.clock = new THREE.Clock();
    this.turn = 0;
    this.look = { alias: '나', gender: 'male', style: {} };
    // 끌어서 돌려 보기
    let drag = null;
    canvas.addEventListener('pointerdown', (e) => (drag = { x: e.clientX, t: this.turn }));
    this.onUp = () => (drag = null);
    addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointermove', (e) => drag && (this.turn = drag.t + (e.clientX - drag.x) * 0.012));
    this.renderer.setAnimationLoop(() => this.frame());
  }

  resize() {
    const w = this.canvas.clientWidth || 300;
    const h = this.canvas.clientHeight || 300;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** 캐릭터 바꾸기 (게임에서는 캐릭터가 판마다 정해진다) */
  async show(cid) {
    this.cid = cid;
    this.onState?.('loading');
    try {
      this.models[cid] ??= await loadOneModel(cid, this.gltfLoader());
    } catch (e) {
      console.warn('preview model failed', cid, e);
      if (this.cid === cid) this.onState?.('failed');
      return;
    }
    if (this.cid !== cid || this.disposed) return;
    if (this.c) this.scene.remove(this.c.group);
    const c = { characterId: cid, group: new THREE.Group(), body: new THREE.Group(), alias: this.look.alias, gender: this.look.gender, nameStyle: this.look.style.name, style: this.look.style, phase: 0 };
    this.scene.add(c.group);
    this.c = c;
    this.attachModel(c);
    this.onState?.('ready');
  }

  /** 미리볼 꾸미기 (명찰·머리색·옷 색) */
  setLook({ alias, gender, style }) {
    this.look = { alias: alias ?? this.look.alias, gender: gender ?? this.look.gender, style: { ...style } };
    const c = this.c;
    if (!c) return;
    c.style = this.look.style;
    this.applyLook(c);
    if (c.nameStyle !== this.look.style.name || c.frameStyle !== this.look.style.frame || c.alias !== this.look.alias) {
      c.nameStyle = this.look.style.name;
      c.frameStyle = this.look.style.frame;
      c.alias = this.look.alias;
      const mb = c.mBadges;
      if (mb) {
        const old = mb.nb;
        const nb = makeBadges(c.alias, c.gender, c.nameStyle, c.frameStyle);
        nb.front.position.copy(old.front.position);
        nb.back.position.copy(old.back.position);
        c.model.remove(old.front, old.back);
        old.front.material.map?.dispose();
        old.front.material.dispose();
        c.model.add(nb.front, nb.back);
        mb.nb = nb;
      }
    }
  }

  dance(kind) {
    const c = this.c;
    if (!c || !DANCES[kind]) return;
    this.turn = 0;
    if (DANCES[kind].clip) return this.startClipDance(c, kind);
    this.stopClipDance(c);
    c.dance = { kind, t: 0, dur: DANCES[kind].dur };
  }

  frame() {
    const dt = Math.min(0.05, this.clock.getDelta());
    const t = this.clock.elapsedTime;
    const c = this.c;
    if (c?.model) {
      c.group.rotation.y += (this.turn - c.group.rotation.y) * Math.min(1, dt * 10);
      const q = new THREE.Quaternion();
      const X = new THREE.Vector3(1, 0, 0);
      const dn = c.dance && !c.dance.clip ? dancePose(c.dance.kind, c.dance.t, null) : null;
      if (c.dance) {
        c.dance.t += dt;
        if (c.dance.t >= c.dance.dur) {
          if (c.dance.clip) this.stopClipDance(c);
          c.dance = null;
        }
      }
      c.boneLegs?.forEach(({ b, rest }, i) => b.quaternion.copy(rest).multiply(q.setFromAxisAngle(X, dn?.legs[i] ?? 0)));
      c.boneKnees?.forEach(({ b, rest }, i) => b.quaternion.copy(rest).multiply(q.setFromAxisAngle(X, dn?.knees[i] ?? 0)));
      c.boneArms?.forEach(({ b, rest }, i) => {
        b.quaternion.copy(rest);
        if (!dn) return;
        b.quaternion.multiply(q.setFromAxisAngle(X, dn.armX[i]));
        b.quaternion.multiply(q.setFromAxisAngle(Z_AXIS, (i === 0 ? 1 : -1) * -CLAP.side * dn.armOut[i]));
      });
      c.model.rotation.z = dn ? dn.sway : 0;
      c.model.rotation.y = dn ? dn.spin : 0;
      c.model.position.y = dn ? dn.bounce : Math.sin(t * 2) * 0.012;
      if (c.mBadges) c.mBadges.nb.front.visible = c.mBadges.nb.back.visible = !hideBadgeWhileDancing(c);
      this.updateHearts(c, dt, t);
      c.mixer?.update(dt);
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.disposed = true;
    removeEventListener('pointerup', this.onUp);
    this.renderer.setAnimationLoop(null);
    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
    this.ktx2?.dispose();
  }
}
// 게임 화면과 같은 방법으로 모델을 붙이고 꾸미기·춤을 보여준다
for (const k of ['gltfLoader', 'attachModel', 'applyLook', 'loadDanceClip', 'startClipDance', 'stopClipDance', 'heartSprite', 'showHearts', 'updateHearts']) {
  CharacterPreview.prototype[k] = GameScene.prototype[k];
}
