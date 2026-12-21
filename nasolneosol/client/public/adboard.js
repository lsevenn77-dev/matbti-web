// 광고 배너 간판 (게임 마을·대기 공원 공용)
// 광고를 넣으려면 /ads/ads.json 의 image 에 그림 주소(가로:세로 = 16:9 권장, 예: /ads/banner.webp)를 넣는다.
// 오른쪽 간판(대기 공원·게임 마을)은 image2 를 쓴다 (없으면 image 와 같은 그림).
// image 가 없으면 "광고 자리" 기본 그림을 보여 준다.
import * as THREE from 'three';

const W = 3.2; // 간판 그림 너비 (m)
const H = 1.8; // 높이 (16:9)

let config = null;
function loadConfig() {
  config ??= fetch('/ads/ads.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  return config;
}

// 간판마다 다른 광고를 넣을 수 있다. 같은 그림이 걸린 간판끼리만 텍스처 하나를 함께 쓴다 (주소 → Promise<텍스처>)
const adTextures = new Map();
function adTexture(url) {
  if (!adTextures.has(url)) {
    adTextures.set(url, new THREE.TextureLoader().loadAsync(url).then((tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      return tex;
    }));
    adTextures.get(url).catch(() => adTextures.delete(url)); // 못 받으면 다음에 다시
  }
  return adTextures.get(url);
}
let placeholder = null;

/** 기본 "광고 자리" 그림 */
function placeholderTexture() {
  if (placeholder) return placeholder;
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 576;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 1024, 576);
  grad.addColorStop(0, '#ffe3ee');
  grad.addColorStop(1, '#efe0ff');
  g.fillStyle = grad;
  g.fillRect(0, 0, 1024, 576);
  g.strokeStyle = '#e8457a';
  g.lineWidth = 14;
  g.setLineDash([36, 22]);
  g.strokeRect(34, 34, 956, 508);
  g.setLineDash([]);
  g.fillStyle = '#e8457a';
  g.textAlign = 'center';
  g.font = '900 120px "Cafe24Ssurround", "Pretendard", sans-serif';
  g.fillText('광고 자리', 512, 250);
  g.fillStyle = '#6b3a55';
  g.font = '700 58px "Pretendard", sans-serif';
  g.fillText('이곳에 광고하세요!', 512, 352);
  g.font = '600 40px "Pretendard", sans-serif';
  g.fillStyle = '#8a5a72';
  g.fillText('광고 문의 · 사이트 아래 고객센터', 512, 440);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return (placeholder = t);
}

/**
 * 간판 하나 만들기. 앞면이 +z 방향. 바닥에서 그림 아래까지 1.1m.
 * @param {{ slot?: number }} o  slot 2 = 두 번째 간판 (ads.json 의 image2)
 * @returns {THREE.Group}
 */
export function makeAdBoard({ wood = '#8a5530', frame = '#ffffff', slot = 1 } = {}) {
  const g = new THREE.Group();
  g.name = 'adboard';
  const woodM = new THREE.MeshLambertMaterial({ color: wood });
  for (const sx of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.1 + H + 0.1, 0.16), woodM);
    post.position.set(sx * (W / 2 + 0.05), (1.1 + H + 0.1) / 2, -0.06);
    post.castShadow = true;
    g.add(post);
  }
  const back = new THREE.Mesh(new THREE.BoxGeometry(W + 0.22, H + 0.22, 0.08), new THREE.MeshLambertMaterial({ color: frame }));
  back.position.set(0, 1.1 + H / 2, -0.06);
  back.castShadow = true;
  g.add(back);
  const faceM = new THREE.MeshBasicMaterial({ map: placeholderTexture(), toneMapped: false });
  faceM.userData.noSnow = true;
  const face = new THREE.Mesh(new THREE.PlaneGeometry(W, H), faceM);
  face.position.set(0, 1.1 + H / 2, -0.01);
  g.add(face);
  // 지붕 (눈이 쌓여 보이는 작은 처마)
  const roof = new THREE.Mesh(new THREE.BoxGeometry(W + 0.5, 0.1, 0.4), woodM);
  roof.position.set(0, 1.1 + H + 0.16, -0.04);
  g.add(roof);
  loadConfig().then((cfg) => {
    const image = (slot === 2 && cfg?.image2) || cfg?.image;
    if (!image) return;
    adTexture(image).then((tex) => {
      faceM.map?.dispose();
      faceM.map = tex;
      faceM.needsUpdate = true;
    }).catch(() => {}); // 광고 그림을 못 받으면 기본 그림 그대로
  });
  return g;
}

/** 충돌용 반지름 (원으로 막을 때) */
export const AD_BOARD_HALF_W = W / 2 + 0.15;
