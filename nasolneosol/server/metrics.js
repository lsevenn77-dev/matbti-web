// 수익구조 판단용 지표 (하루 단위, 한국 날짜 기준). data/metrics.json 에 저장, 최근 60일만 보관.
// 1) 1인당 하루 판수   2) 입장권 없음 화면 → 결제 / 그냥 떠남   3) 방이 다 차는 데 걸린 시간
// 회원 ID 는 같은 사람을 하루에 한 번만 세려고 날짜별로만 들고 있고, 관리자에게는 숫자 합계만 보여 준다.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { kstDay } from './wallet.js';

const KEEP_DAYS = 60;
const DAY_MS = 24 * 3600 * 1000;
const MAX_DAILY_KEYS = 100000;
const BOT_UA_RE = /bot\b|crawl|spider|slurp|curl\/|wget\/|python-|httpie|^node$|^undici|axios\/|go-http-client|java\/|libwww|facebookexternalhit|kakaotalk-scrap|slackbot|discordbot|telegrambot|whatsapp|headlesschrome|playwright|puppeteer|lighthouse|pagespeed|uptime|monitor|pingdom|statuscake|healthcheck|chatgpt|oai-search|anthropic|claudebot|bytespider|petalbot|semrush|ahrefs|mj12bot|dotbot|yandex|bingpreview|applebot|googlebot|naver|yeti|daumoa|postman|insomnia|cf-worker|exauser/i;

export function detectPlatform(ua = '') {
  const s = String(ua ?? '');
  if (/android/i.test(s)) return 'android';
  if (/iphone|ipad|ipod|\bios\b/i.test(s)) return 'ios';
  if (/windows|macintosh|mac os x|linux|cros/i.test(s)) return 'pc';
  return 'other';
}

export function isBotUserAgent(ua = '') {
  const s = String(ua ?? '').trim();
  return s.length < 8 || BOT_UA_RE.test(s);
}

export function clientIp(req) {
  return String(req?.headers?.['cf-connecting-ip'] ?? req?.headers?.['x-forwarded-for'] ?? req?.headers?.['x-real-ip'] ?? req?.socket?.remoteAddress ?? '')
    .split(',')[0]
    .trim();
}

export function isLoopbackIp(ip) {
  return !ip || ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function loadSalt(dir) {
  if (!dir) return crypto.randomBytes(32).toString('hex');
  const saltFile = path.join(dir, '.metrics-salt');
  try {
    const existing = fs.readFileSync(saltFile, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch {}
  const fresh = crypto.randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(saltFile, fresh, { mode: 0o600 });
  } catch {}
  return fresh;
}

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export class Metrics {
  constructor(dir, { now = Date.now } = {}) {
    this.file = dir ? path.join(dir, 'metrics.json') : null;
    this.salt = loadSalt(dir);
    this.now = now;
    this.days = {};
    if (this.file && fs.existsSync(this.file)) {
      try { this.days = JSON.parse(fs.readFileSync(this.file, 'utf8')).days ?? {}; } catch { this.days = {}; }
    }
    this.timer = null;
  }

  day(at = this.now()) {
    const k = kstDay(at);
    this.days[k] ??= { plays: {}, wall: {}, wallPaid: {}, paid: {}, rooms: [] };
    this.days[k].ads ??= {};
    this.days[k].interest ??= {};
    this.days[k].visitors ??= {};
    this.days[k].memberVisits ??= {};
    this.days[k].views ??= 0;
    return this.days[k];
  }

  // 자주 바뀌니 바로 쓰지 않고 몇 초 모아서 저장
  save() {
    if (!this.file || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const keys = Object.keys(this.days).sort();
      for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_DAYS))) delete this.days[k];
      fs.writeFileSync(this.file + '.tmp', JSON.stringify({ days: this.days }));
      fs.renameSync(this.file + '.tmp', this.file);
    }, 3000);
    this.timer.unref?.();
  }

  flush() {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
    if (this.file) {
      fs.writeFileSync(this.file + '.tmp', JSON.stringify({ days: this.days }));
      fs.renameSync(this.file + '.tmp', this.file);
    }
  }

  /**
   * 방 시작
   * @param {{ humans: { userId: string, at: number }[], bots: number }} r  humans: 사람 참가자와 대기열에 들어온 시각
   */
  roomStarted({ humans, bots }) {
    const t = this.now();
    const d = this.day(t);
    for (const h of humans) d.plays[h.userId] = (d.plays[h.userId] ?? 0) + 1;
    if (humans.length) {
      const waits = humans.map((h) => Math.max(0, t - h.at));
      d.rooms.push({ at: t, fillMs: Math.max(...waits), medianWaitMs: median(waits), humans: humans.length, bots });
      if (d.rooms.length > 2000) d.rooms.shift();
    }
    this.save();
  }

  /** 입장권이 없어 대기열에 못 들어감 */
  entryWall(userId) {
    const d = this.day();
    d.wall[userId] = (d.wall[userId] ?? 0) + 1;
    this.save();
  }

  /** 결제 완료. 같은 날 입장권 없음 화면을 본 사람이면 '막힌 뒤 결제'로 센다 */
  paid(userId, product) {
    const d = this.day();
    d.paid[userId] = [...(d.paid[userId] ?? []), product];
    if (d.wall[userId]) d.wallPaid[userId] = true;
    this.save();
  }

  /** 보상형 광고를 끝까지 봄 */
  adWatched(userId) {
    const d = this.day();
    d.ads[userId] = (d.ads[userId] ?? 0) + 1;
    this.save();
  }

  /** 아직 준비 중인 유료 꾸미기를 골라 봄 (가짜 문 테스트) — 항목별로 사람 수를 센다 */
  interest(userId, item) {
    const d = this.day();
    (d.interest[item] ??= {})[userId] = true;
    this.save();
  }

  /** 웹/PWA 방문자 기록 (IP 원문은 저장하지 않고 일방향 해시만 보관) */
  recordVisit(req, { countView = false } = {}) {
    const ip = clientIp(req);
    if (isLoopbackIp(ip)) return;
    const purpose = String(req?.headers?.purpose ?? req?.headers?.['sec-purpose'] ?? '');
    if (/prefetch/i.test(purpose)) return;
    if (String(req?.headers?.['sec-fetch-mode'] ?? '') === 'navigate') return;
    if (String(req?.headers?.referer ?? '').includes('/admin')) return;
    const ua = String(req?.headers?.['user-agent'] ?? '');
    if (isBotUserAgent(ua)) return;
    const platform = detectPlatform(ua);
    const key = crypto.createHmac('sha256', this.salt).update(`${ip}|${ua.slice(0, 256)}`).digest('base64url').slice(0, 24);
    const d = this.day();
    let changed = false;
    if (!d.visitors[key] && Object.keys(d.visitors).length < MAX_DAILY_KEYS) {
      d.visitors[key] = platform;
      changed = true;
    }
    if (countView) {
      d.views = (d.views ?? 0) + 1;
      changed = true;
    }
    if (changed) this.save();
  }

  /** 로그인한 사람 회원 방문 기록 (봇 제외) */
  recordMember(userId, ua = '') {
    if (!userId) return;
    const platform = detectPlatform(ua);
    const d = this.day();
    if (d.memberVisits[userId] !== platform && (d.memberVisits[userId] || Object.keys(d.memberVisits).length < MAX_DAILY_KEYS)) {
      d.memberVisits[userId] = platform;
      this.save();
    }
  }

  /** 기간 내 중복 제외 방문자 집계 (fromDay, toDay 모두 'YYYY-MM-DD' 포함) */
  rangeVisitors(fromDay, toDay) {
    const seen = new Map();
    const members = new Set();
    let views = 0;
    for (const [k, d] of Object.entries(this.days)) {
      if (k < fromDay || k > toDay) continue;
      for (const [vk, plat] of Object.entries(d.visitors ?? {})) {
        if (!seen.has(vk)) seen.set(vk, plat);
      }
      for (const uid of Object.keys(d.memberVisits ?? {})) members.add(uid);
      views += Number(d.views ?? 0);
    }
    const out = { total: seen.size, android: 0, ios: 0, pc: 0, other: 0, members: members.size, views };
    for (const plat of seen.values()) {
      if (plat === 'android' || plat === 'ios' || plat === 'pc') out[plat] += 1;
      else out.other += 1;
    }
    return out;
  }

  /** 최근 n일 요약 (최신 날짜부터). 숫자만 돌려준다 */
  summary(n = 14) {
    const out = [];
    for (const k of Object.keys(this.days).sort().reverse().slice(0, n)) {
      const d = this.days[k];
      const counts = Object.values(d.plays);
      const realRooms = d.rooms.filter((r) => r.bots === 0);
      const wallUsers = Object.keys(d.wall).length;
      const wallPaid = Object.keys(d.wallPaid).length;
      out.push({
        day: k,
        players: counts.length,
        games: counts.reduce((a, b) => a + b, 0),
        perUser: { one: counts.filter((c) => c === 1).length, two: counts.filter((c) => c === 2).length, threePlus: counts.filter((c) => c >= 3).length },
        wallUsers,
        wallPaid,
        wallLeft: wallUsers - wallPaid,
        payers: Object.keys(d.paid).length,
        rooms: d.rooms.length,
        realRooms: realRooms.length,
        fillMedianMs: median(realRooms.map((r) => r.fillMs)),
        waitMedianMs: median(realRooms.map((r) => r.medianWaitMs)),
        adViewers: Object.keys(d.ads ?? {}).length,
        adViews: Object.values(d.ads ?? {}).reduce((a, b) => a + b, 0),
        interest: Object.fromEntries(Object.entries(d.interest ?? {}).map(([k, v]) => [k, Object.keys(v).length])),
        botRoomFillMedianMs: median(d.rooms.filter((r) => r.bots > 0).map((r) => r.fillMs)),
        ...(() => {
          const v = this.rangeVisitors(k, k);
          return {
            visitors: v.total,
            visitorsByPlatform: { android: v.android, ios: v.ios, pc: v.pc, other: v.other },
            memberVisits: v.members,
            views: v.views,
          };
        })(),
      });
    }
    return out;
  }

  /** 워크보드 대시보드용 집계 스냅샷 (숫자만 반환) */
  workboardSnapshot({ users = [], onlineMembers = 0, connections = 0, queue = 0, rooms = 0, reportsOpen = 0, serverStatus = '정상' } = {}) {
    const t = this.now();
    const today = kstDay(t);
    const yesterday = kstDay(t - DAY_MS);
    const since7 = kstDay(t - 6 * DAY_MS);
    const since30 = kstDay(t - 29 * DAY_MS);

    const trackedDays = Object.entries(this.days)
      .filter(([, d]) => Object.keys(d.visitors ?? {}).length > 0 || Object.keys(d.memberVisits ?? {}).length > 0)
      .map(([k]) => k)
      .sort();

    const daily = [];
    for (let i = 0; i < 14; i++) {
      const day = kstDay(t - i * DAY_MS);
      const d = this.days[day];
      const v = this.rangeVisitors(day, day);
      const counts = d ? Object.values(d.plays ?? {}) : [];
      daily.push({
        day,
        ...v,
        players: counts.length,
        games: counts.reduce((a, b) => a + b, 0),
        rooms: d?.rooms?.length ?? 0,
      });
    }

    let newToday = 0;
    let new7d = 0;
    for (const u of users) {
      if (!u || u.isBot || !u.createdAt) continue;
      const cd = kstDay(u.createdAt);
      if (cd === today) newToday += 1;
      if (cd >= since7 && cd <= today) new7d += 1;
    }

    return {
      generated_at: new Date(t).toISOString(),
      today,
      tracking_started_at: trackedDays[0] ?? today,
      today_visitors: this.rangeVisitors(today, today),
      yesterday_visitors: this.rangeVisitors(yesterday, yesterday),
      visitors_7d: this.rangeVisitors(since7, today),
      visitors_30d: this.rangeVisitors(since30, today),
      daily,
      online: { members: onlineMembers, connections, queue, rooms },
      users: { total: users.filter((u) => u && !u.isBot).length, new_today: newToday, new_7d: new7d },
      reports_open: reportsOpen,
      server_status: serverStatus,
    };
  }
}
