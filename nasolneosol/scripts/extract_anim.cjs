// 리깅된 GLB 에서 애니메이션만 떼어 작은 GLB 로 저장 (뼈대 노드 + 회전 트랙 + 골반 위치 트랙)
// 사용: node scripts/extract_anim.cjs 입력.glb 출력.glb [이름]
// 캐릭터 12명은 같은 생성기 뼈대(이름 24개 동일)라, 한 명에게서 뽑은 춤을 모두에게 쓸 수 있다.
const fs = require('fs');
const [, , src, dst, name] = process.argv;
const buf = fs.readFileSync(src);
const jlen = buf.readUInt32LE(12);
const j = JSON.parse(buf.slice(20, 20 + jlen).toString());
const binStart = 20 + jlen + 8;
const bin = buf.slice(binStart, binStart + buf.readUInt32LE(20 + jlen));
const anim = j.animations[0];

// 쓸 노드: 애니메이션 대상 + 그 부모들
const parent = new Map();
j.nodes.forEach((n, i) => (n.children ?? []).forEach((c) => parent.set(c, i)));
const keep = new Set();
const keepChannels = anim.channels.filter((c) => c.target.path === 'rotation' || (c.target.path === 'translation' && j.nodes[c.target.node].name === 'Hips'));
for (const c of keepChannels) {
  let n = c.target.node;
  while (n != null && !keep.has(n)) { keep.add(n); n = parent.get(n); }
}
const order = [...keep].sort((a, b) => a - b);
const remap = new Map(order.map((o, i) => [o, i]));
const nodes = order.map((o) => {
  const n = j.nodes[o];
  const out = { name: n.name };
  for (const k of ['translation', 'rotation', 'scale']) if (n[k]) out[k] = n[k];
  const ch = (n.children ?? []).filter((c) => keep.has(c)).map((c) => remap.get(c));
  if (ch.length) out.children = ch;
  return out;
});
const roots = order.filter((o) => !keep.has(parent.get(o))).map((o) => remap.get(o));

// 접근자 복사 (bufferView 하나씩, 4바이트 정렬)
const parts = [];
let off = 0;
const accessors = [];
const bufferViews = [];
const accMap = new Map();
function copyAcc(i) {
  if (accMap.has(i)) return accMap.get(i);
  const a = j.accessors[i];
  const bv = j.bufferViews[a.bufferView];
  const comps = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type];
  const size = a.count * comps * 4; // FLOAT
  const start = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const data = bin.slice(start, start + size);
  const pad = (4 - (off % 4)) % 4;
  if (pad) { parts.push(Buffer.alloc(pad)); off += pad; }
  bufferViews.push({ buffer: 0, byteOffset: off, byteLength: size });
  parts.push(data);
  off += size;
  const na = { bufferView: bufferViews.length - 1, componentType: a.componentType, count: a.count, type: a.type };
  if (a.min) na.min = a.min;
  if (a.max) na.max = a.max;
  accessors.push(na);
  accMap.set(i, accessors.length - 1);
  return accessors.length - 1;
}
const samplers = [];
const channels = keepChannels.map((c) => {
  const s = anim.samplers[c.sampler];
  samplers.push({ input: copyAcc(s.input), output: copyAcc(s.output), interpolation: s.interpolation ?? 'LINEAR' });
  return { sampler: samplers.length - 1, target: { node: remap.get(c.target.node), path: c.target.path } };
});
const bodyBin = Buffer.concat(parts);
const out = {
  asset: { version: '2.0', generator: 'nasol extract_anim' },
  scene: 0,
  scenes: [{ nodes: roots }],
  nodes,
  animations: [{ name: name || anim.name.split('|')[1] || 'dance', channels, samplers }],
  accessors,
  bufferViews,
  buffers: [{ byteLength: bodyBin.length }],
};
let js = Buffer.from(JSON.stringify(out));
js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
const binPad = Buffer.concat([bodyBin, Buffer.alloc((4 - (bodyBin.length % 4)) % 4)]);
const total = 12 + 8 + js.length + 8 + binPad.length;
const head = Buffer.alloc(12);
head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(total, 8);
const jh = Buffer.alloc(8); jh.writeUInt32LE(js.length, 0); jh.write('JSON', 4);
const bh = Buffer.alloc(8); bh.writeUInt32LE(binPad.length, 0); bh.writeUInt32LE(0x004e4942, 4);
fs.writeFileSync(dst, Buffer.concat([head, jh, js, bh, binPad]));
console.log(`${dst}: ${channels.length} tracks, ${(total / 1024).toFixed(0)} KB, ${accessors[samplers[0].input].max} s`);
