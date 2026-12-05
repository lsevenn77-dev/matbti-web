// 매칭 대기열 (설계서 5절)
//
// - 대화 언어 × 통화 모드마다 대기열 하나: zset mq:{lang}:{mode} (점수 = 들어온 시각 ms), 회원 정보는 hash mu:{userId} {lang, mode, role, region, ts}
// - 모드: public(공개, 구경 허용) / private_intense(비공개, 격한 감정 표현에 서로 합의). 같은 모드끼리만 맞춘다
// - 상황(장면)은 고르지 않는다. 늘 무작위 (UI 결정 2026-12-05)
// - 역할 번갈아 하기: 지난 통화에서 진상이었으면 이번엔 응대를 원한다(role). 원하는 역할이 서로 맞는 사람을 먼저 찾고,
//   들어온 지 roleFirstMs(기본 5초) 가 지나면 역할이 겹쳐도 맞춘다 (그때는 한쪽이 원하지 않은 역할을 맡는다)
// - 들어온 지 regionFirstMs(기본 3초) 안에는 같은 지역끼리만. 그 뒤로는 지역을 가리지 않는다
// - 서로 차단했거나, 최근 cooldownMs 안에 만난 사이는 맞추지 않는다 (set mx:{userId})
// - 찾기와 두 사람 빼기는 Lua 스크립트 하나로 원자적으로 한다. 서버가 여러 대여도 같은 사람이 두 번 맞지 않는다

import { Redis } from 'ioredis';

export type RolePref = 'customer' | 'staff' | null;

export interface MatchConfig {
  regionFirstMs: number;
  roleFirstMs: number;
  /** 한 번 볼 때 살펴볼 최대 대기자 수 (오래 기다린 순) */
  scanLimit: number;
  /** 같은 사람과 다시 만나지 않는 시간 */
  cooldownMs: number;
}

export const DEFAULT_MATCH: MatchConfig = { regionFirstMs: 3000, roleFirstMs: 5000, scanLimit: 200, cooldownMs: 30 * 60_000 };

export type CallMode = 'public' | 'private_intense';
export const CALL_MODES: CallMode[] = ['public', 'private_intense'];

/** 대기열 이름 (언어 × 모드) */
export const queueOf = (lang: string, mode: CallMode) => `${lang}:${mode}`;

export interface Ticket {
  userId: string;
  lang: string;
  mode: CallMode;
  region: string;
  /** 이번에 원하는 역할 (null = 상관없음) */
  role: RolePref;
}

export interface Pair {
  a: Ticket & { waitedMs: number };
  b: Ticket & { waitedMs: number };
}

// ARGV: userId, queue(lang:mode), role('' = 상관없음), region, now, regionFirstMs, roleFirstMs, scanLimit, enqueueIfNone('1'/'0'), lang, mode
// 반환: 상대 userId, '' (못 찾고 대기열에 넣음/남김) 또는 'gone' (대기열에 없는 사람을 다시 맞추려 함)
// 고르는 순서: 같은 지역 + 역할 맞음 > 역할 맞음 > 같은 지역 > 나머지 (같으면 오래 기다린 사람). 제한 시간 안에는 조건을 지킨다
const MATCH_LUA = `
local uid, queue, role, region = ARGV[1], ARGV[2], ARGV[3], ARGV[4]
local lang, mode = ARGV[10], ARGV[11]
local now, rfirst, rolefirst, limit, enqueue = tonumber(ARGV[5]), tonumber(ARGV[6]), tonumber(ARGV[7]), tonumber(ARGV[8]), ARGV[9]
local q = 'mq:' .. queue
local myTs = now
local mine = redis.call('ZSCORE', q, uid)
if mine then
  myTs = tonumber(mine)
elseif enqueue ~= '1' then
  return 'gone'
end
local cands = redis.call('ZRANGE', q, 0, limit - 1)
local best, bestScore = nil, -1
for _, c in ipairs(cands) do
  if c ~= uid then
    local h = redis.call('HMGET', 'mu:' .. c, 'role', 'region', 'ts')
    local cRole, cr, cts = h[1] or '', h[2] or '', tonumber(h[3] or now)
    local blocked = redis.call('SISMEMBER', 'mx:' .. uid, c) == 1 or redis.call('SISMEMBER', 'mx:' .. c, uid) == 1
    if not blocked then
      local sameRegion = (cr == region)
      local roleOk = (role == '' or cRole == '' or role ~= cRole)
      local regionFresh = (now - myTs < rfirst) and (now - cts < rfirst)
      local roleFresh = (now - myTs < rolefirst) and (now - cts < rolefirst)
      if (sameRegion or not regionFresh) and (roleOk or not roleFresh) then
        local score = (sameRegion and 2 or 0) + (roleOk and 1 or 0)
        if score > bestScore then
          best, bestScore = c, score
          if score == 3 then break end
        end
      end
    end
  end
end
if best then
  redis.call('ZREM', q, uid, best)
  redis.call('DEL', 'mu:' .. uid)
  return best
end
if not mine then
  redis.call('ZADD', q, now, uid)
  redis.call('HSET', 'mu:' .. uid, 'lang', lang, 'mode', mode, 'role', role, 'region', region, 'ts', now)
end
return ''
`;

export class Matcher {
  private redis: Redis;
  private cfg: MatchConfig;
  private sha: string | null = null;

  constructor(redis: Redis, cfg: Partial<MatchConfig> = {}) {
    this.redis = redis;
    this.cfg = { ...DEFAULT_MATCH, ...cfg };
  }

  private async run(args: (string | number)[]): Promise<string> {
    this.sha ??= (await this.redis.script('LOAD', MATCH_LUA)) as string;
    try {
      return (await this.redis.evalsha(this.sha, 0, ...args)) as string;
    } catch (e) {
      if (!String((e as Error).message).includes('NOSCRIPT')) throw e;
      this.sha = null;
      return this.run(args);
    }
  }

  private async ticketOf(userId: string): Promise<(Ticket & { ts: number }) | null> {
    const h = await this.redis.hgetall(`mu:${userId}`);
    if (!h.lang) return null;
    return { userId, lang: h.lang, mode: (h.mode || 'public') as CallMode, role: (h.role || null) as RolePref, region: h.region, ts: Number(h.ts) };
  }

  private async pair(t: Ticket & { ts?: number }, other: string, now: number): Promise<Pair> {
    const o = await this.ticketOf(other);
    await this.redis.del(`mu:${other}`);
    const b = o ?? { userId: other, lang: t.lang, mode: t.mode, role: null, region: '', ts: now };
    return {
      a: { userId: t.userId, lang: t.lang, mode: t.mode, role: t.role, region: t.region, waitedMs: now - (t.ts ?? now) },
      b: { userId: b.userId, lang: b.lang, mode: b.mode, role: b.role, region: b.region, waitedMs: now - b.ts },
    };
  }

  /** 대기열에 들어간다. 바로 맞는 상대가 있으면 그 짝을 돌려준다 */
  async join(t: Ticket, now = Date.now()): Promise<Pair | null> {
    const other = await this.run([t.userId, queueOf(t.lang, t.mode), t.role ?? '', t.region, now, this.cfg.regionFirstMs, this.cfg.roleFirstMs, this.cfg.scanLimit, '1', t.lang, t.mode]);
    return other ? this.pair(t, other, now) : null;
  }

  /** 기다리는 사람들을 오래된 순으로 다시 맞춰 본다 (지역 우선 시간이 지난 사람이 맞을 수 있다). 1초마다 부른다 */
  async sweep(queue: string, now = Date.now(), max = 50): Promise<Pair[]> {
    const out: Pair[] = [];
    const waiting = await this.redis.zrange(`mq:${queue}`, 0, max - 1);
    for (const uid of waiting) {
      const t = await this.ticketOf(uid);
      if (!t) continue;
      const other = await this.run([uid, queue, t.role ?? '', t.region, now, this.cfg.regionFirstMs, this.cfg.roleFirstMs, this.cfg.scanLimit, '0', t.lang, t.mode]);
      if (other && other !== 'gone') out.push(await this.pair(t, other, now));
    }
    return out;
  }

  /** 대기 취소 */
  async leave(userId: string): Promise<boolean> {
    const t = await this.ticketOf(userId);
    if (!t) return false;
    await this.redis.multi().zrem(`mq:${queueOf(t.lang, t.mode)}`, userId).del(`mu:${userId}`).exec();
    return true;
  }

  /** 매칭 확인을 한쪽이 거절하거나 시간이 지났을 때: 확인한 사람은 원래 기다린 순서 그대로 대기열에 돌려놓는다 */
  async requeue(t: Ticket, originalTs: number): Promise<void> {
    await this.redis
      .multi()
      .zadd(`mq:${queueOf(t.lang, t.mode)}`, originalTs, t.userId)
      .hset(`mu:${t.userId}`, { lang: t.lang, mode: t.mode, role: t.role ?? '', region: t.region, ts: originalTs })
      .exec();
  }

  /** 두 사람이 서로 맞지 않게 한다 (차단은 ttlMs 없이, 최근 만남은 cooldown 동안) */
  async exclude(a: string, b: string, ttlMs: number | null = this.cfg.cooldownMs): Promise<void> {
    if (ttlMs === null) {
      await this.redis.multi().sadd(`mx:${a}`, b).sadd(`mx:${b}`, a).exec();
      return;
    }
    // 만남 기록은 사람마다 따로 만료되어야 하므로 키를 쌍마다 둔다
    await this.redis.multi().sadd(`mx:${a}`, b).sadd(`mx:${b}`, a).set(`mxp:${a}:${b}`, '1', 'PX', ttlMs).set(`mxp:${b}:${a}`, '1', 'PX', ttlMs).exec();
  }

  /** 만료된 최근 만남 기록을 mx 집합에서 지운다 (차단은 block 표시가 있어 남는다) */
  async pruneExclusions(userId: string): Promise<void> {
    const members = await this.redis.smembers(`mx:${userId}`);
    for (const m of members) {
      const [recent, blocked] = await Promise.all([this.redis.exists(`mxp:${userId}:${m}`), this.redis.sismember(`mxb:${userId}`, m)]);
      if (!recent && !blocked) await this.redis.srem(`mx:${userId}`, m);
    }
  }

  /** 차단 (영구, 해제 전까지) */
  async block(a: string, b: string): Promise<void> {
    await this.redis.multi().sadd(`mxb:${a}`, b).sadd(`mx:${a}`, b).sadd(`mx:${b}`, a).exec();
  }

  async unblock(a: string, b: string): Promise<void> {
    await this.redis.srem(`mxb:${a}`, b);
    // 상대도 나를 차단하지 않았고 최근 만남도 아니면 다시 맞을 수 있다
    await this.pruneExclusions(a);
    await this.pruneExclusions(b);
  }
}
