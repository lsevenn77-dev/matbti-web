// 나솔너솔 시제품 서버: HTTP(정적 파일·가입 API·사진) + WebSocket(대기열·게임 상태)
//
// 환경변수
//   PORT=8080
//   TIME_SCALE=1        개발 시 10 등으로 올리면 모든 단계가 그만큼 빨라진다
//   DEV_TOOLS=1         개발 도구 허용: 빨리 돌리기·다음 단계 (운영에서는 끄기)
//   BOT_FILL=1          (DEV_TOOLS 일 때만) 봇 채우기 허용. 자동 테스트·영상 녹화·잠깐 시험용, 켜면 대기 공원에 버튼이 보인다
//   PRESET=threeDates|twoDates
//   VOTER=random|male|female
//   BOT_INTRO_SEC=8     봇 자기소개 길이(실제 초)
//   SCENARIO=대본.json   (DEV_TOOLS 일 때만) 상황극 대본대로 진행. 형식은 server/scenario.js
//   REALTIME_SFU_APP_ID / REALTIME_SFU_APP_SECRET   실제 음성(Cloudflare Realtime SFU). 없으면 모의 음성
//   REALTIME_SFU_KEY_FILE  위 두 값을 담은 파일(APP_ID= / APP_SECRET=). 개발 모드는 기본 ~/.nasol/realtime_sfu.txt
//   DATA_DIR=./data

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { makeConfig, PRESETS, estimateMinutes, GAME_MODES, modeOf, modeConfig } from './config.js';
import { RoomWorker } from './room-worker-client.js';
import { makeGate } from './capacity.js';
import { Room } from './room.js';
import { MockVoiceAdapter } from './voice.js';
import { RealtimeVoice, loadSfuConfig } from './realtime-voice.js';
import os from 'node:os';
import { ensureReviewAccounts, reviewLogin } from './review-login.js';
import { FileStore, decodeDataUrl, validateProfile, validateBirthDate, refreshAge, ADULT_CONSENT_TEXT } from './store.js';
import { BotDriver, botProfile, botPhotoSvg } from './bots.js';
import { ScenarioDriver, SCRIPTED_PHASES } from './scenario.js';
import { toWebp, shrinkPhoto } from './photo.js';
import { compatible, formGroup, needFor } from './matcher.js';
import { Park } from './park.js';
import { PRODUCTS, entryStatus, canEnter, consumeEntry, refundEntry, grantProduct, earnAdEntry, AD_PER_DAY } from './wallet.js';
import { NAME_STYLES, CHAT_STYLES, HAIR_COLORS, OUTFIT_COLORS, PANTS_COLORS, DEFAULT_STYLE, STYLE_KINDS, checkStyle, shopItem, owns, grantItem, markUsed, danceList, shopStatus, styleForRoom, catalog } from './cosmetics.js';
import { socialConfig, verifyGoogle, verifyApple, verifyKakaoCode, kakaoAuthorizeUrl, SocialAuthError } from './social.js';
import { payConfig, newOrderId, tossConfirm } from './payments.js';
import { BANK_ACCOUNT, PENDING_MS, newDepositor, pendingOf, matchDeposit } from './bank.js';
import { bankMailConfig, startBankMail } from './bank-mail.js';
import { notifyMailConfig, makeNotifier, bankMail, NOTIFY_TAG } from './bank-notify.js';
import { Relations, RelationError } from './relations.js';
import { Reports, ReportError, REPORT_REASONS } from './reports.js';
import { createKcpAdultVerification, loadKcpProvider } from './kcp-cert.js';
import { Metrics, clientIp } from './metrics.js';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// --dev: 윈도우/맥/리눅스 공통으로 개발 모드 기본값 (개발 도구 켜기)
if (process.argv.includes('--dev')) {
  process.env.TIME_SCALE ??= '1'; // 정상 속도. 빨리 돌리기는 게임 화면 위 개발 버튼으로
  process.env.DEV_TOOLS ??= '1';
}

export function createServer(opts = {}) {
  const env = { ...process.env, ...opts.env };
  const timeScale = Number(env.TIME_SCALE || 1);
  const devTools = env.DEV_TOOLS === '1';
  const botFill = devTools && env.BOT_FILL === '1';
  // 친구·게임 밖 메시지·동반 입장. SOCIAL_FEATURES=0 이면 꺼진다 (결제 심사 때 껐다가 2026-12-21 다시 켬)
  const socialOn = env.SOCIAL_FEATURES !== '0';
  const config = makeConfig(PRESETS[env.PRESET] ?? {}, env.VOTER ? { firstVote: { voterGender: env.VOTER } } : {}, opts.config ?? {});
  const store = new FileStore(opts.dataDir === null ? null : path.resolve(env.DATA_DIR || path.join(ROOT, 'data')));
  // 결제 심사용 아이디·비밀번호 계정 (review-login.js)
  if (store.dir || opts.reviewAccounts) ensureReviewAccounts(store, { root: ROOT, refreshAge });
  const voice = new MockVoiceAdapter({ log: env.VOICE_LOG === '1' });
  // 실제 음성 (키가 있을 때만). 권한 계산은 그대로 room.voicePerms(), 실제 송수신은 Cloudflare Realtime SFU
  const sfu = loadSfuConfig({ ...env, REALTIME_SFU_KEY_FILE: env.REALTIME_SFU_KEY_FILE ?? (devTools ? path.join(os.homedir(), '.nasol', 'realtime_sfu.txt') : undefined) });
  // 지금 배포된 화면 버전 (index.html 이 부르는 app.js?v=…). 예전 화면이 켜진 채로 게임에 들어오면 음성이 안 맞아 끊긴다
  const clientBuild = /app\.js\?v=([\w.-]+)/.exec(fs.readFileSync(path.join(ROOT, 'client', 'public', 'index.html'), 'utf8'))?.[1] ?? null;
  const rtVoice = sfu && opts.voice !== 'mock' ? new RealtimeVoice({ ...sfu, send: (uid, msg, vid) => send(uid, msg, vid), current: (uid) => [...(sockets.get(uid) ?? [])].at(-1)?.vid, fetcher: opts.sfuFetch ?? fetch }) : null;
  /** 지금 이 사용자의 음성 권한 { roomId, pid, publish, subscribe } */
  function voicePermFor(userId) {
    const rid = userRoom.get(userId);
    const entry = rid && rooms.get(rid);
    if (!entry) return null;
    if (entry.worker) {
      const v = entry.views.get(userId);
      return v?.voice ? { roomId: rid, pid: v.me.id, ...v.voice } : null;
    }
    const pid = entry.room.pidOfUser(userId);
    const perm = pid && entry.room.voicePerms()[pid];
    return perm ? { roomId: rid, pid, ...perm } : null;
  }
  // 친구는 같은 성별끼리만 (이성은 최종 매칭돼야 대화). 성별을 바꾸면 그때부터 다시 판단한다
  const relations = new Relations(store.dir, { canFriend: (a, b) => { const x = store.get(a); const y = store.get(b); return !!x && !!y && x.profile.gender === y.profile.gender; } });
  const reports = new Reports(store.dir);
  reports.purgeOld(); // 처리 완료 후 1년 지난 신고 기록 정리
  const metrics = new Metrics(store.dir); // 수익구조 판단용 지표 (하루 판수·입장권 벽·방 채우는 시간)

  const social = socialConfig(env);
  const pay = payConfig(env, { docsDefault: false }); // 카드 결제 심사 거절: 토스 카드 결제는 TOSS_CLIENT_KEY 가 있을 때만
  // 휴대폰 본인확인(KCP)은 카드 결제 심사가 거절되어 꺼 둔다. KCP_ENABLE=1 이면 서버 설정(KCP_SIGNUP_REQUIRED 등)대로 다시 켜진다
  const kcpOn = env.KCP_ENABLE === '1';
  // 모의 결제(돈 없이 지급): 테스트 또는 PAY_MOCK=1 일 때만. 운영 서버는 DEV_TOOLS=1 이어도 막는다
  const payMock = devTools && (opts.dataDir === null || env.PAY_MOCK === '1');
  const kcpEnv = { ...env, ...(kcpOn ? {} : { KCP_SIGNUP_REQUIRED: '0', KCP_CHAT_REQUIRED: '0' }), KCP_SIGNUP_FIXTURE: opts.dataDir === null && opts.kcpProvider ? '1' : '0' };
  const kcpAdult = createKcpAdultVerification({ env: kcpEnv, store, minAge: config.minAge,
    provider: (opts.dataDir === null ? opts.kcpProvider : null) ?? loadKcpProvider(env) });
  // 성인 인증 관문: 휴대폰 본인확인(KCP)을 끝낸 회원만 게임 입장·결제를 할 수 있다 (가입 때 인증한 회원은 이미 통과)
  const adultGate = kcpAdult.signupReady;
  // 결제 심사용 계정(review-login.js)은 카드사 심사원이 바로 쓸 수 있게 성인 인증을 마친 것으로 본다 (토스 요청)
  const adultOk = (u) => !adultGate || !!u?.isBot || !!u?.reviewAccount || kcpAdult.verified(u);
  const ADULT_MSG = '성인 인증(휴대폰 본인확인)을 마친 회원만 이용할 수 있어.';
  const signupTickets = new Map(); // ticket → { identity, until }  (간편 로그인 후 아직 프로필이 없는 사람)
  const kakaoStates = new Map(); // state → { linkUserId, until }
  const findHits = new Map(); // userId → [시각] 아이디 찾기 횟수 제한
  const adViews = new Map(); // adId → { userId, at, until } 모의 광고 시청
  const AD_SEC = Number(env.AD_SEC ?? 15);
  const authResults = new Map(); // id → { body, until }  (카카오 리다이렉트 결과 전달용)
  const shortId = () => randomBytes(18).toString('base64url');
  const sweep = (m) => { const t = Date.now(); for (const [k, v] of m) if (v.until < t) m.delete(k); };

  /** userId → Set<ws> */
  const sockets = new Map();
  /** 대기열 (선착순) */
  const queue = [];
  /** roomId → { room, bots } */
  const rooms = new Map();
  /** userId → roomId */
  const userRoom = new Map();
  let roomSeq = 0;
  let botSeq = 0;
  const size = config.slots.male + config.slots.female;
  // 모드별 방 설정 (6:6 오리지널 / 3:3 미니). 서버 수용 인원 계산(size)은 큰 방 기준으로 보수적으로 센다
  const modeCfg = Object.fromEntries(Object.keys(GAME_MODES).map((m) => [m, m === 'full' ? { ...config, mode: 'full' } : modeConfig(config, m)]));
  const managed = env.CAPACITY_MANAGED === '1';
  const ids = managed ? (env.GAME_SERVERS || '1,2').split(',').map(x=>x.trim()) : ['1'];
  if (new Set(ids).size !== ids.length || ids.some(id=>!/^\d{1,4}$/.test(id))) throw new Error('Invalid GAME_SERVERS');
  // Room state is transient. The debit and its recovery marker share one atomic users.json write.
  if (managed && store.dir) {
    let reconciled = false;
    for (const user of store.users.values()) {
      const pending = user.pendingGameEntry;
      if (!pending) continue;
      if (!/^r[a-z0-9]+$/.test(pending.roomId) || !['free','sub','ticket','ad'].includes(pending.kind)) {
        throw new Error('Invalid outstanding room entry');
      }
      if (!store.hasGameRecord(pending.roomId)) refundEntry(user, pending.kind);
      delete user.pendingGameEntry;
      reconciled = true;
    }
    if (reconciled) store.persist();
  }
  const first = ids[0];
  const workers = new Map();
  const restartDelays = new Map();
  const restartTimers = new Map();
  let shuttingDown=false;
  const gates = new Map(ids.map(id=>[id,makeGate(id,env,size,managed,store.dir)]));
  function workerEvent(serverId,m) {
    const entry=rooms.get(m.id);
    if(!entry || entry.serverId!==serverId || !entry.worker) return;
    const { room }=entry;
    if(m.kind==='opened') { entry.opened=true; return; }
    if(m.kind==='deliver' && userRoom.get(m.userId)===m.id) {
      if(m.body.t==='state') {
        entry.views.set(m.userId,m.body.view);
        if(rtVoice && m.body.view?.voice) rtVoice.sync(m.userId,{roomId:m.id,pid:m.body.view.me.id,...m.body.view.voice});
      }
      send(m.userId,m.body);
    }
    if(m.kind==='fanout') {
      for(const uid of m.users) if(userRoom.get(uid)===m.id) send(uid,m.body);
    }
    if(m.kind==='evidence') {
      room.chat.push(m.message);
      if(room.chat.length>1000) room.chat.shift();
    }
    if(m.kind==='leavers') {
      const members=new Set(entry.chosen.map((c)=>c.userId));
      for(const uid of m.users) if(members.has(uid)) recordLeave(uid,m.id);
    }
    if(m.kind==='finished') {
      entry.mockVoiceOps=m.mockVoiceOps;entry.remainingTracks=m.remainingTracks;
      room.events=m.events;room.matches=m.matches;room.phase='ended';
    }
  }
  function settleEntry(userId, roomId, refund) {
    const user = store.get(userId);
    if (user?.pendingGameEntry?.roomId !== roomId) return;
    if (refund) refundEntry(user, user.pendingGameEntry.kind);
    delete user.pendingGameEntry;
  }

  function workerFailed(serverId) {
    let changed = false;
    for(const [id,entry] of rooms) {
      if(entry.serverId!==serverId || !entry.worker || entry.room.phase==='ended') continue;
      for(const c of entry.chosen) {
        settleEntry(c.userId,id,true);
        changed = true;
        if(userRoom.get(c.userId)===id) userRoom.delete(c.userId);
        send(c.userId,{t:'roomUnavailable',error:'게임 서버 연결이 종료됐어. 대기화면에서 다시 입장해 줘.'});
      }
      rooms.delete(id);
    }
    if (changed) store.persist();
    if (!shuttingDown) broadcastQueue();
  }
  function connectWorker(id,target) {
    workers.set(id,new RoomWorker(target,m=>{
      if(m.kind==='opened') restartDelays.delete(id);
      workerEvent(id,m);
    },()=>{
      workerFailed(id);
      if(shuttingDown) return;
      gates.get(id).invalidate('게임 서버 연결 종료');
      const delay=Math.min((restartDelays.get(id) || 2500)*2,60000);
      restartDelays.set(id,delay);
      restartTimers.set(id,setTimeout(()=>connectWorker(id,target),delay));
    }));
  }
  if (managed) for(const id of ids) {
    const target=opts.dataDir===null ? 'local' : env['GAME_WORKER_'+id];
    if(target) connectWorker(id,target);
  }
  function capacity(id=first, extra=1, forming=false) {
    const active = [...rooms.values()].filter(entry => entry.serverId===id && entry.room.phase!=='ended').length;
    const queued = queue.filter(q => (q.serverId ?? first)===id).length;
    const snapshot=gates.get(id).snapshot(active,queued,extra,forming);
    if (managed && !workers.get(id)?.ready && snapshot.status!=='점검') {
      return {...snapshot,status:'FULL',reason:'게임 서버 연결 확인 중'};
    }
    return snapshot;
  }
  // ── 대기열 ──────────────────────────────────────────
  /** 대기열 + 최신 프로필 (나이 조건 매칭용) */
  function queueEntries() {
    return queue.map((q) => {
      const profile = store.get(q.userId)?.profile ?? { age: 0, gender: q.gender };
      return { ...q, profile: q.anyAge ? { ...profile, ageUp: undefined, ageDown: undefined } : profile };
    });
  }

  function queueStatus(userId) {
    const mine = queue.find(q=>q.userId===userId);
    const selected = mine?.serverId ?? first;
    const mode = modeOf(mine?.mode);
    const all = queueEntries().filter(q=>(q.serverId ?? first)===selected);
    // 모드별 대기 인원 (대기실에서 고른 모드의 숫자를 보여 준다)
    const modes = {};
    for (const m of Object.keys(GAME_MODES)) {
      const c = { male: 0, female: 0 };
      for (const q of all) if (modeOf(q.mode) === m) c[q.gender]++;
      modes[m] = { ...c, need: modeCfg[m].slots, label: GAME_MODES[m].label };
    }
    const entries = all.filter((q) => modeOf(q.mode) === mode);
    const g = { male: modes[mode].male, female: modes[mode].female };
    const me = entries.find((q) => q.userId === userId);
    const st = { serverId: selected, serverStatus: capacity(selected).status, inQueue: !!me, mode, modes, male: g.male, female: g.female, need: modeCfg[mode].slots, total: { ...g } };
    if (me) {
      // 내 나이 조건과 서로 맞는 사람만 센 인원과 남은 인원
      const n = needFor(entries, modeCfg[mode].slots, me);
      st.male = n.matched.male;
      st.female = n.matched.female;
      st.more = { male: n.male, female: n.female };
      // 공원에서 '같은 방 가능' 표시를 달 사람들 (같은 모드 + 서로 나이 조건이 맞음). 나이는 보내지 않는다
      st.roommates = entries.filter((q) => q !== me && !store.get(q.userId)?.isBot && compatible(me.profile, q.profile)).map((q) => q.userId);
    }
    return st;
  }

  function joinQueue(user, serverId=first, mode='full') {
    mode = modeOf(mode);
    if (!gates.has(serverId)) return send(user.id,{t:"queueError",error:"서버를 다시 선택해 줘"});
    if (userRoom.has(user.id) || queue.some((q) => q.userId === user.id)) return;
    const party = partyOf(user.id);
    if (needsBirthDate(user)) return send(user.id, { t: 'queueError', error: BIRTH_MSG, needBirthDate: true });
    if (!adultOk(user)) return send(user.id, { t: 'queueError', error: ADULT_MSG, needAdult: true });
    refreshAge(user);
    if (party) return joinQueueParty(user, party, serverId, mode);
    const blocked = leaveBlockMsg(user);
    if (blocked) return send(user.id, { t: 'queueError', error: blocked });
    const gate = capacity(serverId);
    if (gate.reason) return send(user.id, { t: 'queueError', error: gate.status });
    if (!canEnter(user)) {
      metrics.entryWall(user.id);
      const adLeft = entryStatus(user).adCanWatch;
      return send(user.id, { t: 'queueError', noEntry: true, adLeft, error: adLeft ? `오늘 입장을 다 썼어. 광고를 보면 1회 더 입장할 수 있어 (오늘 ${adLeft}번 남음)` : '오늘 입장을 다 썼어. 내일 다시 와 줘!' });
    }
    queue.push({ serverId, mode, userId: user.id, gender: user.profile.gender, at: Date.now() });
    tryFormRoom();
    broadcastQueue();
  }

  /** 동반 입장: 일행 모두 조건이 될 때만 함께 대기열에 넣는다 */
  function joinQueueParty(user, party, serverId, mode = 'full') {
    const err = (m) => send(user.id, { t: 'queueError', error: m, party: true });
    for (const id of party.members) {
      const u = store.get(id);
      const who = id === user.id ? '내' : '함께 입장하는 친구의';
      if (!u) return err('함께 입장하는 친구를 찾을 수 없어');
      if (userRoom.has(id)) return err('함께 입장하는 친구가 아직 게임 중이야');
      if (!u.isBot && !isOnline(id)) return err('함께 입장하는 친구가 접속해 있지 않아');
      if (queue.some(q => q.userId === id && (q.serverId !== serverId || q.partyId !== party.id || modeOf(q.mode) !== mode))) return err('함께 입장하는 친구가 다른 대기열에 있어');
      if (needsBirthDate(u)) return err(id === user.id ? BIRTH_MSG : '함께 입장하는 친구가 아직 생년월일을 입력하지 않았어');
      refreshAge(u);
      const blocked = leaveBlockMsg(u, id === user.id ? '' : '함께 입장하는 친구가 ');
      if (blocked) return err(blocked);
      if (!canEnter(u)) {
        if (!u.isBot) metrics.entryWall(u.id);
        return err(`${who} 남은 입장권이 없어`);
      }
    }
    const gate = capacity(serverId, party.members.filter((id) => !inQueue(id)).length);
    if (gate.reason) return err(gate.status);
    const at = Date.now();
    for (const id of party.members) {
      if (queue.some((q) => q.userId === id)) continue;
      queue.push({ serverId, mode, userId: id, gender: store.get(id).profile.gender, at, partyId: party.id });
    }
    tryFormRoom();
    broadcastQueue();
  }

  /** 방에 못 들어가고 남은 봇(시험용)을 대기열에서 뺀다. 남겨 두면 다음에 오는 사람이 봇 방에 들어가 버린다 */
  function dropWaitingBots() {
    for (let i = queue.length - 1; i >= 0; i--) if (store.get(queue[i].userId)?.isBot) queue.splice(i, 1);
  }
  function leaveQueue(userId) {
    // 동반 입장 일행은 함께 빠진다
    const entry = queue.find((q) => q.userId === userId);
    if (!entry) return;
    const pid = entry.partyId;
    for (let i = queue.length - 1; i >= 0; i--) {
      if (queue[i].userId === userId || (pid && queue[i].partyId === pid)) queue.splice(i, 1);
    }
    broadcastQueue();
  }

  // ── 동반 입장 (같은 성별 친구, 본인 포함 최대 2명) ──
  const PARTY_MAX = 2;
  const INVITE_TTL = 2 * 60 * 1000;
  /** partyId → { id, members: [userId], at } */
  const parties = new Map();
  /** userId → partyId */
  const userParty = new Map();
  /** 초대받은 사람 userId → { from, at } */
  const partyInvites = new Map();
  /** 접속이 끊긴 일행 정리 타이머 */
  const partyGrace = new Map();
  const isOnline = (id) => (sockets.get(id)?.size ?? 0) > 0;
  const partyOf = (id) => parties.get(userParty.get(id)) ?? null;
  const inQueue = (id) => queue.some((q) => q.userId === id);

  function partyView(me) {
    const p = partyOf(me);
    const inv = partyInvites.get(me);
    const live = inv && inv.at + INVITE_TTL > Date.now() ? inv : null;
    return {
      party: p ? { id: p.id, members: p.members.map((id) => ({ ...personCard(me, id), me: id === me })) } : null,
      invite: live ? { from: personCard(me, live.from), until: live.at + INVITE_TTL } : null,
      sent: [...partyInvites].filter(([, v]) => v.from === me && v.at + INVITE_TTL > Date.now()).map(([to]) => to),
    };
  }
  function sendParty(id) {
    send(id, { t: 'party', ...partyView(id) });
  }

  class PartyError extends Error {}
  function partyInvite(me, to) {
    const fail = (m) => { throw new PartyError(m); };
    const a = store.get(me);
    const b = store.get(to);
    if (!b || me === to) fail('초대할 수 없는 상대야');
    if (!relations.areFriends(me, to) || relations.isBlocked(me, to)) fail('친구에게만 함께 입장하자고 할 수 있어');
    if (a.profile.gender !== b.profile.gender) fail('이성 친구와는 함께 입장할 수 없어. 같은 성별 친구만 돼');
    if (!isOnline(to)) fail('친구가 접속해 있지 않아');
    if (userRoom.has(me) || userRoom.has(to)) fail('게임 중에는 초대할 수 없어');
    if (inQueue(me) || inQueue(to)) fail('대기 중에는 초대할 수 없어. 대기를 취소하고 다시 해 줘');
    if (partyOf(to)) fail('친구가 이미 다른 사람과 함께 입장하기로 했어');
    const mine = partyOf(me);
    if (mine && mine.members.length >= PARTY_MAX) fail(`함께 입장은 본인 포함 ${PARTY_MAX}명까지야`);
    partyInvites.set(to, { from: me, at: Date.now() });
    sendParty(to);
    sendParty(me);
  }
  function partyRespond(me, accept) {
    const inv = partyInvites.get(me);
    partyInvites.delete(me);
    if (!inv || inv.at + INVITE_TTL < Date.now()) throw new PartyError('초대가 만료됐어');
    const from = inv.from;
    if (accept) {
      // 수락 시점에 다시 확인
      const a = store.get(from);
      const b = store.get(me);
      if (!a || !relations.areFriends(me, from) || a.profile.gender !== b.profile.gender) throw new PartyError('함께 입장할 수 없는 상대야');
      if (userRoom.has(from) || userRoom.has(me)) throw new PartyError('친구가 게임 중이야');
      if (inQueue(from)) leaveQueue(from);
      if (inQueue(me)) leaveQueue(me);
      leaveParty(me, { quiet: true });
      let p = partyOf(from);
      if (p && p.members.length >= PARTY_MAX) throw new PartyError('친구의 일행이 이미 꽉 찼어');
      if (!p) {
        p = { id: shortId(), members: [from], at: Date.now() };
        parties.set(p.id, p);
        userParty.set(from, p.id);
      }
      p.members.push(me);
      userParty.set(me, p.id);
      for (const id of p.members) sendParty(id);
    } else {
      sendParty(from);
      send(from, { t: 'partyNote', text: '친구가 함께 입장 초대를 거절했어' });
    }
    sendParty(me);
  }
  function leaveParty(me, { quiet = false } = {}) {
    const p = partyOf(me);
    if (!p) return;
    if (p.members.some(inQueue)) leaveQueue(me);
    // 2명 일행이라 한 명이 나가면 해산
    for (const id of p.members) {
      userParty.delete(id);
      clearTimeout(partyGrace.get(id));
      partyGrace.delete(id);
    }
    parties.delete(p.id);
    for (const id of p.members) {
      if (id !== me) {
        sendParty(id);
        if (!quiet) send(id, { t: 'partyNote', text: '함께 입장이 해제됐어' });
      }
    }
    sendParty(me);
  }

  function tryFormRoom() {
    for (const id of ids) tryServer(id);
  }
  function tryServer(serverId) {
    for (const mode of Object.keys(GAME_MODES)) tryServerMode(serverId, mode);
  }
  function tryServerMode(serverId, mode) {
    const config = modeCfg[mode];
    if (capacity(serverId, 0, true).reason) return;
    // 선착순 + 나이 조건: 방 안의 모든 남녀 쌍이 서로의 나이 범위 안에 들어야 한다
    // 입장권이 남아 있는 사람만 (대기 중에 날짜가 바뀌는 등)
    const ok = (id) => { const u = store.get(id); return !!u && canEnter(u) && !leaveState(u).blockedUntil; };
    // 동반 입장 일행은 한 명이라도 입장권이 없으면 일행 전체를 이번 방 후보에서 뺀다
    const group = formGroup(queueEntries().filter(q=>(q.serverId ?? first)===serverId && modeOf(q.mode)===mode).filter((q) => (q.partyId ? queue.filter((x) => x.partyId === q.partyId).every((x) => ok(x.userId)) : ok(q.userId))), config.slots);
    if (!group) return;
    const ids = new Set(group.map((c) => c.userId));
    const chosen = queue.filter((q) => ids.has(q.userId));
    // 방에 들어가면 받은 동반 초대는 의미가 없다
    for (const c of chosen) partyInvites.delete(c.userId);
    for (const c of chosen) queue.splice(queue.indexOf(c), 1);
    const id = `r${Date.now().toString(36)}${(++roomSeq).toString(36)}`;
    // 방이 시작될 때 입장권 1회 사용
    for (const c of chosen) {
      const u = store.get(c.userId);
      if (u && !u.isBot) {
        const kind = consumeEntry(u);
        if (managed && kind) u.pendingGameEntry = { roomId: id, kind };
      }
    }
    store.persist();
    // 지표: 사람 참가자의 오늘 판수, 대기열에 들어온 뒤 방이 시작되기까지 걸린 시간
    metrics.roomStarted({
      humans: chosen.filter((c) => !store.get(c.userId)?.isBot).map((c) => ({ userId: c.userId, at: c.at })),
      bots: chosen.filter((c) => store.get(c.userId)?.isBot).length,
    });
    const members = chosen.map((c) => {
      const u = store.get(c.userId);
      // 꾸미기는 산 것만 방에 넘긴다. 게임에 들어간 순간 갖고 있는 춤은 쓴 것으로 본다 (환불 기준)
      const dances = danceList(u);
      if (!u.isBot) for (const d of dances) markUsed(u, `dance:${d}`);
      return { userId: u.id, profile: u.profile, isBot: u.isBot, style: styleForRoom(u), dances };
    });
    const room = new Room({ id, config, members, timeScale, voice });
    // 봇(개발·시험용)의 프로필 사진: 방에서 맡은 자리(성별 순서)마다 정해진 인물 사진 (첫인상·자기소개·결과 화면에서 보임)
    for (const p of room.participants.values()) if (p.isBot) p.profile.photoUrl = `/img/bots/${p.gender === 'male' ? 'm' : 'f'}${p.slotIndex + 1}.webp`;
    const worker=workers.get(serverId);
    if(worker) {
      rooms.set(id,{serverId,room,worker,chosen,views:new Map(),openingAt:Date.now()});
      for(const c of chosen) {
        userRoom.set(c.userId,id);
        room.setConnected(room.pidOfUser(c.userId),isOnline(c.userId));
      }
      worker.write({kind:'open',input:{id,config,members,timeScale}});
      return;
    }
    // 정상 속도에서는 봇도 사람처럼 시간을 쓴다 (빨리 넘기려면 화면 위 '다음 단계' 버튼)
    const realistic = timeScale === 1 && env.BOT_PACE !== 'fast';
    // 개발용 상황극: SCENARIO=대본.json 이면 대본대로 진행 (홍보 영상 녹화용)
    const scenario = devTools && env.SCENARIO ? new ScenarioDriver(room, JSON.parse(fs.readFileSync(env.SCENARIO, 'utf8'))) : null;
    const bots = new BotDriver(room, { introSec: env.BOT_INTRO_SEC ? Number(env.BOT_INTRO_SEC) : realistic ? null : 8, realistic, scripted: scenario ? SCRIPTED_PHASES : null, quiet: !!scenario?.s.lines?.length });
    room.listeners.add((ev) => {
      if (ev.type === 'emote') {
        const msg = { t: 'emote', id: ev.id, kind: ev.kind, x: ev.x, z: ev.z, face: ev.face, y: ev.y };
        for (const p of room.participants.values()) if (!p.isBot && p.id !== ev.id && userRoom.get(p.userId) === room.id) send(p.userId, msg);
      }
      if (ev.type === 'pos') {
        const msg = { t: 'pos', id: ev.id, x: Math.round(ev.x * 100) / 100, z: Math.round(ev.z * 100) / 100 };
        for (const p of room.participants.values()) if (!p.isBot && p.id !== ev.id && userRoom.get(p.userId) === room.id) send(p.userId, msg);
      }
      if (ev.type === 'chat') {
        for (const p of room.participants.values()) {
          if (room.channelsFor(p.id).includes(ev.message.channel) && userRoom.get(p.userId) === room.id) send(p.userId, { t: 'chat', message: ev.message });
        }
        // 상황극 녹화용(개발 전용): 모든 채널의 대사를 녹화 화면에 알려 카메라가 말하는 사람을 비추게 한다
        if (scenario) {
          const group = room.myDateGroup(ev.message.from)?.members ?? null;
          for (const p of room.participants.values()) if (!p.isBot && userRoom.get(p.userId) === room.id) send(p.userId, { t: 'scn', message: ev.message, group });
        }
      }
    });
    rooms.set(id, { room, bots, scenario, serverId });
    for (const p of room.participants.values()) {
      userRoom.set(p.userId, id);
      room.setConnected(p.id, p.isBot || (sockets.get(p.userId)?.size ?? 0) > 0);
    }
    room.start();
    console.log(`[room] ${id} 시작 — 투표 성별 ${room.voterGender}, 예상 ${estimateMinutes(config)}분(배속 ${timeScale})`);
  }

  // ── 송신 ────────────────────────────────────────────
  /** vid 를 주면 그 화면(페이지)에만 보낸다 */
  function send(userId, msg, vid) {
    const set = sockets.get(userId);
    if (!set) return;
    const s = JSON.stringify(msg);
    for (const ws of set) if (ws.readyState === 1 && (vid === undefined || ws.vid === vid)) ws.send(s);
  }

  // 공원 대기실: 대기열에 있는 사람(봇 제외)이 곧 공원에 있는 사람
  const park = new Park((id, msg) => send(id, msg));
  function syncPark() {
    const want = new Set(queue.filter((q) => !store.get(q.userId)?.isBot && !userRoom.has(q.userId)).map((q) => q.userId));
    for (const id of [...park.members.keys()]) if (!want.has(id)) park.leave(id);
    for (const id of want) if (!park.has(id)) { const u = store.get(id); if (u) park.join(u); }
  }
  setInterval(() => park.tick(), 200).unref();

  let queueUpdate;
  function broadcastQueue() {
    syncPark();
    if(!managed) return flushQueue();
    if(!queueUpdate) queueUpdate=setTimeout(()=>{queueUpdate=null;flushQueue();},100);
  }
  function flushQueue() {
    const waiting=new Set(queue.map(q=>q.userId));
    const common=queueStatus(null);
    for (const userId of sockets.keys()) {
      if (!userRoom.has(userId)) send(userId, { t: 'queue', status: waiting.has(userId)?queueStatus(userId):common });
    }
  }

  function sendState(room, p, permissions) {
    if (userRoom.get(p.userId) !== room.id) return; // 결과 화면을 닫고 대기실로 나간 사람에게는 보내지 않는다
    send(p.userId, { t: 'state', view: room.viewFor(p.id,permissions) });
  }

  // ── 관리자 (신고 처리 · 이용 정지) ──
  // 서버 설정 ADMIN_KEY (24자 이상) 를 아는 사람만. 화면: /admin.html
  const adminKey = String(env.ADMIN_KEY ?? '');
  const adminFails = new Map(); // ip → [시각]
  function adminOk(req) {
    if (adminKey.length < 24) return { ok: false, code: 503, error: '관리자 키가 설정돼 있지 않아 (서버 ADMIN_KEY)' };
    const ip = String(req.headers['cf-connecting-ip'] ?? req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
    const now = Date.now();
    const fails = (adminFails.get(ip) ?? []).filter((t) => now - t < 10 * 60 * 1000);
    if (fails.length >= 10) return { ok: false, code: 429, error: '잘못된 시도가 많아. 10분 뒤 다시 해 줘' };
    const given = Buffer.from(String(req.headers['x-admin-key'] ?? ''));
    const want = Buffer.from(adminKey);
    if (given.length !== want.length || !timingSafeEqual(given, want)) {
      fails.push(now);
      adminFails.set(ip, fails);
      return { ok: false, code: 401, error: '관리자 키가 맞지 않아' };
    }
    return { ok: true };
  }
  const metricsToken = String(env.WORKBOARD_METRICS_TOKEN ?? '').trim();
  const metricsFails = new Map();
  function metricsOk(req) {
    if (metricsToken.length < 32) return { ok: false, code: 503, error: '지표 토큰이 설정돼 있지 않아' };
    const ip = clientIp(req) || 'unknown';
    const now = Date.now();
    const fails = (metricsFails.get(ip) ?? []).filter((t) => now - t < 10 * 60 * 1000);
    if (fails.length >= 10) return { ok: false, code: 429, error: '잘못된 시도가 많아. 10분 뒤 다시 해 줘' };
    const given = Buffer.from(String(req.headers.authorization ?? ''));
    const want = Buffer.from(`Bearer ${metricsToken}`);
    if (given.length !== want.length || !timingSafeEqual(given, want)) {
      fails.push(now);
      if (metricsFails.size > 2000 && !metricsFails.has(ip)) metricsFails.clear();
      metricsFails.set(ip, fails);
      return { ok: false, code: 401, error: '인증이 맞지 않아' };
    }
    return { ok: true };
  }
  /** 관리자가 보는 회원 정보 */
  function adminCard(id) {
    const u = store.get(id);
    if (!u) return { id, deleted: true };
    const p = u.profile;
    return {
      id: u.id, gender: p.gender, age: p.age, job: p.job, region: p.region, photoUrl: p.photoUrl,
      createdAt: u.createdAt, linked: (u.identities ?? []).map((k) => k.split(':')[0]), isBot: !!u.isBot,
      online: isOnline(u.id), inGame: userRoom.has(u.id), ban: banOf(u), reportsAgainst: reports.countAgainst(u.id),
      handle: u.handle ?? null, leave: leaveState(u),
      birthDate: p.birthDate ?? null, adultConsentAt: u.adultConsentAt ?? null, sanctions: u.sanctions ?? [],
      birthDateHistory: u.birthDateHistory ?? [],
      reportsMade: reports.list.filter((r) => r.reporter === u.id).length,
      reportsMadeDismissed: reports.list.filter((r) => r.reporter === u.id && r.status === 'dismissed').length,
    };
  }
  async function handleAdmin(req, res, p, url) {
    const serverId = url.searchParams.get('server') ?? first;
    const monitorKey = Buffer.from(String(env['MONITOR_KEY_'+serverId] ?? ''));
    const given = Buffer.from(String(req.headers['x-monitor-key'] ?? ''));
    const monitoring = req.method==='POST' && p==='/api/admin/health-sample' &&
      monitorKey.length>=24 && given.length===monitorKey.length && timingSafeEqual(given,monitorKey);
    if(!monitoring) {
      const auth=adminOk(req);
      if(!auth.ok) return json(res,auth.code,{error:auth.error});
    }
    const gate = gates.get(serverId);
    if (!gate) return json(res,404,{error:'등록되지 않은 서버'});
    if (p === '/api/admin/capacity' && req.method === 'GET') {
      const snapshot = capacity(serverId);
      pruneLobby(Date.now());
      return json(res, 200, { ...snapshot, ...gate.details(), managed, ids, connections: wss.clients.size,
        lobbyTabs:lobbyTabs.size, lobbyCountLimited:Date.now()-presenceOverflowAt<45000,
        workerHost:workers.get(serverId)?.host ?? null,
        gameLatency:workers.get(serverId)?.recentActions() ?? {},
        workerRss: workers.get(serverId)?.rss ?? null,
        workerRxBytes: workers.get(serverId)?.received ?? null, workerTxBytes: workers.get(serverId)?.sent ?? null,
        lobbyAccounts:[...sockets.keys()].filter(uid=>!userRoom.has(uid) && !inQueue(uid)).length,
        serverConnections:[...sockets].reduce((n,[uid,set])=>n+((rooms.get(userRoom.get(uid))?.serverId===serverId ||
          queue.some(q=>q.userId===uid && q.serverId===serverId)) ? set.size : 0),0),
        onlineAccounts: sockets.size, processRss: process.memoryUsage().rss });
    }
    if (managed && req.method === 'POST' && ['/api/admin/capacity','/api/admin/health-sample'].includes(p)) {
      const body=await readBody(req,2048);
      try {
        if (p.endsWith('capacity')) gate.configure(body);
        else {
          const game = workers.get(serverId)?.recentActions();
          if (game?.gameP95Ms !== undefined && body && typeof body === 'object' &&
              (!body.details || typeof body.details === 'object' && !Array.isArray(body.details))) {
            body.details = { ...body.details, ...game };
          }
          gate.sample(body);
        }
      } catch (err) { if (err instanceof RangeError) return json(res,400,{error:err.message}); throw err; }
      tryServer(serverId);
      if (p.endsWith('capacity')) broadcastQueue();
      return json(res,200,capacity(serverId));
    }
    // 계좌이체 신청 목록·지급 (메일로 자동 확인이 안 된 것)
    if (p === '/api/admin/bank-orders' && req.method === 'GET') {
      const list = [...store.orders.values()].filter((o) => o.mode === 'bank').sort((a, b) => b.createdAt - a.createdAt).slice(0, 200)
        .map((o) => { const u = store.get(o.userId); return { ...bankView(o), paidBy: o.paidBy ?? null, user: u ? { id: u.id, handle: u.handle ?? null, gender: u.profile?.gender, age: u.profile?.age } : null }; });
      return json(res, 200, { orders: list, mail: !!bankMailConfig(env) });
    }
    if ((p === '/api/admin/bank-grant' || p === '/api/admin/bank-cancel') && req.method === 'POST') {
      const body = await readBody(req, 1024);
      const o = store.orders.get(String(body.orderId ?? ''));
      if (!o || o.mode !== 'bank') return json(res, 404, { error: '신청을 찾을 수 없어' });
      if (p.endsWith('grant')) {
        if (!grantBank(o, 'admin')) return json(res, 409, { error: o.status === 'paid' ? '이미 지급했어' : '지급할 수 없는 신청이야' });
      } else if (o.status !== 'paid') { o.status = 'canceled'; store.saveOrder(o); store.persist(); }
      return json(res, 200, { order: bankView(o) });
    }
    if (p === '/api/admin/summary' && req.method === 'GET') {
      const users = [...store.users.values()].filter((u) => !u.isBot);
      return json(res, 200, {
        serverStatus: capacity().status,
        connections: wss.clients.size,
        users: users.length,
        online: users.filter((u) => isOnline(u.id)).length,
        queue: queue.length,
        rooms: [...rooms.values()].filter(({ room }) => room.phase !== 'ended').length,
        reportsOpen: reports.list.filter((r) => r.status === 'open').length,
        banned: users.filter((u) => banOf(u)).length,
      });
    }
    if (p === '/api/admin/metrics' && req.method === 'GET') {
      const n = Math.min(60, Math.max(1, Number(url.searchParams.get('days')) || 14));
      return json(res, 200, metrics.summary(n));
    }
    if (p === '/api/admin/reports' && req.method === 'GET') {
      const status = url.searchParams.get('status') || 'open';
      const list = reports.list.filter((r) => status === 'all' || r.status === status).slice().reverse().slice(0, 200);
      return json(res, 200, list.map((r) => ({ ...r, reporterCard: adminCard(r.reporter), targetCard: adminCard(r.target) })));
    }
    if (p === '/api/admin/banned' && req.method === 'GET') {
      return json(res, 200, [...store.users.values()].filter((u) => banOf(u)).map((u) => adminCard(u.id)));
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'method' });
    const body = await readBody(req, 8 * 1024);
    try {
      let m;
      if ((m = /^\/api\/admin\/reports\/([0-9a-f]{12})$/.exec(p))) {
        return json(res, 200, reports.update(m[1], { status: body.status, note: body.note }));
      }
      if (p === '/api/admin/ban') {
        const days = body.days === null || body.days === 0 ? null : Number(body.days);
        if (days !== null && !(days > 0 && days <= 3650)) return json(res, 400, { error: '정지 기간이 이상해' });
        // 신고 처리에서 정지: 신고 대상(기본) 또는 허위 신고를 한 신고자(about: 'reporter')
        const about = body.about === 'reporter' ? 'reporter' : 'target';
        const ban = applyBan(String(body.userId ?? ''), { days, reason: body.reason, reportId: body.reportId ? String(body.reportId) : null, about });
        if (body.reportId) reports.update(String(body.reportId), { status: about === 'reporter' ? 'dismissed' : 'resolved', note: body.note ?? undefined, action: `${about === 'reporter' ? '허위 신고로 신고자 ' : ''}정지 ${days ? `${days}일` : '영구'}` });
        return json(res, 200, { ok: true, ban });
      }
      if (p === '/api/admin/unban') {
        const u = store.get(String(body.userId ?? ''));
        if (!u) return json(res, 404, { error: '회원을 찾을 수 없어' });
        delete u.ban;
        u.sanctions = [...(u.sanctions ?? []), { at: Date.now(), action: 'unban' }].slice(-50);
        store.persist();
        console.log(`[ban] 해제 ${u.id.slice(0, 8)}`);
        return json(res, 200, { ok: true });
      }
      if (p === '/api/admin/clear-leave') {
        // 무단 이탈 기록·입장 제한 지우기 (통신 장애 등 억울한 경우)
        const u = store.get(String(body.userId ?? ''));
        if (!u) return json(res, 404, { error: '회원을 찾을 수 없어' });
        delete u.leaves;
        delete u.leaveBlockUntil;
        store.persist();
        console.log(`[leave] 기록 삭제 ${u.id.slice(0, 8)}`);
        return json(res, 200, { ok: true });
      }
    } catch (e) {
      if (e instanceof ReportError || /찾을 수 없어/.test(e.message)) return json(res, 400, { error: e.message });
      throw e;
    }
    return json(res, 404, { error: 'not found' });
  }

  // ── 게임 밖 관계 (함께한 사람 · 친구 · 나의 인연 · 메시지) ──
  /** 끝난 게임: 함께한 사람과 최종 매칭을 기록한다. 봇은 개발 모드에서만 (시험용) */
  function recordRelations(roomId, room) {
    const people = [...room.participants.values()].filter((p) => !p.isBot || devTools).map((p) => ({ userId: p.userId, alias: p.alias }));
    const uid = (pid) => room.participants.get(pid)?.userId;
    const couples = room.matches.map(([a, b]) => [uid(a), uid(b)]).filter(([a, b]) => a && b && people.some((p) => p.userId === a) && people.some((p) => p.userId === b));
    relations.recordGame({ roomId, people, couples });
    for (const p of people) send(p.userId, { t: 'social' });
  }

  /** 목록에 보여 줄 상대 정보. 공개 범위는 게임 자기소개 이후와 같다 (가명·성별·나이·사진) */
  function personCard(me, otherId) {
    const u = store.get(otherId);
    if (!u) return null;
    const alias = relations.aliasFor(me, otherId) || (u.isBot ? '봇' : '');
    return {
      id: u.id,
      alias,
      // 아이디는 친구이거나, 게임에서 만난 적 없이 아이디로 오간 사이에만 보인다 (게임 가명과 연결되지 않게)
      handle: relations.areFriends(me, otherId) || !alias ? u.handle ?? '' : '',
      gender: u.profile.gender,
      age: u.profile.age,
      photoUrl: u.profile.photoUrl,
      online: (sockets.get(u.id)?.size ?? 0) > 0,
      inGame: userRoom.has(u.id),
      isBot: !!u.isBot,
    };
  }

  function socialSummary(me) {
    const card = (id) => personCard(me, id);
    const keep = (x) => x.filter((c) => c && !relations.isBlocked(me, c.id));
    // 친구·신청은 같은 성별끼리만 보인다 (예전에 맺은 이성 친구는 목록에서 빠지고 대화도 막힌다. 매칭 상대는 나의 인연에서)
    const same = (id) => relations.canFriend(me, id);
    const friends = keep([...(relations.friends.get(me) ?? [])].filter(same).map(card)).sort((a, b) => Number(b.online) - Number(a.online));
    const out = relations.outgoing(me).filter((r) => same(r.userId));
    const outgoing = new Set(out.map((r) => r.userId));
    const incoming = keep(relations.incoming(me).filter((r) => same(r.userId)).map((r) => card(r.userId) && { ...card(r.userId), at: r.at }));
    const sent = keep(out.map((r) => card(r.userId) && { ...card(r.userId), at: r.at }));
    const met = keep([...(relations.met.get(me) ?? [])].reverse().map(([id, m]) => card(id) && { ...card(id), at: m.at, friend: relations.areFriends(me, id) && same(id), requested: outgoing.has(id), canFriend: same(id), matched: relations.isMatched(me, id) }));
    const matches = (relations.matches.get(me) ?? []).filter((m) => !relations.isBlocked(me, m.partnerId)).map((m) => {
      const peer = card(m.partnerId);
      if (!peer) return null;
      const meUser = store.get(me);
      const ownOk = !kcpAdult.enforce || kcpAdult.verified(meUser);
      const peerOk = !kcpAdult.enforce || kcpAdult.verified(store.get(m.partnerId));
      const chatState = !ownOk ? 'verify' : !peerOk ? 'waiting' : 'ready';
      return { ...peer, at: m.at, roomId: m.roomId, chatState };
    }).filter(Boolean);
    const threads = (kcpAdult.enforce && !kcpAdult.verified(store.get(me)) ? [] : relations.threadsOf(me)).map((t) => card(t.userId) && { ...card(t.userId), last: { text: t.last.text, at: t.last.at, mine: t.last.from === me }, unread: t.unread }).filter(Boolean);
    return { friends, incoming, sent, met, matches, threads, unread: threads.reduce((n, t) => n + t.unread, 0) };
  }

  // ── 게임 루프 ───────────────────────────────────────
  let lastSweep = 0;
  const loop = setInterval(() => {
    if (managed && Date.now()-lastSweep >= 1000) {
      lastSweep=Date.now();
      for(const id of ids) gates.get(id).noteReason(capacity(id).reason);
      const expired=queue.filter(q => lastSweep-q.at >= gates.get(q.serverId).policy.queueTtlSeconds*1000);
      for (const q of expired) if (inQueue(q.userId)) leaveQueue(q.userId);
    }
    for (const [id, entry] of rooms) {
      const { room, bots, scenario, worker } = entry;
      if (worker && !entry.opened && Date.now() - entry.openingAt > 15000) {
        worker.stop();
        continue;
      }
      if(!worker) {
      scenario?.tick();
      bots.tick();
      room.tick();
      if (room.dirty) {
        room.dirty = false;
        const permissions=room.voicePerms();
        for (const p of room.participants.values()) if (!p.isBot) sendState(room, p, permissions);
        // 실제 음성: 단계·그룹이 바뀌었으면 송출·구독을 맞춘다 (바뀐 게 없으면 SFU 호출 없음)
        if (rtVoice) for (const p of room.participants.values()) if (!p.isBot && p.connected) rtVoice.sync(p.userId, { roomId: id, pid: p.id, ...permissions[p.id] });
      }
      }
      // 최종 선택이 끝나면 무단 이탈을 한 번 본다 (결과·연락처 단계에서 나가는 건 괜찮다)
      // 작업 프로세스에서 도는 방은 그쪽이 'leavers' 로 알려 준다
      if (!worker && !room.leaveChecked && ['result', 'contact', 'ended'].includes(room.phase)) {
        room.leaveChecked = true;
        for (const pid of room.leavers()) recordLeave(room.participants.get(pid).userId, id);
      }
      // 결과가 나오면 바로 '나의 인연'에 기록해 게임 중에도 메시지로 이어 갈 수 있게 (작업 프로세스 방은 끝날 때 결과가 온다)
      if (!room.relationsRecorded && room.matches && (room.phase === 'ended' || (!worker && ['result', 'contact'].includes(room.phase)))) {
        room.relationsRecorded = true;
        recordRelations(id, room);
      }
      if (room.phase === 'ended' && !room.archived) {
        room.archived = true;
        store.saveGameRecord(id, { id, config: room.cfg, events: room.events, matches: room.matches });
        if (worker) {
          for (const c of entry.chosen) settleEntry(c.userId, id, false);
          store.persist();
        }
        // 기록 저장 후 일정 시간 뒤 방 정리 (결과 화면은 클라이언트가 유지)
        setTimeout(() => {
          for (const p of room.participants.values()) {
            if (userRoom.get(p.userId) === id) userRoom.delete(p.userId);
          }
          voice.close(id);
          rtVoice?.dropRoom(id);
          rooms.delete(id);
        }, 10 * 60 * 1000).unref();
      }
    }
  }, 100);

  // ── HTTP ────────────────────────────────────────────
  const STATIC = path.join(ROOT, 'client', 'public');
  const THREE = path.join(ROOT, 'node_modules', 'three', 'build');
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.txt': 'text/plain; charset=utf-8' };

  function serveFile(res, file, cache) {
    fs.readFile(file, (err, buf) => {
      if (err) return json(res, 404, { error: 'not found' });
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': cache });
      res.end(buf);
    });
  }

  function json(res, code, body) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  // 사진 줄이기: 한 번에 3장까지, 같은 IP 는 10분에 20장까지
  let shrinking = 0;
  const shrinkHits = new Map(); // ip → [시각]
  function shrinkAllowed(req) {
    const ip = clientIp(req) || 'unknown';
    const now = Date.now();
    if (shrinkHits.size > 5000) for (const [k, v] of shrinkHits) if (now - v.at(-1) > 600_000) shrinkHits.delete(k);
    const hits = (shrinkHits.get(ip) ?? []).filter((t) => now - t < 600_000);
    if (hits.length >= 20 || shrinking >= 3) return false;
    shrinkHits.set(ip, [...hits, now]);
    return true;
  }
  /** 사진 원본(JSON 아님) 받기 */
  function readRaw(req, limit) {
    return new Promise((resolve, reject) => {
      if (Number(req.headers['content-length']) > limit) return reject(new Error('사진이 너무 크다'));
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) {
          reject(new Error('사진이 너무 크다'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
      req.on('aborted', () => reject(new Error('전송이 끊겼다')));
    });
  }
  function readBody(req, limit = 700 * 1024) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) {
          reject(new Error('요청이 너무 크다'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
        } catch {
          reject(new Error('잘못된 JSON'));
        }
      });
    });
  }

  /** 로그인한 회원. 이용 정지 중이면 null (정지 안내는 /api/me 와 WS 에서 따로 알려 준다) */
  function authUser(req, { allowBanned = false } = {}) {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    const u = m ? store.byToken(m[1]) : null;
    if (u && !allowBanned && banOf(u)) return null;
    return u;
  }

  // ── 이용 정지 ──
  /** 정지 중이면 { reason, until(null=영구), at }, 아니면 null. 기간이 지난 정지는 지운다 */
  function banOf(u) {
    const b = u?.ban;
    if (!b) return null;
    if (b.until !== null && b.until <= Date.now()) {
      delete u.ban;
      store.persist();
      return null;
    }
    return b;
  }
  // ── 무단 이탈 ──
  const LP = config.leavePenalty;
  /** 최근 windowDays 안의 이탈 기록과 입장 제한 */
  /** 돈을 내고 이용 중인 회원 (프리미엄·월정액 기간 중이거나 유료 입장권이 남아 있음): 입장 제한을 하지 않는다 */
  function isPaidUser(u, now = Date.now()) {
    if (!u || u.isBot) return false;
    const s = entryStatus(u, now);
    return s.premium || s.subActive || s.tickets > 0;
  }
  function leaveState(u, now = Date.now()) {
    const recent = (u?.leaves ?? []).filter((x) => now - x.at < LP.windowDays * 24 * 3600 * 1000);
    const until = u?.leaveBlockUntil > now && !isPaidUser(u, now) ? u.leaveBlockUntil : null;
    return { count: recent.length, blockedUntil: until };
  }
  function recordLeave(userId, roomId) {
    const u = store.get(userId);
    if (!u || u.isBot) return;
    const now = Date.now();
    u.leaves = [...(u.leaves ?? []).filter((x) => now - x.at < LP.windowDays * 24 * 3600 * 1000), { at: now, roomId }].slice(-20);
    const n = u.leaves.length;
    // 유료 이용자(월정액·유료 입장권)는 산 이용권을 막을 수 없어 기록·경고만 한다
    const paid = isPaidUser(u, now);
    const hours = paid ? 0 : LP.blockHours[Math.min(n, LP.blockHours.length) - 1] ?? 0;
    if (hours > 0) u.leaveBlockUntil = Math.max(u.leaveBlockUntil ?? 0, now + hours * 3600 * 1000);
    store.persist();
    console.log(`[leave] ${userId.slice(0, 8)} 무단 이탈 ${n}회 (최근 ${LP.windowDays}일)${hours ? ` → ${hours}시간 입장 제한` : paid ? ' → 유료 이용자라 기록만' : ' → 경고'}`);
    send(userId, { t: 'leavePenalty', count: n, blockedUntil: hours > 0 ? u.leaveBlockUntil : null, paid });
  }
  const untilText = (at) => new Date(at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  /** 입장 제한 중이면 안내 문구 */
  function leaveBlockMsg(u, who = '') {
    const s = leaveState(u);
    return s.blockedUntil ? `${who}게임 중 무단 이탈이 반복돼서 ${untilText(s.blockedUntil)}까지 무료 입장이 제한돼. (월정액·유료 입장권이 있으면 입장할 수 있어)` : null;
  }

  const banBody = (b) => ({ error: '이용이 정지된 계정이야', banned: { reason: b.reason, until: b.until } });
  function applyBan(userId, { days, reason, reportId = null, about = null }) {
    const u = store.get(userId);
    if (!u) throw new Error('회원을 찾을 수 없어');
    u.ban = { reason: String(reason ?? '').slice(0, 200) || '운영 정책 위반', until: days ? Date.now() + days * 24 * 3600 * 1000 : null, at: Date.now() };
    // 제재 이력은 정지가 끝나도 남긴다
    u.sanctions = [...(u.sanctions ?? []), { at: u.ban.at, action: 'ban', days: days ?? null, reason: u.ban.reason, reportId, about }].slice(-50);
    store.persist();
    leaveQueue(userId);
    leaveParty(userId);
    partyInvites.delete(userId);
    for (const ws of sockets.get(userId) ?? []) {
      try { ws.send(JSON.stringify({ t: 'banned', ...banBody(u.ban).banned })); } catch {}
      ws.close(4005, 'banned');
    }
    // 진행 중인 게임에서는 연결 끊김으로 처리된다 (게임 기록은 그대로)
    console.log(`[ban] ${userId.slice(0, 8)} ${days ? `${days}일` : '영구'} — ${u.ban.reason}`);
    return u.ban;
  }

  // ── 연령 확인 (생년월일 + 성인 확인 동의) ──
  const BIRTH_MSG = '게임에 들어가려면 먼저 생년월일을 입력하고 만 19세 이상임을 확인해 줘';
  const needsBirthDate = (u) => !!u && !u.isBot && !u.profile?.birthDate;

  function meResponse(u) {
    refreshAge(u);
    return {
      id: u.id,
      handle: u.handle ?? null,
      profile: u.profile,
      needBirthDate: needsBirthDate(u),
      birthDateChangeLeft: !!u.profile?.birthDate && !u.birthDateChangedAt,
      leave: leaveState(u),
      inRoom: userRoom.has(u.id),
      wallet: entryStatus(u),
      shop: shopStatus(u),
      linked: (u.identities ?? []).map((k) => k.split(':')[0]),
      adult: { required: adultGate, verified: adultOk(u) },
    };
  }

  /** 결제된 주문의 상품 지급: 꾸미기 상품이면 계정에 넣고, 아니면 입장권 */
  function grantOrder(u, o) {
    if (shopItem(o.product)) grantItem(u, o.product, o.orderId);
    else grantProduct(u, o.product);
  }

  // ── 계좌이체 ──
  const bankView = (o) => o && ({ orderId: o.orderId, status: o.status, product: o.product, goodsName: o.goodsName, amount: o.amount,
    depositor: o.depositor, createdAt: o.createdAt, expiresAt: o.expiresAt, paidAt: o.paidAt ?? null, bank: BANK_ACCOUNT });
  /** 입금 확인된 신청에 혜택 지급 (메일 자동 확인 또는 관리자 버튼) */
  function grantBank(o, by) {
    if (!o || o.mode !== 'bank' || o.status === 'paid' || o.status === 'canceled') return false;
    const u = store.get(o.userId);
    if (!u) { o.status = 'orphan'; store.saveOrder(o); store.persist(); return false; }
    grantOrder(u, o);
    metrics.paid(u.id, o.product);
    Object.assign(o, { status: 'paid', paidAt: Date.now(), paidBy: by });
    store.saveOrder(o);
    store.persist();
    send(u.id, { t: 'paid', order: bankView(o), me: meResponse(u) });
    console.log('[bank] 지급', o.orderId, o.depositor, by);
    mailBank('paid', o);
    return true;
  }
  // 운영자 알림 메일 (앱거래소와 같은 방식: 신청 → '입금 확인 요청', 지급 → '지급 완료')
  const notifyMail = makeNotifier(opts.notifyMail ?? (opts.dataDir === null ? null : notifyMailConfig(env)), opts.notifyMailOptions);
  // 메일 링크용 지급 토큰: 그 신청 하나만 보고 지급·취소할 수 있다 (관리자 키는 메일에 넣지 않는다). 7일 유효
  const APPROVE_MS = 7 * 24 * 60 * 60 * 1000;
  const approveToken = (o) => (adminKey.length >= 24 ? createHmac('sha256', adminKey).update(`approve:${o.orderId}:${o.createdAt}`).digest('hex').slice(0, 32) : null);
  function approveOrder(body) {
    const o = store.orders.get(String(body?.o ?? ''));
    if (!o || o.mode !== 'bank' || Date.now() - o.createdAt >= APPROVE_MS || adminKey.length < 24) return null;
    const mac = createHmac('sha256', adminKey).update(`approve:${o.orderId}:${o.createdAt}`);
    const raw = mac.digest();
    const given = Buffer.from(String(body?.t ?? ''));
    // 지금 형식(hex) + 잠깐 쓰였던 예전 형식(base64url) 둘 다 받는다
    const ok = [raw.toString('hex').slice(0, 32), raw.toString('base64url').slice(0, 32)].some((w) => given.length === w.length && timingSafeEqual(given, Buffer.from(w)));
    return ok ? o : null;
  }
  const approveView = (o) => { const u = store.get(o.userId); return { ...bankView(o), paidBy: o.paidBy ?? null, user: u ? { id: u.id, handle: u.handle ?? null, gender: u.profile?.gender, age: u.profile?.age } : null }; };
  function mailBank(event, o) {
    const site = social.publicUrl || env.PUBLIC_URL || o.origin || '';
    const t = approveToken(o);
    // 메일 앱이 & 에서 링크를 자르지 않게 값 하나로 (#a=주문번호.토큰)
    const approveUrl = t ? `${site}/approve.html#a=${encodeURIComponent(o.orderId)}.${t}` : `${site}/approve.html#o=${encodeURIComponent(o.orderId)}`;
    if (event === 'requested') o.mailedAt = Date.now();
    notifyMail(bankMail(event, o, { handle: store.get(o.userId)?.handle, adminUrl: `${site}/admin.html`, approveUrl, account: BANK_ACCOUNT })).catch(() => {});
  }
  const stopBankMail = startBankMail(opts.dataDir === null ? null : bankMailConfig(env), async (text, id) => {
    if (text.startsWith(NOTIFY_TAG)) return; // 우리가 보낸 알림 메일은 입금 메일이 아니다
    for (const o of matchDeposit(text, store.orders)) {
      o.mailId = id;
      grantBank(o, 'mail');
    }
  });

  function readForm(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > 64 * 1024) { reject(new Error('요청이 너무 크다')); req.destroy(); } else chunks.push(c);
      });
      req.on('end', () => resolve(Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')))));
      req.on('error', reject);
    });
  }

  function publicUrl(req) {
    if (social.publicUrl) return social.publicUrl;
    const proto = String(req.headers['x-forwarded-proto'] ?? 'http').split(',')[0];
    return `${proto}://${req.headers.host}`;
  }

  /** 간편 로그인 결과 → 로그인 / 계정 연결 / 신규 가입 티켓 */
  function resolveIdentity(ident, linkUser) {
    const existing = store.byIdentity(ident.provider, ident.sub);
    if (existing) {
      if (linkUser && linkUser.id !== existing.id) return { status: 409, body: { error: '이 계정은 이미 다른 프로필에 연결돼 있어' } };
      if (banOf(existing)) return { status: 403, body: banBody(existing.ban) };
      return { status: 200, body: { token: existing.token, me: meResponse(existing) } };
    }
    if (linkUser) {
      store.linkIdentity(linkUser.id, ident.provider, ident.sub);
      return { status: 200, body: { token: linkUser.token, me: meResponse(linkUser), linked: true } };
    }
    sweep(signupTickets);
    const ticket = shortId();
    signupTickets.set(ticket, { identity: ident, until: Date.now() + 10 * 60 * 1000 });
    return { status: 200, body: { signupTicket: ticket, provider: ident.provider } };
  }

  const lobbyTabs = new Map();
  let presenceOverflowAt=0;
  function pruneLobby(now) {
    for(const [id,at] of lobbyTabs) {
      if(now-at<45000) break;
      lobbyTabs.delete(id);
    }
  }
  let publicSnapshot;
  let publicUntil=0;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    try {
      if (managed && p==='/api/lobby-presence' && req.method==='POST') {
        const packet=await readBody(req,256);
        if (!packet || !/^[a-f0-9-]{36}$/.test(packet.id) || typeof packet.visible!=='boolean')
          return json(res,400,{error:'invalid presence'});
        const now=Date.now();
        pruneLobby(now);
        lobbyTabs.delete(packet.id);
        if(packet.visible) {
          if(lobbyTabs.size>=50000) {presenceOverflowAt=now;return json(res,429,{ok:false});}
          lobbyTabs.set(packet.id,now);
        }
        res.writeHead(204,{'Cache-Control':'no-store'});return res.end();
      }
      if (p === '/api/server-status' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=5' });
        if(Date.now()>=publicUntil) {
          const servers=ids.filter(id=>gates.get(id).policy.enabled).map(id=>({id,status:capacity(id).status}));
          publicSnapshot=JSON.stringify({status:capacity().status,servers});
          publicUntil=Date.now()+5000;
        }
        return res.end(publicSnapshot);
      }
      // 큰 폰 사진을 프로필용으로 줄여 돌려준다 (가입 전에도 쓰므로 로그인 불필요, 저장하지 않음)
      if (p === '/api/photo/shrink' && req.method === 'POST') {
        if (!shrinkAllowed(req)) return json(res, 429, { error: '잠깐 뒤에 다시 해 줘' });
        shrinking++;
        try {
          return json(res, 200, { photo: await shrinkPhoto(await readRaw(req, 10 * 1024 * 1024)) });
        } catch {
          return json(res, 415, { error: '이 사진은 열 수 없어' });
        } finally {
          shrinking--;
        }
      }
      if (p === '/api/signup' && req.method === 'POST') {
        const body = await readBody(req);
        const profile = validateProfile(body, { minAge: config.minAge });
        if (body.adultConsent !== true) return json(res, 400, { error: '만 19세 이상 확인에 동의해 줘' });
        // 아이디: 가입 화면에서 받는다 (안 보내면 나중에 친구 화면에서 정한다)
        const handle = body.handle != null && body.handle !== '' ? body.handle : null;
        if (handle !== null && !kcpAdult.signupRequired) store.checkHandle(handle);
        // 간편 로그인을 쓰는 서버에서는 로그인한 사람만 가입할 수 있다 (화면의 '로그인 없이' 버튼과 같은 기준).
        // 안 그러면 계정을 새로 만들 때마다 무료 입장이 다시 생긴다
        const anyLogin = !!(social.googleClientIds[0] || (social.kakaoRestKey && social.kakaoAppId) || social.appleAudiences[0]);
        if (anyLogin && !devTools && !body.signupTicket) return json(res, 401, { error: '먼저 로그인해 줘' });
        // 간편 로그인으로 시작한 경우 그 계정에 연결
        let ident = null;
        if (kcpAdult.signupRequired) {
          const ticket = typeof body.signupTicket === 'string' ? body.signupTicket : '';
          const registration = signupTickets.get(ticket);
          if (!registration || registration.until <= Date.now()) return json(res, 401, { error: '간편 로그인을 다시 해줘.' });
          if (!kcpAdult.signupProof(ticket, profile.birthDate)) return json(res, 403, { error: '가입하려면 휴대폰 성인인증을 완료해 줘.', code: 'KCP_SIGNUP_REQUIRED' });
          if (registration.completing) return json(res, 409, { error: '이미 가입을 처리 중이야.' });
          registration.completing = true;
          try {
            const { buf, mime } = await toWebp(decodeDataUrl(body.photo));
            const proof = kcpAdult.signupProof(ticket, profile.birthDate);
            if (signupTickets.get(ticket) !== registration || registration.until <= Date.now() || !proof) {
              return json(res, 403, { error: '인증 시간이 지났거나 이미 사용됐어. 다시 인증해 줘.', code: 'KCP_SIGNUP_REQUIRED' });
            }
            const identity = registration.identity;
            if (store.byIdentity(identity.provider, identity.sub)) return json(res, 409, { error: '이미 가입했어. 다시 로그인해 줘.' });
            const checkedHandle = handle ? store.checkHandle(handle) : null;
            profile.photoUrl = store.savePhoto(buf, mime);
            const u = store.createUser(profile, { preverified: { identity, handle: checkedHandle, proof } });
            signupTickets.delete(ticket);
            kcpAdult.discardSignup(ticket);
            metrics.recordMember(u.id, req.headers['user-agent']);
            return json(res, 200, { token: u.token, me: meResponse(u) });
          } finally {
            registration.completing = false;
          }
        }
        if (body.signupTicket) {
          const t = signupTickets.get(String(body.signupTicket));
          if (!t || t.until < Date.now()) return json(res, 400, { error: '간편 로그인 시간이 지났어. 다시 로그인해 줘' });
          if (store.byIdentity(t.identity.provider, t.identity.sub)) return json(res, 409, { error: '이미 가입된 계정이야. 다시 로그인해 줘' });
          ident = t.identity;
          signupTickets.delete(String(body.signupTicket));
        }
        const { buf, mime } = await toWebp(decodeDataUrl(body.photo)); // 프로필 사진은 WebP 로 저장
        profile.photoUrl = store.savePhoto(buf, mime);
        const u = store.createUser(profile);
        u.adultConsentAt = Date.now();
        store.persist();
        if (handle) {
          try { store.setHandle(u.id, handle); } catch {} // 그 사이 누가 먼저 가져간 경우: 나중에 다시 정한다
        }
        if (ident) store.linkIdentity(u.id, ident.provider, ident.sub);
        metrics.recordMember(u.id, req.headers['user-agent']);
        return json(res, 200, { token: u.token, me: meResponse(u) });
      }
      if (p === '/api/me' && req.method === 'GET') {
        const u = authUser(req, { allowBanned: true });
        if (u && banOf(u)) return json(res, 403, banBody(u.ban));
        if (u && !u.isBot) metrics.recordMember(u.id, req.headers['user-agent']);
        return u ? json(res, 200, meResponse(u)) : json(res, 401, { error: '로그인이 필요하다' });
      }
      // ── 관리자 ──
      if (p.startsWith('/api/admin/')) return handleAdmin(req, res, p, url);
      if (p.startsWith('/api/approve/') && req.method === 'POST') {
        const body = await readBody(req, 1024);
        const o = approveOrder(body);
        if (!o) return json(res, 403, { error: '링크가 맞지 않거나 7일이 지났어. 관리자 키로 들어가 줘' });
        if (p === '/api/approve/grant' && !grantBank(o, 'admin')) return json(res, 409, { error: o.status === 'paid' ? '이미 지급했어' : '지급할 수 없는 신청이야', order: approveView(o) });
        if (p === '/api/approve/cancel' && o.status !== 'paid') { o.status = 'canceled'; store.saveOrder(o); store.persist(); }
        return json(res, 200, { order: approveView(o) });
      }
      if (p === '/api/workboard-metrics/v1') {
        if (req.method !== 'GET') return json(res, 405, { error: 'method' });
        const auth = metricsOk(req);
        if (!auth.ok) return json(res, auth.code, { error: auth.error });
        const humans = [...store.users.values()].filter((u) => !u.isBot);
        const body = metrics.workboardSnapshot({
          users: humans,
          onlineMembers: humans.filter((u) => isOnline(u.id)).length,
          connections: wss.clients.size,
          queue: queue.length,
          rooms: [...rooms.values()].filter(({ room }) => room.phase !== 'ended').length,
          reportsOpen: reports.list.filter((r) => r.status === 'open').length,
          serverStatus: capacity().status,
        });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end(JSON.stringify(body));
      }
      if (p === '/api/me' && req.method === 'PUT') {
        const u = authUser(req);
        if (!u) return json(res, 401, { error: '로그인이 필요하다' });
        if (userRoom.has(u.id)) return json(res, 409, { error: '게임 중에는 프로필을 바꿀 수 없다' });
        const body = await readBody(req);
        const patch = validateProfile(body, { minAge: config.minAge, partial: true });
        if (patch.gender && patch.gender !== u.profile.gender) leaveQueue(u.id);
        const oldPhoto = u.profile.photoUrl;
        if (body.photo) {
          const ph = await toWebp(decodeDataUrl(body.photo));
          patch.photoUrl = store.savePhoto(ph.buf, ph.mime);
        }
        store.updateProfile(u.id, patch);
        if (patch.photoUrl && oldPhoto !== patch.photoUrl) store.deletePhoto(oldPhoto); // 예전 사진은 남기지 않는다
        // 나이 조건이 바뀌면 대기열 매칭을 다시 본다
        tryFormRoom();
        broadcastQueue();
        return json(res, 200, meResponse(u));
      }
      // ── 생년월일 ──
      // 예전에 가입해 생년월일이 없는 회원은 처음 입력, 이미 있는 회원은 딱 한 번만 바꿀 수 있다 (그 뒤로는 고객센터)
      if (p === '/api/me/birthdate' && req.method === 'POST') {
        const u = authUser(req);
        if (!u) return json(res, 401, { error: '로그인이 필요하다' });
        const changing = !!u.profile.birthDate;
        if (changing && u.birthDateChangedAt) return json(res, 409, { error: '생년월일은 이미 한 번 바꿔서 더 바꿀 수 없어. 잘못됐다면 고객센터로 알려 줘' });
        if (userRoom.has(u.id)) return json(res, 409, { error: '게임 중에는 바꿀 수 없어' });
        const body = await readBody(req, 2 * 1024);
        if (body.adultConsent !== true) return json(res, 400, { error: '만 19세 이상 확인에 동의해 줘' });
        const b = validateBirthDate(body.birthDate, { minAge: config.minAge });
        if (changing && b.birthDate === u.profile.birthDate) return json(res, 400, { error: '지금과 같은 생년월일이야' });
        const from = u.profile.birthDate ?? null;
        if (from !== b.birthDate) {
          delete u.kcpAdult;
          kcpAdult.invalidate(u.id);
        }
        store.updateProfile(u.id, b);
        u.adultConsentAt = Date.now();
        if (changing) {
          u.birthDateChangedAt = Date.now();
          // 운영자가 볼 수 있게 바꾼 기록을 남긴다
          u.birthDateHistory = [...(u.birthDateHistory ?? []), { at: u.birthDateChangedAt, from, to: b.birthDate }];
          if (inQueue(u.id)) leaveQueue(u.id); // 나이 조건이 바뀌므로 대기열을 다시
        }
        store.persist();
        tryFormRoom();
        return json(res, 200, meResponse(u));
      }
      // ── 보상형 광고 입장 ──
      // [임시] 광고 네트워크 연결 전 모의 광고: 시작 → AD_SEC 초 뒤 완료 요청을 받아야 1회 지급 (하루 최대 AD_PER_DAY)
      // 실제 광고를 붙이면 '완료'는 광고 네트워크의 시청 완료 콜백으로 바꾼다
      if (p === '/api/ads/start' && req.method === 'POST') {
        const u = authUser(req);
        if (!u) return json(res, 401, { error: '로그인이 필요하다' });
        if (!entryStatus(u).adCanWatch) return json(res, 409, { error: `광고 입장은 하루 ${AD_PER_DAY}번까지야. 내일 다시 받을 수 있어` });
        sweep(adViews);
        const adId = shortId();
        adViews.set(adId, { userId: u.id, at: Date.now(), until: Date.now() + 10 * 60 * 1000 });
        return json(res, 200, { adId, seconds: AD_SEC });
      }
      if (p === '/api/ads/complete' && req.method === 'POST') {
        const u = authUser(req);
        if (!u) return json(res, 401, { error: '로그인이 필요하다' });
        const body = await readBody(req, 1024);
        const v = adViews.get(String(body.adId ?? ''));
        if (!v || v.userId !== u.id) return json(res, 404, { error: '광고 정보를 찾을 수 없어. 다시 시도해 줘' });
        if (Date.now() - v.at < AD_SEC * 1000 - 800) return json(res, 400, { error: '광고를 끝까지 봐야 입장이 생겨' });
        adViews.delete(String(body.adId));
        if (!earnAdEntry(u)) return json(res, 409, { error: `광고 입장은 하루 ${AD_PER_DAY}번까지야` });
        store.persist();
        metrics.adWatched(u.id);
        tryFormRoom();
        return json(res, 200, meResponse(u));
      }
      // ── 꾸미기 (명찰 색 · 채팅 글씨 색) ──
      if (p === '/api/me/style' && req.method === 'POST') {
        const u = authUser(req);
        if (!u) return json(res, 401, { error: '로그인이 필요하다' });
        const body = await readBody(req, 1024);
        const next = { ...DEFAULT_STYLE, ...(u.profile.style ?? {}) };
        for (const kind of STYLE_KINDS) {
          if (body[kind] == null) continue;
          const c = checkStyle(kind, body[kind], u);
          if (c.locked) metrics.interest(u.id, `${kind}:${body[kind]}`);
          if (!c.ok) return json(res, c.locked ? 402 : 400, { error: c.error, locked: !!c.locked });
          next[kind] = String(body[kind]);
          markUsed(u, `${kind}:${next[kind]}`); // 산 상품을 처음 장착한 때 (환불 기준)
        }
        store.updateProfile(u.id, { style: next });
        return json(res, 200, meResponse(u));
      }
      // ── 아이디 ──
      if (p === '/api/handle/check' && req.method === 'GET') {
        const me = authUser(req);
        try {
          return json(res, 200, { ok: true, handle: store.checkHandle(url.searchParams.get('h'), me?.id ?? null) });
        } catch (e) {
          return json(res, 200, { ok: false, error: e.message });
        }
      }
      if (p === '/api/me/handle' && req.method === 'POST') {
        const u = authUser(req);
        if (!u) return json(res, 401, { error: '로그인이 필요하다' });
        const body = await readBody(req, 2 * 1024);
        // 바꾸기는 7일에 한 번 (처음 정할 때는 바로)
        const wait = u.handle && u.handleAt ? u.handleAt + 7 * 24 * 3600 * 1000 - Date.now() : 0;
        const next = String(body.handle ?? '').trim().toLowerCase().replace(/^@/, '');
        if (wait > 0 && next !== u.handle) return json(res, 400, { error: `아이디는 7일에 한 번 바꿀 수 있어. ${untilText(Date.now() + wait)}부터 다시 바꿀 수 있어` });
        store.setHandle(u.id, next);
        return json(res, 200, meResponse(u));
      }
      if (p === '/api/users/find' && req.method === 'GET') {
        const u = authUser(req);
        if (!u) return json(res, 401, { error: '로그인이 필요하다' });
        // 아이디를 하나씩 넣어 보며 회원을 훑는 걸 막는다: 1분에 20번
        const now = Date.now();
        const hits = (findHits.get(u.id) ?? []).filter((t) => now - t < 60 * 1000);
        if (hits.length >= 20) return json(res, 429, { error: '너무 많이 찾고 있어. 잠깐 뒤에 다시 해 줘' });
        hits.push(now);
        findHits.set(u.id, hits);
        const t = store.byHandle(url.searchParams.get('handle'));
        if (!t || t.isBot || banOf(t) || relations.isBlocked(u.id, t.id)) return json(res, 404, { error: '그 아이디를 쓰는 사람이 없어' });
        const outgoing = relations.outgoing(u.id).some((r) => r.userId === t.id);
        const incoming = relations.incoming(u.id).some((r) => r.userId === t.id);
        return json(res, 200, {
          id: t.id, handle: t.handle, gender: t.profile.gender, photoUrl: t.profile.photoUrl,
          self: t.id === u.id, friend: relations.areFriends(u.id, t.id) && relations.canFriend(u.id, t.id), requested: outgoing, incoming,
          canFriend: t.id === u.id || relations.canFriend(u.id, t.id),
        });
      }
      // ── 신고 ──
      if (p === '/api/report' && req.method === 'POST') {
        const u = authUser(req);
        if (!u) return json(res, 401, { error: '로그인이 필요하다' });
        const body = await readBody(req, 8 * 1024);
        let target = String(body.userId ?? '');
        let roomId = null;
        let evidence = null;
        const context = ['dm', 'met', 'game'].includes(body.context) ? body.context : 'other';
        if (body.pid) {
          // 게임 중 신고: 같은 방 참가자 번호로 받는다 (상대 회원 ID 는 화면에 없다)
          roomId = userRoom.get(u.id) ?? null;
          const entry = roomId && rooms.get(roomId);
          const tp = entry?.room.participants.get(String(body.pid));
          if (!tp) return json(res, 404, { error: '신고할 참가자를 찾을 수 없어' });
          target = tp.userId;
          evidence = { alias: tp.alias, chat: entry.room.chat.filter((m) => m.from === tp.id).slice(-30).map((m) => ({ channel: m.channel, text: m.text, at: m.at })) };
        } else if (context === 'dm') {
          evidence = { messages: relations.history(u.id, target, { markRead: false }).slice(-30).map((m) => ({ from: m.from === u.id ? 'reporter' : 'target', text: m.text, at: m.at })) };
        }
        if (!store.get(target)) return json(res, 404, { error: '신고할 상대를 찾을 수 없어' });
        if (!body.pid && !relations.hasMet(u.id, target) && !relations.areFriends(u.id, target)) return json(res, 403, { error: '함께한 적 있는 사람만 신고할 수 있어' });
        try {
          const r = reports.add({ reporter: u.id, target, reason: String(body.reason ?? ''), detail: body.detail ?? '', context, roomId, evidence });
          return json(res, 200, { ok: true, id: r.id });
        } catch (e) {
          if (e instanceof ReportError) return json(res, 400, { error: e.message });
          throw e;
        }
      }
      if (p === '/api/report/reasons' && req.method === 'GET') return json(res, 200, REPORT_REASONS);
      // ── 회원 탈퇴 ──
      if (p === '/api/me/delete' && req.method === 'POST') {
        const u = authUser(req);
        if (!u) return json(res, 401, { error: '로그인이 필요하다' });
        const body = await readBody(req, 4 * 1024);
        if (body.confirm !== '탈퇴') return json(res, 400, { error: '확인 문구가 맞지 않아' });
        if (userRoom.has(u.id)) return json(res, 409, { error: '게임 중에는 탈퇴할 수 없어. 게임이 끝난 뒤 다시 해 줘' });
        leaveQueue(u.id);
        leaveParty(u.id);
        partyInvites.delete(u.id);
        for (const [to, v] of partyInvites) if (v.from === u.id) { partyInvites.delete(to); sendParty(to); }
        const touched = new Set([...(relations.friends.get(u.id) ?? []), ...relations.threadsOf(u.id).map((t) => t.userId)]);
        relations.forget(u.id);
        store.deleteUser(u.id);
        for (const id of touched) send(id, { t: 'social' });
        for (const ws of sockets.get(u.id) ?? []) ws.close(4004, 'deleted');
        sockets.delete(u.id);
        kcpAdult.invalidate(u.id);
        console.log(`[account] 탈퇴 ${u.id.slice(0, 8)}`);
        return json(res, 200, { ok: true });
      }
      // KCP result callbacks carry no session token. Bind the provider result to a short-lived request instead.
      if (p === '/api/kcp/callback') {
        if (req.method !== 'POST') return json(res, 405, { error: 'method' });
        if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type'] ?? '')) return json(res, 415, { error: 'unsupported' });
        const result = await kcpAdult.finish(await readForm(req), u => !banOf(u));
        const outcome = encodeURIComponent(result.outcome);
        const dest = result.signup
          ? (result.mobile ? '/?signup_check=' : '/kcp-return.html?signup_check=')
          : (result.mobile ? '/?adult_check=' : '/kcp-return.html?adult_check=');
        res.writeHead(303, { Location: dest + outcome, 'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
        return res.end();
      }
      if ((p === '/api/kcp/signup/start' || p === '/api/kcp/signup/status') && req.method === 'POST') {
        const body = await readBody(req, 2048);
        const ticket = typeof body.signupTicket === 'string' ? body.signupTicket : '';
        const signup = signupTickets.get(ticket);
        if (!signup || signup.until <= Date.now() || signup.completing || store.byIdentity(signup.identity.provider, signup.identity.sub)) return json(res, 401, { error: '간편 로그인을 다시 해줘.' });
        if (!kcpAdult.signupReady) return json(res, 503, { error: '휴대폰 본인확인을 시작할 수 없어. 잠시 뒤 다시 시도해 줘.' });
        if (p.endsWith('/status')) return json(res, 200, { verified: !!kcpAdult.signupProof(ticket, body.birthDate) });
        if (body.notice !== 'adult-signup-v1') return json(res, 400, { error: '본인확인 안내를 확인해 줘.' });
        try { return json(res, 200, await kcpAdult.startSignup(ticket, JSON.stringify([signup.identity.provider, signup.identity.sub]), body.birthDate, body.mobile)); }
        catch (err) {
          return json(res, err.status ?? 400, { error: err.status ? err.message : '만 19세 이상인지 생년월일을 확인해 줘.' });
        }
      }
      // 로그인 뒤 성인 인증 (서비스 이용 조건)
      if (p === '/api/kcp/adult/start' && req.method === 'POST') {
        const u = authUser(req);
        if (!u) return json(res, 401, { error: '로그인이 필요해.' });
        const body = await readBody(req, 2048);
        if (body.notice !== 'adult-gate-v1') return json(res, 400, { error: '성인 인증 안내를 읽고 동의해 줘.' });
        if (adultOk(u)) return json(res, 200, { verified: true });
        try { return json(res, 200, await kcpAdult.start(u, body.mobile, false, true)); }
        catch (err) { return json(res, err.status ?? 503, { error: err.status ? err.message : '본인확인을 시작할 수 없어.' }); }
      }
      if (p === '/api/kcp/start' && req.method === 'POST') {
        const u = authUser(req);
        if (!u) return json(res, 401, { error: '로그인이 필요해.' });
        const body = await readBody(req, 2048);
        if (body.notice !== 'adult-chat-v1') return json(res, 400, { error: '본인확인 안내를 읽고 동의해 줘.' });
        const peer = typeof body.peer === 'string' ? store.get(body.peer) : null;
        if (!peer || peer.isBot || banOf(peer) || !relations.canMessage(u.id, peer.id)) {
          return json(res, 403, { error: '1:1 대화가 가능한 상대에게만 본인확인을 시작할 수 있어.' });
        }
        if (kcpAdult.verified(u)) return json(res, 200, { verified: true });
        try { return json(res, 200, await kcpAdult.start(u, body.mobile)); }
        catch (err) { return json(res, err.status ?? 503, { error: err.status ? err.message : '본인확인을 시작할 수 없어.' }); }
      }
      // ── 친구 · 나의 인연 · 메시지 ──
      if (p.startsWith('/api/social') || p.startsWith('/api/friends') || p.startsWith('/api/messages') || p === '/api/block') {
        const u = authUser(req);
        if (!u) return json(res, 401, { error: '로그인이 필요하다' });
        try {
          if (p === '/api/social' && req.method === 'GET') return json(res, 200, socialSummary(u.id));
          // SOCIAL_FEATURES=0 일 때만 막는다
          if (!socialOn && (p.startsWith('/api/friends') || p === '/api/messages')) return json(res, 410, { error: '친구·메시지 기능은 종료됐어.' });
          if (req.method === 'GET' && p === '/api/messages') {
            const other = String(url.searchParams.get('with') ?? '');
            const peer = personCard(u.id, other);
            if (!peer) return json(res, 404, { error: '상대를 찾을 수 없어' });
            const recipient = store.get(other);
            const allowed = relations.canMessage(u.id, other) && !banOf(recipient);
            const ownOk = !kcpAdult.enforce || kcpAdult.verified(u);
            const peerOk = !kcpAdult.enforce || kcpAdult.verified(recipient);
            const list = kcpAdult.enforce && (!ownOk || relations.isBlocked(u.id, other)) ? [] :
              relations.history(u.id, other).map((m) => ({ id: m.id, mine: m.from === u.id, text: m.text, at: m.at }));
            return json(res, 200, { peer, canMessage: allowed && ownOk && peerOk, friend: relations.areFriends(u.id, other),
              matched: relations.isMatched(u.id, other), messages: list,
              verification: allowed && !ownOk ? { required: true, ...kcpAdult.status(u) } : null,
              waitingForPeer: allowed && ownOk && !peerOk });
          }
          if (req.method !== 'POST') return json(res, 405, { error: 'method' });
          const body = await readBody(req, 8 * 1024);
          // 아이디로 친구 신청: { handle }
          const byHandle = p === '/api/friends/request' && body.handle != null && body.userId == null ? store.byHandle(body.handle) : null;
          if (p === '/api/friends/request' && body.handle != null && body.userId == null && (!byHandle || byHandle.isBot || banOf(byHandle) || relations.isBlocked(u.id, byHandle.id))) return json(res, 404, { error: '그 아이디를 쓰는 사람이 없어' });
          const other = byHandle ? byHandle.id : String(body.userId ?? body.to ?? '');
          if (!store.get(other)) return json(res, 404, { error: '상대를 찾을 수 없어' });
          if (p === '/api/friends/request') {
            const r = relations.request(u.id, other, { direct: !!byHandle });
            send(other, { t: 'social' });
            return json(res, 200, r);
          }
          if (p === '/api/friends/respond') {
            const r = relations.respond(u.id, other, !!body.accept);
            send(other, { t: 'social' });
            return json(res, 200, r);
          }
          if (p === '/api/friends/cancel') {
            relations.cancel(u.id, other);
            send(other, { t: 'social' });
            return json(res, 200, { ok: true });
          }
          if ((p === '/api/friends/remove' || p === '/api/block') && partyOf(u.id)?.members.includes(other)) leaveParty(u.id);
          if (p === '/api/friends/remove') {
            relations.unfriend(u.id, other);
            send(other, { t: 'social' });
            return json(res, 200, { ok: true });
          }
          if (p === '/api/block') {
            if (body.unblock) relations.unblock(u.id, other);
            else relations.block(u.id, other);
            return json(res, 200, { ok: true });
          }
          if (p === '/api/messages') {
            if (kcpAdult.enforce && (!kcpAdult.verified(u) || !kcpAdult.verified(store.get(other)))) {
              return json(res, 403, { code: 'ADULT_VERIFICATION_REQUIRED', error: '두 사람 모두 성인인증을 마친 뒤에 메시지를 보낼 수 있어.' });
            }
            if (banOf(store.get(other))) return json(res, 403, { error: '지금은 상대에게 메시지를 보낼 수 없어.' });
            const m = relations.send(u.id, other, body.text);
            const out = (mine) => ({ t: 'dm', peer: mine ? other : u.id, message: { id: m.id, mine, text: m.text, at: m.at } });
            send(other, out(false));
            send(u.id, out(true));
            return json(res, 200, { message: { id: m.id, mine: true, text: m.text, at: m.at } });
          }
          return json(res, 404, { error: 'not found' });
        } catch (e) {
          if (e instanceof RelationError) return json(res, 400, { error: e.message });
          throw e;
        }
      }
      // ── 아이디·비밀번호 로그인 (결제 심사용 계정만) ──
      if (p === '/api/login' && req.method === 'POST') {
        const body = await readBody(req, 2048);
        const ip = String(req.headers['cf-connecting-ip'] ?? req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
        const r = reviewLogin(store, body.id, body.password, ip);
        if (!r.user) return json(res, r.status, { error: r.error });
        if (banOf(r.user)) return json(res, 403, banBody(r.user.ban));
        if (!r.user.isBot) metrics.recordMember(r.user.id, req.headers['user-agent']);
        return json(res, 200, { token: r.user.token, me: meResponse(r.user) });
      }
      // ── 간편 로그인 ──
      if ((p === '/api/auth/google' || p === '/api/auth/apple') && req.method === 'POST') {
        const body = await readBody(req, 16 * 1024);
        try {
          const ident = p.endsWith('google') ? await verifyGoogle(social, body.credential) : await verifyApple(social, body.credential);
          const r = resolveIdentity(ident, authUser(req));
          if (r.status === 200 && r.body?.me?.id) metrics.recordMember(r.body.me.id, req.headers['user-agent']);
          return json(res, r.status, r.body);
        } catch (e) {
          return json(res, 401, { error: e instanceof SocialAuthError ? e.message : '로그인 확인에 실패했어' });
        }
      }
      if (p === '/api/auth/kakao/start' && req.method === 'POST') {
        if (!social.kakaoRestKey) return json(res, 400, { error: '카카오 로그인 설정이 아직 없어' });
        sweep(kakaoStates);
        const state = shortId();
        kakaoStates.set(state, { linkUserId: authUser(req)?.id ?? null, until: Date.now() + 10 * 60 * 1000 });
        return json(res, 200, { url: kakaoAuthorizeUrl({ ...social, publicUrl: publicUrl(req) }, state) });
      }
      if (p === '/auth/kakao/callback' && req.method === 'GET') {
        const st0 = kakaoStates.get(url.searchParams.get('state') ?? '');
        kakaoStates.delete(url.searchParams.get('state') ?? '');
        let out;
        try {
          if (!st0 || st0.until < Date.now()) throw new SocialAuthError('로그인 요청이 만료됐어. 다시 시도해 줘');
          if (url.searchParams.get('error')) throw new SocialAuthError('카카오 로그인을 취소했어');
          const ident = await verifyKakaoCode({ ...social, publicUrl: publicUrl(req) }, url.searchParams.get('code'));
          out = resolveIdentity(ident, st0.linkUserId ? store.get(st0.linkUserId) : null);
        } catch (e) {
          out = { status: 401, body: { error: e instanceof SocialAuthError ? e.message : '카카오 로그인에 실패했어' } };
        }
        sweep(authResults);
        const id = shortId();
        authResults.set(id, { ...out, until: Date.now() + 5 * 60 * 1000 });
        res.writeHead(302, { Location: `/?auth=${id}`, 'Cache-Control': 'no-store' });
        return res.end();
      }
      if (p === '/api/auth/result' && req.method === 'POST') {
        const body = await readBody(req, 4096);
        const r = authResults.get(String(body.id ?? ''));
        authResults.delete(String(body.id ?? ''));
        if (!r) return json(res, 404, { error: '로그인 결과가 만료됐어. 다시 시도해 줘' });
        if (r.status === 200 && r.body?.me?.id) metrics.recordMember(r.body.me.id, req.headers['user-agent']);
        return json(res, r.status, r.body);
      }

      // ── 결제 ──
      // 계좌이체 신청: 입금자명 코드를 받아 그 이름으로 입금하면 메일 확인 후 지급
      if (p.startsWith('/api/bank/')) {
        const u = authUser(req);
        if (!u) return json(res, 401, { error: '로그인이 필요해' });
        if (p === '/api/bank/order' && req.method === 'GET') return json(res, 200, { order: bankView(pendingOf(store.orders, u.id)), bank: BANK_ACCOUNT });
        if (p === '/api/bank/order' && req.method === 'POST') {
          const body = await readBody(req, 2048);
          const prod = PRODUCTS[body.product];
          if (!prod?.onSale) return json(res, 400, { error: '신청할 수 없는 상품이야' });
          if (!adultOk(u)) return json(res, 403, { error: ADULT_MSG, needAdult: true });
          if (!BANK_ACCOUNT.number) return json(res, 503, { error: '계좌 준비 중이야' });
          let o = pendingOf(store.orders, u.id);
          if (!o || o.product !== prod.id) {
            if (o) { o.status = 'canceled'; store.saveOrder(o); }
            o = store.saveOrder({ orderId: newOrderId(), userId: u.id, product: prod.id, amount: prod.krw, goodsName: `나솔너솔 ${prod.name}`,
              mode: 'bank', depositor: newDepositor(store.orders), status: 'pending', createdAt: Date.now(), expiresAt: Date.now() + PENDING_MS,
              origin: publicUrl(req) });
            store.persist();
            mailBank('requested', o);
          } else if (!o.mailedAt) {
            // 업데이트 전에 만든 신청이면 지급 링크가 든 메일을 이번에 보낸다
            o.origin ??= publicUrl(req);
            mailBank('requested', o);
            store.saveOrder(o);
            store.persist();
          }
          return json(res, 200, { order: bankView(o) });
        }
        if (p === '/api/bank/cancel' && req.method === 'POST') {
          const o = pendingOf(store.orders, u.id);
          if (o) { o.status = 'canceled'; store.saveOrder(o); store.persist(); }
          return json(res, 200, { ok: true });
        }
        return json(res, 404, { error: 'not found' });
      }
      if (p === '/api/pay/order' && req.method === 'POST') {
        const u = authUser(req);
        if (!u) return json(res, 401, { error: '로그인이 필요하다' });
        const body = await readBody(req, 4096);
        // 상품: 꾸미기 상점('hair:pink' 등) 또는 (판매 종료) 입장권
        const item = shopItem(body.product);
        const prod = item ?? PRODUCTS[body.product];
        if (!prod) return json(res, 400, { error: '알 수 없는 상품' });
        if (!adultOk(u)) return json(res, 403, { error: ADULT_MSG, needAdult: true });
        if (!item && !prod.onSale) return json(res, 410, { error: '입장권 판매는 끝났어. 하루 무료 입장을 이용해 줘' });
        if (item && owns(u, item.kind, item.key)) return json(res, 409, { error: '이미 갖고 있어' });
        const realPay = !!(pay.clientKey && pay.secretKey);
        if (!realPay && !payMock) return json(res, 503, { error: '계좌이체로 신청해 줘' });
        // 결제한 입장권이 사라지지 않도록, 실제 결제는 간편 로그인 계정이 연결된 사람만
        if (realPay && !(u.identities ?? []).length) return json(res, 403, { error: '결제 전에 카카오·구글·애플 계정을 연결해 줘', needLink: true });
        const order = store.saveOrder({ orderId: newOrderId(), userId: u.id, product: prod.id, amount: prod.krw, goodsName: `나솔너솔 ${prod.name}`, status: 'ready', createdAt: Date.now(), mode: realPay ? 'toss' : 'mock' });
        return json(res, 200, {
          orderId: order.orderId,
          amount: order.amount,
          goodsName: order.goodsName,
          toss: realPay ? { clientKey: pay.clientKey, jsUrl: pay.jsUrl, test: pay.test,
            successUrl: `${publicUrl(req)}/pay/toss/success`, failUrl: `${publicUrl(req)}/pay/toss/fail` } : null,
          mock: !realPay,
        });
      }
      if (p === '/api/pay/mock' && req.method === 'POST') {
        if (!payMock) return json(res, 403, { error: '모의 결제 꺼짐' });
        const u = authUser(req);
        const body = await readBody(req, 4096);
        const o = store.orders.get(String(body.orderId ?? ''));
        if (!u || !o || o.userId !== u.id || o.mode !== 'mock') return json(res, 404, { error: '주문을 찾을 수 없어' });
        if (o.status !== 'paid') {
          grantOrder(u, o);
          metrics.paid(u.id, o.product);
          o.status = 'paid';
          o.paidAt = Date.now();
          store.saveOrder(o);
          store.persist();
        }
        return json(res, 200, { ok: true, me: meResponse(u) });
      }
      // 토스 결제위젯: 결제 인증이 끝나면 브라우저가 여기로 돌아온다 (GET ?paymentKey&orderId&amount)
      if (p === '/pay/toss/success' && req.method === 'GET') {
        const q = url.searchParams;
        const o = store.orders.get(String(q.get('orderId') ?? ''));
        let to = '/?pay=fail';
        try {
          if (!o || o.mode !== 'toss') throw new Error('주문 없음');
          if (o.status === 'paid') to = `/?pay=ok&order=${o.orderId}`;
          else {
            if (o.status === 'confirming') throw new Error('승인 처리 중');
            if (Number(q.get('amount')) !== o.amount) throw new Error('금액 불일치');
            o.status = 'confirming';
            const paymentKey = String(q.get('paymentKey') ?? '').slice(0, 200);
            const r = await tossConfirm(pay, { paymentKey, orderId: o.orderId, amount: o.amount });
            const u = store.get(o.userId);
            grantOrder(u, o);
            metrics.paid(u.id, o.product);
            Object.assign(o, { status: 'paid', paidAt: Date.now(), paymentKey, method: r.method ?? null, receiptUrl: r.receipt?.url ?? null });
            store.saveOrder(o);
            store.persist();
            to = `/?pay=ok&order=${o.orderId}`;
          }
        } catch (e) {
          if (o && o.status !== 'paid') {
            o.status = 'error';
            o.failMsg = String(e.message).slice(0, 120);
            store.saveOrder(o);
          }
          console.error('[pay] 승인 실패', q.get('orderId'), e.message);
        }
        res.writeHead(303, { Location: to, 'Cache-Control': 'no-store' });
        return res.end();
      }
      if (p === '/pay/toss/fail' && req.method === 'GET') {
        const q = url.searchParams;
        const o = store.orders.get(String(q.get('orderId') ?? ''));
        const code = String(q.get('code') ?? '');
        if (o && o.mode === 'toss' && o.status === 'ready') {
          o.status = 'failed';
          o.failMsg = `${code} ${String(q.get('message') ?? '')}`.slice(0, 120);
          store.saveOrder(o);
        }
        res.writeHead(303, { Location: code === 'PAY_PROCESS_CANCELED' ? '/?pay=cancel' : '/?pay=fail', 'Cache-Control': 'no-store' });
        return res.end();
      }

      if (p === '/api/info') {
        if (req.method === 'GET') metrics.recordVisit(req, { countView: true });
        return json(res, 200, {
          devTools,
          botFill: botFill && !managed,
          timeScale,
          estimateMinutes: estimateMinutes(config),
          dateRounds: config.randomDate.enabled ? 4 : 3,
          slots: config.slots,
          modes: Object.fromEntries(Object.entries(GAME_MODES).map(([m, x]) => [m, { label: x.label, slots: modeCfg[m].slots, minutes: estimateMinutes(modeCfg[m]) }])),
          minAge: config.minAge,
          adultConsentText: ADULT_CONSENT_TEXT,
          signupKcp: { required: kcpAdult.signupRequired, available: kcpAdult.signupReady },
          voice: rtVoice ? 'sfu' : 'mock',
          auth: {
            google: social.googleClientIds[0] ?? null,
            kakao: !!(social.kakaoRestKey && social.kakaoAppId),
            apple: social.appleAudiences[0] ?? null,
          },
          social: socialOn,
          pay: { bank: BANK_ACCOUNT.number ? BANK_ACCOUNT : null, toss: !!(pay.clientKey && pay.secretKey), test: pay.test, mock: payMock && !(pay.clientKey && pay.secretKey), products: Object.values(PRODUCTS).filter((x) => x.onSale) },
          styles: { name: NAME_STYLES, chat: CHAT_STYLES, hair: HAIR_COLORS, outfit: OUTFIT_COLORS, pants: PANTS_COLORS },
          shop: catalog(),
          // 자동 업데이트가 게임 중에는 재시작하지 않도록: 사람이 들어 있는 진행 중인 방 수
          managedCapacity:managed,
          activeRooms: [...rooms.values()].filter(({room})=>room.phase!=='ended' &&
            (managed || [...room.participants.values()].some(p=>!p.isBot && p.connected))).length,
          ...(managed ? {updateSafe:queue.length===0 && [...rooms.values()].every(e=>e.room.phase==='ended') &&
            ids.every(id=>{const p=gates.get(id).policy;return !p.enabled || p.blocked || p.maintenance;})} : {}),
        });
      }
      if (p === '/api/dev/fill-bots' && req.method === 'POST') {
        if (!botFill) return json(res, 404, { error: 'not found' });
        if (managed) return json(res, 403, { error: '관리 서버에서는 봇 채우기 제한' });
        dropWaitingBots();
        // 사람 대기자가 고른 모드에 맞춰 채운다 (여러 모드면 먼저 온 사람 기준)
        const mode = modeOf(queue[0]?.mode);
        const humans = queue.filter((q) => modeOf(q.mode) === mode);
        // 시험용이므로 기다리는 사람들끼리 나이 조건이 안 맞아도 한 방에서 시작한다 (회원 프로필은 그대로)
        for (const q of humans) q.anyAge = true;
        const g = { male: 0, female: 0 };
        for (const q of humans) g[q.gender]++;
        for (const gender of ['male', 'female']) {
          for (let i = g[gender]; i < modeCfg[mode].slots[gender]; i++) {
            const n = ++botSeq;
            const prof = botProfile(gender, n);
            prof.photoUrl = store.savePhoto(botPhotoSvg(prof.botLabel, n), 'image/svg+xml');
            const bot = store.createUser(prof, { isBot: true });
            queue.push({ userId: bot.id, mode, gender, at: Date.now() });
          }
        }
        tryFormRoom();
        const started = humans.some((q) => !queue.includes(q));
        for (const q of humans) delete q.anyAge;
        dropWaitingBots();
        broadcastQueue();
        return json(res, 200, { ok: true, started });
      }
      if (p.startsWith('/photos/')) {
        const ph = store.getPhoto(p.slice(8));
        if (!ph) return json(res, 404, { error: 'not found' });
        res.writeHead(200, { 'Content-Type': ph.mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
        return res.end(ph.buf);
      }
      if (p.startsWith('/vendor/three-addons/')) {
        // three/examples/jsm (GLTFLoader 등). 경로 밖으로 나가지 못하게 정규화
        const base = path.join(ROOT, 'node_modules', 'three', 'examples', 'jsm');
        const f = path.normalize(path.join(base, p.slice('/vendor/three-addons/'.length)));
        if (!f.startsWith(base + path.sep) || !/\.(js|wasm)$/.test(f)) return json(res, 403, { error: 'forbidden' });
        return serveFile(res, f, 'public, max-age=31536000, immutable');
      }
      if (p.startsWith('/vendor/three/')) {
        const f = path.join(THREE, path.basename(p));
        return serveFile(res, f, 'public, max-age=31536000, immutable');
      }
      // 정적 파일
      const rel = p === '/' ? '/index.html' : p;
      const f = path.normalize(path.join(STATIC, rel));
      if (!f.startsWith(STATIC)) return json(res, 403, { error: 'forbidden' });
      // 앱 코드(html·js·css·json)는 항상 최신을 확인 (Cloudflare·브라우저가 옛 코드를 붙잡지 않게). 아이콘·이미지만 캐시
      const cache = /\.(html|js|css|json|webmanifest)$/.test(rel) ? 'no-cache' : 'public, max-age=3600';
      return serveFile(res, f, cache);
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  });

  // ── WebSocket ───────────────────────────────────────
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
  wss.on('connection', (ws, req) => {
    const wsUa = String(req?.headers?.['user-agent'] ?? '');
    let user = null;
    const hello = setTimeout(() => ws.close(4001, 'no hello'), 5000);

    ws.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (msg.t === 'ping') return ws.send(JSON.stringify({ t: 'pong', c: msg.c, s: Date.now() }));
      if (!user) {
        if (msg.t !== 'hello') return;
        user = store.byToken(msg.token);
        clearTimeout(hello);
        if (!user) return ws.close(4003, 'bad token');
        if (banOf(user)) {
          ws.send(JSON.stringify({ t: 'banned', ...banBody(user.ban).banned }));
          const u0 = user;
          user = null;
          return ws.close(4005, `banned ${u0.id.slice(0, 4)}`);
        }
        ws.outdated = !!clientBuild && /Mozilla/.test(wsUa) && msg.build !== clientBuild; // 브라우저 화면만 본다
        ws.vid = typeof msg.vid === 'string' && msg.vid ? msg.vid.slice(0, 64) : crypto.randomUUID(); // 어느 화면인지 (음성은 한 화면만 쓴다)
        if (!sockets.has(user.id)) sockets.set(user.id, new Set());
        sockets.get(user.id).add(ws);
        if (!user.isBot) metrics.recordMember(user.id, wsUa);
        ws.send(JSON.stringify({ t: 'welcome', me: meResponse(user), ...(ws.outdated ? { update: clientBuild } : {}) }));
        clearTimeout(partyGrace.get(user.id));
        partyGrace.delete(user.id);
        sendParty(user.id);
        const rid = userRoom.get(user.id);
        if (rid && rooms.has(rid)) {
          // 재접속: 서버 최신 단계로 복구
          const { room, worker, views } = rooms.get(rid);
          const pid = room.pidOfUser(user.id);
          room.setConnected(pid, true);
          if(worker) {
            if(room.phase==='ended' && views.has(user.id)) send(user.id,{t:'state',view:views.get(user.id)});
            else worker.write({kind:'connected',id:rid,pid,connected:true});
          } else sendState(room, room.participants.get(pid));
        } else {
          ws.send(JSON.stringify({ t: 'queue', status: queueStatus(user.id) }));
        }
        return;
      }
      if (msg.t === 'queue.join' && ws.outdated) return ws.send(JSON.stringify({ t: 'queueError', error: '새 버전이 나왔어. 페이지를 새로고침한 뒤 다시 들어와 줘', update: clientBuild }));
      if (msg.t === 'queue.join') return joinQueue(user, msg.serverId, msg.mode);
      if (msg.t === 'queue.leave') return leaveQueue(user.id);
      if (msg.t === 'park.sync') return park.sync(user.id);
      if (msg.t === 'park.move') return park.move(user.id, msg);
      if (msg.t === 'park.jump') return park.jump(user.id);
      if (msg.t === 'park.chat') return park.chat(user.id, msg.text);
      if (msg.t === 'park.pick') return park.pick(user.id);
      if (msg.t === 'park.drop') return park.drop(user.id);
      if (msg.t === 'park.attack') return park.attack(user.id, msg);
      if (msg.t === 'park.block') return park.block(user.id, msg.on);
      if (msg.t === 'party.invite' || msg.t === 'party.respond' || msg.t === 'party.leave') {
        try {
          if (msg.t === 'party.invite' && !socialOn) throw new PartyError('친구와 함께 입장 기능은 종료됐어.'); // 친구 기능 종료
          if (msg.t === 'party.invite') partyInvite(user.id, String(msg.to ?? ''));
          if (msg.t === 'party.respond') partyRespond(user.id, !!msg.accept);
          if (msg.t === 'party.leave') leaveParty(user.id);
        } catch (e) {
          if (!(e instanceof PartyError)) throw e;
          send(user.id, { t: 'partyNote', text: e.message, error: true });
          sendParty(user.id);
        }
        return;
      }
      if (msg.t === 'act') {
        const rid = userRoom.get(user.id);
        const entry = rid && rooms.get(rid);
        if (!entry) return ws.send(JSON.stringify({ t: 'ack', reqId: msg.reqId, ok: false, error: '진행 중인 방이 없다' }));
        const pid = entry.room.pidOfUser(user.id);
        const r = entry.worker ? await entry.worker.action(rid,pid,msg.action ?? {}) : entry.room.handle(pid, msg.action ?? {});
        if(ws.readyState===1) ws.send(JSON.stringify({ t: 'ack', reqId: msg.reqId, ok: r.ok, error: r.error }));
      }
      if (msg.t === 'voice') {
        // 실제 음성 SDP 교환. 권한은 서버가 지금 단계 기준으로 다시 확인한다
        if (rtVoice) rtVoice.handle(user.id, msg, voicePermFor(user.id), ws.vid);
        return;
      }
      if (msg.t === 'dev') {
        if (!devTools) return;
        const entry = rooms.get(userRoom.get(user.id));
        if (!entry || entry.worker) return;
        if (msg.op === 'skip') entry.room.devSkip();
        if (msg.op === 'speed') entry.room.devSetSpeed(msg.scale);
        return;
      }
      if (msg.t === 'clientLog') {
        // 화면이 죽었다 다시 열림·그래픽 끊김·화면 꺼짐 같은 폰 문제의 원인을 알기 위한 짧은 기록 (연결마다 최대 30줄)
        ws.logN = (ws.logN ?? 0) + 1;
        if (ws.logN > 30 || !['crashed', 'gfx-lost', 'hidden', 'shown'].includes(msg.kind)) return;
        const info = Object.entries(msg.info && typeof msg.info === 'object' ? msg.info : {}).slice(0, 16)
          .map(([k, v]) => `${String(k).replace(/\W/g, '').slice(0, 10)}=${String(v).replace(/[^\w.:-]/g, '').slice(0, 24)}`).join(' ');
        const browser = /(SamsungBrowser|CriOS|KAKAOTALK|Chrome|Version)\/[\d.]+/.exec(wsUa)?.[0] ?? '?';
        console.log(`[client] ${userRoom.get(user.id) ?? '-'} ${user.id.slice(0, 4)} ${msg.kind} ${browser} ${info}`);
        return;
      }
      if (msg.t === 'leaveResult') {
        // 결과 발표 이후(결과·연락처·끝)에는 언제든 결과 화면을 닫고 대기 화면으로 돌아갈 수 있다
        // (무단 이탈 확인은 결과 발표가 시작될 때 이미 끝났으므로 기록되지 않는다)
        const rid = userRoom.get(user.id);
        if (rid && ['result', 'contact', 'ended'].includes(rooms.get(rid)?.room.phase)) {
          userRoom.delete(user.id);
          rtVoice?.drop(user.id);
          ws.send(JSON.stringify({ t: 'queue', status: queueStatus(user.id) }));
        }
      }
    });

    ws.on('close', () => {
      clearTimeout(hello);
      if (!user) return;
      const set = sockets.get(user.id);
      set?.delete(ws);
      // 음성을 쓰던 화면이 닫혔으면 남은 화면으로 넘긴다 (같은 화면이 다시 연결한 것이면 그대로)
      if (![...(set ?? [])].some((x) => x.vid === ws.vid)) rtVoice?.leave(user.id, ws.vid);
      if (set && set.size === 0) {
        sockets.delete(user.id);
        // 실제 음성: 브라우저 연결이 사라졌으니 SFU 트랙을 닫는다 (다시 들어오면 새로 연결)
        rtVoice?.drop(user.id);
        // [임시] 대기열에 있던 사람은 연결이 끊기면 대기열에서 뺀다 (동반 일행도 함께)
        if (!userRoom.has(user.id)) leaveQueue(user.id);
        // 동반 입장: 새로고침 정도는 기다려 주고, 30초 넘게 안 돌아오면 해산
        const uid = user.id;
        if (partyOf(uid) || partyInvites.has(uid)) {
          clearTimeout(partyGrace.get(uid));
          partyGrace.set(uid, setTimeout(() => {
            partyGrace.delete(uid);
            if (isOnline(uid)) return;
            partyInvites.delete(uid);
            if (!userRoom.has(uid)) leaveParty(uid);
          }, 30 * 1000).unref());
        }
        const rid = userRoom.get(user.id);
        if (rid && rooms.has(rid)) {
          const { room, worker } = rooms.get(rid);
          const pid=room.pidOfUser(user.id);
          room.setConnected(pid,false);
          worker?.write({kind:'connected',id:rid,pid,connected:false});
        }
      }
    });
  });

  return {
    server,
    rooms,
    store,
    rel: relations,
    ...(opts.dataDir === null && opts.kcpProvider ? { fixtureResolveIdentity: resolveIdentity } : {}),
    reports,
    metrics,
    voice,
    rtVoice,
    config,
    listen(port, host = opts.dataDir === null ? '127.0.0.1' : undefined) {
      return new Promise((r) => server.listen(port, host, () => r(server.address().port)));
    },
    close() {
      shuttingDown=true;
      stopBankMail();
      notifyMail.stop();
      for(const timer of restartTimers.values()) clearTimeout(timer);
      clearInterval(loop);
      clearTimeout(queueUpdate);
      metrics.flush();
      for(const worker of workers.values()) worker.stop();
      wss.close();
      server.close();
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const app = createServer();
  const port = await app.listen(Number(process.env.PORT || 8080));
  // 재시작(배포) 때 모아 둔 지표를 잃지 않게
  for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { try { app.metrics.flush(); } catch {} process.exit(0); });
  console.log(`나솔너솔 시제품 서버 http://localhost:${port}  (배속 ${process.env.TIME_SCALE || 1}, 개발도구 ${process.env.DEV_TOOLS === '1' ? 'ON' : 'OFF'}, 음성: ${app.rtVoice ? 'Cloudflare SFU' : '모의'})`);
}
