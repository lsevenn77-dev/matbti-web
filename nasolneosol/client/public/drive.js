// 대기 중 드라이브: "준비"를 누르면 촬영지(솔로 마을)로 가는 해안도로를 달린다.
// - 운전 조작 없이 자동 주행. 길과 풍경이 계속 흘러가는 러닝머신 방식이라 대기가 길어도 끝이 없다.
// - 한 명 모일 때마다 "솔로 마을 ○km" 표지판이 지나간다.
// - 인원이 다 모이면 마을 입구 아치에 도착하는 장면을 보여 주고 게임으로 넘어간다.
// 외부 모델 없이 코드로만 그린다 (가볍게, 크레딧 0).

import * as THREE from 'three';

// 같이 가는 차 색 (색조 회전, 도 단위) — 0 은 원래 핑크
const HUES = [0, 150, 200, 260, 40, 110, 300, 180, 230, 20, 330, 80];
const CONVOY_GAP = 8.5; // 앞차 간격
const MY_X = 1.9;

const LEN = 240; // 풍경 한 바퀴 길이 (z)
const NEAR = 24; // 카메라 뒤로 이만큼 지나가면 앞쪽으로 되돌림

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true, ...opts });
}

function textTexture(lines, { w = 512, h = 256, bg = '#2f6f4f', fg = '#fff', border = '#fff', font = 'bold 64px sans-serif' } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = border;
  g.lineWidth = 12;
  g.strokeRect(10, 10, w - 20, h - 20);
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = font;
  lines.forEach((t, i) => g.fillText(t, w / 2, h / 2 + (i - (lines.length - 1) / 2) * (h / (lines.length + 0.6))));
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class DriveScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.active = false;
    this.speed = 14; // m/s 느낌
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog('#bfe3f5', 60, 200);
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 400);
    this.clock = new THREE.Clock();
    this.movers = []; // 흘러가는 풍경 { obj, wrap }
    this.convoy = []; // 같이 가는 다른 대기자 차 { obj, slot, x, z, leaving }
    this.carModel = null; // (예비) 3D 차 모델. 지금은 코드로 그린 차만 쓴다
    this.build();
    addEventListener('resize', () => this.resize());
  }

  build() {
    const s = this.scene;
    // 하늘 (세로 그라데이션)
    {
      const c = document.createElement('canvas');
      c.width = 2;
      c.height = 256;
      const g = c.getContext('2d');
      const gr = g.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, '#5fb4ec');
      gr.addColorStop(0.55, '#bfe3f5');
      gr.addColorStop(1, '#fde7c9');
      g.fillStyle = gr;
      g.fillRect(0, 0, 2, 256);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      s.background = t;
    }
    s.add(new THREE.HemisphereLight('#ffffff', '#6a8a6a', 1.1));
    const sun = new THREE.DirectionalLight('#fff3dc', 1.6);
    sun.position.set(-30, 40, -20);
    s.add(sun);
    // 해 (바다 위)
    const sunDisk = new THREE.Mesh(new THREE.CircleGeometry(9, 32), new THREE.MeshBasicMaterial({ color: '#fff4c2', fog: false }));
    sunDisk.position.set(-120, 30, -260);
    sunDisk.lookAt(0, 0, 0);
    s.add(sunDisk);

    // 바다: 왼쪽 넓게, 잔물결
    const seaGeo = new THREE.PlaneGeometry(260, 420, 52, 84);
    seaGeo.rotateX(-Math.PI / 2);
    this.seaBase = seaGeo.attributes.position.array.slice();
    this.sea = new THREE.Mesh(seaGeo, mat('#2f9fd8', { roughness: 0.35, metalness: 0.1 }));
    this.sea.position.set(-138, -0.6, -150);
    s.add(this.sea);
    // 모래사장
    const sand = new THREE.Mesh(new THREE.PlaneGeometry(9, 420), mat('#f1dcae'));
    sand.rotation.x = -Math.PI / 2;
    sand.position.set(-8.5, -0.25, -150);
    s.add(sand);
    // 도로
    const road = new THREE.Mesh(new THREE.PlaneGeometry(8, 420), mat('#5a5f66'));
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0, -150);
    s.add(road);
    for (const x of [-3.85, 3.85]) {
      const edge = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 420), new THREE.MeshBasicMaterial({ color: '#f4f4f0' }));
      edge.rotation.x = -Math.PI / 2;
      edge.position.set(x, 0.01, -150);
      s.add(edge);
    }
    // 풀밭 (오른쪽)
    const grass = new THREE.Mesh(new THREE.PlaneGeometry(120, 420), mat('#8cc56b'));
    grass.rotation.x = -Math.PI / 2;
    grass.position.set(64, -0.05, -150);
    s.add(grass);

    const rnd = (() => {
      let x = 7;
      return () => ((x = (x * 16807) % 2147483647) / 2147483647);
    })();
    const add = (obj, z) => {
      obj.position.z = z;
      s.add(obj);
      this.movers.push(obj);
      return obj;
    };
    // 중앙선 (노란 점선)
    const dashGeo = new THREE.PlaneGeometry(0.16, 3);
    const dashMat = new THREE.MeshBasicMaterial({ color: '#f2c94c' });
    for (let z = 0; z < LEN; z += 7) {
      const d = new THREE.Mesh(dashGeo, dashMat);
      d.rotation.x = -Math.PI / 2;
      d.position.set(0, 0.012, 0);
      add(d, -z);
    }
    // 가드레일 (바다 쪽)
    const postGeo = new THREE.BoxGeometry(0.15, 0.7, 0.15);
    const railGeo = new THREE.BoxGeometry(0.08, 0.14, 6);
    const white = mat('#e9ecef');
    for (let z = 0; z < LEN; z += 6) {
      const g = new THREE.Group();
      const p = new THREE.Mesh(postGeo, white);
      p.position.set(-4.4, 0.35, 0);
      const r = new THREE.Mesh(railGeo, white);
      r.position.set(-4.4, 0.62, -3);
      g.add(p, r);
      add(g, -z);
    }
    // 야자수·소나무·바위·언덕 (오른쪽), 파라솔 (모래사장)
    const trunk = mat('#8a5a36');
    const leaf = mat('#3f9a4f');
    const pine = mat('#2f7d4a');
    for (let z = 0; z < LEN; z += 9) {
      const g = new THREE.Group();
      const x = 7 + rnd() * 10;
      if (rnd() < 0.5) {
        const t = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 4.2, 6), trunk);
        t.position.set(x, 2.1, 0);
        t.rotation.z = (rnd() - 0.5) * 0.3;
        g.add(t);
        for (let i = 0; i < 5; i++) {
          const l = new THREE.Mesh(new THREE.ConeGeometry(0.5, 2.6, 4), leaf);
          l.position.set(x, 4.2, 0);
          l.rotation.set(Math.PI / 2.4, (i / 5) * Math.PI * 2, 0, 'YXZ');
          l.translateY(1.1);
          g.add(l);
        }
      } else {
        const t = new THREE.Mesh(new THREE.ConeGeometry(1.3, 3.6, 7), pine);
        t.position.set(x, 2.3, 0);
        const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 0.8, 6), trunk);
        tr.position.set(x, 0.4, 0);
        g.add(t, tr);
      }
      if (rnd() < 0.4) {
        const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.6 + rnd() * 0.6, 0), mat('#9a9a96'));
        rock.position.set(5.4 + rnd() * 1.5, 0.2, 2);
        g.add(rock);
      }
      if (rnd() < 0.25) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2, 5), white);
        pole.position.set(-9 - rnd() * 2, 1, 0);
        const top = new THREE.Mesh(new THREE.ConeGeometry(1.2, 0.5, 8), mat(rnd() < 0.5 ? '#ff7a7a' : '#ffd166'));
        top.position.set(pole.position.x, 2.1, 0);
        g.add(pole, top);
      }
      add(g, -z - rnd() * 4);
    }
    // 먼 언덕
    for (let z = 0; z < LEN; z += 30) {
      const hill = new THREE.Mesh(new THREE.SphereGeometry(14 + rnd() * 8, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), mat(rnd() < 0.5 ? '#79b45c' : '#6aa653'));
      hill.position.set(34 + rnd() * 20, -1, 0);
      hill.scale.y = 0.5 + rnd() * 0.3;
      add(hill, -z);
    }
    // 가로등 (오른쪽)
    for (let z = 0; z < LEN; z += 24) {
      const g = new THREE.Group();
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 4.2, 6), mat('#4a4f57'));
      p.position.set(4.6, 2.1, 0);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 0.08), mat('#4a4f57'));
      arm.position.set(4.1, 4.15, 0);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.12, 0.25), new THREE.MeshBasicMaterial({ color: '#fff3c4' }));
      lamp.position.set(3.6, 4.05, 0);
      g.add(p, arm, lamp);
      add(g, -z - 12);
    }
    // 갈매기
    this.gulls = [];
    const gm = new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide });
    for (let i = 0; i < 5; i++) {
      const g = new THREE.Group();
      for (const sx of [-1, 1]) {
        const w = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.12), gm);
        w.position.x = sx * 0.33;
        w.rotation.z = sx * 0.35;
        g.add(w);
      }
      g.position.set(-10 - rnd() * 25, 7 + rnd() * 5, -20 - rnd() * 60);
      g.userData.ph = rnd() * 6;
      s.add(g);
      this.gulls.push(g);
    }

    this.car = this.makeCar();
    this.car.position.set(1.9, 0, 0);
    s.add(this.car);
  }

  /** 코드로 만든 귀여운 차 */
  makeCar(color = '#ff6f91') {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.7, 3.8), mat(color, { roughness: 0.45 }));
    body.position.y = 0.65;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.65, 2), mat('#fdf7f2', { roughness: 0.5 }));
    cabin.position.set(0, 1.3, 0.25);
    const glass = mat('#3b5a7a', { roughness: 0.15, metalness: 0.3 });
    const wf = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.48, 0.05), glass);
    wf.position.set(0, 1.32, -0.77);
    wf.rotation.x = -0.25;
    const wb = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.45, 0.05), glass);
    wb.position.set(0, 1.32, 1.27);
    const sideL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.42, 1.6), glass);
    sideL.position.set(-0.81, 1.33, 0.25);
    const sideR = sideL.clone();
    sideR.position.x = 0.81;
    const tail = new THREE.MeshBasicMaterial({ color: '#ff3b3b' });
    for (const x of [-0.7, 0.7]) {
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.16, 0.05), tail);
      l.position.set(x, 0.8, 1.92);
      g.add(l);
    }
    // 번호판
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.2), new THREE.MeshBasicMaterial({ map: textTexture(['솔로 1004'], { w: 256, h: 72, bg: '#ffffff', fg: '#222', border: '#222', font: 'bold 40px sans-serif' }) }));
    plate.position.set(0, 0.55, 1.91);
    g.add(body, cabin, wf, wb, sideL, sideR, plate);
    const wheels = [];
    g.userData.wheels = wheels;
    const wg = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 14);
    wg.rotateZ(Math.PI / 2);
    const wm = mat('#2b2b2b');
    for (const [x, z] of [[-0.95, -1.2], [0.95, -1.2], [-0.95, 1.25], [0.95, 1.25]]) {
      const w = new THREE.Mesh(wg, wm);
      w.position.set(x, 0.36, z);
      g.add(w);
      wheels.push(w);
    }
    return g;
  }

  /** 지나가는 표지판 "솔로 마을 ○km" */
  passSign(km) {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3, 6), mat('#9aa1a9'));
    pole.position.set(5.2, 1.5, 0);
    const board = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.6), new THREE.MeshBasicMaterial({ map: textTexture(['솔로 마을', `${km} km ↑`]) }));
    board.position.set(5.2, 3.4, 0);
    g.add(pole, board);
    g.position.z = -90;
    g.userData.once = true;
    this.scene.add(g);
    this.movers.push(g);
  }

  /** 모인 인원 반영. 늘어날 때마다 표지판 */
  setProgress(have, need) {
    const left = Math.max(0, need - have);
    if (this.lastHave != null && have > this.lastHave && left > 0) this.passSign(left * 2);
    this.lastHave = have;
    this.setConvoy(Math.max(0, have - 1));
  }

  /** 같이 가는 차 수 맞추기 (나를 뺀 대기 인원) */
  setConvoy(n) {
    n = Math.min(n, HUES.length - 1);
    const alive = this.convoy.filter((c) => !c.leaving);
    let spawned = 0;
    while (alive.length < n) {
      const slot = alive.length;
      const obj = this.makeVehicle(HUES[(slot + 1) % HUES.length]);
      // 뒤에서 옆 차선으로 추월해 들어온다 (처음 시작할 때는 바로 제자리)
      const first = this.lastConvoyN == null;
      // 여러 대가 한꺼번에 들어오면 뒤로 간격을 두고 차례로 추월
      const c = { obj, slot, x: first ? MY_X : -1.9, z: first ? -CONVOY_GAP * (slot + 1) : 14 + spawned++ * 7, leaving: false };
      obj.position.set(c.x, 0, c.z);
      this.scene.add(obj);
      this.convoy.push(c);
      alive.push(c);
    }
    while (alive.length > n) {
      const c = alive.pop();
      c.leaving = true; // 대기 취소: 앞으로 빠르게 달려 사라짐
    }
    this.lastConvoyN = n;
  }

  /** 차 한 대: 3D 모델이 있으면 그 복제 + 색조, 없으면 코드로 그린 차 */
  makeVehicle(hue = 0) {
    if (!this.carModel) {
      const colors = ['#ff6f91', '#6fd6b3', '#74b9ff', '#b39ddb', '#ffd166', '#a3d977', '#ff9ecb', '#7ad7f0', '#9aa8ff', '#ffb37a', '#f78fb3', '#c5e17a'];
      const g = this.makeCar(colors[Math.round(hue / 30) % colors.length]);
      g.userData.procedural = true;
      return g;
    }
    const g = this.carModel.clone(true);
    if (hue) {
      g.traverse((o) => {
        if (!o.isMesh) return;
        o.material = o.material.clone();
        const rad = (hue * Math.PI) / 180;
        o.material.onBeforeCompile = (sh) => {
          sh.uniforms.uHue = { value: rad };
          sh.fragmentShader = 'uniform float uHue;\n' + sh.fragmentShader.replace(
            '#include <map_fragment>',
            `#include <map_fragment>
            {
              // 색조 회전 (YIQ). 흰색·회색(크롬·바퀴)은 거의 그대로
              const mat3 toY = mat3(0.299, 0.596, 0.211, 0.587, -0.274, -0.523, 0.114, -0.322, 0.312);
              const mat3 toR = mat3(1.0, 1.0, 1.0, 0.956, -0.272, -1.106, 0.621, -0.647, 1.703);
              vec3 yiq = toY * diffuseColor.rgb;
              float c = cos(uHue), s = sin(uHue);
              yiq.yz = mat2(c, s, -s, c) * yiq.yz;
              diffuseColor.rgb = clamp(toR * yiq, 0.0, 1.0);
            }`,
          );
        };
        o.material.customProgramCacheKey = () => `hue${hue}`;
      });
    }
    return g;
  }


  start() {
    if (this.active) return;
    this.active = true;
    this.arriving = false;
    this.lastHave = null;
    this.speed = 14;
    this.car.position.z = 0;
    for (const c of this.convoy) this.scene.remove(c.obj);
    this.convoy = [];
    this.lastConvoyN = null;
    this.clock.getDelta();
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  stop() {
    this.active = false;
    this.renderer.setAnimationLoop(null);
    if (this.gate) {
      this.scene.remove(this.gate);
      this.movers = this.movers.filter((m) => m !== this.gate);
      this.gate = null;
    }
  }

  /** 도착: 마을 입구 아치가 다가오고 차가 멈춘다. 끝나면 done() */
  arrive(done) {
    if (this.arriving) return;
    this.arriving = true;
    const g = new THREE.Group();
    const wood = mat('#b5763f');
    for (const x of [-5, 5]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.6, 6, 0.6), wood);
      p.position.set(x, 3, 0);
      g.add(p);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(11.4, 1.8, 0.5), new THREE.MeshStandardMaterial({ map: textTexture(['💗 솔로 마을 💗'], { w: 1024, h: 160, bg: '#c96b8d', font: 'bold 92px sans-serif' }) }));
    beam.position.set(0, 6.4, 0);
    g.add(beam);
    g.position.z = -45;
    g.userData.once = true;
    this.scene.add(g);
    this.movers.push(g);
    this.gate = g;
    this.arriveT = 0;
    this.onArrived = done;
  }

  resize() {
    const w = this.canvas.clientWidth || innerWidth;
    const h = this.canvas.clientHeight || innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // 세로 화면에서는 조금 더 멀리서 보여 준다
    this.camera.fov = w < h ? 68 : 55;
    this.camera.updateProjectionMatrix();
  }

  frame() {
    const dt = Math.min(0.05, this.clock.getDelta());
    const t = this.clock.elapsedTime;
    if (this.arriving) {
      // 아치까지 남은 거리로 속도를 줄여 아치 바로 앞에 멈춘다
      this.arriveT += dt;
      const gateZ = this.gate.position.z;
      const remain = Math.max(0, -gateZ - 6);
      this.speed = Math.min(14, Math.max(0, remain * 1.6));
      if (remain < 0.3 && this.onArrived) {
        const cb = this.onArrived;
        this.onArrived = null;
        setTimeout(cb, 700);
      }
    }
    const dz = this.speed * dt;
    for (const m of this.movers) {
      m.position.z += dz;
      if (m.position.z > NEAR) {
        if (m.userData.once) {
          this.scene.remove(m);
          m.userData.dead = true;
        } else m.position.z -= LEN;
      }
    }
    this.movers = this.movers.filter((m) => !m.userData.dead);
    // 바다 물결
    const p = this.sea.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = this.seaBase[i * 3];
      const z = this.seaBase[i * 3 + 2];
      p.array[i * 3 + 1] = Math.sin(x * 0.15 + t * 1.3) * 0.18 + Math.cos(z * 0.12 + t * 0.9) * 0.18;
    }
    p.needsUpdate = true;
    // 차: 바퀴 회전(코드로 그린 차)·살짝 흔들림
    for (const o of [this.car, ...this.convoy.map((c) => c.obj)]) for (const w of o.userData.wheels ?? []) w.rotation.x -= (dz + 0.0001) / 0.36;
    this.car.position.y = this.speed > 0.5 ? Math.abs(Math.sin(t * 9)) * 0.03 : 0;
    this.car.rotation.y = Math.sin(t * 0.6) * 0.015;
    this.car.position.x = MY_X + Math.sin(t * 0.35) * 0.15;
    // 같이 가는 차들: 자기 자리(앞쪽 줄)로 추월해 들어오고, 도착·취소 때는 앞으로 빠져나감
    for (const c of this.convoy) {
      const goAway = c.leaving || this.arriving;
      const tz = goAway ? c.z - 30 : -CONVOY_GAP * (c.slot + 1);
      const passing = c.z > tz + 2;
      const tx = goAway ? (c.leaving ? -1.9 : MY_X) : passing && c.z > -4 ? -1.9 : MY_X;
      const vz = goAway ? (this.arriving ? 16 : 22) : 9;
      c.z += Math.sign(tz - c.z) * Math.min(Math.abs(tz - c.z), vz * dt);
      c.x += (tx - c.x) * Math.min(1, dt * 1.8);
      c.obj.position.set(c.x + Math.sin(t * 0.4 + c.slot) * 0.12, Math.abs(Math.sin(t * 9 + c.slot)) * 0.03, c.z);
      c.obj.rotation.y = (c.x - tx) * 0.12;
      if (goAway && c.z < -140) {
        this.scene.remove(c.obj);
        c.dead = true;
      }
    }
    this.convoy = this.convoy.filter((c) => !c.dead);
    // 갈매기
    for (const g of this.gulls) {
      g.position.x += Math.sin(t * 0.3 + g.userData.ph) * dt * 2;
      g.children[0].rotation.z = 0.35 + Math.sin(t * 6 + g.userData.ph) * 0.4;
      g.children[1].rotation.z = -g.children[0].rotation.z;
    }
    // 카메라: 차 뒤 위에서 따라감
    const cx = this.car.position.x;
    this.camera.position.set(cx - 0.6, 3.4 + Math.sin(t * 0.5) * 0.08, 8.5);
    this.camera.lookAt(cx - 0.8, 1.2, -8);
    this.renderer.render(this.scene, this.camera);
  }
}
