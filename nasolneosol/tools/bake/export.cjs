const { chromium } = require('playwright');
const fs = require('fs');
eval(fs.readFileSync('park.cjs', 'utf8').split('(async () => {')[0]);
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const A = await signup(b, 'male', 1100, 650, false);
  await A.click('#btn-park-bots');
  for (let i = 0; i < 80; i++) { await A.waitForTimeout(1500); if (await A.evaluate(() => { const p = window.__nsnsScene?.props; return !!(p?.house_m && p?.lounge && p?.house_f && p?.tree && p?.sakura && p?.arch && p?.campfire); })) break; }
  await A.waitForTimeout(3000);
  const res = await A.evaluate(async () => {
    const THREE = await import('three');
    const s = window.__nsnsScene;
    s.scene.updateMatrixWorld(true);
    const out = [];
    const v = new THREE.Vector3();
    const m4 = new THREE.Matrix4();
    let skipped = 0, used = 0;
    const visible = (o) => { for (let p = o; p; p = p.parent) { if (!p.visible || p.userData?.noSnowTree || p.userData?.winterDecor) return false; } return true; };
    const push = (geo, mat) => {
      const pos = geo.attributes.position; const idx = geo.index;
      const n = idx ? idx.count : pos.count;
      for (let i = 0; i < n; i++) { const k = idx ? idx.getX(i) : i; v.fromBufferAttribute(pos, k).applyMatrix4(mat); out.push(v.x, v.y, v.z); }
    };
    s.scene.traverse((o) => {
      if (!o.isMesh || o.isSkinnedMesh || o === s.floor || o === s.sky || o === s.water || !visible(o)) return;
      if (o.material?.isMeshBasicMaterial || o.material?.isSpriteMaterial || o.material?.isShaderMaterial) return;
      const geo = o.geometry; if (!geo?.attributes?.position) return;
      if (!geo.boundingBox) geo.computeBoundingBox();
      const mats = [];
      if (o.isInstancedMesh) for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m4); mats.push(o.matrixWorld.clone().multiply(m4)); }
      else mats.push(o.matrixWorld);
      for (const M of mats) {
        const bb = geo.boundingBox.clone().applyMatrix4(M);
        if (bb.max.y < 0.15) { skipped++; continue; } // 땅에 붙은 납작한 것(돌판·러그·바닥)은 빼기
        if (bb.max.x < -112 || bb.min.x > 112 || bb.max.z < -102 || bb.min.z > 102) { skipped++; continue; }
        push(geo, M); used++;
      }
    });
    const f = new Float32Array(out);
    let bin = ''; const u8 = new Uint8Array(f.buffer);
    for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return { tris: out.length / 9, used, skipped, data: btoa(bin) };
  });
  fs.writeFileSync('bake/village.f32', Buffer.from(res.data, 'base64'));
  console.log('tris', res.tris, 'objs', res.used, 'skipped', res.skipped);
  await b.close();
})();
