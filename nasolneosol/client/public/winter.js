// 겨울 효과 (모델 새로 만들지 않고 코드로만): 위를 향한 면에 쌓인 눈 · 내리는 눈 · 발자국 · 입김 · 겨울 하늘
// 12~2월(한국 시간)에 자동으로 켜진다. 주소에 ?winter=1 / ?winter=0 으로 강제할 수 있다.

import * as THREE from 'three';

export function isWinter(now = new Date()) {
  const q = new URLSearchParams(location.search).get('winter');
  if (q === '1') return true;
  if (q === '0') return false;
  const m = new Date(now.getTime() + 9 * 3600 * 1000).getUTCMonth(); // 한국 시간 기준 월 (0=1월)
  return m === 11 || m === 0 || m === 1;
}

const SNOW_COLOR = new THREE.Color('#f4f8fc');

function dotTexture(inner, outer) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, inner);
  gr.addColorStop(1, outer);
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Winter {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    this.scene = scene;
    this.patched = new WeakSet();
    this.uniform = { value: 1 }; // 눈 덮임 정도 (0~1)
    // 건물 안(바닥·가구)은 눈 없음: 사각형 (minX, minZ, maxX, maxZ) 과 지붕 아래 높이
    this.indoor = { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, 0)) };
    this.indoorH = { value: 0 };
    this.patchT = 0;
    this.makeSnowfall();
    this.makeFootprints();
    this.puffs = [];
    this.puffTex = dotTexture('rgba(255,255,255,0.85)', 'rgba(255,255,255,0)');
  }

  /** 겨울 하늘·안개·조명 */
  setMood({ hemi, sun } = {}) {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 256;
    const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, '#9fb6cc');
    gr.addColorStop(0.6, '#dbe6f0');
    gr.addColorStop(1, '#f3f6fa');
    g.fillStyle = gr;
    g.fillRect(0, 0, 2, 256);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    this.scene.background = t;
    this.scene.fog = new THREE.Fog('#e6edf4', 35, 105);
    if (hemi) {
      hemi.color.set('#f2f6ff');
      hemi.groundColor.set('#b9c8d8');
      hemi.intensity = 1.45;
    }
    if (sun) {
      sun.color.set('#e8f0ff');
      sun.intensity = 1.0;
    }
  }

  /** 위를 향한 면을 하얗게 (지붕·나무·벤치·잔디). 캐릭터·눈 제외 표시가 있는 재질은 그대로 */
  patch(root) {
    const walk = (o) => {
      if (o.userData?.noSnowTree) return; // 캐릭터 전체(모자·머리 장식 포함)는 건너뜀
      for (const ch of o.children) walk(ch);
      this.patchMesh(o);
    };
    walk(root);
  }

  patchMesh(o) {
    {
      if (!o.isMesh || o.isSkinnedMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m || this.patched.has(m) || m.userData?.noSnow) continue;
        if (!(m.isMeshLambertMaterial || m.isMeshStandardMaterial || m.isMeshPhongMaterial)) continue;
        this.patched.add(m);
        const prev = m.onBeforeCompile;
        m.onBeforeCompile = (sh, r) => {
          prev?.call(m, sh, r);
          sh.uniforms.uSnow = this.uniform;
          sh.uniforms.uIndoor = this.indoor;
          sh.uniforms.uIndoorH = this.indoorH;
          sh.vertexShader = 'varying float vSnowY;\nvarying vec3 vSnowW;\n' + sh.vertexShader.replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            {
              vec3 sn = objectNormal;
              vec4 sp = vec4(transformed, 1.0);
              #ifdef USE_INSTANCING
                sn = mat3(instanceMatrix) * sn;
                sp = instanceMatrix * sp;
              #endif
              vSnowY = normalize(mat3(modelMatrix) * sn).y;
              vSnowW = (modelMatrix * sp).xyz;
            }`,
          );
          sh.fragmentShader = 'uniform float uSnow;\nuniform vec4 uIndoor[4];\nuniform float uIndoorH;\nvarying float vSnowY;\nvarying vec3 vSnowW;\n' + sh.fragmentShader.replace(
            '#include <color_fragment>',
            `#include <color_fragment>
            {
              // 가장자리를 살짝 들쭉날쭉하게 (눈이 고르게 쌓이지 않은 느낌)
              float n = sin(vSnowW.x * 3.1) * sin(vSnowW.z * 2.7) * 0.08;
              float k = smoothstep(0.45 + n, 0.75 + n, vSnowY) * uSnow;
              for (int i = 0; i < 4; i++) {
                vec4 r = uIndoor[i];
                if (vSnowW.y > 0.03 && vSnowW.y < uIndoorH && vSnowW.x > r.x && vSnowW.x < r.z && vSnowW.z > r.y && vSnowW.z < r.w) k = 0.0;
              }
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${SNOW_COLOR.r.toFixed(3)}, ${SNOW_COLOR.g.toFixed(3)}, ${SNOW_COLOR.b.toFixed(3)}), k);
            }`,
          );
        };
        // 원래 셰이더 조각(랜턴 불빛 등)이 다른 재질과 섞이지 않게 원래 키에 덧붙인다
        const prevKey = Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey') ? m.customProgramCacheKey : null;
        const prevSrc = prev ? prev.toString() : '';
        m.customProgramCacheKey = () => (prevKey ? prevKey.call(m) : prevSrc) + '|snow';
        m.needsUpdate = true;
      }
    }
  }

  // ── 내리는 눈 ──
  makeSnowfall() {
    const N = 2200;
    this.box = { w: 60, h: 22, d: 60 };
    const pos = new Float32Array(N * 3);
    this.drift = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (Math.random() - 0.5) * this.box.w;
      pos[i * 3 + 1] = Math.random() * this.box.h;
      pos[i * 3 + 2] = (Math.random() - 0.5) * this.box.d;
      this.drift[i] = Math.random() * Math.PI * 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.snow = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.16, map: dotTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)'), transparent: true, depthWrite: false, fog: true }));
    this.snow.frustumCulled = false;
    this.scene.add(this.snow);
  }

  // ── 발자국 (최대 400개, 오래된 것부터 다시 씀, 25초에 걸쳐 눈색으로 옅어짐) ──
  makeFootprints() {
    this.FP_N = 400;
    const geo = new THREE.CircleGeometry(0.1, 10);
    geo.scale(1, 1.7, 1);
    geo.rotateX(-Math.PI / 2);
    this.fp = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), this.FP_N);
    this.fp.userData.noSnow = true;
    this.fp.frustumCulled = false;
    const hide = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.FP_N; i++) {
      this.fp.setMatrixAt(i, hide);
      this.fp.setColorAt(i, SNOW_COLOR);
    }
    this.fpBorn = new Float32Array(this.FP_N).fill(-1e9);
    this.fpNext = 0;
    this.scene.add(this.fp);
    this.fpTmp = { m: new THREE.Matrix4(), q: new THREE.Quaternion(), c: new THREE.Color(), up: new THREE.Vector3(0, 1, 0) };
  }

  stamp(x, z, face, y, now) {
    const i = this.fpNext;
    this.fpNext = (this.fpNext + 1) % this.FP_N;
    const { m, q, up } = this.fpTmp;
    q.setFromAxisAngle(up, face);
    m.compose(new THREE.Vector3(x, y + 0.025, z), q, new THREE.Vector3(1, 1, 1));
    this.fp.setMatrixAt(i, m);
    this.fpBorn[i] = now;
    this.fp.instanceMatrix.needsUpdate = true;
  }

  /** 건물 안 사각형들 (최대 4개). h: 이 높이 아래만 눈 없음 (지붕은 눈) */
  setIndoor(rects, h) {
    this.indoor.value.forEach((v, i) => {
      const r = rects[i];
      if (r) v.set(r.minX, r.minZ, r.maxX, r.maxZ);
      else v.set(0, 0, 0, 0);
    });
    this.indoorH.value = h;
  }

  isIndoor(x, z) {
    return this.indoor.value.some((r) => x > r.x && x < r.z && z > r.y && z < r.w);
  }

  /** 걷는 사람 발밑에 좌우 번갈아 발자국 */
  walkPrints(key, pos, face, onGround, now, state) {
    const s = (state[key] ??= { x: pos.x, z: pos.z, side: 1 });
    const d = Math.hypot(pos.x - s.x, pos.z - s.z);
    if (d > 3) {
      s.x = pos.x;
      s.z = pos.z;
      return;
    }
    if (!onGround || d < 0.55) return;
    s.x = pos.x;
    s.z = pos.z;
    s.side = -s.side;
    const ox = Math.cos(face) * 0.13 * s.side;
    const oz = -Math.sin(face) * 0.13 * s.side;
    this.stamp(pos.x + ox, pos.z + oz, face, pos.y ?? 0, now);
  }

  /** 입김: 머리 앞에서 하얀 김이 피어올라 사라짐 */
  breath(x, y, z, face) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.puffTex, transparent: true, depthWrite: false, opacity: 0.7 }));
    sp.position.set(x + Math.sin(face) * 0.35, y, z + Math.cos(face) * 0.35);
    sp.scale.setScalar(0.18);
    this.scene.add(sp);
    this.puffs.push({ sp, t: 0, vx: Math.sin(face) * 0.3, vz: Math.cos(face) * 0.3 });
  }

  /** 매 프레임 (center: 눈 상자 중심 = 카메라가 보는 곳) */
  update(dt, t, center) {
    // 새로 불러온 모델에도 눈 입히기 (1초마다 훑음)
    this.patchT += dt;
    if (this.patchT > 1) {
      this.patchT = 0;
      this.patch(this.scene);
    }
    // 내리는 눈: 카메라 주변 상자 안에서 순환
    const p = this.snow.geometry.attributes.position;
    const { w, h, d } = this.box;
    for (let i = 0; i < p.count; i++) {
      let y = p.array[i * 3 + 1] - dt * (1.1 + (i % 5) * 0.12);
      if (y < 0) y += h;
      p.array[i * 3 + 1] = y;
      p.array[i * 3] += Math.sin(t * 0.8 + this.drift[i]) * dt * 0.35;
    }
    p.needsUpdate = true;
    this.snow.position.set(center.x, 0, center.z);
    // 발자국 옅어짐
    const now = performance.now();
    if ((this.fadeT = (this.fadeT ?? 0) + dt) > 0.5) {
      this.fadeT = 0;
      const { c } = this.fpTmp;
      for (let i = 0; i < this.FP_N; i++) {
        const age = (now - this.fpBorn[i]) / 25000;
        if (age > 1.2) continue;
        c.set('#b7c4d4').lerp(SNOW_COLOR, Math.min(1, Math.max(0, age)));
        this.fp.setColorAt(i, c);
      }
      this.fp.instanceColor.needsUpdate = true;
    }
    // 입김
    for (const pf of this.puffs) {
      pf.t += dt;
      pf.sp.position.x += pf.vx * dt;
      pf.sp.position.z += pf.vz * dt;
      pf.sp.position.y += dt * 0.25;
      pf.sp.scale.setScalar(0.18 + pf.t * 0.5);
      pf.sp.material.opacity = Math.max(0, 0.7 - pf.t * 0.9);
    }
    for (const pf of this.puffs.filter((x) => x.t > 0.8)) {
      this.scene.remove(pf.sp);
      pf.sp.material.dispose();
    }
    this.puffs = this.puffs.filter((x) => x.t <= 0.8);
  }
}
