// 공원 대기실 화면: 대기 중인 사람들이 넓은 공원에서 걷고 점프하고 채팅한다 (배그 대기 섬처럼).
// 많은 인원을 위해 가볍게 그린다: 도형 캐릭터, 그림자 없음, 나무는 InstancedMesh, 해상도 상한 1.5.

import * as THREE from 'three';

const B = 48; // 공원 범위 (서버 PARK 와 같게)
const SPEED = 6;
const COLORS = { male: ['#5b8def', '#3fb6a8', '#7a83ff', '#4aa3df', '#5cc48a'], female: ['#ff7aa2', '#ff9a6b', '#c77dff', '#ff6f91', '#f7b84b'] };
const hash = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

function labelSprite(text, { bg = 'rgba(255,255,255,.92)', fg = '#333', size = 30, maxW = 360 } = {}) {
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
  constructor(canvas) {
    this.canvas = canvas;
    this.active = false;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#bfe6ff');
    this.scene.fog = new THREE.Fog('#bfe6ff', 45, 110);
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 250);
    this.clock = new THREE.Clock();
    this.people = new Map(); // id → { g, body, label, bubble, bubbleUntil, tx, tz, face, jumpT }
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
    addEventListener('resize', () => this.resize());
  }

  build() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight('#ffffff', '#7fae6a', 1.25));
    const sun = new THREE.DirectionalLight('#fff4dd', 1.1);
    sun.position.set(20, 40, 15);
    s.add(sun);
    const lam = (c) => new THREE.MeshLambertMaterial({ color: c });
    // 잔디
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(B * 2 + 40, B * 2 + 40), lam('#8fd16f'));
    ground.rotation.x = -Math.PI / 2;
    s.add(ground);
    // 산책로 (십자 + 원형)
    const path = lam('#ead9b0');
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
    const water = new THREE.Mesh(new THREE.CircleGeometry(3.6, 24), lam('#6cc3f0'));
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.62;
    const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.5, 1.8, 10), lam('#d9d4cc'));
    spout.position.y = 1.2;
    s.add(basin, water, spout);
    this.obstacles = [{ x: 0, z: 0, r: 4.6 }];
    // 연못
    const pond = new THREE.Mesh(new THREE.CircleGeometry(7, 28), lam('#5cb8e6'));
    pond.rotation.x = -Math.PI / 2;
    pond.position.set(-28, 0.015, -26);
    s.add(pond);
    this.obstacles.push({ x: -28, z: -26, r: 7.2 });
    // 벤치
    const wood = lam('#b5793f');
    for (const [x, z, ry] of [[6, 20, 0], [-6, 20, 0], [20, 6, Math.PI / 2], [20, -6, Math.PI / 2], [-20, 6, Math.PI / 2], [-20, -6, Math.PI / 2], [6, -20, 0], [-6, -20, 0]]) {
      const b = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.12, 0.6), wood);
      seat.position.y = 0.45;
      const back = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.5, 0.1), wood);
      back.position.set(0, 0.75, -0.28);
      b.add(seat, back);
      b.position.set(x, 0, z);
      b.rotation.y = ry;
      s.add(b);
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
    s.add(trunk, leaf1, leaf2);
    // 울타리
    const posts = [];
    for (let t = -B; t <= B; t += 3) posts.push([t, -B - 1], [t, B + 1], [-B - 1, t], [B + 1, t]);
    const fence = new THREE.InstancedMesh(new THREE.BoxGeometry(0.25, 1, 0.25), lam('#f2efe8'), posts.length);
    posts.forEach(([x, z], i) => fence.setMatrixAt(i, m4.makeTranslation(x, 0.5, z)));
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
    const label = labelSprite(m.name, { fg: m.gender === 'female' ? '#d6456e' : '#3a62c9', size: 26 });
    label.position.y = 2.05;
    const avatar = new THREE.Group();
    avatar.add(body, head);
    g.add(avatar, shadow, label);
    g.position.set(m.x, 0, m.z);
    this.scene.add(g);
    this.people.set(m.id, { g, avatar, label, bubble: null, bubbleUntil: 0, tx: m.x, tz: m.z, face: m.face ?? 0, jumpT: 0 });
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
  }

  setState(meId, members) {
    for (const id of [...this.people.keys()]) this.removePerson(id);
    this.meId = meId;
    for (const m of members) this.addPerson(m);
    const me = members.find((m) => m.id === meId);
    if (me) this.me = { x: me.x, z: me.z, face: me.face };
  }

  applyTick(list) {
    for (const [id, x, z, face] of list) {
      if (id === this.meId) continue;
      const p = this.people.get(id);
      if (!p) continue;
      p.tx = x;
      p.tz = z;
      p.face = face;
    }
  }

  jump(id) {
    const p = this.people.get(id);
    if (p && p.jumpT <= 0) p.jumpT = 0.55;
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
    p.bubble.position.y = 2.6;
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
  moveMe(dx, dz, dt) {
    const m = this.me;
    if (!dx && !dz) return null;
    m.x = Math.max(-B, Math.min(B, m.x + dx * SPEED * dt));
    m.z = Math.max(-B, Math.min(B, m.z + dz * SPEED * dt));
    for (const o of this.obstacles) {
      const ddx = m.x - o.x;
      const ddz = m.z - o.z;
      const d = Math.hypot(ddx, ddz);
      const r = o.r + 0.35;
      if (d < r && d > 1e-4) {
        m.x = o.x + (ddx / d) * r;
        m.z = o.z + (ddz / d) * r;
      }
    }
    m.face = Math.atan2(dx, dz);
    return m;
  }

  frame() {
    const dt = Math.min(0.05, this.clock.getDelta());
    const t = this.clock.elapsedTime;
    const moved = this.moveMe(this.input.x, this.input.z, dt);
    if (moved) this.onMove?.(moved);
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
      }
      const face = mine ? this.me.face : p.face;
      let diff = face - p.avatar.rotation.y;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      p.avatar.rotation.y += diff * Math.min(1, dt * 10);
      let y = walking ? Math.abs(Math.sin(t * 12 + (mine ? 0 : hash(id)))) * 0.12 : 0;
      if (p.jumpT > 0) {
        p.jumpT = Math.max(0, p.jumpT - dt);
        y += Math.sin(Math.PI * (1 - p.jumpT / 0.55)) * 1.2;
      }
      p.avatar.position.y = y;
      if (p.bubble && now > p.bubbleUntil) {
        p.g.remove(p.bubble);
        p.bubble.material.map.dispose();
        p.bubble.material.dispose();
        p.bubble = null;
      }
    }
    // 카메라: 내 뒤 위에서 따라감
    const me = this.me;
    this.camera.position.set(me.x, 9, me.z + 11);
    this.camera.lookAt(me.x, 1, me.z - 2);
    this.renderer.render(this.scene, this.camera);
  }
}
