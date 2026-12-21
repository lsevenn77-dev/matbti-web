// 폰용 3D 모델 만들기: 그림을 폰에 맞는 크기로 줄여 KTX2 로 다시 압축하고, 도형 데이터도 압축한다.
//   캐릭터·집 1536px(UASTC), 큰 소품 1024px, 작은 소품 768px (ETC1S. 원본과 차이가 크면 UASTC)
// 준비 (이 폴더 밖의 빈 폴더에서): npm i @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 meshoptimizer ktx2-encoder sharp
//   three/examples/jsm/libs/basis/basis_transcoder.js → basis_transcoder.cjs, basis_transcoder.wasm 을 같은 폴더에 복사
// 실행: node convert.mjs 0/1 "" out      (여러 개를 동시에: 0/8, 1/8 … / 하나만: node convert.mjs 0/1 c01,bed out)
// 결과를 client/public/models/phone/ 에 넣고 manifest.json·props.json 의 phoneUrl ?v= 를 올린다
import fs from 'node:fs';import {createRequire} from 'node:module';import sharp from 'sharp';
import {NodeIO,PropertyType} from '@gltf-transform/core';import {ALL_EXTENSIONS,EXTMeshoptCompression,KHRTextureBasisu} from '@gltf-transform/extensions';import {quantize,prune} from '@gltf-transform/functions';
import {MeshoptEncoder,MeshoptDecoder} from 'meshoptimizer';import {encodeToKTX2} from 'ktx2-encoder';
const require=createRequire(import.meta.url);
const [gi,gn]=(process.argv[2]||'0/1').split('/').map(Number);const only=process.argv[3]?process.argv[3].split(','):null;const OUT=process.argv[4]||'out';
const B='https://nasol.dasi-on.co.kr';const src='src';fs.mkdirSync(src,{recursive:true});fs.mkdirSync(OUT,{recursive:true});
const SMALL=new Set(['nightstand','lamp','fence','rocks','planter','snowman','lowtable','wardrobe','campfire','bench','tree']);
const size=(k,id)=>k==='char'?1536:/^(house_|lounge)/.test(id)?1536:SMALL.has(id)?768:1024;
const all=[];for(const f of ['manifest','props']){const j=await(await fetch(`${B}/models/${f}.json`)).json();for(const [id,v] of Object.entries(j))if(!id.startsWith('_'))all.push([f==='manifest'?'char':'prop',id,typeof v==='string'?v:v.url])}
const BASIS=require('./basis_transcoder.cjs');const T=await BASIS({wasmBinary:fs.readFileSync('basis_transcoder.wasm')});T.initializeBasis();
function decodeKtx(buf){const f=new T.KTX2File(new Uint8Array(buf));const w=f.getWidth(),h=f.getHeight();if(!f.startTranscoding())throw Error('tr');const n=f.getImageTranscodedSizeInBytes(0,0,0,13);const o=new Uint8Array(n);if(!f.transcodeImage(o,0,0,0,13,0,-1,-1))throw Error('ti');f.close();f.delete();return{data:o,width:w,height:h}}
await MeshoptEncoder.ready;await MeshoptDecoder.ready;
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.encoder':MeshoptEncoder,'meshopt.decoder':MeshoptDecoder});
let i=-1;for(const [k,id,u] of all){i++;if(only?!only.includes(id):i%gn!==gi)continue;const t0=Date.now();
 const p=`${src}/${id}.glb`;if(!fs.existsSync(p))fs.writeFileSync(p,Buffer.from(await(await fetch(new URL(u,B).href)).arrayBuffer()));
 const doc=await io.read(p);let note='';
 for(const t of doc.getRoot().listTextures()){const img=t.getImage();let s;
  if(t.getMimeType()==='image/ktx2'){const d=decodeKtx(img);s=sharp(Buffer.from(d.data.buffer),{raw:{width:d.width,height:d.height,channels:4}});note+=`${d.width}x${d.height}`}
  else{s=sharp(Buffer.from(img));const m=await s.metadata();note+=`${m.width}x${m.height}`}
  const W=size(k,id);const {data,info}=await s.ensureAlpha().resize(W,W,{fit:'fill',kernel:'lanczos3'}).raw().toBuffer({resolveWithObject:true});
  const base={isKTX2File:true,enableDebug:false,generateMipmap:true,isPerceptual:true,isSetKTX2SRGBTransferFunc:true,imageDecoder:async()=>({data,width:info.width,height:info.height})};
  const enc=async(o)=>{const l=console.log;console.log=()=>{};try{const kt=await encodeToKTX2(new Uint8Array(1),{...base,...o});const r=decodeKtx(kt).data;let e=0;for(let q=0;q<r.length;q+=4)for(let c=0;c<3;c++)e+=(r[q+c]-data[q+c])**2;return{kt,db:10*Math.log10(65025/(e/(W*W*3)))}}finally{console.log=l}};
  const UA={isUASTC:true,needSupercompression:true,enableRDO:true,rdoQualityLevel:2,uastcLDRQualityLevel:2};
  const big=k==='char'||/^(house_|lounge)/.test(id);let r=big?null:await enc({isUASTC:false,qualityLevel:255,compressionLevel:2});let how='E';if(!r||r.db<33){r=await enc(UA);how='U'}
  const ktx=r.kt;note+=` ${how}${r.db.toFixed(1)}dB `;
  t.setImage(ktx).setMimeType('image/ktx2');note+=`→${W} ${Math.round(ktx.length/1e3)}KB `}
 doc.createExtension(KHRTextureBasisu).setRequired(true);
 await doc.transform(quantize({pattern:/^(NORMAL|TEXCOORD_\d+|WEIGHTS_\d+)$/,quantizeNormal:10,quantizeTexcoord:16,quantizeWeight:8,cleanup:false}),prune({propertyTypes:[PropertyType.ACCESSOR],keepAttributes:true,keepIndices:true,keepLeaves:true,keepSolidTextures:true}));
 doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({method:EXTMeshoptCompression.EncoderMethod.QUANTIZE});
 const out=await io.writeBinary(doc);fs.writeFileSync(`${OUT}/${id}.glb`,out);
 console.log(k,id,note,`${Math.round(fs.statSync(p).size/1e3)}→${Math.round(out.length/1e3)}KB`,((Date.now()-t0)/1000).toFixed(1)+'s')}
