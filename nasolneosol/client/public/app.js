// 나솔너솔 클라이언트: 화면 전환 · 서버 통신 · 단계별 UI
import { GameScene, CharacterPreview, zoneLabel, timeOfPhase, timeLabel, prefetchModels, badgeCanvas } from './scene.js?v=62';
import { AudioDirector } from './audio.js?v=30';
import { VoiceClient } from './voice.js?v=8';
import { ParkScene } from './park.js?v=24';
import { keepAwake, isAwake, markAlive, clearAlive, takeCrash, gfxLevel, raiseGfxLevel, PHONE } from './phone.js?v=2';

const $ = (s) => document.querySelector(s);
const PHASE_NAMES = {
  waiting: '준비 중',
  intro: '입장 안내',
  firstVote: '첫인상 선택',
  date1: '1차 데이트',
  freeRoam: '숙소 자유 구경',
  selfIntro: '자기소개',
  date2: '2차 데이트',
  minigame: '데이트권 보물찾기',
  date3Pick: '3차 데이트 상대 지목',
  date3: '3차 데이트',
  randomAssign: '사다리타기',
  date4: '4차 랜덤 데이트',
  finalChoice: '최종 선택',
  result: '결과 발표',
  contact: '연락처 교환',
  ended: '회차 종료',
};
const G = { male: '남자', female: '여자' };
const CHANNEL_NAMES = { lounge: '공용 거실', dorm_male: '남자 숙소', dorm_female: '여자 숙소' };

const st = {
  token: safeGet('nsns_token'),
  me: null,
  info: null,
  ws: null,
  view: null,
  clockOffset: 0, // 서버시각 - 로컬시각
  chat: new Map(), // channel → [msg]
  channel: null,
  scene: null,
  reqSeq: 0,
  pending: new Map(),
  selected: null,
  reconnectDelay: 500,
  lastPhase: null,
  installEvt: null,
};

function safeGet(k) {
  try { return localStorage.getItem(k); } catch { return null; }
}
function safeSet(k, v) {
  try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* 저장 불가 환경 */ }
}
const serverNow = () => Date.now() + st.clockOffset;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const lobbyTabId = globalThis.crypto?.randomUUID?.();
const APP_BUILD = new URL(import.meta.url).searchParams.get('v'); // 이 화면의 버전 (index.html 의 app.js?v=…)
const pageId = lobbyTabId ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`; // 이 화면(탭) 표시. 음성은 한 화면만 쓴다
let presenceTimer;
let presenceVisible=false;
function updatePresence() {
  clearTimeout(presenceTimer);
  if(!st.info?.managedCapacity || !lobbyTabId) return;
  const visible=!document.hidden && ['screen-start','screen-signup','screen-lobby'].includes(document.body.dataset.screen);
  if(visible || presenceVisible) {
    fetch('/api/lobby-presence',{method:'POST',headers:{'content-type':'application/json'},
      keepalive:true, body:JSON.stringify({id:lobbyTabId,visible})}).catch(()=>{});
  }
  presenceVisible=visible;
  if(visible) presenceTimer=setTimeout(updatePresence,20000+Math.random()*5000);
}
document.addEventListener('visibilitychange',updatePresence);
function show(id) {
  const previousScreen=document.body.dataset.screen;
  if (id !== 'screen-signup' && camera) stopCamera();
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
  document.body.dataset.screen = id; // 상단 바·배경 표시 여부를 CSS 가 정한다
  // 3D 장면은 게임 화면에서만 그린다 (대기 화면 뒤에서 계속 그리면 매우 느려짐)
  if (id === 'screen-game') {
    st.scene?.resume();
    lockLandscape();
  }
  else st.scene?.pause();
  syncAwake();
  if(id!==previousScreen) updatePresence();
  closeModals();
}

// 공원·게임 화면에서는 폰 화면이 저절로 꺼지지 않게 한다 (꺼지면 연결이 끊겨 게임에서 튕긴다)
const playing = () => document.body.dataset.screen === 'screen-game' || park.on;
function syncAwake() {
  keepAwake(playing());
  if (!playing()) clearAlive();
}

// ───────── 폰에서 화면이 죽는 경우: 흔적을 남기고, 다음부터는 더 가볍게 그린다 ─────────
const crashed = takeCrash();
if (crashed && !crashed.hidden && PHONE) raiseGfxLevel();
function reportClient(kind, info = {}) {
  sendWs({ t: 'clientLog', kind, info: { lv: gfxLevel(), phase: st.view?.phase ?? null, dpr: devicePixelRatio, w: innerWidth, h: innerHeight, mem: navigator.deviceMemory ?? null, awake: isAwake(), ...info } });
}
function heartbeat() {
  if (!playing() || st.reloading) return;
  const heap = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null;
  markAlive(st.view ? `game:${st.view.phase}` : 'park', { heap, lv: gfxLevel() });
}
setInterval(heartbeat, 3000);
// 그래픽 연결이 끊기면(메모리 부족) 화면이 까맣게 남는다. 게임은 화면을 새로 열고(자리는 3분 동안 그대로), 공원은 새로 만든다
function watchGraphics(canvas) {
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    if (!canvas.isConnected || !playing()) return; // 우리가 일부러 치운 화면
    const hidden = document.visibilityState === 'hidden';
    if (!hidden && PHONE) raiseGfxLevel();
    reportClient('gfx-lost', { hidden, where: st.view ? 'game' : 'park' });
    const again = () => {
      if (document.visibilityState === 'hidden') return void setTimeout(again, 1000);
      if (st.view) return freshReload();
      if (!park.on || !canvas.isConnected) return;
      stopPark();
      freePark();
      startPark();
    };
    setTimeout(again, 700);
  });
}
/** 묻지 않고 화면을 새로 연다 */
function freshReload() {
  st.reloading = true;
  clearAlive();
  location.reload();
}

// ───────────── 시작 ─────────────
async function boot() {
  registerSW();
  setupInstall();
  st.info = await fetch('/api/info', { cache: 'no-store' }).then((r) => r.ok ? r.json() : null).catch(() => null);
  document.body.classList.toggle('no-social', !st.info?.social); // 친구·메시지 기능 (서버에서 SOCIAL_FEATURES=0 이면 꺼짐)
  initSocial();
  // 카카오 로그인·결제에서 돌아온 경우
  const qs = new URLSearchParams(location.search);
  if (qs.has('auth') || qs.has('pay') || qs.has('adult_check') || qs.has('signup_check')) history.replaceState(null, '', '/');
  if (qs.has('auth')) {
    const r = await fetch('/api/auth/result', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: qs.get('auth') }) }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (await handleAuth(r?.ok, j)) return;
  }
  if (qs.has('pay')) st.payResult = qs.get('pay');
  try {
    // 게임 끝에 '메시지 보내기'를 눌렀으면 새로 연 대기실에서 대화창을 연다
    st.pendingDm ??= sessionStorage.getItem('nsns_open_dm') ?? undefined;
    sessionStorage.removeItem('nsns_open_dm');
  } catch {}
  if (st.token) {
    const r = await fetch('/api/me', { headers: { Authorization: `Bearer ${st.token}` } }).catch(() => null);
    if (r?.ok) {
      st.me = await r.json();
      connect();
      if (qs.has('adult_check')) restoreAdultChat(qs.get('adult_check'));
      return;
    }
    if (r && r.status === 401) safeSet('nsns_token', null);
    if (r && r.status === 403) {
      const j = await r.json().catch(() => ({}));
      if (j.banned) return showBanned(j.banned);
    }
  }
  if (qs.has('signup_check')) {
    try {
      st.signupTicket = sessionStorage.getItem('nsns_signup_cert');
      sessionStorage.removeItem('nsns_signup_cert');
    } catch {}
  }
  if (!st.signupTicket) try {
    const saved = JSON.parse(sessionStorage.getItem('nsns_signup_resume') || 'null');
    if (saved?.expires > Date.now() && typeof saved.ticket === 'string') st.signupTicket = saved.ticket;
    else sessionStorage.removeItem('nsns_signup_resume');
  } catch {}
  if (st.signupTicket) {
    showSignup();
    if (qs.has('signup_check')) await updateSignupKcp(qs.get('signup_check'));
    else if ($('#signup-form').birthDate.value) await updateSignupKcp();
    return;
  }
  // 로그인 없이 가입하던 중에 폰이 탭을 닫았다가 다시 열었으면(사진 고르는 동안 흔함) 하던 가입 화면으로
  if (guestSignupAllowed() && Date.now() - Number(safeGet(SIGNUP_OPEN_KEY) || 0) < 30 * 60_000) return showSignup();
  showGuestLobby(); // 로그인 없이 둘러보기. 게임 입장할 때만 로그인
}

/** 이용 정지 안내 (시작 화면 위) */
function banText(b) {
  const until = b.until ? `${new Date(b.until).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}까지` : '기간 없이 (영구)';
  return `🚫 이용이 정지된 계정이야.\n사유: ${b.reason}\n${until} 이용할 수 없어. 이의가 있으면 고객센터로 알려 줘.`;
}
function showBanned(b) {
  st.banned = b;
  showStart();
  $('#social-msg').textContent = banText(b);
  $('#social-msg').classList.add('ban-msg');
  $('#btn-guest').hidden = true;
}

// ───────────── 시작 (로그인 전) ─────────────
const SIGNUP_OPEN_KEY = 'nsns_signup_open';
/** 간편 로그인이 없거나 개발 모드면 로그인 없이 바로 프로필을 만들 수 있다 (서버도 같은 기준으로 막는다) */
function guestSignupAllowed() {
  const a = st.info?.auth;
  return !(a && (a.google || a.kakao || a.apple)) || !!st.info?.devTools;
}
function showStart() {
  show('screen-start');
  safeSet(SIGNUP_OPEN_KEY, null);
  $('#btn-guest').hidden = !guestSignupAllowed();
}
$('#btn-guest').addEventListener('click', () => {
  safeSet(SIGNUP_OPEN_KEY, String(Date.now()));
  showSignup();
});

// ───────────── 둘러보기 (로그인 전) ─────────────
// 로비·게임 안내·상점은 로그인 없이 볼 수 있다. 게임 입장·구매·나의 인연은 로그인(회원가입 → 성인 인증) 뒤에
function showGuestLobby() {
  st.guest = true;
  document.body.classList.add('guest');
  show('screen-lobby');
  $('#lobby-photo').src = '/icons/icon-192.png';
  $('#lobby-name').textContent = '둘러보는 중';
  $('#lobby-me').textContent = '게임에 들어가려면 로그인이 필요해요';
  $('#btn-edit').textContent = '로그인 / 회원가입 ›';
  $('#btn-edit-2').hidden = true;
  $('#btn-delete-account').hidden = true;
  $('#btn-queue').innerHTML = '<span aria-hidden="true">🎮</span> 게임 입장';
  $('#btn-queue').disabled = false;
  $('#btn-queue').dataset.in = '';
  $('#q-male').textContent = '-';
  $('#q-female').textContent = '-';
  $('#queue-msg').textContent = '게임 입장을 누르면 로그인 후 바로 들어갈 수 있어요.';
  if (st.info) $('#lobby-info').textContent = `이번 설정: 데이트 ${st.info.dateRounds}회 · 예상 약 ${Math.round(st.info.estimateMinutes)}분`;
  audio.update(null);
}
/** 둘러보다가 로그인이 필요한 걸 누르면 시작(로그인) 화면으로 */
function goLogin(why) {
  showStart();
  $('#social-msg').textContent = why ?? '게임에 들어가려면 로그인해 줘. 처음이면 회원가입(성인 인증 포함)부터 진행돼요.';
}
$('#btn-browse')?.addEventListener('click', () => showGuestLobby());

// ───────────── 가입 ─────────────
let photoData = null;
function showSignup(editing = false) {
  show('screen-signup');
  const f = $('#signup-form');
  f.dataset.editing = editing ? '1' : '';
  $('#pf-title').textContent = editing ? '프로필 수정' : '프로필 만들기';
  f.querySelector('button[type=submit]').textContent = editing ? '저장' : '시작하기';
  $('#pf-ok').hidden = !st.signupTicket || editing;
  f.handle.value = editing ? st.me?.handle ?? '' : f.handle.value;
  setHandleHint('');
  birthChanging = false;
  setupBirthField(editing);
  if (editing && st.me) {
    f.job.value = st.me.profile.job;
    f.region.value = st.me.profile.region;
    f.ageUp.value = st.me.profile.ageUp ?? 40;
    f.ageDown.value = st.me.profile.ageDown ?? 40;
    for (const r of f.gender) r.checked = r.value === st.me.profile.gender;
    $('#photo-preview').src = st.me.profile.photoUrl;
    $('#photo-preview').hidden = false;
    $('#photo-hint').hidden = true;
  }
  stopCamera();
  setPhotoNote('');
  if (!editing) {
    restoreDraft();
    recoverPhoto();
  }
  signupVerifiedBirth = '';
  const showGate = !editing && !!st.info?.signupKcp?.required;
  $('#signup-kcp').hidden = !showGate;
  $('#signup-kcp-status').textContent = '';
  $('#btn-signup-kcp').disabled = !st.info?.signupKcp?.available;
  if (showGate && !st.info?.signupKcp?.available) $('#signup-kcp-status').textContent = '현재 본인확인을 시작할 수 없어.';
  renderSignupGate();
}

// ── 생년월일 · 성인 확인 ──
const MIN_AGE = () => st.info?.minAge ?? 19;
/** 한국 날짜 기준 만 나이 (서버와 같은 계산) */
function ageFromBirth(b) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(b || '');
  if (!m) return null;
  const t = new Date(Date.now() + 9 * 3600 * 1000);
  let a = t.getUTCFullYear() - Number(m[1]);
  if (t.getUTCMonth() + 1 < Number(m[2]) || (t.getUTCMonth() + 1 === Number(m[2]) && t.getUTCDate() < Number(m[3]))) a--;
  return a;
}
/** 만 19세가 되는 마지막 생년월일 (오늘 한국 날짜 - 19년) */
function maxBirthDate() {
  const t = new Date(Date.now() + 9 * 3600 * 1000);
  const y = t.getUTCFullYear() - MIN_AGE();
  const md = `${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
  return md === '02-29' && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? `${y}-02-28` : `${y}-${md}`;
}
/** 생년월일: 가입 때 입력 → 그 뒤 딱 한 번만 바꿀 수 있다 (바꾸는 중이면 true) */
let birthChanging = false;
const BIRTH_ONCE_WARN = '⚠️ 생년월일은 딱 한 번만 바꿀 수 있어. 바꾼 뒤에는 다시 바꿀 수 없으니 정확한지 꼭 확인해 줘.';
/** 가입: 입력 / 수정: 이미 있으면 잠금 표시(+ 1회 바꾸기 버튼), 예전 회원이라 없으면 처음 입력 */
function setupBirthField(editing) {
  const f = $('#signup-form');
  if (!editing) birthChanging = false;
  const has = editing && !!st.me?.profile?.birthDate;
  const locked = has && !birthChanging;
  f.birthDate.max = maxBirthDate();
  f.birthDate.hidden = locked;
  f.birthDate.required = !locked;
  const box = $('#birth-locked');
  box.hidden = !has;
  if (has) {
    const left = st.me.birthDateChangeLeft;
    box.innerHTML = `${esc(st.me.profile.birthDate)} · 만 ${st.me.profile.age}세 ${
      birthChanging ? '<button type="button" class="birth-btn" id="btn-birth-cancel">바꾸지 않기</button>'
      : left ? '<button type="button" class="birth-btn" id="btn-birth-change">생년월일 바꾸기 (1회)</button>'
      : '<span class="tiny muted">이미 한 번 바꿨어 · 잘못됐다면 고객센터로 알려 줘</span>'}`;
    $('#btn-birth-change')?.addEventListener('click', (e) => { e.preventDefault(); birthChanging = true; setupBirthField(true); f.birthDate.value = st.me.profile.birthDate; f.birthDate.focus(); });
    $('#btn-birth-cancel')?.addEventListener('click', (e) => { e.preventDefault(); birthChanging = false; setupBirthField(true); });
  }
  if (editing && !birthChanging) f.birthDate.value = '';
  $('#adult-consent-row').hidden = locked;
  f.adultConsent.checked = false;
  f.adultConsent.required = !locked;
  const hint = $('#birth-hint');
  hint.textContent = birthChanging ? BIRTH_ONCE_WARN : !has && editing ? '게임에 들어가려면 생년월일을 입력해 줘. 입력한 뒤에는 딱 한 번만 바꿀 수 있어.' : !editing ? '가입한 뒤에는 딱 한 번만 바꿀 수 있으니 정확하게 입력해 줘.' : '';
  hint.className = `tiny ${birthChanging ? 'bad' : ''}`;
}
$('#signup-form').birthDate.addEventListener('change', (e) => {
  const a = ageFromBirth(e.target.value);
  const el = $('#birth-hint');
  if (a == null) { el.textContent = ''; return; }
  el.textContent = a < MIN_AGE() ? `만 ${MIN_AGE()}세 이상만 이용할 수 있어` : `만 ${a}세 · 한 번만 바꿀 수 있으니 정확한지 확인해 줘`;
  el.className = `tiny ${a < MIN_AGE() ? 'bad' : 'ok'}`;
});

// 가입 입력 임시 저장: 사진 고르는 사이 폰 브라우저가 페이지를 다시 불러와도 입력이 남게
let signupVerifiedBirth = '';
function renderSignupGate() {
  const f = $('#signup-form');
  const guarded = f.dataset.editing !== '1' && !!st.info?.signupKcp?.required;
  f.querySelector('button[type=submit]').disabled = guarded && (!signupVerifiedBirth || signupVerifiedBirth !== f.birthDate.value);
}
async function updateSignupKcp(outcome = '') {
  const f = $('#signup-form');
  const birthDate = f.birthDate.value;
  const ticket = st.signupTicket;
  if (f.dataset.editing === '1' || !ticket || !birthDate) return;
  const r = await fetch('/api/kcp/signup/status', { method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({signupTicket:ticket,birthDate}) }).catch(()=>null);
  const result = r?.ok ? await r.json().catch(()=>({})) : {};
  if (ticket !== st.signupTicket || f.dataset.editing === '1' || birthDate !== f.birthDate.value) return;
  signupVerifiedBirth = result.verified ? birthDate : '';
  if (result.verified && outcome === 'ok') f.adultConsent.checked = true;
  $('#signup-kcp-status').textContent = result.verified ? '성인인증 완료. 이제 가입할 수 있어.' :
    outcome === 'mismatch' ? '입력한 생년월일과 본인확인 결과가 달라.' :
    outcome === 'age' ? '만 19세 이상만 가입할 수 있어.' :
    outcome === 'linked' ? '이미 다른 계정에 인증된 정보야.' :
    r?.status === 401 ? '간편 로그인을 다시 해줘.' : '인증이 완료되지 않았어. 다시 시도해 줘.';
  renderSignupGate();
}
$('#signup-form').birthDate.addEventListener('input', () => {
  if ($('#signup-form').dataset.editing !== '1') {
    signupVerifiedBirth = '';
    $('#signup-kcp-status').textContent = '';
    renderSignupGate();
  }
});
$('#btn-signup-kcp').addEventListener('click', async (e) => {
  const f = $('#signup-form');
  const button = e.currentTarget;
  const birthDate = f.birthDate.value, signupTicket = st.signupTicket;
  const hint = $('#signup-kcp-status');
  if (!signupTicket) { hint.textContent = '먼저 간편 로그인을 해 줘.'; return; }
  if (!(ageFromBirth(birthDate) >= MIN_AGE()) || !f.adultConsent.checked) {
    hint.textContent = '생년월일을 확인하고 필수 확인 항목에 체크해 줘.'; return;
  }
  const mobile = matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|KAKAOTALK/i.test(navigator.userAgent);
  const popup = mobile ? null : window.open('about:blank','_blank','popup,width=460,height=670');
  button.disabled = true;
  hint.textContent = '본인확인 화면을 준비 중이야.';
  signupVerifiedBirth = '';
  renderSignupGate();
  try {
    if (popup) { popup.document.title = '휴대폰 본인확인'; popup.document.body.textContent = hint.textContent; }
    else { saveDraft(); sessionStorage.setItem('nsns_signup_cert',signupTicket); }
    const r = await fetch('/api/kcp/signup/start',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({signupTicket,birthDate,mobile:!popup,notice:'adult-signup-v1'})});
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || '본인확인을 시작할 수 없어.');
    if (st.signupTicket !== signupTicket || f.dataset.editing === '1' || f.birthDate.value !== birthDate) throw new Error('가입 정보가 바뀌었어. 다시 시도해 줘.');
    const doc = popup ? popup.document : document;
    const form = doc.createElement('form');
    form.method = 'POST'; form.action = j.action;
    for (const [name,value] of Object.entries({reg_cert_key:j.regKey,kcp_page_submit_yn:j.page})) {
      const input = doc.createElement('input'); input.type='hidden'; input.name=name; input.value=value; form.appendChild(input);
    }
    if (popup) {
      popup.opener = null;
      const deadline = Date.now() + 10*60_000;
      const timer = setInterval(async () => {
        if (!popup.closed && Date.now() < deadline) return;
        clearInterval(timer);
        button.disabled = false;
        if (st.signupTicket === signupTicket && f.birthDate.value === birthDate) await updateSignupKcp();
      },500);
    }
    doc.body.appendChild(form); form.submit(); setTimeout(()=>form.remove(),1000);
  } catch (err) {
    popup?.close(); button.disabled = false; hint.textContent = err.message;
    if (!popup) try { sessionStorage.removeItem('nsns_signup_cert'); } catch {}
  }
});
const DRAFT_KEY = 'nsns_signup_draft';
function saveDraft() {
  const f = $('#signup-form');
  if (f.dataset.editing === '1') return;
  const d = { handle: f.handle.value, gender: f.gender.value, birthDate: f.birthDate.value, job: f.job.value, region: f.region.value, ageUp: f.ageUp.value, ageDown: f.ageDown.value, photo: photoData };
  // localStorage: 폰이 사진 앱을 여는 동안 브라우저를 아예 종료해도 남는다
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...d, photo: null })); } catch {}
  }
}
function restoreDraft() {
  let d = null;
  try { d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch {}
  if (!d) return;
  const f = $('#signup-form');
  for (const r of f.gender) r.checked = r.value === d.gender;
  if (d.handle) f.handle.value = d.handle;
  if (d.birthDate) f.birthDate.value = d.birthDate;
  if (d.job) f.job.value = d.job;
  if (d.region) f.region.value = d.region;
  if (d.ageUp !== undefined && d.ageUp !== '') f.ageUp.value = d.ageUp;
  if (d.ageDown !== undefined && d.ageDown !== '') f.ageDown.value = d.ageDown;
  if (d.photo) {
    photoData = d.photo;
    $('#photo-preview').src = d.photo;
    $('#photo-preview').hidden = false;
    $('#photo-hint').hidden = true;
  }
}
$('#btn-signup-back').addEventListener('click', () => {
  if ($('#signup-form').dataset.editing === '1' && st.me) showLobby();
  else showStart();
});
$('#signup-form').addEventListener('input', saveDraft);

// 아이디: 입력하는 동안 쓸 수 있는지 바로 알려 준다
const HANDLE_HINT = '친구가 이 아이디로 나를 찾아 친구 신청을 해. 게임 안에서는 보이지 않아.';
function setHandleHint(text, state) {
  const el = $('#handle-hint');
  el.textContent = text || HANDLE_HINT;
  el.className = `tiny ${state ?? ''}`;
}
/** @returns {Promise<{ok:boolean, error?:string, handle?:string}>} */
async function checkHandle(h) {
  const r = await fetch(`/api/handle/check?h=${encodeURIComponent(h)}`, { headers: authHeaders() }).catch(() => null);
  return r ? r.json().catch(() => ({ ok: false, error: '확인하지 못했어' })) : { ok: false, error: '연결이 끊겼어' };
}
let handleTimer = null;
$('#signup-form').handle.addEventListener('input', (e) => {
  const inp = e.target;
  const low = inp.value.toLowerCase().replace(/\s/g, '');
  if (low !== inp.value) inp.value = low;
  clearTimeout(handleTimer);
  if (!low) return setHandleHint('');
  if ($('#signup-form').dataset.editing === '1' && low === st.me?.handle) return setHandleHint('지금 쓰고 있는 아이디야', 'ok');
  setHandleHint('확인 중…');
  handleTimer = setTimeout(async () => {
    const j = await checkHandle(low);
    if (inp.value !== low) return;
    setHandleHint(j.ok ? `✓ @${j.handle} 쓸 수 있어` : j.error, j.ok ? 'ok' : 'bad');
  }, 350);
});
$('#signup-form').addEventListener('change', saveDraft);

// ── 프로필 사진 고르기 ──
// 안드로이드는 사진 앱을 여는 동안(또는 큰 사진을 펼치다가) 브라우저 탭을 닫았다가 다시 여는 일이 있다.
// 그래서 고르기 전에 표시(PHOTO_TRY_KEY)를 남기고, 고른 파일을 먼저 보관(IndexedDB)해 두었다가 다시 열리면 이어서 처리한다
const PHOTO_TRY_KEY = 'nsns_photo_try';
const PHOTO_SEND_MAX = 9.5 * 1024 * 1024; // 서버가 받는 크기 (nginx 10MB)
let photoTriedHere = false; // 이번에 열린 페이지에서 고르기를 눌렀는지 (다시 열린 게 아님)
let photoSeq = 0;
function setPhotoNote(text) {
  $('#photo-note').textContent = text;
  $('#photo-note').hidden = !text;
}
function setPhoto(data) {
  photoData = data;
  $('#photo-preview').src = data;
  $('#photo-preview').hidden = false;
  $('#photo-hint').hidden = true;
  setPhotoNote('');
  saveDraft();
}
/** 고른 사진 파일 보관함. file: 넣기 / undefined: 꺼내기 / null: 비우기. 안 되는 브라우저면 null */
function photoStash(file) {
  const work = new Promise((ok) => {
    try {
      const open = indexedDB.open('nsns-signup', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('photo');
      open.onerror = () => ok(null);
      open.onsuccess = () => {
        const tx = open.result.transaction('photo', file === undefined ? 'readonly' : 'readwrite');
        const box = tx.objectStore('photo');
        const req = file === undefined ? box.get('file') : file ? box.put(file, 'file') : box.delete('file');
        tx.oncomplete = () => { ok(file === undefined ? req.result ?? null : null); open.result.close(); };
        tx.onabort = tx.onerror = () => { ok(null); open.result.close(); };
      };
    } catch { ok(null); }
  });
  return Promise.race([work, new Promise((ok) => setTimeout(() => ok(null), 3000))]);
}
async function shrinkOnServer(file) {
  const r = await fetch('/api/photo/shrink', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file, signal: AbortSignal.timeout?.(25000) });
  if (!r.ok) throw new Error('shrink');
  return (await r.json()).photo;
}
/** 고른 사진을 360px 로. 폰에서 큰 사진은 서버가 줄인다 (폰에서 원본 크기로 펼치면 메모리가 부족해 탭이 죽을 수 있다) */
async function preparePhoto(file, afterCrash = false) {
  const phone = matchMedia('(pointer: coarse)').matches;
  if ((afterCrash || (phone && file.size > 1.5 * 1024 * 1024)) && file.size <= PHOTO_SEND_MAX) {
    try { return await shrinkOnServer(file); } catch { /* 아래에서 폰이 직접 줄인다 */ }
  }
  if (afterCrash && file.size > 1.5 * 1024 * 1024) throw new Error('too-heavy'); // 이 사진을 펼치다 죽었을 수 있으니 다시 펼치지 않는다
  return resizePhoto(file, 360);
}
/** 사진을 고르다 페이지가 다시 열린 경우: 보관해 둔 파일이 있으면 이어서 쓰고, 없으면 다시 고르게 안내한다 */
async function recoverPhoto() {
  if (photoTriedHere) return;
  const at = Number(safeGet(PHOTO_TRY_KEY) || 0);
  if (!at) return;
  safeSet(PHOTO_TRY_KEY, null);
  const seq = ++photoSeq;
  const file = await photoStash();
  photoStash(null);
  if (Date.now() - at > 30 * 60_000 || seq !== photoSeq || photoData) return;
  if (file) {
    setPhotoNote('고른 사진을 불러오는 중…');
    try {
      const data = await preparePhoto(file, true);
      if (seq === photoSeq) setPhoto(data);
      return;
    } catch { /* 아래 안내 */ }
  }
  if (seq === photoSeq) setPhotoNote("사진을 고르는 동안 폰이 화면을 닫았다가 다시 열었어. 입력한 내용은 그대로 있어. 사진을 다시 고르거나 '여기서 바로 찍기'를 눌러 줘.");
}
$('#photo-input').addEventListener('click', () => {
  photoTriedHere = true;
  stopCamera();
  if ($('#signup-form').dataset.editing !== '1') {
    saveDraft();
    safeSet(PHOTO_TRY_KEY, String(Date.now()));
  }
});
$('#photo-input').addEventListener('cancel', () => safeSet(PHOTO_TRY_KEY, null));
$('#photo-input').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const seq = ++photoSeq;
  const editing = $('#signup-form').dataset.editing === '1';
  setPhotoNote('사진을 불러오는 중…');
  if (!editing) await photoStash(file); // 처리하다 탭이 죽어도 다시 열렸을 때 이어서 할 수 있게
  try {
    const data = await preparePhoto(file);
    if (seq === photoSeq) setPhoto(data);
  } catch {
    if (seq === photoSeq) setPhotoNote('이 사진은 열 수 없어. 다른 사진(JPG·PNG)을 골라 줘.');
  }
  e.target.value = ''; // 같은 사진을 다시 골라도 반응하게
  if (!editing) {
    safeSet(PHOTO_TRY_KEY, null);
    photoStash(null);
  }
});

// 여기서 바로 찍기: 사진 앱으로 나가지 않아서 탭이 닫힐 일이 없다
let camera = null;
let cameraSeq = 0;
function stopCamera() {
  cameraSeq++;
  for (const t of camera?.getTracks() ?? []) t.stop();
  camera = null;
  $('#cam-video').srcObject = null;
  $('#cam-box').hidden = true;
  $('#btn-photo-cam').hidden = !navigator.mediaDevices?.getUserMedia;
}
$('#btn-photo-cam').addEventListener('click', async () => {
  stopCamera();
  const seq = cameraSeq;
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 720 } } });
    if (seq !== cameraSeq || $('#screen-signup').hidden) return s.getTracks().forEach((t) => t.stop()); // 기다리는 동안 화면을 떠남
    camera = s;
  } catch (err) {
    return setPhotoNote(err?.name === 'NotFoundError' ? '카메라를 찾을 수 없어. 사진을 골라 줘.' : '카메라가 막혀 있어. 주소창 왼쪽 아이콘에서 카메라를 허용하거나 사진을 골라 줘.');
  }
  setPhotoNote('');
  $('#cam-video').srcObject = camera;
  $('#cam-box').hidden = false;
  $('#btn-photo-cam').hidden = true;
  $('#cam-video').play().catch(() => {});
});
$('#btn-cam-shot').addEventListener('click', () => {
  const v = $('#cam-video');
  if (!v.videoWidth) return;
  photoSeq++;
  setPhoto(squarePhoto(v, v.videoWidth, v.videoHeight, 360));
  stopCamera();
});
$('#btn-cam-cancel').addEventListener('click', stopCamera);
document.addEventListener('visibilitychange', () => document.hidden && camera && stopCamera());

async function resizePhoto(file, max) {
  // 큰 폰 사진을 원본 크기로 펼치면 메모리가 부족해 페이지가 죽을 수 있어, 가능하면 줄이면서 읽는다
  let img;
  try {
    const probe = await createImageBitmap(file, { resizeWidth: 1024, resizeQuality: 'medium' });
    img = probe;
  } catch {
    img = await new Promise((ok, bad) => {
      const im = new Image();
      im.onload = () => ok(im);
      im.onerror = bad;
      im.src = URL.createObjectURL(file);
    });
  }
  return squarePhoto(img, img.width, img.height, max);
}
function squarePhoto(img, w, h, max) {
  // 정사각형으로 가운데를 잘라 max px 이하로 줄인다 (용량 절약)
  const side = Math.min(w, h);
  const c = document.createElement('canvas');
  c.width = c.height = Math.min(max, side);
  c.getContext('2d').drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, c.width, c.height);
  // WebP 로 만들 수 있으면 WebP (용량이 더 작다). iPhone Safari 등 못 만드는 브라우저는 PNG 를 돌려주므로 JPEG 로 보낸다
  // (서버가 받은 뒤 WebP 로 바꿔 저장한다)
  const webp = c.toDataURL('image/webp', 0.82);
  return webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/jpeg', 0.82);
}

$('#signup-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const editing = f.dataset.editing === '1';
  if (!editing && st.info?.signupKcp?.required && signupVerifiedBirth !== f.birthDate.value) {
    return ($('#signup-error').textContent = '가입 전에 휴대폰 성인인증을 완료해 줘.');
  }
  const body = { gender: f.gender.value, job: f.job.value, region: f.region.value, ageUp: Number(f.ageUp.value), ageDown: Number(f.ageDown.value) };
  // 생년월일: 가입·예전 회원 처음 입력·1회 바꾸기. 화면에서도 만 19세 미만은 막는다
  const changingBirth = editing && birthChanging && !!st.me?.profile?.birthDate && f.birthDate.value !== st.me.profile.birthDate;
  const needBirth = !editing || !st.me?.profile?.birthDate || changingBirth;
  if (needBirth) {
    const a = ageFromBirth(f.birthDate.value);
    if (a == null) return ($('#signup-error').textContent = '생년월일을 입력해 줘');
    if (a < MIN_AGE()) return ($('#signup-error').textContent = `만 ${MIN_AGE()}세 이상만 가입할 수 있어`);
    if (!f.adultConsent.checked) return ($('#signup-error').textContent = '만 19세 이상 확인에 동의해 줘');
    if (!editing) Object.assign(body, { birthDate: f.birthDate.value, adultConsent: true });
  }
  if (st.signupTicket && !editing) body.signupTicket = st.signupTicket;
  if (photoData) body.photo = photoData;
  if (!editing && !photoData) return ($('#signup-error').textContent = '프로필 사진을 선택해 줘');
  const handle = f.handle.value.trim().toLowerCase();
  if (!editing) body.handle = handle;
  // 수정: 예전 회원이 생년월일을 처음 입력하거나, 딱 한 번 바꾸기
  if (editing && needBirth) {
    if (changingBirth && !confirm(`생년월일을 ${f.birthDate.value}(으)로 바꿀까?\n\n생년월일은 딱 한 번만 바꿀 수 있어. 지금 바꾸면 다시는 바꿀 수 없어.`)) return;
    try {
      st.me = await api('/api/me/birthdate', { birthDate: f.birthDate.value, adultConsent: true });
      birthChanging = false;
    } catch (err) {
      return ($('#signup-error').textContent = err.message);
    }
  }
  // 수정: 아이디가 바뀌었으면 먼저 바꾼다
  if (editing && handle && handle !== st.me?.handle) {
    try {
      st.me = await api('/api/me/handle', { handle });
    } catch (err) {
      return ($('#signup-error').textContent = err.message);
    }
  }
  const r = await fetch(editing ? '/api/me' : '/api/signup', {
    method: editing ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(editing ? { Authorization: `Bearer ${st.token}` } : {}) },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) {
    if (!editing && j.code === 'KCP_SIGNUP_REQUIRED') {
      signupVerifiedBirth = '';
      const info = await fetch('/api/info', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(()=>null);
      if (info?.signupKcp?.required) {
        st.info = info;
        $('#signup-kcp').hidden = false;
        $('#btn-signup-kcp').disabled = !info.signupKcp.available;
      }
      renderSignupGate();
    }
    return ($('#signup-error').textContent = j.error);
  }
  if (!editing) {
    st.signupTicket = null;
    try { sessionStorage.removeItem('nsns_signup_resume'); localStorage.removeItem(DRAFT_KEY); } catch {}
    safeSet(SIGNUP_OPEN_KEY, null);
    st.token = j.token;
    safeSet('nsns_token', j.token);
    st.me = j.me;
    connect();
  } else {
    st.me = j;
    showLobby();
  }
  photoData = null;
});

// ───────────── 대기 ─────────────
// ───────────── 대기 공원 (대기 중인 사람들이 함께 걷고 점프하고 채팅) ─────────────
const park = { scene: null, on: false, arriving: false, lastSend: 0, joy: { active: false, x: 0, z: 0 }, keys: new Set(), keyAt: {}, lastKey: null };
window.__nsnsPark = park; // 진단용
function startPark() {
  if (park.on) return;
  try {
    park.scene ??= new ParkScene($('#park-canvas'), { prefetchModels });
  } catch {
    return; // 3D 를 못 쓰는 기기면 원래 대기 화면 그대로
  }
  park.on = true;
  park.arriving = false;
  syncAwake();
  document.body.classList.add('park-on');
  lockLandscape();
  $('#btn-park-bots').hidden = !st.info?.botFill;
  park.keys.clear();
  park.shift = false;
  // 대기실 버튼에 남은 포커스 풀기 (Space·Enter 가 그 버튼을 누르지 않게)
  document.activeElement?.blur?.();
  $('#park').hidden = false;
  $('#park').classList.remove('arrive');
  $('#park-fade').classList.remove('on');
  $('#park-log').innerHTML = '';
  park.scene.onMove = (m, force) => {
    const now = performance.now();
    if (!force && now - park.lastSend < 160) return;
    park.lastSend = now;
    sendWs({ t: 'park.move', x: m.x, z: m.z, face: m.face, y: m.base ?? 0 });
  };
  park.scene.start();
  sendWs({ t: 'park.sync' }); // 공원 인원 목록 받기
}
function stopPark() {
  if (!park.on) return;
  park.on = false;
  document.body.classList.remove('park-on');
  park.arriving = false;
  park.scene?.stop();
  park.keys.clear();
  $('#park').hidden = true;
  syncAwake();
}
/** 게임이 시작되면 공원은 메모리에서 완전히 치운다 (다시 대기하면 새로 만든다) */
function freePark() {
  if (!park.scene) return;
  park.scene.dispose();
  park.scene = null;
  const old = $('#park-canvas');
  const fresh = old.cloneNode(false); // 정리한 캔버스는 다시 쓸 수 없다
  old.replaceWith(fresh);
  bindParkCanvas(fresh);
}
function renderPark(status) {
  if (!status?.inQueue) return stopPark();
  startPark();
  if (!park.on) return;
  $('#d-male').textContent = status.male;
  $('#d-female').textContent = status.female;
  $('#d-male-need').textContent = status.need.male;
  $('#d-female-need').textContent = status.need.female;
  $('#d-msg').textContent = $('#queue-msg').textContent;
  park.scene.setRoommates(status.roommates ?? []);
  parkPeople();
}
function parkPeople() {
  if (park.arriving) return;
  const sc = park.scene;
  $('#park-people').textContent = sc?.people.size ?? 0;
  // 공원에는 조건이 다른 사람도 같이 있으므로, 누가 나와 같은 방에 갈 수 있는지 알려 준다
  const others = sc ? [...sc.people.keys()].filter((id) => id !== sc.meId) : [];
  const ok = others.filter((id) => sc.roommates.has(id)).length;
  const rest = others.length - ok;
  $('#park-match').hidden = !others.length;
  $('#park-match').textContent = `✓ 같은 방 가능 ${ok}명${rest ? ` · 나이 조건·모드가 다른 ${rest}명은 다른 방` : ''}`;
}
function parkLog(name, text, mine) {
  const d = document.createElement('div');
  const b = document.createElement('b');
  b.textContent = name;
  if (mine) b.style.color = '#e98a5d';
  d.append(b, document.createTextNode(text));
  const log = $('#park-log');
  log.appendChild(d);
  while (log.children.length > 8) log.firstChild.remove();
}
/** 서버의 park.* 메시지 */
function onParkMsg(m) {
  if (!park.on || !park.scene) return;
  const sc = park.scene;
  if (m.t === 'park.state') sc.setState(m.me, m.members);
  else if (m.t === 'park.join') sc.addPerson(m.m);
  else if (m.t === 'park.leave') sc.removePerson(m.id);
  else if (m.t === 'park.tick') sc.applyTick(m.p);
  else if (m.t === 'park.jump') sc.jump(m.id);
  else if (m.t === 'park.items') sc.setItems(m.items);
  else if (m.t === 'park.swing') sc.swing(m.id, m.kind);
  else if (m.t === 'park.throw') sc.throwBalloon(m.id, m.x, m.z, m.tx, m.tz, m.ms);
  else if (m.t === 'park.splash') sc.splash(m.x, m.z);
  else if (m.t === 'park.hit') sc.gotHit(m.id, m.x, m.z, m.dizzy, m.kind);
  else if (m.t === 'park.block') sc.setBlock(m.id, m.on);
  else if (m.t === 'park.chat') {
    sc.chat(m.id, m.text);
    parkLog(m.name, m.text, m.id === sc.meId);
  }
  parkPeople();
}
/** 방이 만들어졌을 때: "다 모였어!"를 잠깐 보여 준 뒤 게임 화면으로 */
function arriveThen(go) {
  if (!park.on) return go();
  if (park.arriving) return;
  park.arriving = true;
  $('#park').classList.add('arrive');
  $('#d-male').textContent = $('#d-male-need').textContent;
  $('#d-female').textContent = $('#d-female-need').textContent;
  $('#park-title').textContent = '🎉 다 모였어! 출발!';
  setTimeout(() => $('#park-fade').classList.add('on'), 900);
  setTimeout(() => {
    stopPark();
    $('#park-title').innerHTML = '🌳 대기 공원 · <span id="park-people">1</span>명';
    go();
  }, 1500);
}
// 막기: 누르고 있는 동안만 (방패를 들고 있을 때)
function parkBlock(on) {
  if (!park.on || !park.scene?.meId) return;
  on = !!on && park.scene.hasShieldMe();
  if (park.blocking === on) return;
  park.blocking = on;
  park.scene.setBlock(park.scene.meId, on);
  $('#btn-park-block').classList.toggle('on', on);
  sendWs({ t: 'park.block', on });
}
// 공격: 물풍선은 누르고 있는 동안 힘을 모아 떼면 던짐 (짧게 = 바로 앞, 1.2초 = 최대 거리)
const BALLOON_FULL_MS = 1200;
function parkAttack() {
  parkAttackDown();
  parkAttackUp();
}
/** @param {boolean} byMouse  마우스로 조준할 수 있는 입력(화면 클릭·F키)인지. 공격 버튼(폰)은 보는 방향으로 던진다 */
function parkAttackDown(byMouse = false) {
  if (!park.on || !park.scene?.meId || park.blocking) return;
  if (park.scene.myWeapon() === 'balloon') {
    if (park.charge) return;
    park.charge = { at: performance.now(), byMouse };
    $('#park-charge').hidden = false;
    return;
  }
  const me = park.scene.me;
  sendWs({ t: 'park.attack', face: me.face, x: me.x, z: me.z });
}
function parkAttackUp() {
  if (!park.charge) return;
  const power = Math.min(1, (performance.now() - park.charge.at) / BALLOON_FULL_MS);
  if (park.on && park.charge.byMouse) park.scene?.faceToPointer(park.mouse); // 짧게 눌러도 마우스 쪽으로
  park.charge = null;
  $('#park-charge').hidden = true;
  park.scene?.setAim(null);
  if (!park.on || !park.scene?.meId) return;
  const me = park.scene.me;
  sendWs({ t: 'park.attack', face: me.face, x: me.x, z: me.z, power });
}
function parkPick() {
  if (park.on && park.scene?.nearItem()) sendWs({ t: 'park.pick' });
}
$('#btn-park-attack').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  $('#btn-park-attack').setPointerCapture?.(e.pointerId);
  parkAttackDown();
});
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) $('#btn-park-attack').addEventListener(ev, () => parkAttackUp());
{
  const b = $('#btn-park-block');
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    b.setPointerCapture?.(e.pointerId);
    parkBlock(true);
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, () => parkBlock(false));
}
$('#btn-park-pick').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  parkPick();
});
// PC: 공원 화면을 클릭하면 공격
function bindParkCanvas(canvas) {
  watchGraphics(canvas);
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button === 0) {
      park.mouse = { x: e.clientX, y: e.clientY };
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch {} // 버튼 위에서 손을 떼도 던져지게
      parkAttackDown(true);
    }
    if (e.pointerType === 'mouse' && e.button === 2) parkBlock(true); // 우클릭 = 막기
  });
  canvas.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'mouse' && e.button === 0) parkAttackUp();
    if (e.pointerType === 'mouse' && e.button === 2) parkBlock(false);
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
}
bindParkCanvas($('#park-canvas'));
addEventListener('pointermove', (e) => {
  if (park.on && e.pointerType === 'mouse') park.mouse = { x: e.clientX, y: e.clientY };
});
function parkJump() {
  if (!park.on || !park.scene?.meId) return;
  if (park.scene.jump(park.scene.meId)) sendWs({ t: 'park.jump' }); // 공중에서 더 누르면 2단·3단 점프
}
// 시험용: 서버를 DEV_TOOLS=1 BOT_FILL=1 로 켰을 때만 보인다
$('#btn-park-bots').addEventListener('click', async (e) => {
  e.currentTarget.blur();
  const r = await fetch('/api/dev/fill-bots', { method: 'POST' }).catch(() => null);
  const j = await r?.json().catch(() => null);
  if (!r?.ok) toast(j?.error || '봇 채우기 실패');
  else if (!j?.started) toast('시작하지 못했어. 기다리는 사람의 남은 입장 횟수를 확인해 줘.');
});
$('#btn-park-cancel').addEventListener('click', () => {
  if ($('#btn-queue').dataset.in) $('#btn-queue').click();
});
$('#btn-park-jump').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  parkJump();
});
$('#park-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const i = $('#park-input');
  const text = i.value.trim();
  if (!text) return i.blur();
  sendWs({ t: 'park.chat', text });
  i.value = '';
  if (!matchMedia('(pointer: coarse)').matches) i.blur();
});
{
  // 조이스틱 (폰)
  const el = $('#park-joy');
  const knob = $('#park-knob');
  const setFrom = (e) => {
    const r = el.getBoundingClientRect();
    let x = e.clientX - (r.left + r.width / 2);
    let y = e.clientY - (r.top + r.height / 2);
    const max = r.width / 2 - 12;
    const len = Math.hypot(x, y);
    if (len > max) {
      x = (x / len) * max;
      y = (y / len) * max;
    }
    knob.style.transform = `translate(${x}px, ${y}px)`;
    park.joy.x = x / max;
    park.joy.z = y / max;
  };
  el.addEventListener('pointerdown', (e) => {
    park.joy.active = true;
    el.setPointerCapture(e.pointerId);
    setFrom(e);
  });
  el.addEventListener('pointermove', (e) => park.joy.active && setFrom(e));
  const end = () => {
    park.joy.active = false;
    park.joy.x = park.joy.z = 0;
    knob.style.transform = '';
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('lostpointercapture', end);
  // 키보드 (PC): 방향키·WASD 이동, Space 점프, Enter 채팅
  const KEY = { ArrowUp: 'u', KeyW: 'u', ArrowDown: 'd', KeyS: 'd', ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r' };
  addEventListener('keydown', (e) => {
    if (!park.on) return;
    park.lastKey = KEY[e.code] ?? null; // 키 반복은 마지막에 누른 키만 온다
    const inInput = e.target.id === 'park-input';
    if (e.key === 'Enter' && !e.isComposing && !inInput) {
      e.preventDefault();
      $('#park-input').focus();
      return;
    }
    if (inInput) {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    if (e.code === 'KeyE' && !e.repeat) return parkPick();
    if (e.code === 'KeyF') {
      if (!e.repeat) parkAttackDown(true);
      return;
    }
    if (e.code === 'KeyQ' && !e.repeat) {
      parkBlock(false);
      return sendWs({ t: 'park.drop' });
    }
    if (e.code === 'KeyG') {
      if (!e.repeat) parkBlock(true);
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) parkJump(); // 꾹 누르고 있어도 한 번만 (2·3단 점프는 다시 눌러야)
    } else if (KEY[e.code]) {
      e.preventDefault();
      park.keys.add(KEY[e.code]);
      park.keyAt[KEY[e.code]] = performance.now(); // 누르고 있으면 계속 갱신됨 (키 반복)
    }
  });
  addEventListener('keyup', (e) => {
    if (KEY[e.code]) park.keys.delete(KEY[e.code]);
    if (e.code === 'KeyG') parkBlock(false);
    if (e.code === 'KeyF') parkAttackUp();
    if (e.key === 'Shift') park.shift = false;
  });
  addEventListener('keydown', (e) => {
    if (e.key === 'Shift') park.shift = true;
  });
  addEventListener('blur', () => {
    park.keys.clear();
    park.shift = false;
    parkBlock(false);
  });
  document.addEventListener('visibilitychange', () => {
    park.keys.clear();
    park.shift = false;
  });
  $('#park-input').addEventListener('focus', () => park.keys.clear());
  const loop = () => {
    if (park.on && park.scene) {
      // 키를 뗀 신호를 놓친 경우(한글 입력·다른 곳 클릭 등) 그 방향으로 계속 가지 않게:
      // 누르고 있으면 키 반복으로 계속 신호가 오므로, 1.2초 넘게 안 오면 뗀 것으로 본다 (윈도 키 반복 지연 최대 약 1초)
      // 단, 키 반복은 마지막에 누른 키만 온다. 이동 중에 점프(Space)·달리기(Shift)·다른 방향을 누르면
      // 먼저 누르던 방향키는 계속 누르고 있어도 신호가 끊기므로, 마지막에 누른 키일 때만 이 검사를 한다
      const lk = park.lastKey;
      if (lk && park.keys.has(lk) && performance.now() - (park.keyAt[lk] ?? 0) > 1200) park.keys.delete(lk);
      let kx = (park.keys.has('r') ? 1 : 0) - (park.keys.has('l') ? 1 : 0);
      let kz = (park.keys.has('d') ? 1 : 0) - (park.keys.has('u') ? 1 : 0);
      if (kx && kz) {
        kx *= Math.SQRT1_2;
        kz *= Math.SQRT1_2;
      }
      park.scene.input.x = park.joy.active ? park.joy.x : kx;
      park.scene.input.z = park.joy.active ? park.joy.z : kz;
      // 달리기: Shift 를 누른 채 이동 (PC) / 조이스틱을 끝까지 밀기 (폰)
      const ab = parkAbilities();
      park.scene.maxJumps = ab.jumps;
      park.scene.dashing = ab.dash && (park.joy.active ? Math.hypot(park.joy.x, park.joy.z) > 0.92 : park.shift);
      if (park.charge) {
        const pw = Math.min(1, (performance.now() - park.charge.at) / BALLOON_FULL_MS);
        $('#park-charge-fill').style.width = `${Math.round(pw * 100)}%`;
        park.scene.setAim(2 + pw * 12); // 서버와 같은 계산 (2m ~ 14m)
        park.scene.aimPtr = park.charge.byMouse ? park.mouse : null;
        if (park.scene.myWeapon() !== 'balloon') parkAttackUp();
      }
      const hasShield = park.scene.hasShieldMe();
      if ($('#btn-park-block').hidden === hasShield) $('#btn-park-block').hidden = !hasShield;
      if (!hasShield && park.blocking) parkBlock(false);
      const near = park.scene.nearItem();
      const pb = $('#btn-park-pick');
      if (!!near !== !pb.hidden) pb.hidden = !near;
      if (near && pb.dataset.kind !== near.kind) {
        pb.dataset.kind = near.kind;
        pb.textContent = `줍기 · ${{ hammer: '뿅망치', pepero: '빼빼로', balloon: '물풍선' }[near.kind] ?? ''}`;
      }
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

function showLobby(status) {
  st.guest = false;
  document.body.classList.remove('guest');
  $('#btn-edit').textContent = '프로필 수정 ›';
  show('screen-lobby');
  renderAdultGate();
  if (st.pendingDm) {
    const id = st.pendingDm;
    st.pendingDm = null;
    const outcome = st.pendingAdultResult;
    st.pendingAdultResult = null;
    setTimeout(async () => {
      openSocial('matches');
      await loadSocial();
      await openDm(id);
      if (outcome) showAdultResult(outcome);
    }, 300);
  }
  audio.update(null); // 대기 화면 음악
  voice.reset(); // 게임 음성 연결 끊기
  // 가입 중에 미뤄 둔 새 버전은 대기 화면에서 적용
  if (st.pendingUpdate?.waiting && !st.view) {
    st.pendingUpdate.waiting.postMessage('skipWaiting');
    st.pendingUpdate = null;
  }
  $('#lobby-photo').src = st.me.profile.photoUrl;
  const p = st.me.profile;
  const range = p.ageUp == null || (p.ageUp >= 40 && p.ageDown >= 40) ? '나이 상관없음' : `${Math.max(19, p.age - (p.ageDown ?? 40))}~${p.age + (p.ageUp ?? 40)}세와 매칭`;
  showLobbyName();
  $('#lobby-me').textContent = `${p.job} · ${p.region} · ${range}`;
  $('#btn-edit-2').hidden = false;
  $('#btn-delete-account').hidden = false;
  if (status) {
    // 게임 모드 (6:6 오리지널 / 3:3 미니): 대기 중이면 대기 중인 모드, 아니면 고른 모드의 대기 인원을 보여 준다
    st.queueStatus = status;
    if (status.inQueue && status.mode) st.mode = status.mode;
    const ms = !status.inQueue && status.modes?.[gameMode()];
    if (ms) status = { ...status, male: ms.male, female: ms.female, need: ms.need, more: null };
    renderModePick(status);
    $('#q-male').textContent = status.male;
    $('#q-female').textContent = status.female;
    $('#q-male-need').textContent = status.need.male;
    $('#q-female-need').textContent = status.need.female;
    $('#btn-queue').innerHTML = status.inQueue ? '<span aria-hidden="true">⏳</span> 대기 취소' : '<span aria-hidden="true">🎮</span> 게임 입장';
    // 대기를 시작하면 캐릭터 3D 모델을 미리 받아 둔다 (게임 시작 때 예전 캐릭터가 잠깐 보이지 않게)
    if (status.inQueue) prefetchModels(status.mode ?? gameMode());
    $('#btn-queue').disabled = !status.inQueue && ['FULL', '점검'].includes(status.serverStatus);
    if ($('#btn-queue').disabled) $('#btn-queue').textContent = status.serverStatus;
    $('#btn-queue').dataset.in = status.inQueue ? '1' : '';
    if (!status.inQueue && publicServers.length) paintServerStatus();
    $('#btn-queue').classList.toggle('waiting', !!status.inQueue);
    const mine = p.gender;
    const need = status.need[mine] - status[mine];
    if (status.inQueue) {
      // 내 나이 조건과 서로 맞는 사람 기준으로 남은 인원
      const more = status.more ?? { male: status.need.male - status.male, female: status.need.female - status.female };
      const parts = [more.male > 0 ? `남자 ${more.male}명` : '', more.female > 0 ? `여자 ${more.female}명` : ''].filter(Boolean);
      const others = status.total ? status.total.male + status.total.female - status.male - status.female : 0;
      $('#queue-msg').textContent = parts.length
        ? `대기 중이야. ${parts.join(', ')} 더 오면 시작해.${others > 0 ? ` (나이 조건이 안 맞는 대기자 ${others}명은 다른 방)` : ''}`
        : '곧 시작해!';
    } else {
      $('#queue-msg').textContent = need <= 0 ? `${G[mine]} 자리는 다 찼어. 대기하면 다음 방에 들어가.` : `${status.need.male + status.need.female}명이 모이면 바로 시작해. (선착순 · 나이 조건이 서로 맞는 사람끼리)`;
    }
  }
  renderWallet();
  renderAccount();
  renderLeaveNote();
  renderParty();
  if (status?.inQueue && st.party.party) $('#queue-msg').textContent += ' 👥 친구와 함께 대기 중';
  if (status) renderPark(status);
  refreshSocialSoon();
  // 입장권은 방이 시작될 때 줄어드니 대기 화면에 올 때마다 새로 받아 온다
  if (!st.meFetchedAt || Date.now() - st.meFetchedAt > 5000) {
    st.meFetchedAt = Date.now();
    fetch('/api/me', { headers: authHeaders() }).then((r) => (r.ok ? r.json() : null)).then((me) => {
      if (!me) return;
      st.me = me;
      renderWallet();
      renderAccount();
      renderLeaveNote();
      if ($('#screen-lobby').hidden === false) showLobbyName();
    }).catch(() => {});
  }
  if (st.payResult) {
    const r = st.payResult;
    st.payResult = null;
    $('#shop-note').textContent = r === 'ok' ? '✅ 결제 완료! 산 상품이 들어왔어.' : r === 'cancel' ? '결제를 취소했어.' : '결제에 실패했어. 잠시 뒤 다시 시도해 줘.';
    toastLobby(r === 'ok' ? '✅ 결제 완료! 산 상품이 들어왔어.' : r === 'cancel' ? '결제를 취소했어.' : '결제에 실패했어. 잠시 뒤 다시 시도해 줘.');
    history.replaceState(null, '', location.pathname);
  }
  if (st.info) {
    $('#lobby-info').textContent = `이번 설정: 데이트 ${st.info.dateRounds}회 · 예상 약 ${Math.round(st.info.estimateMinutes)}분${st.info.timeScale !== 1 ? ` (개발 배속 ×${st.info.timeScale})` : ''} · 음성: ${realVoice() ? '실제 음성 (마이크 필요)' : '모의 구현'}`;
  }
  renderMicCheck();
}

// ── 대기실 마이크 확인: 허용 여부를 묻고, 켜서 소리 막대로 테스트 (게임 중에는 자기소개·데이트 때만 켜진다) ──
const micTest = { stop: null, timer: 0 };
async function renderMicCheck() {
  const box = $('#mic-check');
  box.hidden = !realVoice();
  if (box.hidden || micTest.stop) return;
  const s = await voice.permissionState();
  if (micTest.stop) return;
  box.classList.toggle('ok', s === 'granted');
  box.classList.toggle('bad', s === 'denied');
  $('#mic-status').textContent = s === 'granted' ? '🎙 마이크 허용됨 · 자기소개·데이트 때만 켜져요'
    : s === 'denied' ? '🎙 마이크가 막혀 있어요 · 주소창 왼쪽 🔒 에서 허용해 주세요'
      : '🎙 자기소개·데이트는 목소리로 대화해요 · 마이크를 허용해 주세요';
  $('#btn-mic-test').textContent = s === 'granted' ? '마이크 테스트' : '마이크 켜고 테스트';
}
function stopMicTest() {
  clearTimeout(micTest.timer);
  micTest.stop?.();
  micTest.stop = null;
  $('#mic-level').style.width = '0';
  renderMicCheck();
}
$('#btn-mic-test').addEventListener('click', async () => {
  if (micTest.stop) return stopMicTest();
  try {
    micTest.stop = await voice.startTest((l) => ($('#mic-level').style.width = `${Math.round(l * 100)}%`));
  } catch {
    $('#mic-check').classList.add('bad');
    $('#mic-status').textContent = '🎙 마이크를 쓸 수 없어요 · 주소창 왼쪽 🔒 에서 허용해 주세요';
    return;
  }
  $('#mic-check').classList.add('ok');
  $('#mic-check').classList.remove('bad');
  $('#mic-status').textContent = '🎙 말해 보세요 · 막대가 움직이면 잘 들려요';
  $('#btn-mic-test').textContent = '테스트 끝내기';
  micTest.timer = setTimeout(stopMicTest, 15000);
});
// 게임 중에 창을 닫으려 하면 한 번 묻는다 (3분 넘게 안 돌아오면 무단 이탈로 기록)
addEventListener('beforeunload', (e) => {
  const ph = st.view?.phase;
  if (st.reloading || !ph || ['result', 'contact', 'ended'].includes(ph)) return;
  e.preventDefault();
  e.returnValue = '';
});

function showLobbyName() {
  const p = st.me.profile;
  $('#lobby-name').innerHTML = `${G[p.gender]} · ${p.age}세 ${st.me.handle ? `<span class="me-handle">@${esc(st.me.handle)}</span>` : '<button type="button" class="me-handle need" id="btn-set-handle">아이디 정하기</button>'}`;
  $('#btn-set-handle')?.addEventListener('click', () => openSocial('friends', 'add'));
  // 예전 회원: 생년월일을 입력해야 게임에 들어갈 수 있다
  if (st.me.needBirthDate) {
    $('#lobby-name').insertAdjacentHTML('beforeend', ' <button type="button" class="me-handle need" id="btn-set-birth">생년월일 입력 필요</button>');
    $('#btn-set-birth').addEventListener('click', () => showSignup(true));
  }
}
/** 무단 이탈 안내 (대기 화면) */
function renderLeaveNote() {
  const l = st.me?.leave;
  let el = $('#leave-note');
  const text = l?.blockedUntil > Date.now()
    ? `⛔ 게임 중 무단 이탈이 반복돼서 ${new Date(l.blockedUntil).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}까지 무료 입장이 제한돼. (최근 30일 ${l.count}회 · 월정액·유료 입장권이 있으면 입장할 수 있어)`
    : l?.count ? `⚠️ 최근 30일 무단 이탈 ${l.count}회. 함께한 사람들을 위해 끝까지 함께해 줘.` : '';
  if (!text) return el?.remove();
  if (!el) {
    el = document.createElement('p');
    el.id = 'leave-note';
    el.className = 'leave-note';
    $('.hero-actions').prepend(el);
  }
  el.textContent = text;
}
$('#btn-edit').addEventListener('click', () => (st.guest ? goLogin('') : showSignup(true)));
$('#btn-edit-2').addEventListener('click', () => showSignup(true));

// 상단 바: 게임 안내·설정 창
function closeModals() {
  for (const m of document.querySelectorAll('.modal')) m.hidden = true;
  closeShop();
  for (const b of document.querySelectorAll('#tb-nav button')) b.classList.toggle('on', b.dataset.tab === 'lobby');
}
function openModal(id) {
  closeModals();
  $(id).hidden = false;
}
for (const m of document.querySelectorAll('.modal')) {
  m.addEventListener('click', (e) => {
    if (e.target === m || e.target.closest('[data-close]')) closeModals();
  });
}
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModals();
});
for (const b of document.querySelectorAll('#tb-nav button')) {
  b.addEventListener('click', () => {
    const tab = b.dataset.tab;
    if (tab === 'lobby') return closeModals();
    if (tab === 'guide') openModal('#modal-guide');
    else if (tab === 'shop') return openShop();
    else if (st.guest) return goLogin('나의 인연은 로그인한 뒤에 볼 수 있어요.');
    else openSocial(tab);
    for (const x of document.querySelectorAll('#tb-nav button')) x.classList.toggle('on', x === b);
  });
}
$('#btn-settings').addEventListener('click', () => openModal('#modal-settings'));

// ───────────── 친구 · 나의 인연 · 메시지 ─────────────
// 규칙(서버와 같음): 친구는 같은 성별끼리만(함께한 사람·아이디로 신청). 메시지는 같은 성별 친구, 또는 최종 선택에서 서로 고른 이성끼리만
const soc = { data: null, mode: 'friends', sub: 'list', dmWith: null, timer: null, loading: null };
const GS = { male: '♂', female: '♀' };
function ago(at) {
  const s = Math.max(0, (Date.now() - at) / 1000);
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return `${Math.floor(s / 86400)}일 전`;
}
function dateLabel(at) {
  return new Date(at).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
}
function presence(c) {
  if (c.isBot) return '<span class="st off">봇 (시험용)</span>';
  if (c.inGame) return '<span class="st game">게임 중</span>';
  return c.online ? '<span class="st on">온라인</span>' : '<span class="st off">오프라인</span>';
}
function personRow(c, actions = '', sub = '') {
  return `<div class="person" data-id="${esc(c.id)}">
    <img src="${esc(c.photoUrl)}" alt="" loading="lazy" />
    <div class="p-text"><div class="p-name">${esc(c.alias || (c.handle ? `@${c.handle}` : '이름 없음'))} <span class="g ${c.gender}">${GS[c.gender] ?? ''}</span> <span class="p-age">${c.age}세</span>${c.alias && c.handle ? ` <span class="p-handle">@${esc(c.handle)}</span>` : ''}</div>${sub || presence(c)}</div>
    <div class="p-acts">${actions}</div>
  </div>`;
}
async function api(path, body) {
  const r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
  const j = r ? await r.json().catch(() => ({})) : { error: '연결이 끊겼어' };
  if (!r?.ok) throw new Error(j.error || '실패했어');
  return j;
}
async function loadSocial() {
  if (!st.token) return null;
  soc.loading ??= api('/api/social').then((d) => {
    soc.data = d;
    renderSocialBadges();
    renderFriendsCard();
    // 아이디로 추가 화면은 입력 중일 수 있어 다시 그리지 않는다
    if (!$('#modal-social').hidden && $('#dm').hidden && !(soc.mode === 'friends' && soc.sub === 'add')) renderSocial();
    return d;
  }).catch(() => null).finally(() => (soc.loading = null));
  return soc.loading;
}
let socialRefresh = null;
function refreshSocialSoon() {
  clearTimeout(socialRefresh);
  socialRefresh = setTimeout(loadSocial, 250);
}
function renderSocialBadges() {
  const d = soc.data;
  const set = (el, n) => { el.hidden = !n; el.textContent = n > 9 ? '9+' : n || ''; };
  set($('#badge-friends'), d?.incoming.length ?? 0);
  set($('#badge-msgs'), d?.unread ?? 0);
}
function lobbyMatchCopy(state) {
  if (state === 'verify') return ['1:1 대화를 하려면 본인인증이 필요합니다.', '본인인증하기'];
  if (state === 'waiting') return ['상대도 본인인증을 마치면 대화할 수 있어요.', '상태 보기'];
  if (state === 'ready') return ['', '대화하기'];
  return ['', '인연 보기'];
}
function renderLobbyMatches(d) {
  const area = $('#fc-match-area');
  const list = $('#fc-match-list');
  const seen = new Set();
  const matches = (d.matches ?? []).filter(c => !seen.has(c.id) && seen.add(c.id));
  area.hidden = matches.length === 0;
  list.innerHTML = matches.slice(0, 3).map(c => {
    const [note, button] = lobbyMatchCopy(c.chatState);
    return personRow(c, '<button type="button" class="pill-btn pk" data-act="chat">' + esc(button) + '</button>',
      note ? '<span class="st">' + esc(note) + '</span>' : '<span class="tag pk">매치 성공</span>');
  }).join('');
  $('#fc-match-more').hidden = matches.length <= 3;
  bindPeople(list);
}
function renderFriendsCard() {
  const d = soc.data;
  if (!d) return;
  renderLobbyMatches(d);
  $('#fc-count').textContent = `${d.friends.length}명`;
  $('#fc-list').innerHTML = d.friends.length
    ? d.friends.slice(0, 6).map((c) => personRow(c, `<button type="button" class="ic" data-act="chat" aria-label="대화하기">💬</button>`)).join('')
    : `<p class="empty">아직 친구가 없어. 친구 아이디를 알면 바로 신청할 수 있어.</p>`;
  bindPeople($('#fc-list'));
}
$('#btn-friend-add').addEventListener('click', () => openSocial('friends', 'add'));
$('#fc-match-more').addEventListener('click', () => openSocial('matches'));

function openSocial(mode, sub) {
  soc.mode = mode;
  soc.sub = sub ?? (mode === 'friends' ? (soc.data?.incoming.length ? 'incoming' : 'list') : 'list');
  openModal('#modal-social');
  for (const x of document.querySelectorAll('#tb-nav button')) x.classList.toggle('on', x.dataset.tab === mode);
  closeDm();
  renderSocial();
  loadSocial();
  clearInterval(soc.timer);
  soc.timer = setInterval(() => (!$('#modal-social').hidden ? loadSocial() : clearInterval(soc.timer)), 20000);
}

function renderSocial() {
  const d = soc.data;
  const titles = { friends: '👥 친구', matches: '💗 나의 인연', messages: '💬 메시지' };
  $('#soc-title').textContent = titles[soc.mode];
  const tabs = soc.mode === 'friends'
    ? [['list', `친구 목록${d ? ` ${d.friends.length}` : ''}`], ['add', '아이디로 추가'], ['incoming', `신청${d?.incoming.length ? ` ${d.incoming.length}` : ''}`], ['met', '함께한 사람']]
    : [];
  $('#soc-tabs').innerHTML = tabs.map(([k, l]) => `<button type="button" data-sub="${k}" class="${soc.sub === k ? 'on' : ''}">${esc(l)}</button>`).join('');
  $('#soc-tabs').hidden = !tabs.length;
  for (const b of document.querySelectorAll('#soc-tabs button')) b.onclick = () => { soc.sub = b.dataset.sub; renderSocial(); };
  const body = $('#soc-body');
  if (soc.mode === 'friends' && soc.sub === 'add') return renderAddFriend(body);
  if (!d) return (body.innerHTML = '<p class="empty">불러오는 중…</p>');
  let html = '';
  if (soc.mode === 'friends' && soc.sub === 'list') {
    html = d.friends.length
      ? d.friends.map((c) => personRow(c, `<button type="button" class="ic" data-act="chat" aria-label="대화하기">💬</button>`)).join('')
      : '<p class="empty">아직 친구가 없어.<br>친구 추가는 같은 성별끼리만 할 수 있어. "아이디로 추가"나 "함께한 사람"에서 신청해 봐.<br>이성과는 최종 선택에서 서로 고르면 💗 나의 인연에서 메시지를 주고받을 수 있어.</p>';
  } else if (soc.mode === 'friends' && soc.sub === 'incoming') {
    html = '<h4 class="soc-sec">받은 신청</h4>' + (d.incoming.length
      ? d.incoming.map((c) => personRow(c, `<button type="button" class="pill-btn pk" data-act="accept">수락</button><button type="button" class="pill-btn" data-act="decline">거절</button><button type="button" class="ic sm" data-act="block" aria-label="차단" title="차단">🚫</button>`, `<span class="st">${ago(c.at)} 신청${c.alias ? '' : ' · 아이디로 신청'}</span>`)).join('')
      : '<p class="empty">받은 친구 신청이 없어.</p>');
    const sent = d.sent ?? [];
    if (sent.length) html += '<h4 class="soc-sec">보낸 신청</h4>' + sent.map((c) => personRow(c, '<button type="button" class="pill-btn" data-act="cancel">신청 취소</button>', `<span class="st">${ago(c.at)} 보냄 · 수락 기다리는 중</span>`)).join('');
  } else if (soc.mode === 'friends' && soc.sub === 'met') {
    html = d.met.length
      ? `<p class="hint">같은 성별이면 친구 신청을 할 수 있어. 이성은 최종 선택에서 서로 고른 경우에만 대화할 수 있어.</p>` + d.met.map((c) => personRow(c,
        (c.friend ? '<span class="tag">친구</span>' : c.canFriend === false ? (c.matched ? '<button type="button" class="pill-btn pk" data-act="chat">대화하기</button>' : '') : c.requested ? '<button type="button" class="pill-btn" data-act="cancel">신청 취소</button>' : '<button type="button" class="pill-btn pk" data-act="request">친구 신청</button>') + '<button type="button" class="ic sm" data-act="report" aria-label="신고" title="신고">🚨</button>',
        `<span class="st">${dateLabel(c.at)} 함께함</span>`)).join('')
      : '<p class="empty">아직 함께한 사람이 없어. 게임을 한 판 하면 여기에 나와.</p>';
  } else if (soc.mode === 'matches') {
    html = `<p class="hint">서로를 최종 선택한 상대야. 게임 밖 1:1 대화를 이어갈 수 있어. 나솔너솔은 연락처를 제공하거나 교환을 중개하지 않으니, 개인정보 공유는 신중하게 직접 판단해 줘.</p>` + (d.matches.length
      ? d.matches.map((c) => personRow(c, `<button type="button" class="pill-btn pk" data-act="chat">대화하기</button>`, `<span class="tag pk">매칭 성공 💗</span> <span class="st">${dateLabel(c.at)} 게임</span>`)).join('')
      : '<p class="empty">아직 매칭된 인연이 없어. 최종 선택에서 서로를 고르면 여기에 나와.</p>');
  } else if (soc.mode === 'messages') {
    html = d.threads.length
      ? d.threads.map((c) => personRow(c, c.unread ? `<i class="badge on">${c.unread}</i>` : '', `<span class="last">${c.last.mine ? '나: ' : ''}${esc(c.last.text)}</span> <span class="st">· ${ago(c.last.at)}</span>`)).join('')
      : '<p class="empty">아직 대화가 없어. 친구나 매칭된 상대에게 먼저 말을 걸어 봐.</p>';
  }
  body.innerHTML = html;
  bindPeople(body, soc.mode === 'messages');
}

/** 친구 > 아이디로 추가: 내 아이디 (없으면 정하기) + 친구 아이디로 찾아서 신청 */
function renderAddFriend(body) {
  const mine = st.me?.handle;
  body.innerHTML = `
    <div class="add-friend">
      <div class="af-me">
        <span class="muted small">내 아이디</span>
        ${mine
          ? `<b class="af-handle">@${esc(mine)}</b><button type="button" class="pill-btn" id="af-copy">복사</button>`
          : `<form id="af-set" class="af-row" autocomplete="off"><span class="handle-in"><i aria-hidden="true">@</i><input id="af-set-in" maxlength="15" autocapitalize="none" spellcheck="false" placeholder="아이디 정하기" /></span><button class="pill-btn pk" type="submit">정하기</button></form>
             <p class="tiny muted" id="af-set-note">아이디를 정하면 친구가 나를 찾아 신청할 수 있어. 영문 소문자·숫자·_ . 4~15자</p>`}
      </div>
      <form id="af-find" class="af-row" autocomplete="off">
        <span class="handle-in"><i aria-hidden="true">@</i><input id="af-find-in" maxlength="16" autocapitalize="none" spellcheck="false" placeholder="친구 아이디 입력" /></span>
        <button class="pill-btn pk" type="submit">찾기</button>
      </form>
      <div id="af-result"></div>
      <p class="hint">친구 추가는 같은 성별끼리만 할 수 있고, 상대가 수락해야 친구가 돼. 모르는 사람의 신청은 거절하거나 차단할 수 있어.</p>
    </div>`;
  $('#af-copy')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(mine); toastLobby('아이디를 복사했어'); } catch { toastLobby(`내 아이디: @${mine}`); }
  });
  $('#af-set')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      st.me = await api('/api/me/handle', { handle: $('#af-set-in').value });
      toastLobby(`아이디를 @${st.me.handle} 로 정했어`);
      showLobbyName();
      renderAddFriend(body);
    } catch (err) {
      $('#af-set-note').textContent = err.message;
      $('#af-set-note').className = 'tiny bad';
    }
  });
  $('#af-find').addEventListener('submit', async (e) => {
    e.preventDefault();
    const h = $('#af-find-in').value.trim().toLowerCase().replace(/^@/, '');
    const out = $('#af-result');
    if (!h) return;
    out.innerHTML = '<p class="empty">찾는 중…</p>';
    try {
      const c = await api(`/api/users/find?handle=${encodeURIComponent(h)}`);
      const act = c.self ? '<span class="tag">나</span>'
        : c.canFriend === false ? '<span class="tag">이성은 친구 추가 불가</span>'
        : c.friend ? '<span class="tag">이미 친구</span>'
        : c.incoming ? '<button type="button" class="pill-btn pk" data-act="accept">신청 수락</button>'
        : c.requested ? '<span class="tag">신청 보냄</span>'
        : '<button type="button" class="pill-btn pk" data-act="handle-request">친구 신청</button>';
      out.innerHTML = `<div class="person" data-id="${esc(c.id)}"><img src="${esc(c.photoUrl)}" alt="" /><div class="p-text"><div class="p-name">@${esc(c.handle)} <span class="g ${c.gender}">${GS[c.gender] ?? ''}</span></div></div><div class="p-acts">${act}</div></div>`;
      const btn = out.querySelector('[data-act="handle-request"]');
      if (btn) btn.onclick = async () => {
        btn.disabled = true;
        try {
          const r = await api('/api/friends/request', { handle: c.handle });
          toastLobby(r.status === 'friends' ? '서로 신청해서 바로 친구가 됐어!' : `@${c.handle} 에게 친구 신청을 보냈어`);
          btn.outerHTML = `<span class="tag">${r.status === 'friends' ? '친구' : '신청 보냄'}</span>`;
          loadSocial();
        } catch (err) {
          toastLobby(err.message);
          btn.disabled = false;
        }
      };
      else bindPeople(out);
    } catch (err) {
      out.innerHTML = `<p class="empty">${esc(err.message)}</p>`;
    }
  });
}

function bindPeople(root, rowOpensChat = false) {
  for (const row of root.querySelectorAll('.person')) {
    const id = row.dataset.id;
    if (rowOpensChat) row.onclick = () => openDm(id);
    for (const b of row.querySelectorAll('[data-act]')) {
      b.onclick = async (e) => {
        e.stopPropagation();
        const act = b.dataset.act;
        if (act === 'report') {
          const who = [...(soc.data?.met ?? []), ...(soc.data?.friends ?? [])].find((x) => x.id === id);
          return openReport({ userId: id, context: 'met', name: who?.alias });
        }
        if (act === 'chat') {
          if ($('#modal-social').hidden) openSocial('messages');
          return openDm(id);
        }
        if (act === 'block' && !confirm('이 사람을 차단할까? 서로 메시지와 친구 신청을 보낼 수 없게 돼.')) return;
        b.disabled = true;
        try {
          if (act === 'block') { await api('/api/block', { userId: id }); toastLobby('차단했어'); }
          if (act === 'request') {
            const r = await api('/api/friends/request', { userId: id });
            toastLobby(r.status === 'friends' ? '서로 신청해서 바로 친구가 됐어!' : '친구 신청을 보냈어');
          }
          if (act === 'cancel') await api('/api/friends/cancel', { userId: id });
          if (act === 'accept') { await api('/api/friends/respond', { userId: id, accept: true }); toastLobby('친구가 됐어!'); }
          if (act === 'decline') await api('/api/friends/respond', { userId: id, accept: false });
        } catch (err) {
          toastLobby(err.message);
        }
        await loadSocial();
        renderSocial();
      };
    }
  }
}

// ── 성인 인증 관문: 로그인 뒤 휴대폰 본인확인을 마쳐야 게임·결제를 쓸 수 있다 ──
const ADULT_GATE_MSG = {
  ok: '✅ 성인 인증이 끝났어. 이제 이용할 수 있어!',
  age: '만 19세 이상만 이용할 수 있어.',
  linked: '이미 다른 계정에 연결된 인증이야. 고객센터로 문의해 줘.',
  mismatch: '인증 정보를 확인하지 못했어. 다시 시도해 줘.',
  retry: '인증이 완료되지 않았어. 다시 시도할 수 있어.',
};
// 성인 인증 창은 게임 입장·결제를 하려 할 때만 연다 (사이트에 들어오자마자 막지 않는다)
const needAdult = () => !!(st.me?.adult?.required && !st.me.adult.verified);
function renderAdultGate(open = false) {
  const need = needAdult();
  if (!need) st.adultGateOpen = false;
  else if (open || st.pendingGateResult) st.adultGateOpen = true;
  $('#adult-gate').hidden = !st.adultGateOpen;
  if (st.pendingGateResult) {
    const r = st.pendingGateResult;
    st.pendingGateResult = null;
    if (need) $('#adult-gate-msg').textContent = ADULT_GATE_MSG[r] ?? ADULT_GATE_MSG.retry;
    else if (r === 'ok') toastLobby(ADULT_GATE_MSG.ok);
  }
}
async function refreshAdult() {
  const r = await fetch('/api/me', { headers: authHeaders() }).catch(() => null);
  if (!r?.ok) return;
  const was = st.me?.adult?.verified;
  st.me = await r.json();
  renderAdultGate();
  if (!was && st.me.adult?.verified) { toastLobby(ADULT_GATE_MSG.ok); renderWallet?.(); }
}
$('#adult-gate-close').addEventListener('click', () => {
  st.adultGateOpen = false;
  $('#adult-gate').hidden = true;
});
$('#adult-gate-agree').addEventListener('change', (e) => { $('#adult-gate-start').disabled = !e.target.checked; });
$('#adult-gate-logout').addEventListener('click', () => {
  safeSet('nsns_token', null);
  location.href = '/';
});
$('#adult-gate-start').addEventListener('click', async (e) => {
  const button = e.currentTarget;
  button.disabled = true;
  $('#adult-gate-msg').textContent = '';
  const mobile = matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|KAKAOTALK/i.test(navigator.userAgent);
  const popup = mobile ? null : window.open('about:blank', '_blank', 'popup,width=460,height=670');
  if (popup) {
    popup.document.title = '휴대폰 본인확인';
    popup.document.body.textContent = '휴대폰 본인확인 화면을 준비하고 있어요.';
  }
  try {
    const j = await api('/api/kcp/adult/start', { mobile: !popup, notice: 'adult-gate-v1' });
    if (j.verified) { popup?.close(); return refreshAdult(); }
    const doc = popup ? popup.document : document;
    const form = doc.createElement('form');
    form.method = 'POST';
    form.action = j.action;
    for (const [name, value] of Object.entries({ reg_cert_key: j.regKey, kcp_page_submit_yn: j.page })) {
      const input = doc.createElement('input');
      input.type = 'hidden';
      input.name = name;
      input.value = value;
      form.appendChild(input);
    }
    if (popup) {
      popup.opener = null;
      const deadline = Date.now() + 10 * 60_000;
      const timer = setInterval(() => {
        if (!popup.closed && Date.now() < deadline) return;
        clearInterval(timer);
        button.disabled = !$('#adult-gate-agree').checked;
        refreshAdult();
      }, 500);
    }
    doc.body.appendChild(form);
    try { form.submit(); } finally { form.remove(); }
  } catch (err) {
    popup?.close();
    $('#adult-gate-msg').textContent = err.message;
    button.disabled = !$('#adult-gate-agree').checked;
  }
});

const adultNotice = 'adult-chat-v1';
const adultResumeKey = 'nsns_adult_chat';
function restoreAdultChat(outcome) {
  let id;
  try {
    id = sessionStorage.getItem(adultResumeKey);
    sessionStorage.removeItem(adultResumeKey);
  } catch {}
  if (!id) { st.pendingGateResult = outcome; return; }
  st.pendingDm = id;
  st.pendingAdultResult = outcome;
}
function showAdultResult(outcome) {
  if (outcome === 'mismatch') toastLobby('프로필 생년월일과 인증 정보가 달라. 설정에서 생년월일을 확인해 줘.');
  else if (outcome === 'age') toastLobby('만 19세 이상만 1:1 채팅을 이용할 수 있어.');
  else if (outcome === 'linked') toastLobby('이미 다른 계정에 연결된 인증이야. 고객센터로 문의해 줘.');
  else if (outcome !== 'ok') toastLobby('인증이 완료되지 않았어. 다시 시도할 수 있어.');
}

async function startAdultChat(button, id) {
  if (!id || !$('#dm-adult-agree').checked) return;
  button.disabled = true;
  const mobile = matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|KAKAOTALK/i.test(navigator.userAgent);
  const popup = mobile ? null : window.open('about:blank', '_blank', 'popup,width=460,height=670');
  if (popup) {
    popup.document.title = '휴대폰 본인확인';
    popup.document.body.textContent = '휴대폰 본인확인 화면을 준비하고 있어요.';
  }
  try {
    const samePage = !popup;
    const j = await api('/api/kcp/start', { peer: id, mobile: samePage, notice: adultNotice });
    if (soc.dmWith !== id || $('#modal-social').hidden) { popup?.close(); return; }
    if (j.verified) { popup?.close(); return openDm(id); }
    const doc = popup ? popup.document : document;
    const form = doc.createElement('form');
    form.method = 'POST';
    form.action = j.action;
    for (const [name, value] of Object.entries({ reg_cert_key: j.regKey, kcp_page_submit_yn: j.page })) {
      const input = doc.createElement('input');
      input.type = 'hidden';
      input.name = name;
      input.value = value;
      form.appendChild(input);
    }
    if (samePage) {
      try { sessionStorage.setItem(adultResumeKey, id); } catch {}
    } else {
      // Don't let the provider or a third-party page navigate the game's original window.
      popup.opener = null;
      const deadline = Date.now() + 10 * 60_000;
      const timer = setInterval(() => {
        if (!popup.closed && Date.now() < deadline) return;
        clearInterval(timer);
        button.disabled = !$('#dm-adult-agree').checked;
        if (soc.dmWith === id && !$('#modal-social').hidden) openDm(id);
      }, 500);
    }
    doc.body.appendChild(form);
    try { form.submit(); } finally { form.remove(); }
  } catch (err) {
    popup?.close();
    toastLobby(err.message);
    button.disabled = !$('#dm-adult-agree').checked;
  }
}

$('#dm-adult-agree').addEventListener('change', e => { $('#dm-adult-start').disabled = !e.target.checked; });
$('#dm-adult-start').addEventListener('click', e => startAdultChat(e.currentTarget, soc.dmWith));

async function openDm(id) {
  soc.dmWith = id;
  $('#dm-form').hidden = true;
  $('#dm-adult').hidden = true;
  $('#dm-adult-agree').checked = false;
  $('#dm-adult-start').disabled = true;
  $('#soc-tabs').hidden = true;
  $('#soc-body').hidden = true;
  $('#dm').hidden = false;
  $('#dm-menu').hidden = true;
  $('#dm-log').innerHTML = '<p class="empty">불러오는 중…</p>';
  try {
    const j = await api(`/api/messages?with=${encodeURIComponent(id)}`);
    if (soc.dmWith !== id) return;
    const c = j.peer;
    $('#dm-photo').src = c.photoUrl;
    $('#dm-name').textContent = `${c.alias || '이름 없음'} · ${c.age}세`;
    $('#dm-state').innerHTML = `${j.matched ? '💗 매칭 · ' : j.friend ? '친구 · ' : ''}${presence(c)}`;
    $('#dm-unfriend').hidden = !j.friend;
    $('#dm-form').hidden = !j.canMessage;
    $('#dm-note').textContent = j.canMessage ? '상대를 존중해 줘. 불쾌한 대화는 ⋯ 에서 차단할 수 있어.'
      : j.waitingForPeer ? '상대도 성인인증을 완료하면 대화할 수 있어.'
      : j.verification ? (j.verification.birthDateRequired ? '설정에서 생년월일을 먼저 등록해 줘.'
        : j.verification.available ? '' : '지금은 성인인증을 시작할 수 없어. 잠시 후 다시 시도해 줘.')
      : '최종 선택에서 서로 고른 상대나 같은 성별 친구에게만 메시지를 보낼 수 있어.';
    $('#dm-adult').hidden = !j.verification?.available;
    $('#dm-log').innerHTML = j.messages.length ? '' :
      j.canMessage ? '<p class="empty">첫 메시지를 보내 봐 👋</p>' : '';
    for (const m of j.messages) appendDm(m);
    if (j.canMessage && matchMedia('(pointer: fine)').matches) $('#dm-input').focus();
    loadSocial(); // 읽음 처리 반영
  } catch (err) {
    $('#dm-log').innerHTML = `<p class="empty">${esc(err.message)}</p>`;
  }
}
function appendDm(m) {
  const log = $('#dm-log');
  log.querySelector('.empty')?.remove();
  if (log.querySelector(`[data-mid="${m.id}"]`)) return;
  const el = document.createElement('div');
  el.className = `bubble ${m.mine ? 'me' : 'you'}`;
  el.dataset.mid = m.id;
  el.innerHTML = `<span class="txt"></span><time>${new Date(m.at).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })}</time>`;
  el.querySelector('.txt').textContent = m.text;
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
}
function closeDm() {
  soc.dmWith = null;
  $('#dm').hidden = true;
  $('#soc-body').hidden = false;
  $('#soc-tabs').hidden = soc.mode !== 'friends';
}
$('#dm-back').addEventListener('click', () => { closeDm(); renderSocial(); });
$('#dm-more').addEventListener('click', () => ($('#dm-menu').hidden = !$('#dm-menu').hidden));
$('#dm-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#dm-input');
  const text = input.value.trim();
  if (!text || !soc.dmWith) return;
  try {
    const j = await api('/api/messages', { to: soc.dmWith, text });
    input.value = '';
    appendDm(j.message);
  } catch (err) {
    toastLobby(err.message);
  }
});
$('#dm-unfriend').addEventListener('click', async () => {
  if (!soc.dmWith || !confirm('친구를 끊을까? 다시 친구가 되려면 함께한 사람 목록에서 신청해야 해.')) return;
  await api('/api/friends/remove', { userId: soc.dmWith }).catch((err) => toastLobby(err.message));
  closeDm();
  await loadSocial();
  renderSocial();
});
$('#dm-block').addEventListener('click', async () => {
  if (!soc.dmWith || !confirm('이 사람을 차단할까? 서로 메시지와 친구 신청을 보낼 수 없게 되고 목록에서 사라져.')) return;
  await api('/api/block', { userId: soc.dmWith }).catch((err) => toastLobby(err.message));
  closeDm();
  await loadSocial();
  renderSocial();
  toastLobby('차단했어');
});
function onDm(m) {
  if (soc.dmWith === m.peer && !$('#modal-social').hidden && !$('#dm').hidden) {
    appendDm(m.message);
    if (!m.message.mine) api(`/api/messages?with=${encodeURIComponent(m.peer)}`).then(() => loadSocial()).catch(() => {}); // 읽음 처리
  } else {
    refreshSocialSoon();
    if (!m.message.mine && !st.view) toastLobby('💬 새 메시지가 왔어');
  }
}
// ───────────── 신고 ─────────────
const REPORT_REASONS = {
  abuse: '욕설·비하·괴롭힘',
  sexual: '성적인 말이나 사진',
  contact: '원치 않는 연락처·만남 요구',
  fake: '사칭·허위 프로필',
  spam: '스팸·홍보·금전 요구',
  minor: '미성년자 의심 · 나이 허위 등록',
  other: '기타',
};
let reportCtx = null;
function openReport(ctx) {
  reportCtx = ctx;
  $('#rp-who').textContent = ctx.name ? `${ctx.name}님을 신고해요` : '신고하기';
  $('#rp-reasons').innerHTML = Object.entries(REPORT_REASONS).map(([k, l]) => `<label><input type="radio" name="rp-reason" value="${k}" /> ${esc(l)}</label>`).join('');
  $('#rp-detail').value = '';
  $('#rp-block-row').hidden = ctx.context === 'game';
  $('#rp-block').checked = ctx.context === 'dm';
  $('#rp-note').textContent = ctx.context === 'dm' ? '최근 대화 내용이 함께 전달돼.' : ctx.context === 'game' ? '이번 게임에서 이 사람이 쓴 채팅이 함께 전달돼.' : '';
  // 게임 화면에서는 게임 위에 띄운다
  $('#modal-report').hidden = false;
}
$('#rp-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const reason = new FormData(e.target).get('rp-reason');
  if (!reason) return toastAny('신고 사유를 골라 줘');
  const ctx = reportCtx;
  const body = { reason, detail: $('#rp-detail').value, context: ctx.context, ...(ctx.pid ? { pid: ctx.pid } : { userId: ctx.userId }) };
  try {
    await api('/api/report', body);
    if (!$('#rp-block-row').hidden && $('#rp-block').checked && ctx.userId) {
      await api('/api/block', { userId: ctx.userId });
      if (soc.dmWith === ctx.userId) closeDm();
      await loadSocial();
      renderSocial();
    }
    $('#modal-report').hidden = true;
    toastAny('신고가 접수됐어. 운영팀이 확인할게.');
  } catch (err) {
    toastAny(err.message);
  }
});
$('#rp-cancel').addEventListener('click', () => ($('#modal-report').hidden = true));
$('#dm-report').addEventListener('click', () => {
  if (soc.dmWith) openReport({ userId: soc.dmWith, context: 'dm', name: $('#dm-name').textContent.split(' · ')[0] });
});
/** 게임 중이면 게임 토스트, 아니면 로비 토스트 */
function toastAny(t) {
  if (st.view && !$('#screen-game').hidden) toast(t);
  else toastLobby(t);
}

// ───────────── 회원 탈퇴 ─────────────
$('#btn-delete-account').addEventListener('click', async () => {
  const w = st.me?.wallet;
  const paid = w ? (w.tickets > 0 ? `\n· 남은 유료 입장권 ${w.tickets}장` : '') + (w.subActive ? '\n· 남은 월정액 기간' : '') + (w.premium ? '\n· 남은 프리미엄 이용권 기간' : '') : '';
  const msg = `정말 탈퇴할까?\n\n지워지는 것: 프로필·사진, 친구, 1:1 대화, 함께한 기록, 계정 연결${paid ? `\n\n⚠️ 아래 남은 이용권도 사라져. 환불을 원하면 탈퇴 전에 고객센터로 먼저 요청해 줘.${paid}` : ''}\n\n결제 기록은 법에 따라 5년 동안 따로 보관돼.\n\n탈퇴하려면 "탈퇴"라고 입력해 줘.`;
  const v = prompt(msg);
  if (v === null) return;
  if (v.trim() !== '탈퇴') return toastLobby('입력이 달라서 취소했어');
  try {
    await api('/api/me/delete', { confirm: '탈퇴' });
  } catch (err) {
    return toastLobby(err.message);
  }
  st.deleted = true;
  safeSet('nsns_token', null);
  st.token = null;
  st.me = null;
  try { st.ws?.close(); } catch {}
  soc.data = null;
  renderSocialBadges();
  showStart();
  toastLobby('탈퇴가 끝났어. 그동안 고마웠어.');
});

// ───────────── 동반 입장 (같은 성별 친구, 본인 포함 2명) ─────────────
st.party = { party: null, invite: null, sent: [] };
function onParty(m) {
  st.party = { party: m.party, invite: m.invite, sent: m.sent ?? [] };
  renderParty();
}
function renderParty() {
  const { party, invite } = st.party;
  const bar = $('#party-bar');
  if (party) {
    const others = party.members.filter((x) => !x.me);
    bar.innerHTML = `<div class="party-on"><span class="pt-label">👥 함께 입장</span>${party.members.map((x) => `<img src="${esc(x.photoUrl)}" alt="" title="${esc(x.me ? '나' : x.alias)}" />`).join('')}<span class="pt-name">${others.map((x) => esc(x.alias || '친구')).join(', ')}${others.length ? '와 함께' : ''}</span><button type="button" class="pt-x" id="btn-party-leave" aria-label="함께 입장 해제">해제</button></div>`;
    $('#btn-party-leave').onclick = () => sendWs({ t: 'party.leave' });
  } else {
    bar.innerHTML = '<button type="button" class="party-btn" id="btn-party-open">👥 친구와 함께 입장</button>';
    $('#btn-party-open').onclick = openPartyPicker;
  }
  // 받은 초대
  const box = $('#party-invite');
  box.hidden = !invite || !!st.view;
  if (invite) {
    $('#pi-photo').src = invite.from.photoUrl;
    $('#pi-name').textContent = `${invite.from.alias || '친구'} · ${invite.from.age}세`;
    const tick = () => {
      const s = Math.max(0, Math.round((invite.until - Date.now()) / 1000));
      $('#pi-left').textContent = `${s}초 안에 응답해 줘`;
      if (s <= 0) box.hidden = true;
    };
    tick();
    clearInterval(renderParty.t);
    renderParty.t = setInterval(() => (box.hidden ? clearInterval(renderParty.t) : tick()), 1000);
  }
  if (!$('#modal-party').hidden) renderPartyPicker();
}
$('#pi-yes').addEventListener('click', () => { sendWs({ t: 'party.respond', accept: true }); $('#party-invite').hidden = true; });
$('#pi-no').addEventListener('click', () => { sendWs({ t: 'party.respond', accept: false }); $('#party-invite').hidden = true; });
$('#btn-party-open2').addEventListener('click', () => openPartyPicker());
async function openPartyPicker() {
  openModal('#modal-party');
  renderPartyPicker();
  await loadSocial();
  renderPartyPicker();
}
function renderPartyPicker() {
  const list = $('#party-pick');
  const d = soc.data;
  if (!d) return (list.innerHTML = '<p class="empty">불러오는 중…</p>');
  const myG = st.me?.profile.gender;
  const same = d.friends.filter((c) => c.gender === myG);
  const inParty = new Set((st.party.party?.members ?? []).map((x) => x.id));
  if (!same.length) {
    list.innerHTML = `<p class="empty">함께 입장할 수 있는 ${G[myG] ?? ''} 친구가 없어.<br>게임에서 만난 ${G[myG] ?? ''} 참가자에게 친구 신청을 해 봐.</p>`;
    return;
  }
  list.innerHTML = same.map((c) => {
    let act;
    if (inParty.has(c.id)) act = '<span class="tag pk">함께 입장 중</span>';
    else if (st.party.sent.includes(c.id)) act = '<span class="tag">초대 보냄</span>';
    else if (c.inGame) act = '<span class="tag">게임 중</span>';
    else if (!c.online) act = '<span class="tag">오프라인</span>';
    else act = '<button type="button" class="pill-btn pk" data-act="invite">초대</button>';
    return personRow(c, act);
  }).join('');
  for (const b of list.querySelectorAll('[data-act="invite"]')) {
    b.onclick = () => {
      b.disabled = true;
      sendWs({ t: 'party.invite', to: b.closest('.person').dataset.id });
      toastLobby('초대를 보냈어. 친구가 수락하면 함께 입장해.');
    };
  }
}

function toastLobby(text) {
  let el = $('#lobby-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'lobby-toast';
    el.className = 'lobby-toast';
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 2600);
}
const serverSelect = $('#game-server');
let publicServers = [];
function paintServerStatus() {
  const button = $('#btn-queue');
  if (button.dataset.in) return;
  const choice = publicServers.find(s=>s.id===serverSelect.value);
  const open = choice && ['원활','보통','혼잡'].includes(choice.status);
  button.disabled = !open;
  button.textContent = open ? '게임 입장 · '+choice.status : choice?.status ?? '상태 확인 중';
  if (!open) $('#queue-msg').textContent = publicServers.some(s=>['원활','보통','혼잡'].includes(s.status))
    ? '다른 서버를 선택해 줘.' : '지금은 입장 대기 중이야. 자리가 나면 다시 시도해 줘.';
}
serverSelect.addEventListener('change',paintServerStatus);
async function refreshServerStatus() {
  if (!document.hidden && $('#btn-queue').getClientRects().length) {
    try {
      const response=await fetch('/api/server-status',{signal:AbortSignal.timeout(4000)});
      if(!response.ok) throw new Error();
      const {servers}=await response.json();
      const previous=serverSelect.value;
      publicServers=servers;
      serverSelect.replaceChildren(...servers.map(s=>new Option(s.id+'서버 · '+s.status,s.id)));
      if(servers.some(s=>s.id===previous)) serverSelect.value=previous;
      $('#server-label').hidden=servers.length<2;
      serverSelect.disabled=!!$('#btn-queue').dataset.in;
    } catch { publicServers=[]; }
    paintServerStatus();
  }
  setTimeout(refreshServerStatus,5000+Math.random()*4000);
}
refreshServerStatus();
// 게임 모드 고르기 (기기에 기억)
function gameMode() {
  if (!st.mode) {
    try {
      st.mode = localStorage.getItem('nsns_mode') === 'mini' ? 'mini' : 'full';
    } catch {
      st.mode = 'full';
    }
  }
  return st.mode;
}
function renderModePick(status) {
  const mode = gameMode();
  for (const b of document.querySelectorAll('#mode-pick [data-mode]')) {
    const on = b.dataset.mode === mode;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.disabled = !!status?.inQueue && !on; // 대기 중에는 모드를 바꿀 수 없다 (대기 취소 후 변경)
  }
  $('#wait-mode').textContent = `· ${mode === 'mini' ? '3:3 미니' : '6:6 오리지널'}`;
}
for (const b of document.querySelectorAll('#mode-pick [data-mode]')) {
  b.addEventListener('click', () => {
    if (st.queueStatus?.inQueue) return;
    st.mode = b.dataset.mode;
    try {
      localStorage.setItem('nsns_mode', st.mode);
    } catch {}
    if (st.queueStatus) showLobby(st.queueStatus);
    else renderModePick(null);
  });
}
$('#btn-queue').addEventListener('click', () => {
  if (st.guest) return goLogin();
  const joining = !$('#btn-queue').dataset.in;
  if (joining && needAdult()) return renderAdultGate(true);
  sendWs(joining ? { t: 'queue.join', mode: gameMode() } : { t: 'queue.leave' });
  // 입장할 때 마이크를 아직 허용하지 않았으면 대기실에서 미리 묻는다 (허용만 받고 바로 끈다)
  if (joining && realVoice()) {
    voice.enabled = true;
    voice.askPermission()?.then(renderMicCheck);
  }
});

$('#btn-dev-fast').addEventListener('click', () => sendWs({ t: 'dev', op: 'speed', scale: st.view?.timeScale > 1 ? 1 : 10 }));
$('#btn-dev-skip').addEventListener('click', () => sendWs({ t: 'dev', op: 'skip' }));

// ───────────── 간편 로그인 (구글 · 카카오 · 애플) ─────────────
function loadScript(src) {
  return new Promise((ok, bad) => {
    if (document.querySelector(`script[src="${src}"]`)) return ok();
    const el = document.createElement('script');
    el.src = src;
    el.onload = ok;
    el.onerror = bad;
    document.head.appendChild(el);
  });
}
function authHeaders() {
  return st.token ? { Authorization: `Bearer ${st.token}` } : {};
}
const PROVIDER = { google: '구글', kakao: '카카오', apple: 'Apple', review: '심사용 아이디' };
/** 서버 응답 처리. 화면을 바꿨으면 true */
async function handleAuth(ok, j) {
  if (!ok) {
    if (j?.banned) {
      showBanned(j.banned);
      return false;
    }
    const msg = j?.error || '로그인에 실패했어';
    if (st.me) $('#account-state').textContent = msg;
    else $('#social-msg').textContent = msg;
    return false;
  }
  if (j.token) {
    st.token = j.token;
    safeSet('nsns_token', j.token);
    st.me = j.me;
    if (j.linked) {
      renderAccount();
      $('#account-state').textContent = '연결됐어! 이제 다른 기기에서도 이 계정으로 들어올 수 있어.';
      return true;
    }
    connect();
    return true;
  }
  if (j.signupTicket) {
    st.signupTicket = j.signupTicket;
    try { sessionStorage.setItem('nsns_signup_resume', JSON.stringify({ ticket: j.signupTicket, expires: Date.now() + 9*60_000 })); } catch {}
    showSignup();
    $('#pf-ok').textContent = `✅ ${PROVIDER[j.provider] ?? ''} 계정 확인됨. 아래 프로필만 입력하면 가입 끝!`;
    $('#pf-ok').hidden = false;
    return true;
  }
  return false;
}
// 아이디·비밀번호 로그인 (결제 심사용 계정)
$('#btn-id-login')?.addEventListener('click', () => {
  const f = $('#id-login');
  f.hidden = !f.hidden;
  if (!f.hidden) $('#id-login-id').focus();
});
$('#id-login')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: $('#id-login-id').value, password: $('#id-login-pw').value }) }).catch(() => null);
  handleAuth(r?.ok, r ? await r.json().catch(() => ({})) : {});
});
async function postAuth(provider, credential) {
  const r = await fetch(`/api/auth/${provider}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ credential }) }).catch(() => null);
  return handleAuth(r?.ok, r ? await r.json().catch(() => ({})) : {});
}
async function startKakao() {
  const r = await fetch('/api/auth/kakao/start', { method: 'POST', headers: authHeaders() }).catch(() => null);
  const j = r ? await r.json().catch(() => ({})) : {};
  if (j.url) location.href = j.url;
  else handleAuth(false, j);
}
async function startApple() {
  try {
    await loadScript('https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/ko_KR/appleid.auth.js');
    window.AppleID.auth.init({ clientId: st.info.auth.apple, scope: '', redirectURI: `${location.origin}/`, usePopup: true });
    const r = await window.AppleID.auth.signIn();
    await postAuth('apple', r.authorization.id_token);
  } catch (e) {
    if (e?.error !== 'popup_closed_by_user') handleAuth(false, { error: 'Apple 로그인에 실패했어' });
  }
}
async function initSocial() {
  const a = st.info?.auth;
  if (!a || !(a.google || a.kakao || a.apple)) {
    $('#account-box').hidden = true;
    $('#social-box').hidden = true;
    return;
  }
  $('#social-box').hidden = false;
  for (const id of ['#btn-kakao', '#btn-kakao-link']) {
    $(id).hidden = !a.kakao;
    $(id).onclick = startKakao;
  }
  for (const id of ['#btn-apple', '#btn-apple-link']) {
    $(id).hidden = !a.apple;
    $(id).onclick = startApple;
  }
  if (a.google) {
    try {
      await loadScript('https://accounts.google.com/gsi/client');
      window.google.accounts.id.initialize({ client_id: a.google, callback: (r) => postAuth('google', r.credential) });
      // 구글 버튼은 구글이 그린 것만 쓸 수 있다. 카카오·애플 버튼과 폭·모양을 맞춘다 (최대 400px)
      const gw = Math.round(Math.min(400, Math.max(240, Math.min(innerWidth - 72, 420))));
      window.google.accounts.id.renderButton($('#g-btn'), { theme: 'outline', size: 'large', shape: 'pill', text: 'signin_with', logo_alignment: 'center', width: gw, locale: 'ko' });
      window.google.accounts.id.renderButton($('#g-btn-link'), { theme: 'outline', size: 'medium', text: 'signin', locale: 'ko' });
    } catch {}
  }
}
function renderAccount() {
  const a = st.info?.auth;
  if (!st.me || !a || !(a.google || a.kakao || a.apple)) return;
  const linked = st.me.linked ?? [];
  $('#account-state').textContent = linked.length ? `${linked.map((x) => PROVIDER[x] ?? x).join(', ')} 연결됨` : '연결하면 다른 기기에서도 이어서 하고, 결제한 입장권이 안전하게 남아.';
  $('#g-btn-link').hidden = !a.google || linked.includes('google');
  $('#btn-kakao-link').hidden = !a.kakao || linked.includes('kakao');
  $('#btn-apple-link').hidden = !a.apple || linked.includes('apple');
}

// ───────────── 입장권 · 결제 ─────────────
function renderWallet() {
  const w = st.me?.wallet;
  if (!w) return;
  $('#wallet-sum').textContent = w.premium ? '👑 프리미엄 · 무제한 입장' : `오늘 ${w.total}회 입장 가능`;
  const adGot = (w.adPerDay ?? 0) - (w.adCanWatch ?? 0);
  const parts = w.premium
    ? [`프리미엄 이용권 ${new Date(w.premiumUntil).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })}까지 · 입장 무제한`]
    : [`오늘 무료 ${w.free}/${w.freePerDay ?? 3}`, ...(w.adPerDay ? [`광고 입장 ${w.ad ?? 0}회 (오늘 ${adGot}/${w.adPerDay} 받음)`] : [])];
  if (w.subActive) parts.push(`월정액 오늘 ${w.subLeft}/3 (${new Date(w.subUntil).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })}까지)`);
  if (w.tickets) parts.push(`남은 입장권 ${w.tickets}장`);
  $('#wallet-detail').textContent = parts.join(' · ') + (w.premium ? '' : ' · 방이 시작될 때 1회 사용');
  $('#wallet-box').classList.toggle('premium', !!w.premium);
  $('#wallet-box').classList.toggle('empty', w.total <= 0);
  renderAdButton();
  renderStylePicker();
  const prods = (st.info?.pay?.products ?? []).filter((p) => p.id !== 'premium30'); // 프리미엄은 상점 창 배너에서 판다
  const canPay = st.info?.pay?.toss || st.info?.pay?.mock;
  $('#shop').innerHTML = canPay
    ? prods.map((p) => `<button type="button" data-prod="${p.id}"><b>${p.krw.toLocaleString()}원</b>${esc(p.name.replace('입장권 ', ''))}${p.id === 't5' ? '<br><span class="best">20% 할인</span>' : p.id === 'sub30' ? '<br><span class="best">추천</span>' : ''}</button>`).join('')
    : '';
  for (const b of document.querySelectorAll('#shop button')) b.onclick = () => buy(b.dataset.prod);
  if (!prods.length) $('#shop-note').textContent = '';
  else if (!canPay) $('#shop-note').textContent = '결제는 준비 중이야.';
  else if (st.info.pay.mock) $('#shop-note').textContent = '개발 모드: 실제 돈이 나가지 않는 모의 결제야.';
}

// ── 보상형 광고 입장 (하루 최대 3회) ──
// [임시] 광고 네트워크를 붙이기 전까지는 15초짜리 모의 광고 화면
function renderAdButton() {
  const w = st.me?.wallet;
  let b = $('#btn-ad');
  if (!b) {
    b = document.createElement('button');
    b.type = 'button';
    b.id = 'btn-ad';
    b.className = 'ad-btn';
    $('#shop').before(b);
    b.addEventListener('click', watchAd);
  }
  b.hidden = !!w?.premium || !w?.adPerDay; // 프리미엄이거나 광고 입장을 꺼 두면 숨김
  const left = w?.adCanWatch ?? 0;
  b.disabled = !left;
  b.innerHTML = left
    ? `<span aria-hidden="true">📺</span> 광고 보고 입장 +1 <small>오늘 ${left}번 남음</small>`
    : `<span aria-hidden="true">📺</span> 오늘 광고 입장 다 받았어 <small>내일 다시</small>`;
}
async function watchAd() {
  let start;
  try {
    start = await api('/api/ads/start', {});
  } catch (err) {
    return toastLobby(err.message);
  }
  const box = document.createElement('div');
  box.className = 'ad-modal';
  box.innerHTML = `<div class="ad-card"><div class="ad-slot">광고 자리<br><small>(광고 연결 준비 중)</small></div><p class="ad-left">광고가 끝나면 입장 1회가 생겨 · <b>${start.seconds}</b>초</p><button type="button" class="btn" id="ad-close">닫기 (입장 안 받기)</button></div>`;
  document.body.appendChild(box);
  let left = start.seconds;
  let done = false;
  const tick = setInterval(async () => {
    left -= 1;
    const el = box.querySelector('.ad-left b');
    if (el) el.textContent = Math.max(0, left);
    if (left > 0 || done) return;
    done = true;
    clearInterval(tick);
    try {
      st.me = await api('/api/ads/complete', { adId: start.adId });
      renderWallet();
      toastLobby('🎟 입장 1회가 생겼어!');
    } catch (err) {
      toastLobby(err.message);
    }
    box.remove();
  }, 1000);
  box.querySelector('#ad-close').onclick = () => { done = true; clearInterval(tick); box.remove(); };
}

// ── 꾸미기: 대기실 카드에는 지금 장착한 것만 보이고, 고르기·사기는 상점 창에서 ──
const STYLE_DEFAULT = { name: 'default', frame: 'default', chat: 'default', hair: 'default', outfit: 'default', pants: 'default' };
const myStyle = () => ({ ...STYLE_DEFAULT, ...(st.me?.profile?.style ?? {}) });
const ownsItem = (kind, id) => !!st.info?.shop?.[kind]?.[id]?.free || (st.me?.shop?.owned ?? []).includes(`${kind}:${id}`);
const won = (n) => `${Number(n).toLocaleString()}원`;
const noEquip = (kind) => kind === 'dance' || kind === 'move'; // 사면 바로 쓰는 상품 (장착 없음)
/** 대기 공원 이동 능력: 산 것만 */
function parkAbilities() {
  return { dash: ownsItem('move', 'dash'), jumps: ownsItem('move', 'jump3') ? 3 : ownsItem('move', 'jump2') ? 2 : 1 };
}
/** 꾸미기 하나의 작은 견본 (명찰 알약, 채팅 글씨, 색 동그라미, 춤 아이콘) */
function styleSwatch(kind, id, s) {
  if (kind === 'name') return `<span class="sw-name" style="background:${s.bg ?? '#fffaf2'};color:${s.fg ?? '#3a2e25'}${s.border ? `;border-color:${s.border}` : ''}">명찰</span>`;
  if (kind === 'chat') return `<span class="sw-chat" style="color:${s.color ?? '#3a2e25'}">Aa</span>`;
  if (kind === 'frame') return frameArt(id, 'sw-frame');
  if (kind === 'dance' || kind === 'move') return `<span class="sw-dance">${s.icon ?? '💃'}</span>`;
  return `<span class="sw-dot ${id === 'default' ? 'orig' : ''}" style="${s.color ? `background:${s.color}` : ''}"></span>`;
}
// 아이콘은 이모지 대신 SVG (Windows 에서 이모지가 흑백·작게 보이는 문제)
const SHOP_ICONS = {
  name: '<svg viewBox="0 0 32 32"><rect x="4" y="7" width="24" height="19" rx="3.5" fill="#e3ecff" stroke="#5b7fd6" stroke-width="2"/><rect x="12" y="4" width="8" height="5" rx="1.5" fill="#5b7fd6"/><rect x="8" y="12" width="7" height="8" rx="1.5" fill="#f4a3c0"/><path d="M18 14h6M18 18h5" stroke="#5b7fd6" stroke-width="2" stroke-linecap="round"/></svg>',
  chat: '<svg viewBox="0 0 32 32"><path d="M6 6h20a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H14l-6 5v-5H6a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3z" fill="#ff8fb3" stroke="#e0507f" stroke-width="2" stroke-linejoin="round"/><circle cx="11" cy="14.5" r="1.8" fill="#fff"/><circle cx="16" cy="14.5" r="1.8" fill="#fff"/><circle cx="21" cy="14.5" r="1.8" fill="#fff"/></svg>',
  hair: '<svg viewBox="0 0 32 32"><path d="M5 27c0-13 4-22 11-22s11 9 11 22h-5V17H10v10z" fill="#8a5434"/><circle cx="16" cy="17" r="7.5" fill="#f6c7a1"/><path d="M8.5 15c1-6 4.5-8.5 7.5-8.5s6.5 2.5 7.5 8.5c-3.5 0-6.5-1.5-8-4-1 2.5-3.5 4-7 4z" fill="#8a5434"/><circle cx="13" cy="18" r="1" fill="#3a2a22"/><circle cx="19" cy="18" r="1" fill="#3a2a22"/><path d="M14.5 21q1.5 1 3 0" stroke="#d0606a" stroke-width="1.2" fill="none" stroke-linecap="round"/></svg>',
  outfit: '<svg viewBox="0 0 32 32"><path d="M11 4l-8 5 3 6 4-2v15h12V13l4 2 3-6-8-5c-1 2.5-3 3.5-5 3.5S12 6.5 11 4z" fill="#ff8fb3" stroke="#e0507f" stroke-width="2" stroke-linejoin="round"/></svg>',
  move: '<svg viewBox="0 0 32 32"><path d="M18 3L7 18h8l-2 11 12-16h-8z" fill="#ffd34d" stroke="#e0a400" stroke-width="2" stroke-linejoin="round"/></svg>',
  dance: '<svg viewBox="0 0 32 32"><path d="M12 23V8l14-3v15" fill="none" stroke="#8b6cf0" stroke-width="2.6" stroke-linejoin="round"/><ellipse cx="8.5" cy="23.5" rx="4.5" ry="3.5" fill="#8b6cf0"/><ellipse cx="22.5" cy="20.5" rx="4.5" ry="3.5" fill="#8b6cf0"/></svg>',
};
// 카드 오른쪽 위 가게 그림
const SHOP_ART = `<svg class="shop-art" viewBox="0 0 120 92" aria-hidden="true">
  <path d="M104 14l2.5 5 5 2.5-5 2.5-2.5 5-2.5-5-5-2.5 5-2.5z" fill="#ffd36b"/>
  <rect x="16" y="34" width="80" height="50" rx="5" fill="#fff4f8" stroke="#f3b4cb" stroke-width="2"/>
  <rect x="26" y="48" width="26" height="22" rx="3" fill="#cfe6ff" stroke="#f3b4cb" stroke-width="2"/>
  <rect x="60" y="48" width="24" height="36" rx="3" fill="#ffd0df" stroke="#f3b4cb" stroke-width="2"/>
  <circle cx="79" cy="66" r="1.6" fill="#e0507f"/>
  <path d="M12 22h88l6 14H6z" fill="#ff8fb3"/>
  <path d="M6 36h100v4a8 8 0 0 1-16 0 8 8 0 0 1-17 0 8 8 0 0 1-17 0 8 8 0 0 1-17 0 8 8 0 0 1-17 0 8 8 0 0 1-16 0z" fill="#ff6f9f"/>
  <path d="M28 22l-6 14M45 22l-4 14M62 22v14M79 22l4 14M96 22l6 14" stroke="#fff" stroke-width="5" opacity=".75"/>
  <rect x="34" y="12" width="44" height="12" rx="6" fill="#fff" stroke="#f3b4cb" stroke-width="2"/>
  <path d="M50 18h12" stroke="#ff6f9f" stroke-width="3" stroke-linecap="round"/>
  <path d="M86 58h22l-2 26H88z" fill="#ff8fb3" stroke="#e0507f" stroke-width="2" stroke-linejoin="round"/>
  <path d="M92 58v-4a5 5 0 0 1 10 0v4" fill="none" stroke="#e0507f" stroke-width="2"/>
  <path d="M97 68c-2.5-3-6 0-3 3l3 3 3-3c3-3-.5-6-3-3z" fill="#fff"/>
</svg>`;
function renderStylePicker() {
  const cat = st.info?.shop;
  if (!cat || !st.me) return;
  let box = $('#style-box');
  if (!box) {
    box = document.createElement('div');
    box.id = 'style-box';
    box.className = 'pcard-lg style-box';
    $('#wallet-box').after(box);
  }
  const icons = [['name', '명찰'], ['chat', '채팅색'], ['hair', '머리'], ['outfit', '옷'], ['dance', '춤']];
  box.innerHTML = `${SHOP_ART}
    <div class="sb-title"><span class="sb-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 9l2-5h14l2 5" fill="#ff8fb3" stroke="#e0507f" stroke-width="1.6" stroke-linejoin="round"/><path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0" fill="#ff6f9f" stroke="#e0507f" stroke-width="1.6"/><path d="M5 12v8h14v-8" fill="#fff4f8" stroke="#e0507f" stroke-width="1.6"/><rect x="10" y="15" width="4" height="5" fill="#ffd0df" stroke="#e0507f" stroke-width="1.2"/></svg></span><strong>아이템 상점</strong><i class="sb-spark" aria-hidden="true">✦</i></div>
    <p class="sb-sub">${icons.map(([, l]) => l).join(' · ')}</p>
    <div class="sb-icons">${icons.map(([k, l]) => `<button type="button" data-k="${k}" aria-label="${l} 보기" title="${l}">${SHOP_ICONS[k]}</button>`).join('')}</div>
    <button type="button" class="sb-go" id="btn-shop-open">상점 바로가기 <i aria-hidden="true">›</i></button>`;
  box.querySelector('#btn-shop-open').onclick = () => openShop();
  for (const b of box.querySelectorAll('.sb-icons button')) b.onclick = () => openShop(b.dataset.k);
}

// ── 꾸미기 상점 창 ──
// 왼쪽: 분류 메뉴 + 3D 미리보기 + 구매·장착 / 오른쪽: '전체'는 분류별 묶음, 분류를 고르면 그 분류의 상품 전부
var shop = { view: 'all', tab: 'hair', sel: null, preview: null, charIdx: 0 }; // var: closeModals() 가 이 줄보다 먼저 불려도 오류 나지 않게
const shopChars = () => (st.me?.profile?.gender === 'female' ? ['c07', 'c08', 'c09', 'c10', 'c11', 'c12'] : ['c01', 'c02', 'c03', 'c04', 'c05', 'c06']);
const SHOP_ALIAS = { male: ['태양', '우주', '강산', '하늘', '바다', '노을'], female: ['이슬', '장미', '보라', '나래', '미소', '여름'] };
const SHOP_SECTIONS = [
  { id: 'avatar', title: '아바타 / 의상', desc: '게임마다 정해지는 내 캐릭터의 머리색·옷 색·바지 색을 바꿔 보세요. (원피스 캐릭터는 옷 색이 원피스 전체에 들어가요)', icon: 'outfit', kinds: [['hair', '머리색 변경'], ['outfit', '옷 색 변경'], ['pants', '바지 색 변경']] },
  { id: 'badge', title: '명찰 / 채팅', desc: '이름표와 채팅 글씨를 더 개성 있게 꾸며 보세요.', icon: 'name', kinds: [['frame', '명찰 테두리'], ['name', '명찰 색 변경'], ['chat', '채팅 색 변경']] },
  { id: 'dance', title: '춤 동작', desc: '자유 이동 중 "춤" 버튼으로 마음을 표현해 보세요.', icon: 'dance', kinds: [['dance', '춤']] },
  { id: 'move', title: '이동 능력', desc: '대기 공원에서 달리기(Shift·조이스틱 끝까지)와 2단·3단 점프를 할 수 있어요.', icon: 'move', kinds: [['move', '이동']] },
];
const mdDate = (ms) => new Date(ms).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });
const CROWN_ART = `<svg viewBox="0 0 120 90"><defs><linearGradient id="crg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe58a"/><stop offset=".55" stop-color="#ffc23d"/><stop offset="1" stop-color="#e89a12"/></linearGradient></defs>
  <path d="M14 30l22 18 24-34 24 34 22-18-8 46H22z" fill="url(#crg)" stroke="#c97c0a" stroke-width="2.5" stroke-linejoin="round"/>
  <rect x="20" y="70" width="80" height="12" rx="4" fill="#f5ad1f" stroke="#c97c0a" stroke-width="2.5"/>
  <circle cx="14" cy="28" r="6" fill="#ffe58a" stroke="#c97c0a" stroke-width="2"/><circle cx="60" cy="12" r="7" fill="#ffe58a" stroke="#c97c0a" stroke-width="2"/><circle cx="106" cy="28" r="6" fill="#ffe58a" stroke="#c97c0a" stroke-width="2"/>
  <circle cx="60" cy="52" r="7" fill="#ff5f9a"/><circle cx="36" cy="58" r="4.5" fill="#7fd1ff"/><circle cx="84" cy="58" r="4.5" fill="#7fd1ff"/>
  <path d="M30 40l4 10M52 34l3 9" stroke="#fff6c8" stroke-width="3" stroke-linecap="round" opacity=".8"/></svg>`;
const sectionOf = (kind) => SHOP_SECTIONS.find((s) => s.kinds.some(([k]) => k === kind));
const NAV_ICON = { all: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="8" height="8" rx="2" fill="currentColor"/><rect x="13" y="3" width="8" height="8" rx="2" fill="currentColor" opacity=".6"/><rect x="3" y="13" width="8" height="8" rx="2" fill="currentColor" opacity=".6"/><rect x="13" y="13" width="8" height="8" rx="2" fill="currentColor"/></svg>' };
// 상품 그림 (색을 받아 그린다)
const hairArt = (c = '#8a5434') => `<svg viewBox="0 0 48 48"><path d="M8 42c0-20 6-33 16-33s16 13 16 33h-7V26H15v16z" fill="${c}"/><circle cx="24" cy="26" r="11" fill="#f6c7a1"/><path d="M13 23c1.5-9 6.5-12.5 11-12.5S33.5 14 35 23c-5 0-9.5-2-11.5-6C22 21 18 23 13 23z" fill="${c}"/><circle cx="19.5" cy="27.5" r="1.4" fill="#3a2a22"/><circle cx="28.5" cy="27.5" r="1.4" fill="#3a2a22"/><path d="M22 32q2 1.4 4 0" stroke="#d0606a" stroke-width="1.6" fill="none" stroke-linecap="round"/><circle cx="17" cy="31" r="2" fill="#ffb3c1" opacity=".6"/><circle cx="31" cy="31" r="2" fill="#ffb3c1" opacity=".6"/></svg>`;
const teeArt = (c = '#ff9fc0') => `<svg viewBox="0 0 48 48"><path d="M17 7L5 14l4.5 9 5.5-3v22h18V20l5.5 3 4.5-9L31 7c-1.5 3.5-4.5 5-7 5s-5.5-1.5-7-5z" fill="${c}" stroke="rgba(0,0,0,.18)" stroke-width="1.5" stroke-linejoin="round"/><path d="M17 7c1.5 3.5 4.5 5 7 5s5.5-1.5 7-5" fill="none" stroke="rgba(255,255,255,.6)" stroke-width="2"/></svg>`;
const pantsArt = (c = '#4a6fa5') => `<svg viewBox="0 0 48 48"><path d="M13 6h22l3 36h-9l-5-22-5 22h-9z" fill="${c}" stroke="rgba(0,0,0,.2)" stroke-width="1.5" stroke-linejoin="round"/><path d="M13 10h22" stroke="rgba(255,255,255,.55)" stroke-width="2"/><circle cx="24" cy="8.5" r="1.3" fill="rgba(0,0,0,.3)"/></svg>`;
const nameArt = (s) => `<span class="art-name" style="background:${s.bg ?? '#fffaf2'};color:${s.fg ?? '#3a2e25'}${s.border ? `;border-color:${s.border}` : ''}">명찰</span>`;
const chatArt = (s) => `<span class="art-chat" style="color:${s.color ?? '#3a2e25'}">Aa</span>`;
const DANCE_ACCENT = {
  dance1: '<path d="M6 16q3-3 6 0M36 16q3-3 6 0" stroke="#f08ab0" stroke-width="2.4" fill="none" stroke-linecap="round"/>',
  dance4: '<path d="M9 22V11l8-2v11" fill="none" stroke="#b49cff" stroke-width="2.2"/><circle cx="7" cy="22" r="2.6" fill="#b49cff"/><circle cx="15" cy="20" r="2.6" fill="#b49cff"/><path d="M38 9v9" stroke="#b49cff" stroke-width="2.2"/><circle cx="36" cy="18" r="2.6" fill="#b49cff"/>',
};
const danceArt = (id) => `<svg viewBox="0 0 48 48">${DANCE_ACCENT[id] ?? ''}<circle cx="24" cy="11" r="5.5" fill="#9b7cf6"/><path d="M24 17v13M24 20l-9-6M24 20l8 5 3-8M24 30l-7 12M24 30l6 11" stroke="#9b7cf6" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>`;
/** 명찰 테두리 견본: 게임과 같은 그림(scene.js badgeCanvas)을 이미지로 */
const frameArtCache = new Map();
function frameArt(id, cls = 'art-frame') {
  if (!frameArtCache.has(id)) {
    const { c } = badgeCanvas('명찰', 'female', 'default', id === 'default' ? null : id);
    frameArtCache.set(id, c.toDataURL());
  }
  return `<img class="${cls}" src="${frameArtCache.get(id)}" alt="" />`;
}
function itemArt(kind, id) {
  const s = st.info.shop[kind][id] ?? {};
  if (kind === 'hair') return hairArt(s.color);
  if (kind === 'outfit') return teeArt(s.color);
  if (kind === 'pants') return pantsArt(s.color);
  if (kind === 'name') return nameArt(s);
  if (kind === 'chat') return chatArt(s);
  if (kind === 'frame') return frameArt(id);
  return danceArt(id);
}
/** 분류 대표 그림 ('전체' 화면의 묶음 카드) */
function kindArt(kind) {
  if (kind === 'hair') return hairArt('#8a5434');
  if (kind === 'outfit') return teeArt('#ffb3cc');
  if (kind === 'pants') return pantsArt('#4a6fa5');
  if (kind === 'name') return nameArt(st.info.shop.name.gold);
  if (kind === 'chat') return `<span class="art-chat grad">Aa</span>`;
  if (kind === 'frame') return frameArt('crown');
  return danceArt('dance4');
}
const priceRange = (kind) => {
  const ps = Object.values(st.info.shop[kind]).filter((s) => s.krw).map((s) => s.krw);
  const lo = Math.min(...ps);
  return lo === Math.max(...ps) ? won(lo) : `${won(lo)}~`;
};

function openShop(kind) {
  if (!st.info?.shop || (!st.me && !st.guest)) return toastLobby('로그인한 뒤 열 수 있어');
  openModal('#modal-shop');
  for (const b of document.querySelectorAll('#tb-nav button')) b.classList.toggle('on', b.dataset.tab === 'shop');
  if (kind) {
    shop.tab = kind;
    shop.view = sectionOf(kind)?.id ?? 'all';
  } else shop.view = 'all';
  shop.sel = null;
  $('#shop-msg').textContent = st.info.pay?.mock ? '개발 모드: 실제 돈이 나가지 않는 모의 결제야.' : '';
  if (!$('#shop-head-art').innerHTML) $('#shop-head-art').innerHTML = SHOP_ART;
  renderShop();
  $('#shop-main').scrollTop = 0;
  try {
    if (!shop.preview) {
      // 닫을 때 3D 화면을 정리하며 캔버스의 그래픽 연결도 끊으므로, 열 때마다 새 캔버스를 쓴다 (같은 캔버스면 두 번째부터 안 보임)
      const old = $('#shop-canvas');
      const fresh = old.cloneNode(false);
      old.replaceWith(fresh);
      shop.preview = new CharacterPreview(fresh, { styles: st.info.styles });
    }
  } catch (e) {
    console.warn('shop preview failed', e);
    $('#shop-stage-msg').textContent = '이 기기에서는 3D 미리보기를 열 수 없어';
    return;
  }
  shop.preview.onState = (s) => ($('#shop-stage-msg').textContent = s === 'loading' ? '캐릭터 불러오는 중…' : s === 'failed' ? '캐릭터를 불러오지 못했어' : '');
  requestAnimationFrame(() => shop.preview?.resize());
  showShopChar();
}
function closeShop() {
  if (!shop?.preview) return;
  shop.preview.dispose();
  shop.preview = null;
}
function showShopChar() {
  const list = shopChars();
  shop.charIdx = (shop.charIdx + list.length) % list.length;
  $('#shop-char-label').textContent = `캐릭터 ${shop.charIdx + 1}/${list.length}`;
  updateShopPreview();
  shop.preview?.show(list[shop.charIdx]).then(() => updateShopPreview());
}
$('#shop-prev').addEventListener('click', () => { shop.charIdx--; showShopChar(); });
$('#shop-next').addEventListener('click', () => { shop.charIdx++; showShopChar(); });

/** 미리보기 = 지금 장착한 꾸미기 + 고른 상품 */
function updateShopPreview() {
  const s = myStyle();
  if (shop.sel && !noEquip(shop.sel.kind)) s[shop.sel.kind] = shop.sel.id;
  const g = st.me?.profile?.gender === 'female' ? 'female' : 'male';
  shop.preview?.setLook({ alias: SHOP_ALIAS[g][shop.charIdx % 6], gender: g, style: s });
  const chat = st.info.shop.chat[s.chat] ?? {};
  const sample = $('#shop-chat-sample');
  sample.hidden = !(shop.sel?.kind === 'chat' || (shop.view === 'badge' && shop.tab === 'chat'));
  sample.innerHTML = `<b>${SHOP_ALIAS[g][shop.charIdx % 6]}</b> <span style="color:${chat.color ?? '#3a2e25'}">안녕하세요! 반가워요 😊</span>`;
}

/** 상품 고르기: 미리보기에 입히고(춤은 춰 보이고) 왼쪽 아래에 사기·장착 버튼 */
function pickItem(kind, id) {
  shop.sel = { kind, id };
  shop.tab = kind;
  renderShop();
  if (kind === 'dance') shop.preview?.dance(id);
}

function shopItemCard(kind, id) {
  const s = st.info.shop[kind][id];
  const cur = myStyle();
  const owned = ownsItem(kind, id);
  const on = !noEquip(kind) && cur[kind] === id;
  const tag = on ? '<em class="eq">장착 중</em>' : s.free ? '<em class="free">무료</em>' : owned ? '<em class="own">사용 가능</em>' : '<em class="price">자유이용팩</em>';
  const sel = shop.sel?.kind === kind && shop.sel.id === id;
  return `<button type="button" class="si-card ${sel ? 'sel' : ''}" data-kind="${kind}" data-id="${id}">${s.best ? '<i class="best">추천</i>' : ''}<span class="si-art">${itemArt(kind, id)}</span><span class="si-txt"><b>${esc(s.label)}</b>${tag}</span></button>`;
}

function renderShop() {
  const views = [['all', '전체', NAV_ICON.all], ...SHOP_SECTIONS.map((x) => [x.id, x.title, SHOP_ICONS[x.icon]])];
  $('#shop-nav').innerHTML = views.map(([id, lab, ico]) => `<button type="button" data-v="${id}" class="${shop.view === id ? 'on' : ''}"><span class="sn-ico">${ico}</span>${lab}</button>`).join('');
  for (const b of $('#shop-nav').querySelectorAll('button')) {
    b.onclick = () => {
      shop.view = b.dataset.v;
      const sec = SHOP_SECTIONS.find((x) => x.id === shop.view);
      if (sec && !sec.kinds.some(([k]) => k === shop.tab)) shop.tab = sec.kinds[0][0];
      renderShop();
      $('#shop-main').scrollTop = 0;
    };
  }
  const main = $('#shop-main');
  if (shop.view === 'all') {
    const prem = (st.info.pay?.products ?? []).find((p) => p.id === 'premium30');
    const w = st.me?.wallet ?? {};
    const head = (x, extra = '') => `<div class="ss-head"><span class="ss-ico">${SHOP_ICONS[x.icon]}</span><b>${x.title}</b><span class="ss-desc">${x.desc}</span>${extra}<button type="button" class="ss-more" data-v="${x.id}">전체 보기 ›</button></div>`;
    main.innerHTML = `
      ${prem ? `<div class="shop-banner">
        <div class="sb-l"><span class="sb-tag">한달 자유이용팩</span><b>30일 동안 모두 자유롭게!</b><span class="sb-checks"><span>자유 입장</span><span>자유 복장</span><span>자유 댄스</span></span></div>
        <span class="sb-art">${CROWN_ART}</span>
        <div class="sb-r">${w.premium
          ? `<span class="sb-on">이용 중</span><small>${mdDate(w.premiumUntil)}까지</small><button type="button" class="sb-btn" data-premium>30일 연장 신청 ›</button>`
          : `<span class="sb-price">${won(prem.krw)}</span><small>30일 · 계좌이체 1회 (자동 결제 없음)</small><button type="button" class="sb-btn" data-premium>신청하기 ›</button>`}</div>
      </div>` : ''}
      ${SHOP_SECTIONS.map((x) => {
        if (x.id === 'dance' || x.id === 'move') {
          const k = x.kinds[0][0];
          const ids = Object.keys(st.info.shop[k] ?? {});
          return `<section class="shop-sec">${head(x, `<span class="ss-count">${x.kinds[0][1]} ${ids.length}종</span>`)}<div class="si-row">${ids.map((id) => shopItemCard(k, id)).join('')}</div></section>`;
        }
        return `<section class="shop-sec">${head(x)}<div class="si-row">${x.kinds.map(([k, lab]) => {
          const n = Object.values(st.info.shop[k]).filter((s) => s.krw).length;
          return `<button type="button" class="si-card kind" data-kind-open="${k}"><span class="si-art">${kindArt(k)}</span><span class="si-txt"><b>${lab}</b><em class="price">${priceRange(k)}</em><small>${n}가지</small></span></button>`;
        }).join('')}</div></section>`;
      }).join('')}`;
  } else {
    const x = SHOP_SECTIONS.find((y) => y.id === shop.view);
    const tabs = x.kinds.length > 1 ? `<div class="seg-tabs ss-tabs">${x.kinds.map(([k, lab]) => `<button type="button" data-k="${k}" class="${shop.tab === k ? 'on' : ''}">${lab.replace(' 변경', '')}</button>`).join('')}</div>` : '';
    const kind = x.kinds.length > 1 ? shop.tab : x.kinds[0][0];
    main.innerHTML = `<section class="shop-sec detail"><div class="ss-head"><button type="button" class="ss-back" data-v="all">‹ 전체</button><span class="ss-ico">${SHOP_ICONS[x.icon]}</span><b>${x.title}</b><span class="ss-desc">${x.desc}</span></div>${tabs}<div class="si-grid">${Object.keys(st.info.shop[kind]).map((id) => shopItemCard(kind, id)).join('')}</div></section>`;
    for (const b of main.querySelectorAll('.ss-tabs button')) {
      b.onclick = () => {
        shop.tab = b.dataset.k;
        shop.sel = null;
        renderShop();
      };
    }
  }
  for (const b of main.querySelectorAll('[data-v]')) {
    b.onclick = () => {
      shop.view = b.dataset.v;
      const sec = SHOP_SECTIONS.find((y) => y.id === shop.view);
      if (sec && !sec.kinds.some(([k]) => k === shop.tab)) shop.tab = sec.kinds[0][0];
      renderShop();
      main.scrollTop = 0;
    };
  }
  for (const b of main.querySelectorAll('[data-kind-open]')) {
    b.onclick = () => {
      shop.tab = b.dataset.kindOpen;
      shop.view = sectionOf(shop.tab).id;
      renderShop();
      main.scrollTop = 0;
    };
  }
  for (const b of main.querySelectorAll('.si-card[data-id]')) b.onclick = () => pickItem(b.dataset.kind, b.dataset.id);
  main.querySelector('[data-premium]')?.addEventListener('click', () => openBank());
  renderShopAction();
  updateShopPreview();
}

function renderShopAction() {
  const box = $('#shop-action');
  const sel = shop.sel;
  if (!sel) {
    box.innerHTML = `<p class="sa-hint">상품을 누르면 캐릭터에 입혀 보고, 춤은 미리 춰 봐요. 캐릭터를 끌면 돌려 볼 수 있어요.</p>`;
    return;
  }
  const s = st.info.shop[sel.kind][sel.id];
  const owned = ownsItem(sel.kind, sel.id);
  const on = !noEquip(sel.kind) && myStyle()[sel.kind] === sel.id;
  let html = `<div class="sa-name"><span class="sa-art">${itemArt(sel.kind, sel.id)}</span><b>${esc(s.label)}</b>${s.krw && !owned ? `<span class="sa-price">${won(s.krw)}</span>` : ''}</div><div class="sa-btns">`;
  if (sel.kind === 'dance') html += `<button type="button" class="pill-btn" data-act="replay">▶ 다시 보기</button>`;
  if (!owned) html += `<button type="button" class="pill-btn pk" data-act="pack">자유이용팩으로 쓰기</button>`;
  else if (sel.kind === 'dance') html += `<span class="tiny muted">보유 중 · 게임에서 "춤" 버튼으로 출 수 있어</span>`;
  else if (sel.kind === 'move') html += `<span class="tiny muted">보유 중 · 대기 공원에서 바로 쓸 수 있어</span>`;
  else if (on) html += `<button type="button" class="pill-btn" disabled>장착 중</button>`;
  else html += `<button type="button" class="pill-btn pk" data-act="equip">장착하기</button>`;
  html += '</div>';
  if (s.krw) {
    const until = st.me?.shop?.until?.[`${sel.kind}:${sel.id}`];
    const packUntil = st.me?.shop?.pack ? st.me.shop.packUntil : 0;
    html += `<p class="tiny sa-period">${packUntil ? `자유이용팩 이용 중 · ${new Date(packUntil).toLocaleDateString('ko-KR')}까지` : owned && until ? `이용기간: ${new Date(until).toLocaleDateString('ko-KR')}까지` : '한달 자유이용팩(5,000원·30일)을 신청하면 모든 꾸미기·춤·이동 능력을 쓸 수 있어요'}</p>`;
  }
  box.innerHTML = html;
  box.querySelector('[data-act="replay"]')?.addEventListener('click', () => shop.preview?.dance(sel.id));
  box.querySelector('[data-act="equip"]')?.addEventListener('click', () => equipStyle(sel.kind, sel.id));
  box.querySelector('[data-act="pack"]')?.addEventListener('click', () => openBank());
}

async function equipStyle(kind, id) {
  try {
    st.me = await api('/api/me/style', { [kind]: id });
    $('#shop-msg').textContent = '✅ 장착했어. 다음 게임부터 보여.';
    renderShop();
    renderStylePicker();
  } catch (err) {
    $('#shop-msg').textContent = err.message;
  }
}

/** 상품 사기: 주문 → (개발) 모의 결제 / (실제) 결제창. 산 뒤에는 '장착하기'를 눌러야 쓴다 (쓰기 전에는 7일 안 환불 가능) */
async function buyItem(kind, id) {
  const msg = $('#shop-msg');
  msg.textContent = '';
  if (st.guest) return goLogin('구매하려면 로그인해 줘.');
  if (needAdult()) return renderAdultGate(true);
  let o;
  try {
    o = await api('/api/pay/order', { product: kind === 'premium' ? id : `${kind}:${id}` });
  } catch (err) {
    msg.textContent = err.message;
    return;
  }
  if (o.mock) {
    if (!confirm(`[모의 결제] ${o.goodsName} ${won(o.amount)}\n실제로 돈이 나가지 않아. 결제할까?`)) return;
    try {
      const j = await api('/api/pay/mock', { orderId: o.orderId });
      st.me = j.me;
      msg.textContent = `✅ (모의) 결제 완료! ${kind === 'premium' ? `프리미엄 이용권이 시작됐어. ${mdDate(st.me.wallet.premiumUntil)}까지 무제한 입장이야.` : kind === 'dance' ? '게임에서 춤 버튼으로 출 수 있어.' : kind === 'move' ? '대기 공원에서 바로 쓸 수 있어.' : '"장착하기"를 누르면 다음 게임부터 보여.'}`;
      renderShop();
      renderWallet();
    } catch (err) {
      msg.textContent = err.message;
    }
    return;
  }
  openTossPay(o, msg);
}
/** 토스페이먼츠 결제위젯 창: 결제수단·약관을 그리고 [결제하기]로 결제창을 연다. 승인은 서버(/pay/toss/success)가 한다 */
async function openTossPay(o, msgEl) {
  openModal('#modal-pay');
  $('#pay-goods').textContent = o.goodsName;
  $('#pay-amount').textContent = won(o.amount);
  $('#pay-test').hidden = !o.toss.test;
  $('#pay-msg').textContent = '결제 수단을 불러오는 중…';
  $('#toss-methods').innerHTML = '';
  $('#toss-agreement').innerHTML = '';
  const btn = $('#toss-pay-btn');
  btn.disabled = true;
  try {
    await loadScript(o.toss.jsUrl);
    const widgets = window.TossPayments(o.toss.clientKey).widgets({ customerKey: window.TossPayments.ANONYMOUS });
    await widgets.setAmount({ currency: 'KRW', value: o.amount });
    await Promise.all([
      widgets.renderPaymentMethods({ selector: '#toss-methods', variantKey: 'DEFAULT' }),
      widgets.renderAgreement({ selector: '#toss-agreement', variantKey: 'AGREEMENT' }),
    ]);
    $('#pay-msg').textContent = '';
    btn.disabled = false;
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await widgets.requestPayment({ orderId: o.orderId, orderName: o.goodsName, successUrl: o.toss.successUrl, failUrl: o.toss.failUrl });
      } catch (e) {
        $('#pay-msg').textContent = e?.code === 'USER_CANCEL' ? '결제를 취소했어.' : `결제창 오류: ${e?.message ?? ''}`;
        btn.disabled = false;
      }
    };
  } catch (e) {
    $('#pay-msg').textContent = '결제창을 열지 못했어. 잠시 뒤 다시 시도해 줘.';
    if (msgEl) msgEl.textContent = $('#pay-msg').textContent;
  }
}
// ── 계좌이체 신청 (카드 결제 심사가 안 되어 계좌이체만) ──
let bankTimer = 0;
async function openBank() {
  if (st.guest || !st.me) return goLogin('신청하려면 로그인해 줘.');
  if (needAdult()) return renderAdultGate(true);
  openModal('#modal-bank');
  $('#bank-body').innerHTML = '<p class="tiny muted">불러오는 중…</p>';
  try {
    const j = await api('/api/bank/order', { product: 'premium30' });
    renderBank(j.order);
  } catch (err) {
    $('#bank-body').innerHTML = `<p class="bank-err">${esc(err.message)}</p>`;
  }
}
function renderBank(o) {
  clearTimeout(bankTimer);
  if (!o) { $('#bank-body').innerHTML = '<p class="tiny muted">신청 내역이 없어.</p>'; return; }
  const copy = (v, label) => `<button type="button" class="bank-copy" data-copy="${esc(v)}">${label ?? '복사'}</button>`;
  if (o.status === 'paid') {
    $('#bank-body').innerHTML = `<div class="bank-done">✅ 입금 확인 완료!<br><b>${esc(o.goodsName.replace('나솔너솔 ', ''))}</b>이 시작됐어.<br><span class="tiny muted">${mdDate(st.me?.wallet?.premiumUntil ?? Date.now())}까지 자유 입장·자유 복장·자유 댄스</span></div>`;
    return;
  }
  $('#bank-body').innerHTML = `
    <p class="bank-sorry">카드 심사가 안 된대요 ㅜㅜ<br>지금은 <b>계좌이체</b>로만 신청할 수 있어요.</p>
    <dl class="bank-info">
      <dt>입금 계좌</dt><dd><b>${esc(o.bank.bank)} ${esc(o.bank.number)}</b> ${copy(o.bank.number.replace(/-/g, ''), '계좌 복사')}<br><span class="tiny muted">예금주 ${esc(o.bank.holder)}</span></dd>
      <dt>입금액</dt><dd><b>${won(o.amount)}</b></dd>
      <dt>입금자명</dt><dd><b class="bank-code">${esc(o.depositor)}</b> ${copy(o.depositor)}<br><span class="tiny bank-warn">입금자명을 꼭 위 코드로 바꿔서 보내 주세요. 이 코드로 누가 보낸 돈인지 확인해요.</span></dd>
    </dl>
    <p class="bank-time">⏱ 입금 후 <b>10분 안에</b> 지급됩니다.</p>
    <p class="tiny muted">입금이 확인되면 자동으로 한달 자유이용팩(30일)이 시작돼요. 이 창을 닫아도 괜찮아요. 신청은 24시간 동안 유효해요. 문의: 사이트 아래 고객센터</p>
    <div class="bank-btns"><button type="button" class="pill-btn" id="bank-cancel">신청 취소</button></div>`;
  for (const b of $('#bank-body').querySelectorAll('[data-copy]')) b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = '복사됨 ✓'; } catch { b.textContent = '길게 눌러 복사'; }
  };
  $('#bank-cancel').onclick = async () => {
    if (!confirm('신청을 취소할까? 이미 입금했다면 취소하지 말고 기다려 줘.')) return;
    await api('/api/bank/cancel', {}).catch(() => {});
    closeModals();
  };
  // 창이 열려 있는 동안 30초마다 지급 여부 확인 (지급되면 서버가 바로 알려 주기도 한다)
  bankTimer = setTimeout(async () => {
    if ($('#modal-bank').hidden) return;
    const j = await api('/api/bank/order').catch(() => null);
    if (j && !j.order) {
      const r = await fetch('/api/me', { headers: authHeaders() }).catch(() => null);
      if (r?.ok) { st.me = await r.json(); renderWallet(); if (st.me.wallet?.premium) return renderBank({ ...o, status: 'paid' }); }
      return closeModals();
    }
    if (j?.order) renderBank(j.order);
  }, 30_000);
}

async function buy(productId) {
  $('#shop-note').textContent = '';
  const r = await fetch('/api/pay/order', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ product: productId }) }).catch(() => null);
  const o = r ? await r.json().catch(() => ({})) : {};
  if (!r?.ok) {
    $('#shop-note').textContent = o.error ?? '주문을 만들지 못했어';
    if (o.needLink) $('#account-box').scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  if (o.mock) {
    if (!confirm(`[모의 결제] ${o.goodsName} ${o.amount.toLocaleString()}원\n실제로 돈이 나가지 않아. 결제할까?`)) return;
    const m = await fetch('/api/pay/mock', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ orderId: o.orderId }) });
    const j = await m.json();
    if (m.ok) {
      st.me = j.me;
      renderWallet();
      $('#shop-note').textContent = '✅ (모의) 결제 완료! 입장권이 들어왔어.';
    } else $('#shop-note').textContent = j.error;
    return;
  }
  openTossPay(o, $('#shop-note'));
}

// ───────────── 통신 ─────────────
function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  // 연결은 늘 하나만: 화면을 껐다 켤 때 예전 연결의 재시도와 겹쳐 둘·셋이 되면 게임이 계속 끊겼다 붙는다
  clearTimeout(st.reTimer);
  const old = st.ws;
  if (old) {
    old.onopen = old.onmessage = old.onclose = null;
    try { old.close(); } catch {}
  }
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  st.ws = ws;
  st.wsAt = Date.now();
  ws.onopen = () => {
    st.reconnectDelay = 500;
    st.lastMsgAt = Date.now();
    ws.send(JSON.stringify({ t: 'hello', token: st.token, vid: pageId, build: APP_BUILD }));
    ping();
    $('#conn').hidden = true;
  };
  ws.onmessage = (e) => {
    st.lastMsgAt = Date.now();
    onMessage(JSON.parse(e.data));
  };
  ws.onclose = (e) => {
    if (st.deleted || e.code === 4004) return; // 탈퇴한 계정: 다시 연결하지 않는다
    if (e.code === 4005 || st.banned) return showBanned(st.banned ?? { reason: '운영 정책 위반', until: null }); // 이용 정지
    if (e.code === 4003) {
      safeSet('nsns_token', null);
      location.reload();
      return;
    }
    if (st.view) $('#conn').hidden = false;
    st.reTimer = setTimeout(connect, st.reconnectDelay);
    st.reconnectDelay = Math.min(st.reconnectDelay * 2, 8000);
  };
}

function sendWs(m) {
  if (m.t==='queue.join' && serverSelect.value) m={...m,serverId:serverSelect.value};
  if (st.ws?.readyState === 1) st.ws.send(JSON.stringify(m));
}
function act(action) {
  const reqId = ++st.reqSeq;
  sendWs({ t: 'act', action, reqId });
  return new Promise((r) => st.pending.set(reqId, r));
}
function ping() {
  sendWs({ t: 'ping', c: Date.now() });
}
setInterval(() => {
  ping();
  // 40초 넘게 아무 응답이 없으면 겉으로만 살아 있는 연결이다 (폰이 와이파이·데이터를 바꿀 때)
  if (document.visibilityState === 'visible' && st.ws?.readyState === 1 && Date.now() - st.lastMsgAt > 40_000) connect();
}, 15000);
// 앱 복귀 시 서버 최신 상태로 다시 맞춘다
document.addEventListener('visibilitychange', () => {
  heartbeat(); // 가려진 채 닫힌 것은 튕김으로 치지 않게 바로 적는다
  if (playing()) reportClient(document.visibilityState === 'visible' ? 'shown' : 'hidden');
  if (document.visibilityState !== 'visible' || !st.ws || st.deleted || st.banned) return;
  if (st.ws.readyState === 0 && Date.now() - st.wsAt < 8000) return; // 지금 연결하는 중
  if (st.ws.readyState !== 1) return connect();
  ping();
  const ws = st.ws;
  const asked = Date.now();
  setTimeout(() => {
    if (st.ws === ws && ws.readyState === 1 && st.lastMsgAt < asked && document.visibilityState === 'visible') connect(); // 잠든 사이 끊긴 연결
  }, 4000);
});

// 서버에 새 버전이 올라갔는데 이 화면은 예전 것이다: 게임·가입 중이 아니면 바로 새로고침한다 (같은 버전으로는 한 번만)
function updateApp(build) {
  if ((st.view && st.view.phase !== 'ended') || !$('#screen-signup').hidden) {
    if (st.view) $('#update-bar').hidden = false;
    return;
  }
  try {
    if (sessionStorage.getItem('nsns_build') === build) return;
    sessionStorage.setItem('nsns_build', build);
  } catch {
    return; // 저장이 안 되면 끝없이 새로고침할 수 있다
  }
  location.reload();
}

function onMessage(m) {
  if (m.t === 'pong') {
    const rtt = Date.now() - m.c;
    st.clockOffset = m.s + rtt / 2 - Date.now();
  } else if (m.t === 'paid') {
    // 계좌이체 입금이 확인되어 혜택이 지급됨
    st.me = m.me;
    renderWallet();
    if (!$('#modal-shop').hidden) renderShop();
    if (!$('#modal-bank').hidden) renderBank(m.order);
    toastLobby('✅ 입금이 확인됐어! 한달 자유이용팩이 시작됐어.');
  } else if (m.t === 'welcome') {
    st.me = m.me;
    if (m.update) updateApp(m.update);
    if (st.view) voice.resync(); // 게임 중 연결이 끊겼다 돌아옴
    if (crashed && !crashed.told) {
      crashed.told = true;
      reportClient('crashed', crashed);
    }
    renderAdultGate();
  } else if (m.t === 'roomUnavailable') {
    showLobby();
    toastLobby(m.error);
  } else if (m.t === 'queueError') {
    if (m.update) updateApp(m.update);
    $('#queue-msg').textContent = m.error;
    toastLobby(m.error);
    if (m.noEntry && m.adLeft) $('#btn-ad')?.classList.add('pulse');
    if (m.needAdult && st.me) {
      st.me.adult = { ...(st.me.adult ?? {}), required: true, verified: false };
      renderAdultGate(true);
    }
    if (m.needBirthDate && st.me) {
      st.me.needBirthDate = true;
      showSignup(true);
      $('#signup-form').birthDate.focus();
    }
    if (/입장권/.test(m.error)) {
      $('#wallet-box').classList.add('empty');
      $('#wallet-box').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  } else if (m.t === 'queue') {
    if ((st.view || st.leaving) && freshLobby()) return;
    st.leaving = false;
    st.view = null;
    if (st.swReg?.waiting) st.swReg.waiting.postMessage('skipWaiting');
    showLobby(m.status);
  } else if (m.t?.startsWith?.('park.')) {
    onParkMsg(m);
  } else if (m.t === 'state') {
    onState(m.view);
  } else if (m.t === 'pos') {
    st.scene?.setRemotePos(m.id, m.x, m.z);
  } else if (m.t === 'emote') {
    st.scene?.applyPose(m.id, m);
  } else if (m.t === 'voice') {
    voice.onMessage(m);
  } else if (m.t === 'chat') {
    addChat(m.message);
  } else if (m.t === 'banned') {
    st.banned = { reason: m.reason, until: m.until };
  } else if (m.t === 'party') {
    onParty(m);
  } else if (m.t === 'partyNote') {
    toastLobby(m.text);
  } else if (m.t === 'leavePenalty') {
    // 게임 중 오래 나가 있었던 경우 (결과 화면에서 받는다)
    if (st.me) st.me.leave = { count: m.count, blockedUntil: m.blockedUntil };
    const msg = m.blockedUntil
      ? `⛔ 게임 중 3분 넘게 나가 있어서 무단 이탈로 기록됐어 (최근 30일 ${m.count}회). ${new Date(m.blockedUntil).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}까지 무료 입장이 제한돼.`
      : m.paid
        ? `⚠️ 게임 중 3분 넘게 나가 있어서 무단 이탈로 기록됐어 (최근 30일 ${m.count}회). 함께한 사람들을 위해 끝까지 함께해 줘.`
        : '⚠️ 게임 중 3분 넘게 나가 있어서 무단 이탈로 기록됐어. 30일 안에 다시 이탈하면 24시간 무료 입장이 제한돼.';
    toastAny(msg);
    renderLeaveNote();
  } else if (m.t === 'social') {
    refreshSocialSoon();
  } else if (m.t === 'dm') {
    onDm(m);
  } else if (m.t === 'ack') {
    st.pending.get(m.reqId)?.(m);
    st.pending.delete(m.reqId);
    if (!m.ok) toast(m.error);
  }
}

// ───────────── 게임 ─────────────
// 배경음악 (게임 화면에서만)
const audio = new AudioDirector();
window.__nsnsAudio = audio; // 진단용
// 실제 음성 (서버가 Cloudflare SFU 를 쓸 때만. 아니면 모의 표시만)
const realVoice = () => st.info?.voice === 'sfu';
const voice = new VoiceClient({
  send: (m) => sendWs(m),
  onChange: () => {
    if (!voice.micDenied && !voice.retrying) $('#modal-mic').hidden = true; // 설정에서 허용해 저절로 연결되면 안내 창도 닫는다
    if (st.view) renderHud();
  },
});
window.__nsnsVoice = voice; // 진단용
document.addEventListener('pointerdown', () => voice.unlock(), true);
$('#voice-badge').addEventListener('click', () => {
  if (!realVoice() || !voice.mic) return;
  voice.setMuted(!voice.muted);
  toast(voice.muted ? '마이크를 껐어. 배지를 다시 누르면 켜져.' : '마이크를 켰어.');
});
// 마이크·음성 다시 연결. 브라우저가 '차단'으로 기억하면 허용 창이 다시 안 뜨므로 허용하는 방법을 보여 준다
async function retryVoice() {
  const ok = await voice.reconnect();
  if (ok) {
    $('#modal-mic').hidden = true;
    return toast('🎙 마이크를 다시 연결했어.');
  }
  const ua = navigator.userAgent;
  const inApp = /KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\//i.test(ua);
  const steps = voice.micError === 'NotFoundError' ? ['마이크나 이어폰이 꽂혀 있는지 확인해 줘.', "연결한 뒤 아래 '다시 연결'을 눌러 줘."]
    : voice.micError === 'NotReadableError' ? ['통화·녹음·화상회의처럼 마이크를 쓰는 다른 앱을 꺼 줘.', "그다음 아래 '다시 연결'을 눌러 줘."]
      : inApp ? ['지금은 다른 앱 안의 브라우저라 마이크가 안 될 수 있어.', '메뉴에서 <b>다른 브라우저로 열기</b>를 골라 크롬이나 사파리로 들어와 줘. 3분 안에 돌아오면 게임이 이어져.']
        : /iPhone|iPad/i.test(ua) ? ['주소창 왼쪽(또는 오른쪽) 버튼을 눌러 <b>웹사이트 설정</b>을 열어 줘.', '<b>마이크</b>를 <b>허용</b>으로 바꿔 줘.', "아래 '다시 연결'을 눌러 줘."]
          : /Android/i.test(ua) ? ['주소창 왼쪽 아이콘을 누르고 <b>권한</b>을 열어 줘.', '<b>마이크</b>를 <b>허용</b>으로 바꿔 줘.', "바로 연결되지 않으면 아래 '다시 연결'을 눌러 줘."]
            : ['주소창 왼쪽 아이콘(🔒 또는 ⚙)을 눌러 줘.', '<b>마이크</b>를 <b>허용</b>으로 바꿔 줘.', "바로 연결되지 않으면 아래 '다시 연결'을 눌러 줘."];
  $('#mic-steps').innerHTML = steps.map((x) => `<li>${x}</li>`).join('');
  $('#modal-mic').hidden = false;
}
$('#btn-voice-retry').addEventListener('click', retryVoice);
$('#btn-mic-retry2').addEventListener('click', retryVoice);
// 실제 목소리 크기로 말하는 캐릭터 표시
setInterval(() => {
  if (!st.scene) return;
  st.scene.speakingLive = realVoice() && st.view ? voice.speakers(st.view.me.id) : null;
}, 120);
// 개발 모드에서만: 콘솔에서 상태 확인용
Object.defineProperty(window, '__nsnsDebug', { get: () => (st.info?.devTools ? st : undefined) });
function renderSoundBtn() {
  const off = audio.muted || audio.volume === 0;
  for (const b of [$('#btn-sound'), $('#btn-sound-lobby')]) {
    b.textContent = off ? '🔇' : '🔊';
    b.setAttribute('aria-label', off ? '소리 켜기' : '소리 끄기');
  }
  $('#btn-sound-settings').textContent = off ? '켜기' : '끄기';
  const vol = $('#vol');
  vol.value = off ? 0 : Math.round(audio.volume * 100);
  vol.style.setProperty('--p', `${vol.value}%`);
}
for (const b of [$('#btn-sound'), $('#btn-sound-lobby'), $('#btn-sound-settings')]) {
  b.addEventListener('click', () => {
    const off = audio.muted || audio.volume === 0;
    if (off && audio.volume === 0) audio.setVolume(0.6);
    audio.setMuted(!off);
    audio.start();
    renderSoundBtn();
  });
}
$('#vol').addEventListener('input', (e) => {
  audio.setVolume(Number(e.target.value) / 100);
  audio.start();
  renderSoundBtn();
});
renderSoundBtn();
// 대기 화면 배경음악 고르기 (파일이 2곡 이상 있을 때만 보인다)
audio.onSongs = (songs, cur) => {
  const sel = $('#song-sel');
  sel.innerHTML = songs.map((x) => `<option value="${x.id}">🎵 ${x.title}</option>`).join('');
  sel.value = cur ?? '';
  sel.hidden = songs.length < 2;
};
$('#song-sel').addEventListener('change', (e) => {
  audio.setSong(e.target.value);
  audio.start();
  if (audio.muted || audio.volume === 0) { if (audio.volume === 0) audio.setVolume(0.6); audio.setMuted(false); renderSoundBtn(); }
});

function onState(v) {
  // 대기 드라이브 중에 방이 열리면: 도착 장면을 먼저 보여 주고 게임으로
  if (!st.view && park.on) {
    st.pendingView = v;
    arriveThen(() => {
      const pv = st.pendingView;
      st.pendingView = null;
      if (pv && !st.view) onState(pv);
    });
    return;
  }
  const first = !st.view;
  st.view = v;
  audio.update(v);
  voice.enabled = realVoice();
  // 마이크 허용 창은 게임 시작 때 한 번 (마이크는 자기소개 내 차례·데이트 때만 켜진다)
  voice.askPermission()?.then(() => {
    if (voice.micDenied) toast("마이크가 막혀 있어. 화면 왼쪽 위 '다시 연결'을 눌러 줘.");
  });
  voice.update(v.voice);
  if (first) {
    if (micTest.stop) stopMicTest(); // 대기실 마이크 테스트 끄기
    $('#party-invite').hidden = true;
    stopPark();
    freePark();
    closeShop();
    show('screen-game');
    if (!st.scene) {
      watchGraphics($('#scene'));
      st.scene = new GameScene($('#scene'), { onTapCharacter: openProfile, onTapFloor: tapFloor, styles: st.info?.styles });
    }
    st.scene.resize();
    st.chat.clear();
  }
  if (v.chatHistory) for (const msg of v.chatHistory) addChat(msg, true);
  if (first) document.fonts?.load?.('900 1em "Cafe24Ssurround"').catch(() => {}); // 자막 글씨체 미리 받기
  queueCaptions(v.captions, first);
  if (st.lastPhase !== v.phase) {
    if (st.lastPhase) toast(phaseToast(v));
    st.lastPhase = v.phase;
    st.selected = null;
    $('#profile-card').hidden = true;
  }
  st.scene.update(v);
  syncTreasure(v);
  renderHud();
  renderPanel();
  renderEndPopup(v);
  renderChatTabs();
  if ($('#profile-card').dataset.pid && !$('#profile-card').hidden) openProfile($('#profile-card').dataset.pid);
}

// ── 방송 자막: 화면 아래에 예능 자막처럼 한 줄씩 (서버가 상황에 맞춰 보냄) ──
const cap = { seen: 0, q: [], busy: false, room: null };
function queueCaptions(list, first) {
  if (!list?.length) return;
  if (cap.room !== st.view?.roomId) { cap.room = st.view?.roomId; cap.seen = 0; cap.q = []; }
  // 새로고침·재접속 직후에는 지난 자막을 다시 틀지 않는다 (방금 나온 것만)
  const fresh = list.filter((c) => c.id > cap.seen && (!first || serverNow() - c.at < 6000));
  for (const c of list) cap.seen = Math.max(cap.seen, c.id);
  cap.q.push(...fresh);
  if (cap.q.length > 4) cap.q.splice(0, cap.q.length - 4);
  if (!cap.busy) nextCaption();
}
function nextCaption() {
  const el = $('#caption');
  const c = cap.q.shift();
  if (!c) { cap.busy = false; return; }
  cap.busy = true;
  // **가명** → 강조
  // 형식: '@이름 윗줄 | 아랫줄', **강조** → 노란 글씨
  let text = c.text;
  let tag = '';
  const tm = /^@(\S+)\s+/.exec(text);
  if (tm) { tag = tm[1]; text = text.slice(tm[0].length); }
  const fmt = (s) => esc(s.trim()).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  const parts = text.split('|');
  const l2 = parts.pop();
  el.innerHTML = `<div class="bcap-in">${tag ? `<i class="bcap-tag">${esc(tag)}</i>` : ''}${parts.length ? `<span class="l1">${fmt(parts.join(' '))}</span>` : ''}<span class="l2">${fmt(l2)}</span></div>`;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  const ms = Math.min(6500, 2600 + c.text.length * 70);
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(nextCaption, 450);
  }, ms);
}

function P(id) {
  return st.view.participants.find((p) => p.id === id);
}
function name(id) {
  const p = P(id);
  return p ? p.alias : '?';
}
/** 이름 뒤 조사: 받침이 있으면 withBatchim(을·과), 없으면 without(를·와) */
function josa(word, withBatchim, without) {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return `${word}${code >= 0 && code <= 11171 && code % 28 !== 0 ? withBatchim : without}`;
}

function phaseToast(v) {
  if (v.phase === 'firstVote') return `첫인상 선택 시간이야. 사진을 보고 마음에 드는 이성 한 명을 골라 줘. (${G[v.voterGender]} 선택은 1차, ${G[v.secondGender]} 선택은 2차 데이트)`;
  if (v.phase === 'date1' || v.phase === 'date2') {
    const who = v.phase === 'date1' ? v.voterGender : v.secondGender;
    const base = `${PHASE_NAMES[v.phase]} 시작! 첫인상에서 ${G[who]}가 고른 결과야.`;
    return v.myDate ? `${base} 같은 그룹끼리만 음성이 연결돼${realVoice() ? '.' : ' (모의).'}` : `${base} 이번엔 숙소에서 기다려.`;
  }
  if (v.phase === 'freeRoam') return '자유 구경! 조이스틱이나 바닥을 눌러 이동해. 캐릭터를 누르면 프로필, 대화는 텍스트로.';
  if (v.phase === 'minigame' && v.minigame?.type === 'treasure') {
    return `🔍 데이트권 보물찾기! 마을 어딘가 희미하게 반짝이는 곳 위에 서면 데이트권을 얻어. (${G[v.me.gender]} ${v.minigame.total}장 · 3차 데이트 상대를 지목할 수 있어)`;
  }
  if (v.myDate) return `${PHASE_NAMES[v.phase]} 시작! 같은 그룹끼리만 음성이 연결돼${realVoice() ? '.' : ' (모의).'}`;
  if (v.phase === 'date3Pick') return '3차 데이트 상대 지목! 데이트권을 찾은 순서대로 이성 한 명을 1:1로 지목해.';
  if (/^date\d$/.test(v.phase)) return '이번 데이트에는 참여하지 않아. 숙소에서 텍스트로 대화하거나 밖으로 나가 돌아다녀도 돼.';
  if (canRoam()) return `${PHASE_NAMES[v.phase]} · 기다리는 동안 자유롭게 돌아다녀도 돼.`;
  return `${PHASE_NAMES[v.phase]}`;
}

function renderHud() {
  const v = st.view;
  $('#phase-name').textContent = PHASE_NAMES[v.phase] ?? v.phase;
  let sub = '';
  if (v.phase === 'intro' && v.voterGender) sub = `1차: ${G[v.voterGender]} 선택 · 2차: ${G[v.secondGender]} 선택 · 3차: 보물찾기 · 4차: 사다리`;
  else if (v.myDate) sub = `함께: ${v.myDate.members.filter((x) => x !== v.me.id).map(name).join(', ')}`;
  else if (/^date\d$/.test(v.phase)) sub = `${CHANNEL_NAMES[`dorm_${v.me.gender}`]}에서 대기 · 텍스트만 · 이동 가능`;
  else if (v.phase === 'date3Pick' && v.pick?.currentPicker) sub = `${name(v.pick.currentPicker)} 지목 중`;
  else if (v.phase === 'selfIntro' && v.intro) sub = `${Math.min(v.intro.index + 1, v.intro.order.length)} / ${v.intro.order.length}번째`;
  else sub = `나는 ${v.me.alias}`;
  $('#phase-sub').textContent = sub;

  updateLoc();
  $('#phase-badge').classList.toggle('date', !!v.myDate);
  $('#count').textContent = `👤 ${v.participants.filter((p) => p.connected).length}/${v.participants.length}`;
  $('#dev-bar').hidden = !st.info?.devTools;
  $('#btn-dev-fast').classList.toggle('on', v.timeScale > 1);
  $('#btn-dev-fast').textContent = v.timeScale > 1 ? `⏩ ×${v.timeScale} 끄기` : '⏩ 빨리 ×10';
  $('#joystick').hidden = !canRoam();
  $('#actions').hidden = !canRoam();
  if (!canRoam()) $('#dance-menu').hidden = true;

  const vb = $('#voice-badge');
  const real = realVoice();
  const tag = real ? '' : '(모의)';
  const muted = real && voice.mic && voice.muted;
  // 마이크가 막혔으면 내 차례가 아니어도 미리 알려서 자기소개·데이트 전에 고칠 수 있게 한다
  const micBad = real && voice.micDenied && !['result', 'ended'].includes(v.phase) && (v.phase !== 'contact' || !!v.voice?.publish);
  const linkBad = real && !!voice.error && !!(v.voice?.publish || v.voice?.subscribe.length);
  const rb = $('#btn-voice-retry');
  const away = real && voice.elsewhere && !['result', 'ended'].includes(v.phase);
  rb.hidden = !(micBad || linkBad || away || voice.retrying);
  rb.disabled = voice.retrying;
  rb.textContent = voice.retrying ? '연결 중…' : away ? '🔄 여기서 연결' : '🔄 다시 연결';
  if (away) vb.textContent = '📱 다른 화면에서 음성 연결 중';
  else if (micBad) vb.textContent = voice.micError === 'NotFoundError' ? '🎙 마이크를 찾을 수 없어' : voice.micError === 'NotReadableError' ? '🎙 다른 앱이 마이크를 쓰고 있어' : '🎙 마이크가 막혀 있어';
  else if (linkBad) vb.textContent = `⚠️ ${voice.error}`;
  else if (muted) vb.textContent = '🔇 마이크 꺼짐 · 눌러서 켜기';
  else if (v.voice?.publish && v.phase === 'selfIntro') vb.textContent = `🎙 내 차례 · 송출 중${tag}${real ? ' · 눌러서 끄기' : ''}`;
  else if (v.voice?.publish) vb.textContent = `🎙 음성 연결${tag} · ${v.voice.subscribe.length}명${real ? ' · 눌러서 끄기' : ''}`;
  else if (v.voice?.subscribe.length) vb.textContent = `🔈 ${v.voice.subscribe.map(name).join(', ')} 듣는 중${tag}`;
  else vb.textContent = '';
  vb.classList.toggle('on', !!v.voice?.publish && !muted && !away);
  vb.classList.toggle('tap', real && !!voice.mic);
}

function endsAt() {
  const v = st.view;
  if (!v) return null;
  if (v.phase === 'selfIntro' && v.intro) return v.intro.gapUntil ?? v.intro.speakerEndsAt;
  if (v.phase === 'date3Pick' && v.pick?.currentPicker) return v.pick.turnEndsAt;
  return v.phaseEndsAt;
}

setInterval(() => {
  if (!st.view) return;
  const e = endsAt();
  if (e == null) return ($('#timer').textContent = '--:--');
  // 배속 상태에서는 실제 남은 시간을 표시
  const left = Math.max(0, e - serverNow());
  const s = Math.ceil(left / 1000);
  $('#timer').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  if (st.view.phase === 'minigame') renderMinigameTick();
  announceSelfIntro(e);
  st.scene?.drawMinimap($('#minimap'));
  if (canRoam()) {
    updateLoc();
    updatePoseButton();
  } else $('#seat-prompt').hidden = true; // 돌아다닐 수 없는 단계로 바뀌면 가운데 '앉기'도 숨김
}, 200);

// 자기소개 바로 전 단계: 시작할 때 'N분 후', 1분 남으면 '곧' 안내
const announced = new Set();
function announceSelfIntro(e) {
  const v = st.view;
  const i = v.phases?.indexOf(v.phase) ?? -1;
  if (i < 0 || v.phases[i + 1] !== 'selfIntro' || e == null) return;
  const left = e - serverNow();
  const key = `${v.roomId}:${v.phaseStartedAt}`;
  if (left > 70_000 && !announced.has(key + ':n')) {
    announced.add(key + ':n');
    notice(`📢 약 ${Math.round(left / 60000)}분 후 자기소개가 있을 예정입니다.`);
  } else if (left <= 60_000 && left > 0 && !announced.has(key + ':soon')) {
    announced.add(key + ':n');
    announced.add(key + ':soon');
    notice('📢 곧 자기소개가 있을 예정입니다. 자기소개 마당으로 모여 주세요.');
  }
}
function notice(text) {
  toast(text);
  const log = $('#chat-log');
  const d = document.createElement('div');
  d.className = 'm sys notice';
  d.textContent = text;
  log.appendChild(d);
  log.scrollTop = log.scrollHeight;
}

function updateLoc() {
  const v = st.view;
  if (!v) return;
  const zone = v.zones[v.me.id];
  const me = st.scene?.chars.get(v.me.id)?.group.position;
  const place = canRoam() && me ? st.scene.placeOf(me) : zoneLabel(zone);
  $('#loc').textContent = `📍 ${place} · ${timeLabel(timeOfPhase(v.phase))}`;
}

/** 내가 지금 걸어다닐 수 있는지 (자유 구경, 또는 숙소에서 대기 중) */
function canRoam() {
  return !!st.view?.roaming?.includes(st.view.me.id);
}

// ───────────── 앉기·눕기·점프 ─────────────
let nearSeat = null;
function myPose() {
  return st.scene?.chars.get(st.view?.me.id)?.freePose ?? null;
}
function updatePoseButton() {
  const b = $('#btn-pose');
  if (!st.scene) return;
  if (st.scene.onPoseCleared == null) st.scene.onPoseCleared = () => sendEmote({ kind: 'stand' });
  const pose = myPose();
  nearSeat = pose ? null : st.scene.nearestSeat();
  // 앉을 수 있는 가구 근처면 화면 가운데에 크게 '앉기'(눕기), 앉은 뒤엔 옆 버튼이 '일어나기'
  const sp = $('#seat-prompt');
  if (pose) {
    b.textContent = '일어나기';
    b.hidden = false;
    sp.hidden = true;
  } else if (nearSeat) {
    b.hidden = true;
    sp.textContent = `${nearSeat.kind === 'lie' ? '🛏' : '🪑'} ${nearSeat.label}`;
    sp.hidden = !canRoam();
  } else {
    b.hidden = true;
    sp.hidden = true;
  }
}
function sendEmote(e) {
  sendWs({ t: 'act', action: { type: 'emote', ...e } });
}
function togglePose() {
  if (!canRoam() || !st.scene) return;
  const meId = st.view.me.id;
  if (myPose()) {
    st.scene.applyPose(meId, { kind: 'stand' });
    sendEmote({ kind: 'stand' });
  } else if (nearSeat) {
    const e = { kind: nearSeat.kind, x: nearSeat.x, z: nearSeat.z, face: nearSeat.face, y: nearSeat.y ?? 0 };
    st.scene.applyPose(meId, e);
    sendWs({ t: 'act', action: { type: 'move', x: e.x, z: e.z } });
    sendEmote(e);
  }
  updatePoseButton();
}
function jump() {
  if (!canRoam() || !st.scene) return;
  if (myPose()) {
    st.scene.applyPose(st.view.me.id, { kind: 'stand' });
    sendEmote({ kind: 'stand' });
  }
  st.scene.applyPose(st.view.me.id, { kind: 'jump' });
  sendEmote({ kind: 'jump' });
}
// 춤: 버튼을 누르면 고르는 칸이 열리고, 고르면 나와 같은 장소 사람들에게 보인다 (시험 중이라 지금은 무료)
// 산 춤만 출 수 있다 (흔들흔들은 무료). 사지 않은 춤은 🔒 표시, 누르면 상점 안내
const danceOk = (kind) => !st.view?.me?.dances || st.view.me.dances.includes(kind);
function toggleDanceMenu() {
  if (!canRoam() || !st.scene) return;
  // 춤 목록은 상점 목록(서버 cosmetics.js DANCE_ITEMS)에서 만든다: 산 춤 먼저, 안 산 춤은 🔒
  const items = Object.entries(st.info?.shop?.dance ?? {}).sort((a, b) => Number(danceOk(b[0])) - Number(danceOk(a[0])));
  $('#dance-menu').innerHTML = items.map(([id, d]) => `<button type="button" data-dance="${esc(id)}" class="${danceOk(id) ? '' : 'locked'}">${danceOk(id) ? '' : '🔒 '}${esc(d.icon ?? '💃')} ${esc(d.label)}</button>`).join('');
  $('#dance-menu').hidden = !$('#dance-menu').hidden;
}
function dance(kind) {
  $('#dance-menu').hidden = true;
  if (!canRoam() || !st.scene) return;
  if (!danceOk(kind)) return toast('🔒 대기실 상점에서 살 수 있는 춤이야');
  if (myPose()) {
    st.scene.applyPose(st.view.me.id, { kind: 'stand' });
    sendEmote({ kind: 'stand' });
  }
  st.scene.applyPose(st.view.me.id, { kind });
  sendEmote({ kind });
}
$('#dance-menu').addEventListener('pointerdown', (e) => {
  const b = e.target.closest('[data-dance]');
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  dance(b.dataset.dance);
});
$('#btn-dance').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  toggleDanceMenu();
});
// 조이스틱을 누른 채로도 누를 수 있게 click 대신 pointerdown (모바일 멀티터치)
for (const [sel, fn] of [['#btn-pose', togglePose], ['#seat-prompt', togglePose], ['#btn-jump', jump]]) {
  $(sel).addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    fn();
  });
}
addEventListener('keydown', (e) => {
  // 엔터: 이동 중에도 바로 채팅 입력. 빈 입력에서 엔터/Esc 면 다시 이동으로
  if (e.key === 'Enter' && !e.isComposing && $('#screen-game') && !$('#screen-game').hidden && !e.target.closest?.('input, textarea, button')) {
    e.preventDefault();
    if (chatMin) $('#btn-chat-toggle').click();
    $('#chat-input').focus();
    return;
  }
  if (e.target.id === 'chat-input' && (e.key === 'Escape' || (e.key === 'Enter' && !e.isComposing && !e.target.value.trim()))) {
    e.preventDefault();
    e.target.blur();
    return;
  }
  if (e.target.closest?.('input, textarea')) return;
  if (e.code === 'Space') {
    e.preventDefault();
    jump();
  } else if (e.code === 'KeyE') togglePose();
});

// ───────────── 가로 화면 (폰은 가로로만) ─────────────
/** 홈 화면 앱·전체화면이면 가로로 고정 (일반 브라우저 탭은 안 되므로 세로면 안내 화면이 덮는다) */
function lockLandscape() {
  if (!matchMedia('(pointer: coarse)').matches) return;
  screen.orientation?.lock?.('landscape').catch(() => {});
}
$('#btn-landscape').addEventListener('click', async () => {
  try {
    await document.documentElement.requestFullscreen?.();
    await screen.orientation?.lock?.('landscape');
  } catch {
    /* iPhone 은 지원 안 함 — 직접 돌려야 함 */
  }
});

// ───────────── 조이스틱 (자유 구경) ─────────────
const joy = { active: false, dx: 0, dz: 0, lastSend: 0 };
{
  const el = $('#joystick');
  const knob = $('#knob');
  const setFrom = (e) => {
    const r = el.getBoundingClientRect();
    let x = e.clientX - (r.left + r.width / 2);
    let y = e.clientY - (r.top + r.height / 2);
    const max = r.width / 2 - 14;
    const len = Math.hypot(x, y);
    if (len > max) {
      x = (x / len) * max;
      y = (y / len) * max;
    }
    knob.style.transform = `translate(${x}px, ${y}px)`;
    joy.dx = x / max;
    joy.dz = y / max; // 화면 아래 = +z
  };
  el.addEventListener('pointerdown', (e) => {
    joy.active = true;
    el.setPointerCapture(e.pointerId);
    setFrom(e);
  });
  el.addEventListener('pointermove', (e) => joy.active && setFrom(e));
  const end = () => {
    joy.active = false;
    joy.dx = joy.dz = 0;
    knob.style.transform = '';
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  let last = performance.now();
  // 키보드: WASD / 방향키 (채팅 입력 중에는 무시)
  const keys = new Set();
  const KEYMAP = { KeyW: 'u', ArrowUp: 'u', KeyS: 'd', ArrowDown: 'd', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r' };
  addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, textarea')) return;
    if (KEYMAP[e.code]) {
      keys.add(KEYMAP[e.code]);
      if (canRoam()) e.preventDefault();
    }
  });
  addEventListener('keyup', (e) => KEYMAP[e.code] && keys.delete(KEYMAP[e.code]));
  addEventListener('blur', () => keys.clear());
  $('#chat-input').addEventListener('focus', () => keys.clear()); // 채팅 입력 중에는 멈춤
  const loop = (now) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    let kx = (keys.has('r') ? 1 : 0) - (keys.has('l') ? 1 : 0);
    let kz = (keys.has('d') ? 1 : 0) - (keys.has('u') ? 1 : 0);
    if (kx && kz) {
      kx *= Math.SQRT1_2;
      kz *= Math.SQRT1_2;
    }
    let mx = joy.active ? joy.dx : kx;
    let mz = joy.active ? joy.dz : kz;
    if (mx || mz || !canRoam()) st.walkTo = null; // 조이스틱·키보드가 우선
    else if (st.walkTo && st.scene?.localPos) {
      // 땅을 누른 곳까지 걷는 속도로 이동 (벽은 똑같이 막힘)
      const lp = st.scene.localPos;
      const ddx = st.walkTo.x - lp.x;
      const ddz = st.walkTo.z - lp.z;
      const d = Math.hypot(ddx, ddz);
      const before = { x: lp.x, z: lp.z };
      if (d < 0.15) st.walkTo = null;
      else {
        mx = ddx / d;
        mz = ddz / d;
        st.walkStuck = st.walkStuck ?? 0;
      }
      st.walkBefore = before;
    }
    if (st.scene && canRoam() && (mx || mz)) {
      const p = st.scene.moveLocal(mx, mz, dt);
      // 누른 곳으로 걷다가 벽에 막히면 멈춘다
      if (st.walkTo && p && st.walkBefore) {
        const moved = Math.hypot(p.x - st.walkBefore.x, p.z - st.walkBefore.z);
        st.walkStuck = moved < dt * 1.0 ? st.walkStuck + dt : 0;
        if (st.walkStuck > 0.4) st.walkTo = null;
      }
      if (p && now - joy.lastSend > 120) {
        joy.lastSend = now;
        sendWs({ t: 'act', action: { type: 'move', x: p.x, z: p.z } });
      }
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

function pcard(p, { sel = false, off = false, tag = '' } = {}) {
  return `<div class="pcard${sel ? ' sel' : ''}${off ? ' off' : ''}" data-pid="${p.id}">${tag ? `<span class="tag">${esc(tag)}</span>` : ''}<img src="${esc(p.photoUrl)}" alt="${esc(p.alias)} 프로필 사진" loading="lazy" /><div>${esc(p.alias)}</div></div>`;
}

/** 초 → '2분', '1분 30초' */
const mins = (sec) => (sec % 60 ? (sec >= 60 ? `${Math.floor(sec / 60)}분 ${sec % 60}초` : `${sec}초`) : `${sec / 60}분`);
function renderPanel() {
  const v = st.view;
  const el = $('#panel');
  const stage = $('#intro-stage');
  stage.hidden = true;
  const opp = v.participants.filter((p) => p.gender !== v.me.gender);
  let h = '';

  switch (v.phase) {
    case 'intro':
      h = `<div class="box"><h3>나는 이번 회차 '${esc(v.me.alias)}'</h3>
        <p>잠시 뒤 <b>모두</b> 첫인상으로 이성 한 명을 골라. <b>${G[v.voterGender]}</b>가 고른 결과로 1차, <b>${G[v.secondGender]}</b>가 고른 결과로 2차 데이트를 해. 사진·가명·캐릭터만 보여 (나이·직업·사는 곳은 자기소개 후 공개).</p>
        <p class="muted">데이트 ${v.settings.dateRounds}회 · 3차는 보물찾기로 얻은 데이트권, 4차는 사다리타기 · 음성은 자기소개와 데이트에서만.</p></div>`;
      break;
    case 'firstVote': {
      const vt = v.vote;
      if (vt.myVote !== undefined) {
        h = `<div class="box"><h3>선택 완료</h3><p>${vt.myVote ? `${esc(josa(name(vt.myVote), '을', '를'))} 선택했어.` : '기권했어.'} 집계 중… (${vt.submitted}/${vt.total})</p></div>`;
      } else {
        const round = v.me.gender === v.voterGender ? '1차' : '2차';
        h = `<div class="box"><h3>첫인상으로 한 명을 골라 줘</h3><p class="muted small">내 선택은 <b>${round} 데이트</b>가 돼. 누가 누구를 골랐는지는 공개하지 않아.</p><div class="grid">${opp.map((p) => pcard(p, { sel: st.selected === p.id })).join('')}</div>
          <div class="row"><button class="btn primary" id="btn-submit" ${st.selected ? '' : 'disabled'}>선택 확정</button>${v.settings.allowAbstain ? '<button class="btn" id="btn-abstain">기권</button>' : ''}</div></div>`;
      }
      break;
    }
    case 'date1':
    case 'date2':
    case 'date3':
    case 'date4':
      if (v.myDate) {
        const others = v.myDate.members.filter((x) => x !== v.me.id);
        h = `<div class="box"><h3>${PHASE_NAMES[v.phase]} · ${others.length + 1}명</h3><div class="grid">${others.map((id) => pcard(P(id))).join('')}</div>
          <p class="muted">같은 그룹끼리만 음성이 연결돼.${realVoice() ? '' : ' (현재 모의 구현: 실제 소리는 나지 않아)'}</p></div>`;
      } else {
        h = `<div class="box"><h3>이번엔 숙소에서 쉬어</h3><p>데이트 그룹 ${v.dateSummary?.groups ?? 0}개가 진행 중이야. ${CHANNEL_NAMES[`dorm_${v.me.gender}`]} 사람들과 텍스트로 대화할 수 있어.</p></div>`;
      }
      break;
    case 'freeRoam':
      h = ''; // 장면을 가리지 않도록 안내는 알림으로만
      break;
    case 'selfIntro':
      h = renderIntro(stage);
      break;
    case 'minigame':
      h = `<div class="box" id="mg"></div>`;
      break;
    case 'date3Pick':
      h = renderPick();
      break;
    case 'randomAssign':
      if (v.ladder) {
        h = renderLadder();
        break;
      }
      h = `<div class="box"><h3>랜덤 데이트 배정</h3>${v.upcomingDate ? `<p>다음 데이트 상대:</p><div class="grid">${v.upcomingDate.members.filter((x) => x !== v.me.id).map((id) => pcard(P(id))).join('')}</div>` : '<p>배정 없음</p>'}<p class="muted">가능하면 앞에서 만나지 않은 상대로 배정했어.</p></div>`;
      break;
    case 'finalChoice': {
      const f = v.final;
      if (f.myChoice !== undefined) h = `<div class="box"><h3>최종 선택 완료</h3><p>${f.myChoice ? `${esc(josa(name(f.myChoice), '을', '를'))} 선택했어.` : '선택하지 않았어.'} 서로 선택하면 커플 성사!</p></div>`;
      else h = `<div class="box"><h3>마지막 선택</h3><p>서로 고르면 매치돼.</p><div class="grid">${opp.map((p) => pcard(p, { sel: st.selected === p.id })).join('')}</div>
        <div class="row"><button class="btn primary" id="btn-final" ${st.selected ? '' : 'disabled'}>최종 선택</button><button class="btn" id="btn-final-none">선택 안 함</button></div></div>`;
      break;
    }
    case 'result':
    case 'contact':
    case 'ended': {
      const r = v.result;
      h = `<div class="box"><h3>${r.matchedWith ? `💞 ${esc(josa(name(r.matchedWith), '과', '와'))} 커플 성사!` : '이번엔 매치가 없었어'}</h3>
        <p>내 선택: ${r.myChoice ? esc(name(r.myChoice)) : '없음'} · 이번 회차 커플 ${r.couplesCount}쌍</p>
        ${r.matchedWith ? `<div class="grid">${pcard(P(r.matchedWith))}</div>` : ''}
        ${renderContact()}
        <button class="btn${r.matchedWith ? '' : ' primary'}" id="btn-leave">대기실로 나가기</button></div>`;
      break;
    }
    default:
      h = '';
  }
  // 안내창 닫기 (폰에서 장면을 가릴 때): 같은 단계·같은 제목이면 닫힌 채로, 다음 단계나 새 안내가 오면 다시 열린다
  const key = h ? `${v.phase}|${(h.match(/<h3>([\s\S]*?)<\/h3>/)?.[1] ?? '').replace(/<[^>]+>/g, '')}` : '';
  st.panelKey = key;
  const closed = !!key && st.panelClosed === key;
  el.classList.toggle('closed', closed);
  el.innerHTML = closed ? '<button type="button" class="panel-open" id="btn-panel-open">📋 안내 보기</button>' : h ? `<button type="button" class="panel-x" id="btn-panel-x" aria-label="안내 닫기">✕</button>${h}` : '';
  $('#btn-panel-x')?.addEventListener('click', () => {
    st.panelClosed = st.panelKey;
    renderPanel();
  });
  $('#btn-panel-open')?.addEventListener('click', () => {
    st.panelClosed = null;
    renderPanel();
  });
  if (!closed) bindPanel();
}

function renderIntro(stage) {
  const v = st.view;
  const it = v.intro;
  if (!it) return '';
  if (it.speakerId) {
    const sp = P(it.speakerId);
    const facts = sp.revealed ? `${sp.age}세 · ${esc(sp.job)} · ${esc(sp.region)}` : '소개가 끝나면 정보가 공개돼';
    stage.innerHTML = `<img src="${esc(sp.photoUrl)}" alt="${esc(sp.alias)} 프로필 사진" /><div><div class="who">🎙 ${esc(sp.alias)} <span class="qtag">${it.qna ? '질문 시간' : '소개 중'}</span></div><div class="facts">${facts}</div></div>
      <div class="order">${it.index + 1}/${it.order.length}<br/>다음: ${it.order[it.index + 1] ? esc(name(it.order[it.index + 1])) : '-'}</div>`;
    stage.hidden = false;
  }
  if (it.speakerId === v.me.id) {
    if (it.qna) {
      return `<div class="box"><h3>❓ 질문 시간 · 채팅으로 온 질문에 말로 답해 줘 (모의)</h3>
        <button class="btn primary" id="btn-intro-done">질문 받기 마치기</button></div>`;
    }
    return `<div class="box"><h3>🎙 내 차례 · ${mins(v.settings.introSec ?? 60)} 자기소개 (모의)</h3>
      <p class="muted small">하는 일 · 사는 동네 · 주말 · 이상형. 끝나면 ${mins(v.settings.qnaSec ?? 60)} 질문 시간이 이어져.</p><button class="btn primary" id="btn-intro-done">소개 마치기 → 질문 받기</button></div>`;
  }
  if (!it.speakerId) return `<div class="box"><h3>다음 발표자 준비 중…</h3></div>`;
  if (it.qna) return `<div class="box"><p><b>❓ 질문 시간!</b> ${esc(name(it.speakerId))}에게 궁금한 걸 아래 채팅으로 물어봐.</p></div>`;
  return `<div class="box"><p>${esc(name(it.speakerId))}의 소개를 듣는 중. 소개가 끝나면 ${mins(v.settings.qnaSec ?? 60)} 질문 시간이 있어.</p></div>`;
}

const LOW_SCREEN = matchMedia('(orientation: landscape) and (max-height: 560px)'); // 폰 가로
LOW_SCREEN.addEventListener?.('change', () => st.view?.phase === 'randomAssign' && st.view.ladder && renderPanel());
// ───────────── 3차 데이트 사다리타기 ─────────────
function ladderPath(L, col) {
  const pts = [[col, -1]];
  let c = col;
  for (let r = 0; r < L.rows; r++) {
    pts.push([c, r]);
    if (L.rungs.some(([rr, cc]) => rr === r && cc === c)) c += 1;
    else if (L.rungs.some(([rr, cc]) => rr === r && cc === c - 1)) c -= 1;
    pts.push([c, r]);
  }
  pts.push([c, L.rows]);
  return { end: c, pts };
}
function renderLadder() {
  const v = st.view;
  const L = v.ladder;
  const male = v.me.gender === 'male';
  // 폭은 늘 288, 높이는 폰 가로에서 낮게 → 3:3(세 줄)이 세로로 길어져 잘리지 않게
  const w = 288;
  const H = LOW_SCREEN.matches ? 118 : 200;
  const W = w / L.cols;
  const X = (c) => W * (c + 0.5);
  const Y = (r) => (r < 0 ? 26 : r >= L.rows ? H - 26 : 34 + (r + 0.5) * ((H - 68) / L.rows));
  const sw = Math.min(W - 4, 76); // 칸 폭
  const mySide = male ? L.top : L.bottom;
  const mySlot = Object.keys(mySide).find((k) => mySide[k] === v.me.id);
  let svg = '';
  for (let c = 0; c < L.cols; c++) svg += `<line x1="${X(c)}" y1="26" x2="${X(c)}" y2="${H - 26}" class="lv"/>`;
  let myPath = '';
  let partner = null;
  if (L.revealed && L.rungs) {
    for (const [r, c] of L.rungs) svg += `<line x1="${X(c)}" y1="${Y(r)}" x2="${X(c + 1)}" y2="${Y(r)}" class="lh"/>`;
    // 내 경로 강조 (남자는 위에서, 여자는 내 도착 칸으로 오는 출발점을 찾아서)
    let start = null;
    if (male && mySlot != null) start = Number(mySlot);
    if (!male && mySlot != null) for (let c = 0; c < L.cols; c++) if (ladderPath(L, c).end === Number(mySlot)) start = c;
    if (start != null) {
      const { end, pts } = ladderPath(L, start);
      myPath = `<polyline class="lpath" points="${pts.map(([c, r]) => `${X(c)},${Y(r)}`).join(' ')}"/>`;
      partner = male ? L.bottom[end] : L.top[start];
    }
  }
  const label = (id, c, mine) => (id ? esc(name(id)) : `${c + 1}번`) + (mine ? ' (나)' : '');
  const slots = (side, y, isMine) => {
    let out = '';
    for (let c = 0; c < L.cols; c++) {
      const id = side[c];
      const mine = id === v.me.id;
      const can = isMine && !L.revealed && (!id || mine);
      out += `<g class="lslot${mine ? ' mine' : ''}${id && !mine ? ' taken' : ''}${can ? ' can' : ''}" ${can ? `data-slot="${c}"` : ''}>
        ${can ? `<rect class="hit" x="${X(c) - W / 2}" y="${y < H / 2 ? 0 : H / 2}" width="${W}" height="${H / 2}"/>` : ''}<rect x="${X(c) - sw / 2}" y="${y - 11}" width="${sw}" height="22" rx="11"/><text x="${X(c)}" y="${y + 4}">${label(id, c, mine)}</text></g>`;
    }
    return out;
  };
  svg += myPath + slots(L.top, 12, male) + slots(L.bottom, H - 12, !male);
  const left = Math.max(0, Math.ceil((L.revealAt - serverNow()) / 1000));
  const head = L.revealed
    ? partner ? `🎉 4차 데이트 상대: <b>${esc(name(partner))}</b>` : '결과 공개!'
    : `🪜 ${male ? '위쪽 출발점' : '아래쪽 도착점'}을 골라 줘`;
  return `<div class="box ladder"><h3>${head}</h3>
    <svg viewBox="0 0 ${w} ${H}" class="ladder-svg" role="img" aria-label="사다리타기">${svg}</svg>
    <p class="muted small">${L.revealed ? '가로줄은 공개 순간 처음 보여. 서로 고른 칸이 짝을 정했어.' : `${mySlot != null ? `${Number(mySlot) + 1}번 칸 선택됨 · 바꿀 수 있어` : '아직 안 골랐어 · 안 고르면 남은 칸에 자동 배정'}${left ? ` · 공개까지 약 ${left}초` : ''}`}</p></div>`;
}

function renderPick() {
  const v = st.view;
  const pk = v.pick;
  const GS = { male: '♂', female: '♀' };
  const how = (r) => (r.found ? `${r.sec}초에 발견` : r.drawn ? '추첨' : r.totalMs != null ? `${r.totalMs}ms` : '');
  const rank = pk.ranking.filter((r) => pk.pickers.includes(r.pid)).map((r) => `<li>${esc(name(r.pid))} ${GS[P(r.pid)?.gender] ?? ''} <span class="muted">${how(r)}</span>${pk.skipped?.includes(r.pid) ? ' <span class="muted">· 이미 지목받아 넘어감</span>' : ''}</li>`).join('');
  const picks = Object.entries(pk.picks).map(([a, b]) => `<span class="pill">${esc(name(a))} → ${b ? esc(name(b)) : '없음'}</span>`).join('');
  if (pk.currentPicker === v.me.id) {
    // 내 차례: 스크롤 없이 한 화면에 (순서는 한 줄, 사진 6장은 한 줄로 작게)
    const opp = v.participants.filter((p) => p.gender !== v.me.gender);
    const order = pk.ranking.filter((r) => pk.pickers.includes(r.pid)).map((r) => esc(name(r.pid))).join(' → ');
    return `<div class="box pick-mine"><h3>🎟 내 차례! 데이트할 상대를 골라 줘</h3><p class="muted small">지목 순서: ${order}</p>${picks ? `<div>${picks}</div>` : ''}
      <div class="grid">${opp.map((p) => pcard(p, { sel: st.selected === p.id, off: !pk.options.includes(p.id) })).join('')}</div>
      <button class="btn primary" id="btn-pick" ${st.selected ? '' : 'disabled'}>지목</button></div>`;
  }
  let h = `<div class="box"><h3>🎟 데이트권 ${pk.pickers.length}장 · 지목 순서</h3><ol class="rank">${rank}</ol><div>${picks}</div>`;
  if (pk.currentPicker) {
    h += `<p>${esc(name(pk.currentPicker))}가 상대를 고르는 중…</p>`;
  } else {
    h += '<p>지목 완료. 곧 3차 데이트가 시작돼.</p>';
  }
  return h + '</div>';
}

function renderContact() {
  const v = st.view;
  if (!v.settings.contactExchange || !v.result?.matchedWith) return '';
  const c = v.contact;
  if (!c) return '';
  if (c.status === 'shared') return `<p>상대 연락처: <b>${esc(c.partnerContact)}</b></p>`;
  if (c.status === 'notShared') return '<p class="muted">두 사람 모두 동의하지 않아 연락처는 공개되지 않았어.</p>';
  if (c.responded) return '<p class="muted">상대의 응답을 기다리는 중…</p>';
  if (v.phase !== 'contact') return '';
  return `<p>연락처를 교환할까? 두 사람 모두 동의해야만 서로에게 보여.</p>
    <input id="contact-input" maxlength="60" placeholder="공유할 연락 수단 (예: 오픈채팅 링크)" style="width:100%;padding:10px;border-radius:12px;border:1px solid var(--line);font-size:16px" />
    <div class="row"><button class="btn primary" id="btn-contact-yes">동의하고 공유</button><button class="btn" id="btn-contact-no">공유 안 함</button></div>`;
}

// ── 데이트권 보물찾기 ──
let seenFound = 0;
function syncTreasure(v) {
  const m = v.phase === 'minigame' && v.minigame?.type === 'treasure' ? v.minigame : null;
  // 보물은 찾는 사람(데이트권 성별)에게만, 결과가 나오면 숨김
  st.scene.setTreasure(m && m.playing && !m.ranking ? m.treasure : null);
  if (!m) {
    seenFound = 0;
    return;
  }
  const mine = m.found.filter((x) => x.gender === v.me.gender);
  for (const f of m.found.slice(seenFound)) {
    const left = m.total - mine.length;
    if (f.pid === v.me.id) celebrate('🎟 데이트권 발견!', `${G[v.me.gender]} 중 ${mine.indexOf(f) + 1}번째 · 3차 데이트 상대를 지목할 수 있어`);
    else if (f.gender === v.me.gender) toast(`✨ ${name(f.pid)} 데이트권 발견!${left > 0 ? ` (${G[v.me.gender]} 남은 ${left}장)` : ''}`);
    else toast(`✨ ${name(f.pid)}(${G[f.gender]}) 데이트권 발견!`);
  }
  seenFound = m.found.length;
}
/** 화면 가운데 큰 축하 문구 */
function celebrate(title, sub) {
  let el = $('#celebrate');
  if (!el) {
    el = document.createElement('div');
    el.id = 'celebrate';
    el.className = 'celebrate';
    $('#screen-game').appendChild(el);
  }
  el.innerHTML = `<b>${esc(title)}</b><span>${esc(sub)}</span>`;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 3200);
}

let mgState = '';
function renderMinigameTick() {
  const v = st.view;
  const box = $('#mg');
  if (!box) return;
  const m = v.minigame;
  if (!m) return;
  let key;
  let h;
  if (m.type === 'treasure') {
    const left = m.total - m.found.filter((x) => x.gender === v.me.gender).length;
    const GS = { male: '♂', female: '♀' };
    const chips = m.found.map((f) => `<span class="pill">${esc(name(f.pid))} ${GS[f.gender]}${f.pid === v.me.id ? ' (나)' : ''}</span>`).join('');
    if (m.ranking) {
      key = 'trank';
      h = `<h3>🎟 보물찾기 결과</h3><ol class="rank">${m.ranking.map((r) => `<li>${esc(name(r.pid))} ${GS[r.gender] ?? ''} <span class="muted">${r.found ? `${r.sec}초에 발견` : '추첨'}</span></li>`).join('')}</ol><p class="muted small">이 순서대로 3차 데이트 상대를 지목해.</p>`;
    } else if (!m.playing) {
      key = `twatch-${m.found.length}`;
      h = `<h3>데이트권 보물찾기 중</h3><p>숙소 채팅으로 대화하면서 기다려 줘. ${chips}</p>`;
    } else if (m.myFound) {
      key = `tmine-${m.found.length}`;
      h = `<h3>🎟 데이트권 획득!</h3><p class="small">다른 사람들이 찾는 중이야. 남은 데이트권 ${left}장 ${chips}</p>`;
    } else {
      key = `thunt-${m.found.length}-${!!m.treasure}`;
      h = `<h3>🔍 데이트권 보물찾기 <span class="muted small">${G[v.me.gender]} 남은 ${left}/${m.total}장</span></h3>
        <p class="small">마을 어딘가 <b>희미하게 반짝이는 곳</b>을 찾아 그 위에 정확히 서 봐! ${m.treasure ? '' : '<span class="muted">(다음 보물이 곧 나타나…)</span>'}</p>${chips ? `<p class="small">${chips}</p>` : ''}`;
    }
    box.classList.add('mg-compact');
    if (key === mgState && box.innerHTML) return;
    mgState = key;
    box.innerHTML = h;
    return;
  }
  box.classList.remove('mg-compact');
  if (m.ranking) {
    key = 'rank';
    h = `<h3>미니게임 결과</h3><ol class="rank">${m.ranking.map((r) => `<li>${esc(name(r.pid))} <span class="muted">${r.totalMs}ms</span></li>`).join('')}</ol>`;
  } else if (!m.playing) {
    key = 'watch';
    h = `<h3>데이트권을 걸고 게임 중</h3><p>숙소 채팅으로 대화하면서 기다려 줘.</p>`;
  } else {
    const tapped = m.myTap;
    const go = m.goAt != null;
    key = `r${m.round}-${go}-${!!tapped}`;
    const zone = tapped
      ? `<div class="tapzone done">${tapped.falseStart ? '너무 빨랐어! (벌점)' : `${tapped.ms}ms`}<br/>다음 라운드 대기</div>`
      : go
        ? '<div class="tapzone go" id="tapzone">지금 눌러!</div>'
        : '<div class="tapzone wait" id="tapzone">초록색이 되면 눌러…</div>';
    h = `<h3>반응 속도 게임 · ${m.round + 1}/${m.rounds} 라운드</h3><p class="muted">합산 기록이 빠른 순서로 데이트권/지목 순서가 정해져.</p>${zone}
      <p class="small">${m.myTaps.map((t, i) => `R${i + 1}: ${t ? `${t.ms}ms` : '-'}`).join(' · ')}</p>`;
  }
  if (key === mgState && box.innerHTML) return;
  mgState = key;
  box.innerHTML = h;
  const tz = $('#tapzone');
  if (tz) tz.addEventListener('pointerdown', () => {
    const goAt = st.view.minigame.goAt;
    const reaction = goAt != null ? serverNow() - goAt : -1;
    act({ type: 'tap', reactionMs: Math.round(reaction) });
  }, { once: true });
}

function bindPanel() {
  const v = st.view;
  mgState = '';
  if (v.phase === 'minigame') renderMinigameTick();
  for (const c of document.querySelectorAll('#panel .pcard')) {
    c.addEventListener('click', () => {
      const selectable = ['firstVote', 'finalChoice', 'date3Pick'].includes(v.phase) && c.closest('.grid').querySelectorAll('.pcard').length > 1;
      if (selectable) {
        st.selected = c.dataset.pid;
        renderPanel();
      } else openProfile(c.dataset.pid);
    });
  }
  for (const g of document.querySelectorAll('#panel .lslot.can')) g.addEventListener('click', () => act({ type: 'ladder', slot: Number(g.dataset.slot) }));
  $('#btn-submit')?.addEventListener('click', () => act({ type: 'vote', target: st.selected }));
  $('#btn-abstain')?.addEventListener('click', () => act({ type: 'vote', target: null }));
  $('#btn-intro-done')?.addEventListener('click', () => act({ type: 'introDone' }));
  $('#btn-pick')?.addEventListener('click', () => act({ type: 'pick', target: st.selected }));
  $('#btn-final')?.addEventListener('click', () => act({ type: 'final', target: st.selected }));
  $('#btn-final-none')?.addEventListener('click', () => act({ type: 'final', target: null }));
  $('#btn-contact-yes')?.addEventListener('click', () => act({ type: 'contact', consent: true, contact: $('#contact-input').value }));
  $('#btn-contact-no')?.addEventListener('click', () => act({ type: 'contact', consent: false }));
  $('#btn-leave')?.addEventListener('click', leaveToLobby);
}

function leaveToLobby() {
  clearInterval(endPop.timer);
  endPop.timer = 0;
  endPop.at = 0;
  $('#end-popup').hidden = true;
  sendWs({ t: 'leaveResult' });
  refreshSocialSoon();
  st.leaving = true; // 서버가 대기 상태를 보내 주면 화면을 새로 연다 (onMessage 'queue' → freshLobby)
  st.view = null;
  st.lastPhase = null;
}
/**
 * 게임이 끝나면 화면을 새로 열어 깨끗한 대기실로 돌아온다 (게임에 쓴 메모리도 함께 비워진다).
 * 로그인이 저장되지 않는 환경에서는 새로 열면 로그아웃되므로 하지 않는다 (false)
 */
function freshLobby() {
  try {
    if (!st.token || localStorage.getItem('nsns_token') !== st.token) return false;
    if (st.pendingDm) sessionStorage.setItem('nsns_open_dm', st.pendingDm);
  } catch {
    return false;
  }
  st.view = null;
  freshReload();
  return true;
}

// 게임이 끝나면(ended) 안내 팝업을 띄우고 몇 초 뒤 대기실로 강제로 돌려보낸다
const endPop = { at: 0, timer: 0 };
function renderEndPopup(v) {
  const el = $('#end-popup');
  if (v.phase !== 'ended') {
    el.hidden = true;
    clearInterval(endPop.timer);
    endPop.timer = 0;
    endPop.at = 0;
    return;
  }
  const r = v.result ?? {};
  const shared = v.contact?.partnerContact;
  if (!endPop.at) endPop.at = Date.now() + (shared ? 30 : 12) * 1000;
  $('#end-title').textContent = r.matchedWith ? `💞 ${josa(name(r.matchedWith), '과', '와')} 커플 성사!` : '🎬 이번 회차가 끝났어요';
  $('#end-sub').textContent = shared ? `상대 연락처: ${shared}` : r.couplesCount ? `이번 회차 커플 ${r.couplesCount}쌍 · 함께해 줘서 고마워요` : '이번엔 커플이 없었어요 · 함께해 줘서 고마워요';
  el.hidden = false;
  endPop.partner = r.partnerUserId ?? null;
  $('#btn-end-dm').hidden = !endPop.partner;
  if (endPop.partner) $('#btn-end-dm').textContent = `💌 ${name(r.matchedWith)}에게 메시지 보내기`;
  const tick = () => {
    const left = Math.max(0, Math.ceil((endPop.at - Date.now()) / 1000));
    $('#end-sec').textContent = left;
    if (left <= 0) leaveToLobby();
  };
  tick();
  if (!endPop.timer) endPop.timer = setInterval(tick, 250);
}
$('#btn-end-now').addEventListener('click', leaveToLobby);
// 대기실로 나가면서 '나의 인연' 대화창을 바로 연다
$('#btn-end-dm').addEventListener('click', () => {
  st.pendingDm = endPop.partner; // 대기 화면이 다 그려진 뒤 연다 (showLobby)
  leaveToLobby();
});

function openProfile(pid) {
  const p = P(pid);
  if (!p) return;
  const card = $('#profile-card');
  card.dataset.pid = pid;
  const facts = p.revealed
    ? `<dl><dt>나이</dt><dd>${p.age}세</dd><dt>직업</dt><dd>${esc(p.job)}</dd><dt>사는 곳</dt><dd>${esc(p.region)}</dd></dl>`
    : '<p class="muted small">나이·직업·사는 곳은 자기소개 후 공개돼.</p>';
  card.innerHTML = `<div class="top"><img src="${esc(p.photoUrl)}" alt="${esc(p.alias)} 프로필 사진" /><div><div class="strong">${esc(p.alias)}${p.id === st.view.me.id ? ' (나)' : ''}</div><div class="muted small">${G[p.gender]}${p.connected ? '' : ' · 연결 끊김'}</div></div>
    <button class="btn small" style="margin-left:auto" id="btn-close-card">닫기</button></div>${facts}${p.id === st.view.me.id ? '' : '<button type="button" class="report-link" id="btn-report-card">🚨 신고하기</button>'}`;
  card.hidden = false;
  $('#btn-close-card').onclick = () => (card.hidden = true);
  $('#btn-report-card')?.addEventListener('click', () => openReport({ pid, context: 'game', name: p.alias }));
}

function tapFloor(x, z) {
  if (canRoam()) {
    st.walkTo = { x, z };
    st.walkStuck = 0;
  }
  $('#profile-card').hidden = true;
}

// ───────────── 채팅 (텍스트) ─────────────
function chName(ch) {
  if (ch.startsWith('date:')) return '데이트';
  if (ch.startsWith('couple:')) {
    const other = ch.slice(7).split('-').find((x) => x !== st.view?.me.id);
    return `💞 ${other ? name(other) : '인연'}`;
  }
  return CHANNEL_NAMES[ch] ?? ch;
}
function addChat(msg, quiet = false) {
  if (!st.chat.has(msg.channel)) st.chat.set(msg.channel, []);
  const list = st.chat.get(msg.channel);
  if (list.some((x) => x.id === msg.id)) return;
  list.push(msg);
  if (list.length > 100) list.shift();
  if (msg.channel === st.channel) renderChatLog();
  if (chatMin && !quiet) {
    chatUnread++;
    renderChatToggle();
  }
  // 실시간으로 받은 메시지는 보낸 사람 머리 위 말풍선으로도 보여준다 (받을 권한이 있는 채널만 도착함)
  if (!quiet) st.scene?.showBubble(msg.from, msg.text, chatColorOf(msg.from));
}
/** 보낸 사람의 채팅 글씨 색 (꾸미기). 기본이면 null */
function chatColorOf(pid) {
  const id = st.view?.participants.find((p) => p.id === pid)?.style?.chat;
  return st.info?.styles?.chat?.[id]?.color ?? null;
}
// 채팅창 접기/펴기 (기기마다 기억)
let chatMin = false;
let chatUnread = 0;
try { chatMin = localStorage.getItem('nsns-chat-min') === '1'; } catch {}
function renderChatToggle() {
  $('#chat').classList.toggle('min', chatMin);
  $('#btn-chat-toggle').innerHTML = chatMin
    ? `💬 채팅 펴기${chatUnread ? `<span class="unread">${chatUnread > 99 ? '99+' : chatUnread}</span>` : ''}`
    : '접기 ▾';
  $('#btn-chat-toggle').setAttribute('aria-label', chatMin ? '채팅 펴기' : '채팅 접기');
}
$('#btn-chat-toggle').addEventListener('click', () => {
  chatMin = !chatMin;
  if (!chatMin) chatUnread = 0;
  try { localStorage.setItem('nsns-chat-min', chatMin ? '1' : '0'); } catch {}
  renderChatToggle();
  if (!chatMin) renderChatLog();
});
renderChatToggle();

function renderChatTabs() {
  const chs = st.view.channels;
  // 단계가 바뀌면 그 단계의 대표 대화방으로 (데이트 → 데이트방, 자기소개·자유 구경 → 공용 거실). 숙소 탭에 남아 거실 대화를 놓치지 않게
  if (st.chPhase !== st.view.phase) {
    st.chPhase = st.view.phase;
    st.channel = chs[0] ?? null;
  }
  if (!chs.includes(st.channel)) st.channel = chs[0] ?? null;
  // 서로 매칭되면 둘만의 대화방이 열린다: 처음 한 번은 그 탭으로 옮기고 알려 준다
  const couple = chs.find((c) => c.startsWith('couple:'));
  if (couple && st.seenCouple !== couple) {
    st.seenCouple = couple;
    st.channel = couple;
    if (chatMin) {
      chatMin = false;
      renderChatToggle();
    }
    toast(`${chName(couple)} 와(과) 둘만의 대화방이 열렸어. 게임이 끝나도 '나의 인연'에서 계속 대화할 수 있어.`);
  }
  $('#chat-tabs').innerHTML = chs.map((c) => `<button data-ch="${esc(c)}" class="${c === st.channel ? 'on' : ''}">${esc(chName(c))}</button>`).join('');
  for (const b of document.querySelectorAll('#chat-tabs button')) b.onclick = () => {
    st.channel = b.dataset.ch;
    renderChatTabs();
  };
  $('#chat-input').disabled = !st.channel;
  renderChatLog();
}
function renderChatLog() {
  const log = $('#chat-log');
  const list = st.chat.get(st.channel) ?? [];
  log.innerHTML = list.length
    ? list.map((m) => { const col = chatColorOf(m.from); return `<div class="m"><b>${esc(name(m.from))}</b><span${col ? ` style="color:${col}"` : ''}>${esc(m.text)}</span></div>`; }).join('')
    : st.channel?.startsWith('couple:')
      ? '<div class="m notice">💞 서로를 고른 두 사람만 보는 대화방이야. 게임이 끝나도 「나의 인연」 메시지로 이어져.</div>'
      : '<div class="m sys">음성은 자기소개·데이트에서만. 여기는 텍스트 대화야.</div>';
  log.scrollTop = log.scrollHeight;
}
$('#chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const i = $('#chat-input');
  if (!i.value.trim() || !st.channel) return;
  act({ type: 'chat', channel: st.channel, text: i.value });
  i.value = '';
  // PC: 보내면 다시 이동 (폰은 키보드를 유지)
  if (!matchMedia('(pointer: coarse)').matches) i.blur();
});

let toastTimer;
function toast(t) {
  const el = $('#toast');
  el.textContent = t;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3500);
}

// ───────────── PWA ─────────────
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  // 게임 중이 아니면(가입·대기 화면) 새 버전을 바로 적용한다. 게임 중이면 끝난 뒤 적용.
  const applyIfIdle = (reg) => {
    if (!reg.waiting) return;
    if ((st.view && st.view.phase !== 'ended') || !$('#screen-signup').hidden) {
      // 게임 중이거나 가입 입력 중이면 새로고침하지 않고 나중에 적용
      if (st.view) $('#update-bar').hidden = false;
      st.pendingUpdate = reg;
      return;
    }
    reg.waiting.postMessage('skipWaiting');
  };
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading || (st.view && st.view.phase !== 'ended') || !$('#screen-signup').hidden) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.register('/sw.js').then((reg) => {
    applyIfIdle(reg);
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      nw?.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) applyIfIdle(reg);
      });
    });
    st.swReg = reg;
  }).catch(() => {});
}

function setupInstall() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone) return;
  const box = $('#install-box');
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) {
    box.hidden = false;
    $('#install-text').textContent = 'Safari 아래쪽 공유 버튼(□↑) → "홈 화면에 추가"를 누르면 아이콘이 생겨. ("웹 앱으로 열기" 옵션이 보이면 켜 줘)';
  } else {
    box.hidden = false;
    $('#install-text').textContent = '브라우저 메뉴(⋮) → "홈 화면에 추가" 또는 "앱 설치"를 누르면 아이콘이 생겨. 설치 안 해도 웹에서 그대로 할 수 있어.';
  }
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    st.installEvt = e;
    $('#btn-install').hidden = false;
  });
  $('#btn-install').addEventListener('click', async () => {
    if (!st.installEvt) return;
    st.installEvt.prompt();
    await st.installEvt.userChoice;
    st.installEvt = null;
    $('#btn-install').hidden = true;
  });
  addEventListener('appinstalled', () => (box.hidden = true));
}

boot();
