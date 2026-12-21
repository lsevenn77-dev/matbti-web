// 공원 대기실 화면: 대기 중인 사람들이 넓은 공원에서 걷고 점프하고 채팅한다 (배그 대기 섬처럼).
// 많은 인원을 위해 가볍게 그린다: 도형 캐릭터, 그림자 없음, 나무는 InstancedMesh, 해상도 상한 1.5.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { Winter, isWinter } from './winter.js?v=3';
import { gfxOptions, modelUrl, dropAfterUpload, eachLimit, freeScene } from './phone.js?v=2';
import { makeAdBoard } from './adboard.js?v=3';

const MALE_IDS = ['c01', 'c02', 'c03', 'c04', 'c05', 'c06'];
const FEMALE_IDS = ['c07', 'c08', 'c09', 'c10', 'c11', 'c12'];
const MAX_MODEL_AVATARS = 50; // 이보다 많으면 나머지는 도형 캐릭터 (성능)
const CHAR_H = 2.0;

const B = 48; // 공원 범위 (서버 PARK 와 같게)
const SPEED = 6;
const DASH = 1.9; // 대쉬 속도 배수
const AIR_DASH = 1.45; // 대쉬하다 뛴 점프는 공중에서 더 멀리
const COLORS = { male: ['#5b8def', '#3fb6a8', '#7a83ff', '#4aa3df', '#5cc48a'], female: ['#ff7aa2', '#ff9a6b', '#c77dff', '#ff6f91', '#f7b84b'] };
const hash = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

function labelSprite(text, { bg = 'rgba(255,255,255,.92)', fg = '#333', size = 30, maxW = 360, line = null } = {}) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  g.font = `bold ${size}px sans-serif`;
  const w = Math.min(maxW, Math.ceil(g.measureText(text).width) + 28);
  c.width = w;
  c.height = size + 18;
  g.font = `bold ${size}px sans-serif`;
  g.fillStyle = bg;
  const r = c.height / 2;
  g.beginPath();
  g.roundRect(0, 0, w, c.height, r);
  g.fill();
  if (line) {
    g.strokeStyle = line;
    g.lineWidth = 5;
    g.beginPath();
    g.roundRect(2, 2, w - 4, c.height - 4, r - 2);
    g.stroke();
  }
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, w / 2, c.height / 2 + 1, w - 20);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sp.scale.set((w / c.height) * 0.42, 0.42, 1);
  sp.renderOrder = 10;
  return sp;
}

export class ParkScene {
  /** @param {{ prefetchModels?: () => Promise<object> }} opts 본 게임과 같은 캐릭터 모델 보관함을 쓴다 */
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.opts = opts;
    this.active = false;
    this.gfx = gfxOptions();
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.gfx.antialias });
    this.renderer.setPixelRatio(Math.min(this.gfx.dpr, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    {
      // 하늘 그라데이션
      const c = document.createElement('canvas');
      c.width = 2;
      c.height = 256;
      const g = c.getContext('2d');
      const gr = g.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, '#6ec3f2');
      gr.addColorStop(0.6, '#c9ecff');
      gr.addColorStop(1, '#fff1dc');
      g.fillStyle = gr;
      g.fillRect(0, 0, 2, 256);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = t;
    }
    this.scene.fog = new THREE.Fog('#d7f0ff', 50, 120);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 250);
    this.loader = new GLTFLoader();
    this.loader.setMeshoptDecoder(MeshoptDecoder);
    try {
      this.loader.setKTX2Loader(this.ktx2 = new KTX2Loader().setTranscoderPath('/vendor/three-addons/libs/basis/').detectSupport(this.renderer));
    } catch {}
    this.charModels = {}; // cid → { scene, k, ox, oy, oz, headScale }
    this.props = {}; // id → gltf
    this.clock = new THREE.Clock();
    this.roommates = new Set(); // 나와 같은 방에 갈 수 있는 사람 id
    this.people = new Map(); // id → { g, avatar, label, bubble, tx, tz, face, jy, vy, jumps, spin }
    this.meId = null;
    this.me = { x: 0, z: 10, face: Math.PI };
    this.input = { x: 0, z: 0 };
    this.geo = {
      body: new THREE.CylinderGeometry(0.32, 0.38, 0.9, 10),
      head: new THREE.SphereGeometry(0.33, 12, 10),
      shadow: new THREE.CircleGeometry(0.45, 14),
    };
    this.mats = new Map();
    this.skin = new THREE.MeshLambertMaterial({ color: '#ffe0c7' });
    this.shadowMat = new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.18, depthWrite: false });
    this.build();
    if (isWinter()) {
      this.winter = new Winter(this.scene);
      this.winter.setMood({ hemi: this.hemi, sun: this.sun });
      this.fpState = {};
      this.breathAt = new Map();
    }
    this.loadAssets();
    this.onResize = () => this.resize();
    addEventListener('resize', this.onResize);
  }

  build() {
    const s = this.scene;
    this.hemi = new THREE.HemisphereLight('#ffffff', '#86b56b', 1.35);
    s.add(this.hemi);
    const sun = (this.sun = new THREE.DirectionalLight('#fff0d6', 1.5));
    sun.position.set(20, 40, 15);
    s.add(sun);
    const lam = (c) => new THREE.MeshLambertMaterial({ color: c });
    // 잔디
    {
      // 잔디: 칸마다 살짝 다른 초록 (단조로움 줄이기)
      const geo = new THREE.PlaneGeometry(B * 2 + 60, B * 2 + 60, 48, 48);
      const cols = [];
      const base = new THREE.Color('#8fd16f');
      const tmp = new THREE.Color();
      for (let i = 0; i < geo.attributes.position.count; i++) {
        tmp.copy(base).offsetHSL((Math.random() - 0.5) * 0.03, (Math.random() - 0.5) * 0.08, (Math.random() - 0.5) * 0.06);
        cols.push(tmp.r, tmp.g, tmp.b);
      }
      geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      const ground = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
      ground.rotation.x = -Math.PI / 2;
      s.add(ground);
    }
    // 산책로 (십자 + 원형)
    const winter = isWinter();
    const path = lam(winter ? '#c6d2df' : '#ead9b0'); // 겨울: 밟아 다져진 눈길
    path.userData.noSnow = true;
    for (const [w, h, x, z] of [[4, B * 2, 0, 0], [B * 2, 4, 0, 0]]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), path);
      p.rotation.x = -Math.PI / 2;
      p.position.set(x, 0.01, z);
      s.add(p);
    }
    const ring = new THREE.Mesh(new THREE.RingGeometry(14, 17.5, 48), path);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.012;
    s.add(ring);
    // 가운데 분수
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(4, 4.3, 0.6, 24), lam('#d9d4cc'));
    basin.position.y = 0.3;
    const water = new THREE.Mesh(new THREE.CircleGeometry(3.6, 24), lam(winter ? '#a9d8f0' : '#6cc3f0'));
    water.material.userData.noSnow = true;
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.62;
    const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.5, 1.8, 10), lam('#d9d4cc'));
    spout.position.y = 1.2;
    s.add(basin, water, spout);
    // 발판(올라설 수 있음, 높이 h) / 장애물(못 지나감)
    this.platforms = [{ x: 0, z: 0, r: 4.3, h: 0.62 }]; // 분수 테두리
    this.obstacles = [];
    // 연못
    const pond = new THREE.Mesh(new THREE.CircleGeometry(7, 28), lam(winter ? '#b9e2f5' : '#5cb8e6')); // 겨울: 언 연못
    pond.material.userData.noSnow = true;
    pond.rotation.x = -Math.PI / 2;
    pond.position.set(-28, 0.015, -26);
    s.add(pond);
    this.obstacles.push({ x: -28, z: -26, r: 7.2 });
    // 벤치
    const wood = lam('#b5793f');
    this.benchSpots = [[6, 20, 0], [-6, 20, 0], [20, 6, Math.PI / 2], [20, -6, Math.PI / 2], [-20, 6, Math.PI / 2], [-20, -6, Math.PI / 2], [6, -20, 0], [-6, -20, 0]];
    for (const [x, z, rot] of this.benchSpots) this.platforms.push({ rect: true, x, z, w: 2.3, d: 0.75, rot, h: 0.55 });
    // 가로등·화분·바위 자리 (모델이 늦게 와도 충돌·발판은 처음부터)
    this.lampSpots = [];
    for (let v = -40; v <= 40; v += 10) if (Math.abs(v) > 6) this.lampSpots.push({ x: 3.2, z: v }, { x: v, z: -3.2 });
    for (let a = 0; a < 8; a++) this.lampSpots.push({ x: Math.cos((a / 8) * Math.PI * 2 + 0.4) * 19, z: Math.sin((a / 8) * Math.PI * 2 + 0.4) * 19 });
    for (const l of this.lampSpots) this.obstacles.push({ x: l.x, z: l.z, r: 0.25 });
    // 겨울 장식 자리 (크리스마스 트리 · 눈사람). 모델이 늦게 와도 충돌은 처음부터
    this.xmasTreeSpots = isWinter() ? [{ x: -10.5, z: 6, rot: 0.6 }] : [];
    this.snowmanSpots = isWinter() ? [{ x: 10.5, z: -6, rot: -0.9 }, { x: 6, z: 11.5, rot: 2.6 }] : [];
    for (const t of this.xmasTreeSpots) this.obstacles.push({ x: t.x, z: t.z, r: 1.5 });
    for (const t of this.snowmanSpots) this.obstacles.push({ x: t.x, z: t.z, r: 0.6 });
    // 꾸밈: 벤치 뒤 벚꽃나무 4그루, 광장 둘레 길 입구 꽃 아치 4개, 앞쪽 끝 관람차 (게임 마을 소품 재사용)
    this.sakuraSpots = [[6, 23.5], [-6, 23.5], [6, -23.5], [-6, -23.5]].map(([x, z], i) => ({ x, z, rot: i * 1.3 }));
    this.archSpots = [{ x: 0, z: 21, rot: 0 }, { x: 0, z: -21, rot: Math.PI }, { x: 21, z: 0, rot: Math.PI / 2 }, { x: -21, z: 0, rot: -Math.PI / 2 }];
    this.ferrisSpots = [{ x: 0, z: -41, rot: 0 }];
    for (const t of this.sakuraSpots) this.obstacles.push({ x: t.x, z: t.z, r: 0.7 });
    for (const a of this.archSpots) {
      // 아치 기둥 두 개만 막힘 (가운데로 지나갈 수 있음)
      const side = a.rot === 0 || a.rot === Math.PI;
      for (const k of [-1, 1]) this.obstacles.push({ x: a.x + (side ? k * 1.6 : 0), z: a.z + (side ? 0 : k * 1.6), r: 0.3 });
    }
    for (const t of this.ferrisSpots) this.obstacles.push({ x: t.x, z: t.z, r: 4.2 });
    // 광고 배너 간판 2개: 처음 서는 자리(0, 10)에서 분수 너머 길 양쪽에 보이게
    for (const [slot, ax] of [[1, -9], [2, 9]]) {
      const ad = makeAdBoard({ slot });
      const az = -11, ar = Math.atan2(0 - ax, 10 - az);
      ad.position.set(ax, 0, az);
      ad.rotation.y = ar;
      s.add(ad);
      for (const lx of [-1.65, 0, 1.65]) this.obstacles.push({ x: ax + Math.cos(ar) * lx, z: az - Math.sin(ar) * lx, r: 0.55 });
    }
    this.decorSpots = [...this.sakuraSpots, ...this.ferrisSpots.map((f) => ({ ...f, big: true }))];
    this.lampSpots = this.lampSpots.filter((l) => !this.ferrisSpots.some((f) => Math.hypot(l.x - f.x, l.z - f.z) < 6)); // 관람차 자리의 가로등은 뺌
    this.planterSpots = [];
    for (let a = 0; a < 6; a++) this.planterSpots.push({ x: Math.cos((a / 6) * Math.PI * 2) * 6.5, z: Math.sin((a / 6) * Math.PI * 2) * 6.5, rot: a });
    this.rockSpots = [];
    for (let a = 0; a < 14; a++) this.rockSpots.push({ x: -28 + Math.cos((a / 14) * Math.PI * 2) * 7.6, z: -26 + Math.sin((a / 14) * Math.PI * 2) * 7.6, rot: a * 2.1, s: 0.8 + (a % 3) * 0.2 });
    this.procBenches = new THREE.Group();
    s.add(this.procBenches);
    for (const [x, z, ry] of [[6, 20, 0], [-6, 20, 0], [20, 6, Math.PI / 2], [20, -6, Math.PI / 2], [-20, 6, Math.PI / 2], [-20, -6, Math.PI / 2], [6, -20, 0], [-6, -20, 0]]) {
      const b = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.12, 0.6), wood);
      seat.position.y = 0.45;
      const back = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.5, 0.1), wood);
      back.position.set(0, 0.75, -0.28);
      b.add(seat, back);
      b.position.set(x, 0, z);
      b.rotation.y = ry;
      this.procBenches.add(b);
    }
    // 나무 (InstancedMesh: 줄기 + 잎 두 층)
    const rnd = (() => {
      let x = 11;
      return () => ((x = (x * 16807) % 2147483647) / 2147483647);
    })();
    const spots = [];
    while (spots.length < 140) {
      const x = (rnd() * 2 - 1) * (B + 6);
      const z = (rnd() * 2 - 1) * (B + 6);
      if (Math.abs(x) < 4 || Math.abs(z) < 4) continue; // 길 위 제외
      const d = Math.hypot(x, z);
      if (d < 19) continue; // 광장 제외
      if (Math.hypot(x + 28, z + 26) < 9) continue; // 연못 제외
      if (this.decorSpots.some((d) => Math.hypot(x - d.x, z - d.z) < (d.big ? 9 : 3.5))) continue; // 꾸밈 자리 제외
      spots.push([x, z, 0.8 + rnd() * 0.6]);
    }
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.2, 0.3, 1.6, 6), lam('#8a5a36'), spots.length);
    const leaf1 = new THREE.InstancedMesh(new THREE.ConeGeometry(1.6, 2.6, 7), lam('#3f9a4f'), spots.length);
    const leaf2 = new THREE.InstancedMesh(new THREE.ConeGeometry(1.2, 2, 7), lam('#4fb35e'), spots.length);
    const m4 = new THREE.Matrix4();
    spots.forEach(([x, z, k], i) => {
      trunk.setMatrixAt(i, m4.compose(new THREE.Vector3(x, 0.8 * k, z), new THREE.Quaternion(), new THREE.Vector3(k, k, k)));
      leaf1.setMatrixAt(i, m4.compose(new THREE.Vector3(x, 2.5 * k, z), new THREE.Quaternion(), new THREE.Vector3(k, k, k)));
      leaf2.setMatrixAt(i, m4.compose(new THREE.Vector3(x, 3.6 * k, z), new THREE.Quaternion(), new THREE.Vector3(k, k, k)));
      if (Math.abs(x) < B && Math.abs(z) < B) this.obstacles.push({ x, z, r: 0.5 * k });
    });
    this.treeSpots = spots;
    this.procTrees = new THREE.Group();
    this.procTrees.add(trunk, leaf1, leaf2);
    s.add(this.procTrees);
    // 울타리
    const posts = [];
    for (let t = -B; t <= B; t += 3) posts.push([t, -B - 1], [t, B + 1], [-B - 1, t], [B + 1, t]);
    const fence = new THREE.InstancedMesh(new THREE.BoxGeometry(0.25, 1, 0.25), lam('#f2efe8'), posts.length);
    posts.forEach(([x, z], i) => fence.setMatrixAt(i, m4.makeTranslation(x, 0.5, z)));
    this.procFence = fence;
    s.add(fence);
    // 꽃밭 몇 군데
    const flowerCols = ['#ff7aa2', '#ffd166', '#ffffff', '#c77dff'];
    const fl = new THREE.InstancedMesh(new THREE.SphereGeometry(0.16, 6, 4), new THREE.MeshLambertMaterial(), 220);
    for (let i = 0; i < 220; i++) {
      const cx = [10, -10, 10, -10][i % 4];
      const cz = [28, 28, -28, -28][i % 4];
      fl.setMatrixAt(i, m4.makeTranslation(cx + (rnd() - 0.5) * 6, 0.18, cz + (rnd() - 0.5) * 4));
      fl.setColorAt(i, new THREE.Color(flowerCols[i % 4]));
    }
    s.add(fl);
  }

  /** 본 게임의 소품·캐릭터 모델을 불러와 바꿔 끼운다 (실패하면 지금 도형 그대로) */
  async loadAssets() {
    try {
      const list = await fetch('/models/props.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : {}));
      const ids = ['tree', 'bench', 'lamp', 'planter', 'fence', 'rocks'];
      if (this.gfx.level >= 2) return; // 가장 가벼운 단계: 코드로 그린 공원 그대로
      const load = async (id) => {
        const url = list[id] && modelUrl(list[id], this.gfx.light);
        if (!url || this.disposed) return;
        try {
          const g = await this.loader.loadAsync(url);
          if (this.gfx.light) dropAfterUpload(g);
          this.props[id] = g;
        } catch {}
      };
      await eachLimit(ids, this.gfx.parallel, load);
      if (this.disposed) return;
      this.placeProps();
      // 꾸밈·겨울 장식은 기본 소품 배치를 늦추지 않게 나중에 따로
      await eachLimit(['sakura', 'arch', 'ferris', ...(this.winter ? ['xmas_tree', 'snowman'] : [])], this.gfx.parallel, load);
      if (this.disposed) return;
      this.placeDecor();
      if (this.winter) this.placeWinterDecor();
    } catch {}
  }

  /** 이 캐릭터 모델이 필요하다: 공원에 나온 캐릭터만 하나씩 받아 올린다 */
  wantModel(cid) {
    if (this.charModels[cid] || this.wanted?.has(cid)) return;
    (this.wanted ??= new Set()).add(cid);
    this.modelChain = (this.modelChain ?? Promise.resolve()).then(async () => {
      if (this.disposed) return;
      try {
        const f = ((await this.opts.prefetchModels?.()) ?? {})[cid];
        if (!f) return;
        const gltf = await this.loader.parseAsync(await f.load(), '');
        if (this.gfx.light) dropAfterUpload(gltf);
        if (this.disposed) return;
        const src = gltf.scene;
        src.updateMatrixWorld(true);
        src.traverse((o) => o.isSkinnedMesh && o.skeleton.update());
        const box = new THREE.Box3().setFromObject(src, true);
        const size = box.getSize(new THREE.Vector3());
        const k = CHAR_H / Math.max(1e-4, size.y);
        const c = box.getCenter(new THREE.Vector3());
        this.charModels[cid] = { scene: src, k, ox: -c.x * k, oy: -box.min.y * k, oz: -c.z * k, headScale: f.spec?.headScale };
        for (const [id, p] of this.people) this.upgradeAvatar(id, p); // 이미 있는 사람들 모습 바꾸기
      } catch {
        this.wanted.delete(cid); // 다음에 다시 시도
      }
    });
  }

  /** 공원을 통째로 치운다: 게임 화면과 그래픽 메모리를 나눠 쓰지 않게 */
  dispose() {
    this.stop();
    this.disposed = true;
    removeEventListener('resize', this.onResize);
    for (const c of Object.values(this.charModels)) this.scene.add(c.scene);
    for (const g of Object.values(this.props)) if (g?.scene) this.scene.add(g.scene);
    freeScene(this.renderer, this.scene);
    this.ktx2?.dispose();
    this.charModels = {};
    this.props = {};
  }

  /** 소품 모델을 InstancedMesh 로 (같은 모델 여러 개를 한 번에 그림) */
  instanced(id, transforms, size, fit = 'x') {
    const g = this.props[id];
    if (!g || !transforms.length) return null;
    const src = g.scene;
    src.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(src);
    const dims = box.getSize(new THREE.Vector3());
    const k = size / Math.max(1e-4, fit === 'y' ? dims.y : fit === 'z' ? dims.z : dims.x);
    const c = box.getCenter(new THREE.Vector3());
    const base = new THREE.Matrix4().makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z));
    const group = new THREE.Group();
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    src.traverse((o) => {
      if (!o.isMesh) return;
      const local = base.clone().multiply(o.matrixWorld);
      const im = new THREE.InstancedMesh(o.geometry, o.material, transforms.length);
      transforms.forEach((t, i) => {
        q.setFromAxisAngle(up, t.rot ?? 0);
        m4.compose(new THREE.Vector3(t.x, 0, t.z), q, new THREE.Vector3(t.s ?? 1, t.s ?? 1, t.s ?? 1)).multiply(local);
        im.setMatrixAt(i, m4);
      });
      group.add(im);
    });
    this.scene.add(group);
    return group;
  }

  /** 꾸밈: 벚꽃나무 · 꽃 아치 · 관람차 (천천히 돎) */
  placeDecor() {
    this.instanced('sakura', this.sakuraSpots, 5.2, 'y');
    this.instanced('arch', this.archSpots, 3.6, 'x');
    const P = this.props;
    if (P.ferris) {
      const g = this.instanced('ferris', this.ferrisSpots, 13, 'y');
      g?.traverse((o) => o.material && (o.material.userData.noSnow = true));
    }
  }

  /** 겨울 장식 (크리스마스 트리 · 눈사람): 원래 색 그대로, 위에 눈 덮지 않음 */
  placeWinterDecor() {
    const P = this.props;
    for (const [id, spots, size] of [['xmas_tree', this.xmasTreeSpots, 4.6], ['snowman', this.snowmanSpots, 1.7]]) {
      const g = P[id] && this.instanced(id, spots ?? [], size, 'y');
      g?.traverse((o) => o.material && (o.material.userData.noSnow = true));
    }
  }

  placeProps() {
    const P = this.props;
    if (P.tree) {
      const trees = this.instanced('tree', this.treeSpots.map(([x, z, k], i) => ({ x, z, s: k, rot: i * 1.7 })), 4.2, 'y');
      if (trees) this.procTrees.visible = false;
    }
    if (P.bench) {
      const b = this.instanced('bench', this.benchSpots.map(([x, z, ry]) => ({ x, z, rot: ry })), 2.4);
      if (b) this.procBenches.visible = false;
    }
    if (P.fence) {
      const t = [];
      for (let v = -B; v < B; v += 3) {
        t.push({ x: v + 1.5, z: -B - 1, rot: 0 }, { x: v + 1.5, z: B + 1, rot: 0 }, { x: -B - 1, z: v + 1.5, rot: Math.PI / 2 }, { x: B + 1, z: v + 1.5, rot: Math.PI / 2 });
      }
      if (this.instanced('fence', t, 3.05)) this.procFence.visible = false;
    }
    if (P.lamp) this.instanced('lamp', this.lampSpots, 3.6, 'y');
    if (P.planter && this.instanced('planter', this.planterSpots, 1.4)) {
      for (const t of this.planterSpots) this.platforms.push({ x: t.x, z: t.z, r: 0.6, h: 0.5 });
    }
    if (P.rocks && this.instanced('rocks', this.rockSpots, 1.2)) {
      for (const t of this.rockSpots) this.platforms.push({ x: t.x, z: t.z, r: 0.5 * t.s, h: 0.55 * t.s });
    }
  }

  /** 도형 캐릭터 → 본 게임 3D 캐릭터 (가까운/먼저 온 MAX_MODEL_AVATARS 명까지) */
  upgradeAvatar(id, p) {
    if (p.model) return;
    let n = 0;
    for (const q of this.people.values()) if (q.model) n++;
    if (n >= MAX_MODEL_AVATARS) return;
    const ids = p.gender === 'female' ? FEMALE_IDS : MALE_IDS;
    const cid = ids[hash(id) % ids.length];
    const cm = this.charModels[cid];
    if (!cm) return this.wantModel(cid);
    const clone = SkeletonUtils.clone(cm.scene);
    clone.scale.setScalar(cm.k);
    clone.position.set(cm.ox, cm.oy, cm.oz);
    clone.traverse((o) => {
      if (o.isMesh) o.frustumCulled = false;
      if (cm.headScale && o.isBone && o.name === 'Head') o.scale.multiplyScalar(cm.headScale);
    });
    const bones = [];
    clone.traverse((o) => o.isBone && bones.push(o));
    const pick = (re) => bones.filter((b) => re.test(b.name)).map((b) => ({ b, rest: b.quaternion.clone() }));
    p.legs = pick(/^(mixamorig:)?(Left|Right)UpLeg$/i);
    p.arms = pick(/^(mixamorig:)?(Left|Right)Arm$/i);
    // 무기를 쥘 손 (뼈 위치를 매 프레임 따라감)
    p.hands = {
      right: bones.find((b) => /^(mixamorig:)?RightHand$/i.test(b.name)) ?? null,
      left: bones.find((b) => /^(mixamorig:)?LeftHand$/i.test(b.name)) ?? null,
    };
    // 도형 몸 숨기고 모델로
    for (const c of [...p.avatar.children]) c.visible = false;
    p.avatar.add(clone);
    p.model = clone;
    p.label.position.y = CHAR_H + 0.35;
    if (p.bubble) p.bubble.position.y = CHAR_H + 0.9;
  }

  matFor(id, gender) {
    const list = COLORS[gender] ?? COLORS.male;
    const col = list[hash(id) % list.length];
    if (!this.mats.has(col)) this.mats.set(col, new THREE.MeshLambertMaterial({ color: col }));
    return this.mats.get(col);
  }

  addPerson(m) {
    if (this.people.has(m.id)) return;
    const g = new THREE.Group();
    const body = new THREE.Mesh(this.geo.body, this.matFor(m.id, m.gender));
    body.position.y = 0.55;
    const head = new THREE.Mesh(this.geo.head, this.skin);
    head.position.y = 1.3;
    const shadow = new THREE.Mesh(this.geo.shadow, this.shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.02;
    const label = this.nameLabel(m.id, m.name, m.gender);
    label.position.y = 2.05;
    const avatar = new THREE.Group();
    avatar.add(body, head);
    g.add(avatar, shadow, label);
    g.position.set(m.x, 0, m.z);
    g.userData.noSnowTree = true; // 겨울 눈은 캐릭터에 안 쌓임
    this.scene.add(g);
    const p = { g, avatar, label, name: m.name, marked: this.roommates.has(m.id), bubble: null, bubbleUntil: 0, tx: m.x, tz: m.z, face: m.face ?? 0, gender: m.gender, model: null, shadow, jy: 0, vy: 0, jumps: 0, spin: 0, faceY: m.face ?? 0, base: m.y ?? 0, tb: m.y ?? 0 };
    this.people.set(m.id, p);
    this.upgradeAvatar(m.id, p);
  }

  /** 이름표. 나와 같은 방에 갈 수 있는 사람은 연두 바탕·초록 테두리와 ✓ */
  nameLabel(id, name, gender) {
    const ok = this.roommates.has(id);
    const fg = gender === 'female' ? '#d6456e' : '#3a62c9';
    if (!ok) return labelSprite(name, { fg, size: 26 });
    const sp = labelSprite(`✓ ${name}`, { fg, size: 26, bg: '#c9f5d9', line: '#1f9a58' });
    sp.scale.multiplyScalar(1.25); // 멀리서도 구분되게
    return sp;
  }

  /** 나와 같은 방에 갈 수 있는 사람들 (서버가 알려 줌) → 이름표 바꾸기 */
  setRoommates(ids) {
    this.roommates = new Set(ids);
    for (const [id, p] of this.people) {
      const ok = this.roommates.has(id);
      if (p.marked === ok) continue;
      p.marked = ok;
      const next = this.nameLabel(id, p.name, p.gender);
      next.position.copy(p.label.position);
      p.g.remove(p.label);
      p.label.material.map.dispose();
      p.label.material.dispose();
      p.label = next;
      p.g.add(next);
    }
  }

  removePerson(id) {
    const p = this.people.get(id);
    if (!p) return;
    this.scene.remove(p.g);
    p.label.material.map.dispose();
    p.label.material.dispose();
    if (p.bubble) {
      p.bubble.material.map.dispose();
      p.bubble.material.dispose();
    }
    this.people.delete(id);
    this.breathAt?.delete(id);
    if (this.fpState) delete this.fpState[id];
  }

  // ───────── 무기 (칼·창·활·방패) ─────────
  makeItem(kind) {
    const g = new THREE.Group();
    const L = (c) => {
      const m = new THREE.MeshLambertMaterial({ color: c });
      m.userData.noSnow = true;
      return m;
    };
    if (kind === 'hammer') {
      // 뿅망치: 손잡이 위에 앞뒤로 누운 빨간 머리. 앞(+z)이 때리는 쪽 — 노란 뽁뽁이(주름 패드)
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.75, 8), L('#4a8fe0'));
      handle.position.y = 0.38;
      const head = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.42, 14), L('#ff5d6c'));
      head.rotation.x = Math.PI / 2;
      head.position.set(0, 0.84, 0.02);
      const back = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.205, 0.05, 14), L('#ff8a95'));
      back.rotation.x = Math.PI / 2;
      back.position.set(0, 0.84, -0.21);
      g.add(handle, head, back);
      // 뽁뽁이: 주름진 고리 3겹 + 말랑한 앞판
      for (let i = 0; i < 3; i++) {
        const fold = new THREE.Mesh(new THREE.TorusGeometry(0.17 - i * 0.012, 0.035, 6, 16), L('#ffd34d'));
        fold.position.set(0, 0.84, 0.25 + i * 0.055);
        g.add(fold);
      }
      const pad = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 10), L('#ffe27a'));
      pad.scale.z = 0.45;
      pad.position.set(0, 0.84, 0.4);
      g.add(pad);
    } else if (kind === 'pepero') {
      // 빼빼로: 과자 손잡이 + 초콜릿 막대
      const biscuit = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.3, 8), L('#e8c48a'));
      biscuit.position.y = 0.15;
      const choco = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 1.15, 8), L('#5a3420'));
      choco.position.y = 0.87;
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.062, 8, 6), L('#5a3420'));
      tip.position.y = 1.45;
      for (let i = 0; i < 6; i++) {
        const sp = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.06, 0.03), L(['#ff8fb3', '#ffffff', '#ffd34d'][i % 3]));
        sp.position.set(Math.cos(i * 2.1) * 0.06, 0.45 + i * 0.16, Math.sin(i * 2.1) * 0.06);
        g.add(sp);
      }
      g.add(biscuit, choco, tip);
    } else {
      // 물풍선: 파란 풍선 + 묶은 매듭
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.26, 14, 12), new THREE.MeshLambertMaterial({ color: '#5cb8ff', transparent: true, opacity: 0.9 }));
      ball.scale.y = 1.15;
      ball.position.y = 0.35;
      const knot = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.1, 6), L('#3d8fd6'));
      knot.position.y = 0.06;
      knot.rotation.x = Math.PI;
      const shine = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
      shine.position.set(0.1, 0.48, 0.17);
      g.add(ball, knot, shine);
    }
    // 바닥에 있을 때 눈에 띄게 고리
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.6, 20), new THREE.MeshBasicMaterial({ color: '#fff3a0', transparent: true, opacity: 0.7, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    ring.userData.ring = true;
    g.add(ring);
    return g;
  }

  setItems(list) {
    this.items ??= new Map();
    const seen = new Set();
    for (const it of list) {
      seen.add(it.id);
      let rec = this.items.get(it.id);
      if (!rec) {
        rec = { mesh: this.makeItem(it.kind), kind: it.kind };
        this.items.set(it.id, rec);
      }
      rec.holder = it.holder;
      rec.x = it.x;
      rec.z = it.z;
      const ring = rec.mesh.children.find((c) => c.userData.ring);
      if (ring) ring.visible = !it.holder;
      rec.mesh.parent?.remove(rec.mesh);
      const p = it.holder && this.people.get(it.holder);
      if (p) {
        // 손에 들기: 칼·창·활은 오른쪽, 방패는 왼쪽 앞
        const h = p.model ? CHAR_H : 1.65;
        rec.mesh.scale.setScalar(0.85);
        // 쥐는 자세: 칼은 앞으로 비스듬히, 창은 가운데를 잡고 앞으로, 활은 왼손에 세워, 방패는 왼팔 앞에서 정면
        const HOLD = {
          hammer: { hand: 'right', pos: [0.42, h * 0.3, 0.12], rot: [0.25, 0, 0], grip: -0.1, kind: 'hammer' },
          pepero: { hand: 'right', pos: [0.42, h * 0.3, 0.12], rot: [1.2, 0, 0], grip: -0.12 },
          balloon: { hand: 'right', pos: [0.42, h * 0.32, 0.18], rot: [0, 0, 0], grip: -0.3 },
        }[it.kind] ?? { hand: 'right', pos: [0.42, h * 0.3, 0.12], rot: [0.9, 0, 0], grip: 0 };
        rec.mesh.userData.hold = HOLD;
        rec.mesh.position.set(...HOLD.pos);
        rec.mesh.rotation.set(...HOLD.rot);
        // 손잡이를 손 위치에 오도록 모델 전체를 아래로 (자식 오프셋)
        for (const c of rec.mesh.children) if (!c.userData.ring) c.userData.baseY ??= c.position.y;
        for (const c of rec.mesh.children) if (!c.userData.ring) c.position.y = c.userData.baseY + HOLD.grip;
        p.avatar.add(rec.mesh);
        if (it.kind === 'shield') p.shieldMesh = rec.mesh;
        else p.weaponMesh = rec.mesh;
      } else {
        rec.mesh.scale.setScalar(1);
        rec.mesh.userData.hold = null;
        for (const c of rec.mesh.children) if (c.userData.baseY != null) c.position.y = c.userData.baseY;
        // 바닥: 방패는 세워서, 나머지는 눕혀서 둥실
        rec.mesh.position.set(it.x, it.kind === 'shield' ? 0.05 : 0.15, it.z);
        rec.mesh.rotation.set(0, 0, it.kind === 'shield' || it.kind === 'balloon' ? 0 : Math.PI / 2.2);
        this.scene.add(rec.mesh);
      }
    }
    for (const [id, rec] of this.items) {
      if (seen.has(id)) continue;
      rec.mesh.parent?.remove(rec.mesh);
      this.items.delete(id);
    }
    for (const p of this.people.values()) {
      const has = (k) => [...this.items.values()].some((r) => r.holder && this.people.get(r.holder) === p && (k === 'shield' ? r.kind === 'shield' : r.kind !== 'shield'));
      if (!has('weapon')) p.weaponMesh = null;
      if (!has('shield')) p.shieldMesh = null;
    }
  }

  /** 내 근처에 주울 수 있는 무기가 있는지 */
  nearItem() {
    if (!this.items) return null;
    for (const [id, r] of this.items) if (!r.holder && Math.hypot(r.x - this.me.x, r.z - this.me.z) < 1.8) return { id, kind: r.kind };
    return null;
  }

  myWeapon() {
    if (!this.items) return 'fist';
    for (const r of this.items.values()) if (r.holder === this.meId && r.kind !== 'shield') return r.kind;
    return 'fist';
  }

  setBlock(id, on) {
    const p = this.people.get(id);
    if (p) p.blocking = !!on;
  }

  hasShieldMe() {
    if (!this.items) return false;
    for (const r of this.items.values()) if (r.holder === this.meId && r.kind === 'shield') return true;
    return false;
  }

  /** 휘두르기 연출 (+ 활은 화살) */
  swing(id, kind) {
    const p = this.people.get(id);
    if (p) p.swingT = 0.28;
  }

  /** 물풍선 조준: 떨어질 자리 표시 (dist=null 이면 숨김) */
  setAim(dist) {
    if (!this.aim) {
      this.aim = new THREE.Mesh(new THREE.RingGeometry(1.5, 1.8, 28), new THREE.MeshBasicMaterial({ color: '#5cb8ff', transparent: true, opacity: 0.75, depthWrite: false }));
      this.aim.rotation.x = -Math.PI / 2;
      this.scene.add(this.aim);
    }
    this.aimDist = dist;
    this.aim.visible = dist != null;
    if (dist == null) this.aimPtr = null;
  }

  /** 마우스가 가리키는 바닥 쪽으로 몸을 돌린다 (물풍선 조준). ptr = 화면 좌표 { x, y }, 돌았으면 true */
  faceToPointer(ptr) {
    const meP = this.people.get(this.meId);
    if (!ptr || !meP || this.knock || meP.dizzyT > 0) return false;
    const r = this.renderer.domElement.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    this.ray ??= new THREE.Raycaster();
    this.camera.updateMatrixWorld();
    this.ray.setFromCamera(new THREE.Vector2(((ptr.x - r.left) / r.width) * 2 - 1, 1 - ((ptr.y - r.top) / r.height) * 2), this.camera);
    const { origin: o, direction: d } = this.ray.ray;
    // 하늘을 가리키면 바닥과 만나지 않으므로 그 방향의 먼 곳을 겨눈다
    const k = d.y < -0.02 ? Math.min(200, -o.y / d.y) : 200;
    const dx = o.x + d.x * k - this.me.x;
    const dz = o.z + d.z * k - this.me.z;
    if (Math.hypot(dx, dz) < 0.4) return false; // 내 발밑을 가리키면 보던 방향 그대로
    this.me.face = Math.atan2(dx, dz);
    return true;
  }

  /** 물풍선 던지기: 포물선으로 날아감 (ms 뒤 서버가 터뜨림) */
  throwBalloon(id, x, z, tx, tz, ms) {
    const p = this.people.get(id);
    if (p) p.swingT = 0.28;
    const ball = this.makeItem('balloon');
    ball.children.find((c) => c.userData.ring)?.removeFromParent();
    ball.scale.setScalar(0.8);
    const base = id === this.meId ? this.me.base ?? 0 : p?.base ?? 0;
    this.scene.add(ball);
    (this.flying ??= []).push({ mesh: ball, x, z, tx, tz, y0: base + 1.3, t: 0, dur: ms / 1000 });
  }

  /** 물풍선이 터진 자리: 물보라 고리 + 물방울 */
  splash(x, z) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.45, 24), new THREE.MeshBasicMaterial({ color: '#7fd0ff', transparent: true, opacity: 0.85, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, 0.05, z);
    this.scene.add(ring);
    const drops = [];
    const dm = new THREE.MeshBasicMaterial({ color: '#9ddcff' });
    for (let i = 0; i < 10; i++) {
      const d = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 4), dm);
      d.position.set(x, 0.3, z);
      const a = (i / 10) * Math.PI * 2;
      d.userData.v = [Math.cos(a) * (2 + Math.random()), 3 + Math.random() * 2, Math.sin(a) * (2 + Math.random())];
      this.scene.add(d);
      drops.push(d);
    }
    (this.splashes ??= []).push({ ring, drops, t: 0 });
  }

  /** 맞음: 살짝 밀리고 헤롱헤롱 (그동안 못 움직임, 머리 위 별이 빙글빙글) */
  gotHit(id, x, z, dizzyMs, kind) {
    const p = this.people.get(id);
    if (!p) return;
    if (id === this.meId) this.knock = { x, z, t: 0 };
    else {
      p.tx = x;
      p.tz = z;
    }
    if (dizzyMs > 0) {
      p.dizzyT = dizzyMs / 1000;
      if (!p.stars) {
        // 머리 위 별 동그라미
        const g = new THREE.Group();
        const sm = new THREE.MeshBasicMaterial({ color: '#ffd84d' });
        for (let i = 0; i < 5; i++) {
          const st = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), sm);
          const a = (i / 5) * Math.PI * 2;
          st.position.set(Math.cos(a) * 0.38, 0, Math.sin(a) * 0.38);
          g.add(st);
        }
        const ringM = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.015, 6, 28), new THREE.MeshBasicMaterial({ color: '#fff3b0', transparent: true, opacity: 0.7 }));
        ringM.rotation.x = Math.PI / 2;
        g.add(ringM);
        p.stars = g;
        p.avatar.add(g);
      }
      p.stars.visible = true;
      p.stars.position.y = (p.model ? CHAR_H : 1.65) + 0.15;
    }
    this.flash(id, { hammer: '뿅!', pepero: '콕!', balloon: '첨벙!' }[kind] ?? '툭!');
  }

  flash(id, text) {
    const p = this.people.get(id);
    if (!p) return;
    if (p.fx) {
      p.g.remove(p.fx);
      p.fx.material.map.dispose();
      p.fx.material.dispose();
    }
    p.fx = labelSprite(text, { bg: 'rgba(255,255,255,0)', size: 34 });
    p.fx.position.y = (p.model ? CHAR_H : 1.65) + 0.5;
    p.g.add(p.fx);
    p.fxUntil = performance.now() + 900;
  }

  setState(meId, members) {
    for (const id of [...this.people.keys()]) this.removePerson(id);
    this.meId = meId;
    for (const m of members) this.addPerson(m);
    const me = members.find((m) => m.id === meId);
    if (me) this.me = { x: me.x, z: me.z, face: me.face };
  }

  applyTick(list) {
    for (const [id, x, z, face, y] of list) {
      if (id === this.meId) continue;
      const p = this.people.get(id);
      if (!p) continue;
      p.tx = x;
      p.tz = z;
      p.face = face;
      p.tb = y ?? 0; // 서 있는 발판 높이
    }
  }

  /** 점프: 땅에서 한 번, 공중에서 두 번 더 (3단 점프). 뛰었으면 true */
  jump(id) {
    const p = this.people.get(id);
    // 내 점프 횟수는 상점에서 산 만큼 (기본 1, 2단·3단 점프 상품). 남의 점프는 받은 대로 보여 준다
    const max = id === this.meId ? this.maxJumps ?? 1 : 3;
    if (!p || p.jumps >= max) return false;
    p.vy = [7.5, 7, 7][p.jumps];
    if (id === this.meId && p.jumps === 0 && this.dashing) this.airBoost = true; // 대쉬 점프
    p.jumps++;
    return true;
  }

  chat(id, text) {
    const p = this.people.get(id);
    if (!p) return;
    if (p.bubble) {
      p.g.remove(p.bubble);
      p.bubble.material.map.dispose();
      p.bubble.material.dispose();
    }
    p.bubble = labelSprite(text.length > 30 ? text.slice(0, 29) + '…' : text, { size: 28, maxW: 520 });
    p.bubble.position.y = p.model ? CHAR_H + 0.9 : 2.6;
    p.g.add(p.bubble);
    p.bubbleUntil = performance.now() + Math.min(8000, 3000 + text.length * 120);
  }

  start() {
    if (this.active) return;
    this.active = true;
    this.clock.getDelta();
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  stop() {
    this.active = false;
    this.renderer.setAnimationLoop(null);
    for (const id of [...this.people.keys()]) this.removePerson(id);
    this.meId = null;
  }

  resize() {
    const w = this.canvas.clientWidth || innerWidth;
    const h = this.canvas.clientHeight || innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = w < h ? 70 : 55;
    this.camera.updateProjectionMatrix();
  }

  /** 내 이동 (dx, dz: -1..1). 바뀐 위치를 돌려준다 */
  /** 점(x,z)이 발판 위인지 (pad: 캐릭터 반지름) */
  onPlat(pl, x, z, pad = 0.2) {
    if (!pl.rect) return Math.hypot(x - pl.x, z - pl.z) < pl.r + pad;
    const c = Math.cos(pl.rot);
    const sn = Math.sin(pl.rot);
    const lx = (x - pl.x) * c - (z - pl.z) * sn;
    const lz = (x - pl.x) * sn + (z - pl.z) * c;
    return Math.abs(lx) < pl.w / 2 + pad && Math.abs(lz) < pl.d / 2 + pad;
  }

  /** 발 높이 feet 에서 설 수 있는 가장 높은 바닥 (조금 높은 건 걸어서 올라감) */
  groundAt(x, z, feet) {
    let g = 0;
    for (const pl of this.platforms) if (pl.h > g && pl.h <= feet + 0.35 && this.onPlat(pl, x, z)) g = pl.h;
    return g;
  }

  /** 못 올라가는 것(장애물·높은 발판)에서 밀어내기 */
  pushOut(m, feet) {
    const r0 = 0.35;
    for (const o of this.obstacles) {
      const ddx = m.x - o.x;
      const ddz = m.z - o.z;
      const d = Math.hypot(ddx, ddz);
      const r = o.r + r0;
      if (d < r && d > 1e-4) {
        m.x = o.x + (ddx / d) * r;
        m.z = o.z + (ddz / d) * r;
      }
    }
    for (const pl of this.platforms) {
      if (pl.h <= feet + 0.35) continue; // 올라설 수 있는 높이
      if (!pl.rect) {
        const ddx = m.x - pl.x;
        const ddz = m.z - pl.z;
        const d = Math.hypot(ddx, ddz);
        const r = pl.r + r0;
        if (d < r && d > 1e-4) {
          m.x = pl.x + (ddx / d) * r;
          m.z = pl.z + (ddz / d) * r;
        }
        continue;
      }
      const c = Math.cos(pl.rot);
      const sn = Math.sin(pl.rot);
      let lx = (m.x - pl.x) * c - (m.z - pl.z) * sn;
      let lz = (m.x - pl.x) * sn + (m.z - pl.z) * c;
      const hx = pl.w / 2 + r0;
      const hz = pl.d / 2 + r0;
      if (Math.abs(lx) < hx && Math.abs(lz) < hz) {
        if (hx - Math.abs(lx) < hz - Math.abs(lz)) lx = Math.sign(lx || 1) * hx;
        else lz = Math.sign(lz || 1) * hz;
        m.x = pl.x + lx * c + lz * sn;
        m.z = pl.z - lx * sn + lz * c;
      }
    }
  }

  // 달리기(dashing): Shift 를 누른 채 이동 / 폰은 조이스틱을 끝까지 밀기 — app.js 가 매 프레임 정한다

  moveMe(dx, dz, dt) {
    const m = this.me;
    const meP = this.people.get(this.meId);
    if (this.knock || meP?.dizzyT > 0) return null; // 밀려나는 중·헤롱헤롱 동안은 조작 불가
    const air = !!meP && (meP.jy > 0 || meP.vy > 0);
    // 대쉬 점프: 공중에서는 손을 떼도 앞으로 계속 날아간다
    if (!dx && !dz && air && this.airBoost && this.lastDir) [dx, dz] = this.lastDir;
    if (!dx && !dz) return null;
    this.lastDir = [dx, dz];
    let speed = SPEED * (meP?.blocking ? 0.45 : this.dashing ? DASH : 1); // 막는 중엔 천천히
    if (air && this.airBoost) speed *= AIR_DASH;
    m.x = Math.max(-B, Math.min(B, m.x + dx * speed * dt));
    m.z = Math.max(-B, Math.min(B, m.z + dz * speed * dt));
    this.pushOut(m, (m.base ?? 0) + (meP?.jy ?? 0));
    m.face = Math.atan2(dx, dz);
    return m;
  }

  /** 내 높이: 발판에 올라서기·떨어지기·점프 착지 */
  myPhysics(p, dt) {
    const m = this.me;
    m.base ??= 0;
    if (p.jy > 0 || p.vy > 0) {
      p.vy -= 22 * dt;
      p.jy += p.vy * dt;
      const feet = m.base + p.jy;
      const ground = this.groundAt(m.x, m.z, feet);
      if (p.vy <= 0 && feet <= ground) {
        // 착지 (발판 위일 수도)
        m.base = ground;
        p.jy = 0;
        p.vy = 0;
        p.jumps = 0;
        this.airBoost = false;
      }
    } else {
      const ground = this.groundAt(m.x, m.z, m.base);
      if (ground < m.base - 0.01) {
        // 발판 끝에서 걸어 나감 → 떨어짐
        p.jy = m.base - ground;
        m.base = ground;
        p.vy = 0;
        p.jumps = 1; // 떨어지는 중에도 두 번 더 뛸 수 있게
      } else m.base = ground; // 낮은 발판은 걸어서 올라감
    }
  }

  frame() {
    const dt = Math.min(0.05, this.clock.getDelta());
    const t = this.clock.elapsedTime;
    const moved = this.moveMe(this.input.x, this.input.z, dt);
    // 조준 중에는 걸으면서도 마우스 쪽을 본다. 제자리에서 돌아도 다른 사람에게 보이게 알린다
    const turned = this.aimPtr && this.faceToPointer(this.aimPtr) && Math.abs(this.me.face - (this.sentFace ?? 0)) > 0.05;
    if (moved || turned) {
      this.sentFace = this.me.face;
      this.onMove?.(this.me);
    }
    if (this.sentBase !== (this.me.base ?? 0)) {
      // 발판에 올라서거나 내려오면 멈춰 있어도 바로 알린다
      this.sentBase = this.me.base ?? 0;
      this.onMove?.(this.me, true);
    }
    const now = performance.now();
    for (const [id, p] of this.people) {
      const mine = id === this.meId;
      const tx = mine ? this.me.x : p.tx;
      const tz = mine ? this.me.z : p.tz;
      const dx = tx - p.g.position.x;
      const dz = tz - p.g.position.z;
      const dist = Math.hypot(dx, dz);
      const walking = mine ? !!moved : dist > 0.05;
      if (mine) p.g.position.set(tx, 0, tz);
      else if (dist > 8) p.g.position.set(tx, 0, tz);
      else if (dist > 0.01) {
        const step = Math.min(dist, Math.max(SPEED * 1.1, dist * 4) * dt);
        p.g.position.x += (dx / dist) * step;
        p.g.position.z += (dz / dist) * step;
        p.fast = step / Math.max(dt, 1e-3) > SPEED * 1.4; // 남의 대쉬는 속도로 짐작
      } else p.fast = false;
      const face = mine ? this.me.face : p.face;
      let diff = face - p.faceY;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      p.faceY += diff * Math.min(1, dt * 10);
      // 점프 (중력). 나는 발판까지 계산, 남은 서버가 알려 준 바닥 높이(tb) 위에서
      if (mine && this.knock) {
        // 서버가 정한 자리로 0.25초 동안 밀려남
        const k = this.knock;
        k.t += dt;
        const f = Math.min(1, dt * 12);
        this.me.x += (k.x - this.me.x) * f;
        this.me.z += (k.z - this.me.z) * f;
        if (k.t > 0.25) {
          this.me.x = k.x;
          this.me.z = k.z;
          this.knock = null;
          this.onMove?.(this.me, true);
        }
      }
      if (mine) this.myPhysics(p, dt);
      else {
        p.base = (p.base ?? 0) + ((p.tb ?? 0) - (p.base ?? 0)) * Math.min(1, dt * 10);
        if (p.jy > 0 || p.vy > 0) {
          p.vy -= 22 * dt;
          p.jy = Math.max(0, p.jy + p.vy * dt);
          if (p.jy === 0) {
            p.vy = 0;
            p.jumps = 0;
          }
        }
      }
      const base = mine ? this.me.base ?? 0 : p.base;
      if (this.winter) {
        const gx = p.g.position.x, gz = p.g.position.z;
        this.winter.walkPrints(id, { x: gx, z: gz, y: base }, p.faceY, !(p.jy > 0), now, this.fpState);
        // 입김: 가까운 사람만, 사람마다 2~3.5초 간격
        const near = Math.abs(gx - this.me.x) < 14 && Math.abs(gz - this.me.z) < 16;
        const next = this.breathAt.get(id) ?? now + (hash(id) % 2000);
        if (now >= next) {
          if (near) this.winter.breath(gx, base + p.jy + (p.model ? CHAR_H * 0.86 : 1.4), gz, p.faceY);
          this.breathAt.set(id, now + 2000 + Math.random() * 1500);
        } else if (!this.breathAt.has(id)) this.breathAt.set(id, next);
      }
      // 2단 점프 때 한 바퀴
      let spinA = 0;
      if (p.spin > 0) {
        p.spin = Math.max(0, p.spin - dt / 0.45);
        spinA = (1 - p.spin) * Math.PI * 2;
      }
      // 대쉬 중에는 앞으로 숙이고 달린다 (YXZ: 몸이 보는 방향 기준으로 숙임)
      const lean = walking && (mine ? this.dashing : p.fast) ? 0.28 : 0;
      p.lean = (p.lean ?? 0) + (lean - (p.lean ?? 0)) * Math.min(1, dt * 10);
      p.avatar.rotation.order = 'YXZ';
      // 헤롱헤롱: 몸이 비틀비틀, 머리 위 별 동그라미가 빙글빙글
      let wob = 0;
      if (p.dizzyT > 0) {
        p.dizzyT = Math.max(0, p.dizzyT - dt);
        wob = Math.sin(t * 9) * 0.18 * Math.min(1, p.dizzyT * 3);
        if (p.stars) p.stars.rotation.y += dt * 6;
      } else if (p.stars?.visible) p.stars.visible = false;
      p.avatar.rotation.set(p.lean, p.faceY + spinA, wob);
      // 휘두르기
      if (p.swingT > 0) {
        p.swingT = Math.max(0, p.swingT - dt);
        const u = 1 - p.swingT / 0.28;
        const a = Math.sin(u * Math.PI);
        const wm = p.weaponMesh;
        const hd = wm?.userData.hold;
        if (wm && hd) {
          // 칼은 내려베기, 창은 앞으로 찌르기, 활은 당겼다 놓기
          if (hd.kind === 'hammer') {
            // 뿅망치: 머리 위로 들었다가 위에서 아래로 쾅 (뽁뽁이 면이 아래로)
            const u = 1 - p.swingT / 0.28;
            const r = u < 0.35 ? -(u / 0.35) * 1.2 : u < 0.65 ? -1.2 + ((u - 0.35) / 0.3) * 2.9 : 1.7 - ((u - 0.65) / 0.35) * 1.7;
            wm.rotation.x = hd.rot[0] + r;
          } else if (wm.userData.hold === hd && hd.rot[0] && hd.hand === 'right' && hd.rot[0] < 1.2) wm.rotation.x = hd.rot[0] + a * 1.3;
          else if (hd.hand === 'right') wm.position.z = hd.pos[2] + a * 0.6;
        }
      } else if (p.weaponMesh?.userData.hold) {
        const hd = p.weaponMesh.userData.hold;
        p.weaponMesh.rotation.x = hd.rot[0];
      }
      // 도형 캐릭터: 막을 때 방패를 앞으로
      if (!p.model && p.shieldMesh?.userData.hold) {
        const hd = p.shieldMesh.userData.hold;
        if (p.blocking) p.shieldMesh.position.set(-0.05, hd.pos[1] + 0.3, 0.5);
        else p.shieldMesh.position.set(...hd.pos);
      }
      // 든 것을 손 뼈 위치로 (모델 캐릭터일 때)
      if (p.model && p.hands && (p.weaponMesh || p.shieldMesh)) {
        p.avatar.updateMatrixWorld(true);
        for (const m of [p.weaponMesh, p.shieldMesh]) {
          const hd = m?.userData.hold;
          const bone = hd && p.hands[hd.hand];
          if (!bone) continue;
          const v = bone.getWorldPosition(this._v ??= new THREE.Vector3());
          p.avatar.worldToLocal(v);
          const up = m === p.shieldMesh && p.blocking; // 막기: 방패를 가슴 앞으로 들어 올림
          m.position.set(up ? -0.12 : v.x + (hd.hand === 'right' ? 0.04 : -0.04), up ? v.y + 0.35 : v.y, (up ? 0.42 : v.z + (m === p.shieldMesh ? 0.12 : 0.04)) + (p.swingT > 0 && hd.hand === 'right' && hd.rot[0] >= 1.2 ? Math.sin((1 - p.swingT / 0.28) * Math.PI) * 0.6 : 0));
        }
      }
      if (p.fx && now > p.fxUntil) {
        p.g.remove(p.fx);
        p.fx.material.map.dispose();
        p.fx.material.dispose();
        p.fx = null;
      }
      const air = p.jy > 0;
      const y = (walking && !air ? Math.abs(Math.sin(t * 12 + (mine ? 0 : hash(id)))) * 0.12 : 0) + p.jy + base;
      p.avatar.position.y = y;
      p.shadow.position.y = base + 0.02;
      // 아이디·말풍선도 캐릭터와 같이 뜨고 내려온다
      const top = p.model ? CHAR_H : 1.65;
      p.label.position.y = top + 0.18 + y;
      if (p.bubble) p.bubble.position.y = top + 0.75 + y;
      const sh = 1 / (1 + p.jy * 0.35);
      p.shadow.scale.set(sh, sh, sh);
      if (p.model) {
        // 걷기: 다리·팔 흔들기 (본 게임 모델 뼈대)
        const w = t * 10 + (mine ? 0 : hash(id) % 7);
        const qx = new THREE.Quaternion();
        const X = new THREE.Vector3(1, 0, 0);
        p.legs?.forEach(({ b, rest }, i) => b.quaternion.copy(rest).multiply(qx.setFromAxisAngle(X, walking ? Math.sin(w + i * Math.PI) * 0.55 : 0)));
        p.arms?.forEach(({ b, rest }, i) => b.quaternion.copy(rest).multiply(qx.setFromAxisAngle(X, walking ? Math.sin(w + (1 - i) * Math.PI) * 0.4 : 0)));
      }
      if (p.bubble && now > p.bubbleUntil) {
        p.g.remove(p.bubble);
        p.bubble.material.map.dispose();
        p.bubble.material.dispose();
        p.bubble = null;
      }
    }
    if (this.aim?.visible && this.aimDist != null) {
      const f = this.me.face;
      this.aim.position.set(this.me.x + Math.sin(f) * this.aimDist, 0.06, this.me.z + Math.cos(f) * this.aimDist);
    }
    // 물풍선 날아가기 (포물선)
    if (this.flying?.length) {
      for (const f of this.flying) {
        f.t += dt;
        const u = Math.min(1, f.t / f.dur);
        f.mesh.position.set(f.x + (f.tx - f.x) * u, f.y0 * (1 - u) + Math.sin(u * Math.PI) * 2.2, f.z + (f.tz - f.z) * u);
        f.mesh.rotation.x += dt * 6;
      }
      for (const f of this.flying.filter((x) => x.t >= x.dur)) this.scene.remove(f.mesh);
      this.flying = this.flying.filter((x) => x.t < x.dur);
    }
    // 물보라
    if (this.splashes?.length) {
      for (const sp of this.splashes) {
        sp.t += dt;
        const k = 1 + sp.t * 8;
        sp.ring.scale.set(k, k, k);
        sp.ring.material.opacity = Math.max(0, 0.85 - sp.t * 1.6);
        for (const d of sp.drops) {
          d.userData.v[1] -= 14 * dt;
          d.position.x += d.userData.v[0] * dt;
          d.position.y = Math.max(0.05, d.position.y + d.userData.v[1] * dt);
          d.position.z += d.userData.v[2] * dt;
        }
      }
      for (const sp of this.splashes.filter((x) => x.t > 0.6)) {
        this.scene.remove(sp.ring);
        for (const d of sp.drops) this.scene.remove(d);
      }
      this.splashes = this.splashes.filter((x) => x.t <= 0.6);
    }
    // 바닥 무기: 천천히 돌며 둥실
    if (this.items) for (const r of this.items.values()) if (!r.holder) {
      r.mesh.rotation.y = t * 0.8;
      r.mesh.position.y = (r.kind === 'shield' ? 0.05 : 0.15) + Math.sin(t * 2 + r.x) * 0.06;
    }
    this.winter?.update(dt, t, this.me);
    // 카메라: 내 뒤 위에서 따라감
    const me = this.me;
    this.camera.position.set(me.x, 6.2, me.z + 9.5);
    this.camera.lookAt(me.x, 1.4, me.z - 3);
    this.renderer.render(this.scene, this.camera);
  }
}
