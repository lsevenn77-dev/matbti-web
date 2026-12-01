// 수익구조 판단용 지표 (하루 단위, 한국 날짜 기준). data/metrics.json 에 저장, 최근 60일만 보관.
// 1) 1인당 하루 판수   2) 입장권 없음 화면 → 결제 / 그냥 떠남   3) 방이 다 차는 데 걸린 시간
// 회원 ID 는 같은 사람을 하루에 한 번만 세려고 날짜별로만 들고 있고, 관리자에게는 숫자 합계만 보여 준다.
import fs from 'node:fs';
import path from 'node:path';
import { kstDay } from './wallet.js';

const KEEP_DAYS = 60;
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export class Metrics {
  constructor(dir, { now = Date.now } = {}) {
    this.file = dir ? path.join(dir, 'metrics.json') : null;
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
      });
    }
    return out;
  }
}
