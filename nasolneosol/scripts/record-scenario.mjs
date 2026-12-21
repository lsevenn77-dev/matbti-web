// 상황극 녹화: 개발 서버(SCENARIO 대본으로 실행 중)에 사람 참가자 한 명으로 들어가
// 헤드리스 Chrome 화면(세로 1080×1920)을 프레임 단위로 저장하고 30fps 영상으로 만든다.
//
// 서버는 DEV_TOOLS=1 BOT_FILL=1 로 켜 둔다 (봇 채우기 주소가 열려야 방이 찬다).
//   node scripts/record-scenario.mjs --out <폴더> --log <SCENARIO_LOG 파일> [--base http://127.0.0.1:8090] [--headed] [--css "녹화용 CSS"] [--tour]
//
// 결과: <out>/raw.mp4 (게임 화면), <out>/frames.json (프레임 시각, 편집 시 SCENARIO_LOG 와 맞춰 쓴다)
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const base = arg('base', 'http://127.0.0.1:8090');
const out = path.resolve(arg('out', 'rec'));
const logFile = arg('log');
const headless = !process.argv.includes('--headed');
const maxMin = Number(arg('max-min', 15));
const seconds = Number(arg('seconds', 0)); // 0 이 아니면 대본 기록 대신 게임 입장 후 이 시간만 찍는다 (게임 시작 장면 등)
const CHROME = arg('chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe');
const port = 9333;
// --desktop: PC 가로 화면(1920×1040, 배율 1)으로 녹화. 기본은 휴대폰 세로(360×640 ×3 = 1080×1920)
const desktop = process.argv.includes('--desktop');
const VIEW = desktop ? { w: 1920, h: 1040, dpr: 1, mobile: false } : { w: 360, h: 640, dpr: 3, mobile: true };
if (!logFile && !seconds) throw new Error('--log 필요 (서버의 SCENARIO_LOG 와 같은 파일), 또는 --seconds 로 시간만큼 녹화');
if (logFile && existsSync(logFile)) rmSync(logFile);
rmSync(path.join(out, 'frames'), { recursive: true, force: true });
mkdirSync(path.join(out, 'frames'), { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1) 사람 참가자 가입 (여자로 먼저 들어가면 가명 '이슬')
const photo = 'data:image/webp;base64,' + readFileSync(path.join(ROOT, arg('photo', 'client/public/img/bots/f1.webp'))).toString('base64');
const su = await fetch(`${base}/api/signup`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ gender: arg('gender', 'female'), birthDate: arg('birth', '1997-05-14'), adultConsent: true, job: arg('job', '디자이너'), region: arg('region', '서울 마포구'), photo }),
});
const { token, error } = await su.json();
if (!su.ok) throw new Error(error);

// 2) Chrome 실행 + DevTools 연결
const proc = spawn(CHROME, [
  `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(out, 'profile')}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--hide-scrollbars', '--mute-audio',
  '--ignore-gpu-blocklist', '--enable-gpu-rasterization',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  // 화면 배율 3 을 강제해야 녹화 프레임이 CSS 360×640 이 아닌 실제 1080×1920 으로 나온다
  `--force-device-scale-factor=${VIEW.dpr}`, `--window-size=${VIEW.w},${VIEW.h}`, ...(headless ? ['--headless=new'] : []), 'about:blank',
], { stdio: 'ignore' });
let target;
for (let i = 0; i < 50 && !target; i++) {
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'); } catch {}
  if (!target) await sleep(200);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
const pending = new Map();
const handlers = {};
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    m.error ? p.rej(new Error(`${p.method}: ${m.error.message}`)) : p.res(m.result);
  } else if (m.method && handlers[m.method]) handlers[m.method](m.params);
};
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++seq;
  pending.set(id, { res, rej, method });
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};

await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: VIEW.w, height: VIEW.h, deviceScaleFactor: VIEW.dpr, mobile: VIEW.mobile });
if (VIEW.mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Page.navigate', { url: `${base}/` });
await sleep(1500);
await evaluate(`localStorage.setItem('nsns_token', ${JSON.stringify(token)}); location.reload(); 1`);
await sleep(3000);
// 영상에 개발 도구 막대가 나오지 않게, 세로 화면 '가로로 돌려 줘' 안내도 숨긴다 (게임은 세로 배치도 그대로 그려 둔다)
// --css 로 녹화용 CSS 를 덧붙일 수 있다 (예: 방송 자막을 Shorts 화면 가운데로 올리기)
const extraCss = arg('css', '');
const hideDev = `(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify('#dev-bar,.rotate-hint{display:none!important}' + extraCss)}; document.head.appendChild(s); return 1; })()`;
await evaluate(hideDev);

// 3) 녹화 시작 → 입장 + 봇 채우기
const frames = [];
handlers['Page.screencastFrame'] = ({ data, metadata, sessionId }) => {
  const n = frames.length + 1;
  writeFileSync(path.join(out, 'frames', `${String(n).padStart(6, '0')}.jpg`), Buffer.from(data, 'base64'));
  frames.push({ n, t: metadata.timestamp * 1000 });
  send('Page.screencastFrameAck', { sessionId }).catch(() => {});
};
await send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: VIEW.w * VIEW.dpr, maxHeight: VIEW.h * VIEW.dpr, everyNthFrame: 1 });
await evaluate(`document.getElementById('btn-queue').dataset.in || document.getElementById('btn-queue').click(), 1`);
await sleep(300);
const fill = await fetch(`${base}/api/dev/fill-bots`, { method: 'POST' });
if (!fill.ok) throw new Error('봇 채우기 실패: 서버를 DEV_TOOLS=1 BOT_FILL=1 로 켜야 한다');
console.log('[rec] 입장 + 봇 채우기');

// --tour: 게임 진행 설명 영상용. 3D 화면이 보이게 채팅·안내·방송 자막을 숨기고,
// 카드(#panel)는 화면 UI 자체가 설명인 단계(첫인상·사다리·최종 선택·결과)에서만 보인다.
// 자유 구경 때는 마을을 걷고, 보물찾기 때는 내 성별 보물까지 직접 걸어간다 (개발 모드 window.__nsnsDebug 사용)
if (process.argv.includes('--tour')) {
  await evaluate(`(() => {
    const s = document.createElement('style');
    s.textContent = '#chat,#toast,#caption,#joystick,#actions{display:none!important}'
      + 'body:not([data-ph=firstVote]):not([data-ph=randomAssign]):not([data-ph=finalChoice]):not([data-ph=result]) #panel{display:none!important}';
    document.head.appendChild(s);
    const ROAM = [[-6, 2], [6, 3], [0, -6], [-9, -3], [8, -5]];
    let roamI = 0, roamAt = 0;
    setInterval(() => {
      const st = window.__nsnsDebug;
      const v = st?.view;
      if (!v) return;
      document.body.dataset.ph = v.phase;
      const now = Date.now();
      if (v.phase === 'freeRoam' && now - roamAt > 3000) {
        roamAt = now;
        const [x, z] = ROAM[roamI++ % ROAM.length];
        st.walkTo = { x, z };
      }
      const m = v.minigame;
      if (v.phase === 'minigame' && m?.treasure && m.playing && !m.myFound && !m.ranking) st.walkTo = { x: m.treasure.x, z: m.treasure.z };
    }, 250);
    return 1;
  })()`);
}

// 4) 대본이 끝나면(서버가 SCENARIO_LOG 를 쓰면) 몇 초 더 찍고 멈춘다
const t0 = Date.now();
// 서버는 단계가 바뀔 때마다 기록을 쓰므로, 'ended' 단계가 기록되면 끝난 것으로 본다
const scenarioDone = () => existsSync(logFile) && readFileSync(logFile, 'utf8').includes('"ended"');
while ((seconds ? Date.now() - t0 < seconds * 1000 : !scenarioDone()) && Date.now() - t0 < maxMin * 60000) {
  await sleep(1000);
  if ((Date.now() - t0) % 30000 < 1000) console.log(`[rec] ${Math.round((Date.now() - t0) / 1000)}초, 프레임 ${frames.length}`);
}
await sleep(3000);
await send('Page.stopScreencast');
await sleep(500);
ws.close();
proc.kill();
writeFileSync(path.join(out, 'frames.json'), JSON.stringify(frames));
console.log(`[rec] 프레임 ${frames.length}장, ${Math.round((frames.at(-1).t - frames[0].t) / 1000)}초`);

// 5) 프레임 시각 그대로 30fps 영상으로 (프레임이 가끔 시각 순서와 다르게 도착하므로 시각순으로 정렬)
frames.sort((a, b) => a.t - b.t);
const list = frames.map((f, i) => {
  const next = frames[i + 1]?.t ?? f.t + 33;
  return `file 'frames/${String(f.n).padStart(6, '0')}.jpg'\nduration ${((next - f.t) / 1000).toFixed(4)}`;
}).join('\n') + `\nfile 'frames/${String(frames.at(-1).n).padStart(6, '0')}.jpg'\n`;
writeFileSync(path.join(out, 'frames.txt'), list);
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', 'frames.txt', '-vf', `fps=30,scale=${VIEW.w * VIEW.dpr}:${VIEW.h * VIEW.dpr}:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', 'raw.mp4'], { cwd: out, stdio: 'inherit' });
console.log(`[rec] 완료: ${path.join(out, 'raw.mp4')}  (영상 0초 = ${new Date(frames[0].t).toISOString()})`);
process.exit(0);
