// 매칭 대기열 (설계서 5절)
//
// - 언어마다 대기열 하나: zset mq:{lang} (점수 = 들어온 시각 ms), 회원 정보는 hash mu:{userId} {lang, scene, region, ts}
// - 장면을 고른 사람은 같은 장면 또는 '아무 장면'인 사람과만, '아무 장면'인 사람은 누구와도 맞는다
// - 들어온 지 regionFirstMs(기본 3초) 안에는 같은 지역끼리만. 그 뒤로는 지역을 가리지 않는다
// - 서로 차단했거나, 최근 cooldownMs 안에 만난 사이는 맞추지 않는다 (set mx:{userId})
// - 찾기와 두 사람 빼기는 Lua 스크립트 하나로 원자적으로 한다. 서버가 여러 대여도 같은 사람이 두 번 맞지 않는다

import { Redis } from 'ioredis';

export interface MatchConfig {
  regionFirstMs: number;
  /** 한 번 볼 때 살펴볼 최대 대기자 수 (오래 기다린 순) */
  scanLimit: number;
  /** 같은 사람과 다시 만나지 않는 시간 */
  cooldownMs: number;
}

export const DEFAULT_MATCH: MatchConfig = { regionFirstMs: 3000, scanLimit: 200, cooldownMs: 30 * 60_000 };

export interface Ticket {
  userId: string;
  lang: string;
  /** null = 아무 장면 */
  sceneId: string | null;
  region: string;
}

export interface Pair {
  a: Ticket & { waitedMs: number };
  b: Ticket & { waitedMs: number };
  /** 두 사람이 고른 장면 중 정해진 것 (둘 다 아무 장면이면 null → 호출하는 쪽이 정한다) */
  sceneId: string | null;
}

// KEYS: 없음 (키 이름을 스크립트 안에서 만든다. Redis Cluster 를 쓸 때는 {lang} 해시태그로 묶어야 한다)
// ARGV: userId, lang, scene('' = 아무), region, now, regionFirstMs, scanLimit, enqueueIfNone('1'/'0')
// 반환: 상대 userId, '' (못 찾고 대기열에 넣음/남김) 또는 'gone' (대기열에 없는 사람을 다시 맞추려 함)
const MATCH_LUA = `
local uid, lang, scene, region = ARGV[1], ARGV[2], ARGV[3], ARGV[4]
local now, rfirst, limit, enqueue = tonumber(ARGV[5]), tonumber(ARGV[6]), tonumber(ARGV[7]), ARGV[8]
local q = 'mq:' .. lang
local myTs = now
local mine = redis.call('ZSCORE', q, uid)
if mine then
  myTs = tonumber(mine)
elseif enqueue ~= '1' then
  return 'gone'
end
local cands = redis.call('ZRANGE', q, 0, limit - 1)
local fallback = nil
for _, c in ipairs(cands) do
  if c ~= uid then
    local h = redis.call('HMGET', 'mu:' .. c, 'scene', 'region', 'ts')
    local cs, cr, cts = h[1] or '', h[2] or '', tonumber(h[3] or now)
    local sceneOk = (scene == '' or cs == '' or cs == scene)
    local blocked = redis.call('SISMEMBER', 'mx:' .. uid, c) == 1 or redis.call('SISMEMBER', 'mx:' .. c, uid) == 1
    if sceneOk and not blocked then
      local fresh = (now - myTs < rfirst) and (now - cts < rfirst)
      if cr == region then
        fallback = c
        break
      elseif not fresh and not fallback then
        fallback = c
      end
    end
  end
end
if fallback then
  redis.call('ZREM', q, uid, fallback)
  redis.call('DEL', 'mu:' .. uid)
  return fallback
end
if not mine then
  redis.call('ZADD', q, now, uid)
  redis.call('HSET', 'mu:' .. uid, 'lang', lang, 'scene', scene, 'region', region, 'ts', now)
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
    return { userId, lang: h.lang, sceneId: h.scene || null, region: h.region, ts: Number(h.ts) };
  }

  private async pair(t: Ticket & { ts?: number }, other: string, now: number): Promise<Pair> {
    const o = await this.ticketOf(other);
    await this.redis.del(`mu:${other}`);
    const b = o ?? { userId: other, lang: t.lang, sceneId: null, region: '', ts: now };
    return {
      a: { userId: t.userId, lang: t.lang, sceneId: t.sceneId, region: t.region, waitedMs: now - (t.ts ?? now) },
      b: { userId: b.userId, lang: b.lang, sceneId: b.sceneId, region: b.region, waitedMs: now - b.ts },
      sceneId: t.sceneId ?? b.sceneId,
    };
  }

  /** 대기열에 들어간다. 바로 맞는 상대가 있으면 그 짝을 돌려준다 */
  async join(t: Ticket, now = Date.now()): Promise<Pair | null> {
    const other = await this.run([t.userId, t.lang, t.sceneId ?? '', t.region, now, this.cfg.regionFirstMs, this.cfg.scanLimit, '1']);
    return other ? this.pair(t, other, now) : null;
  }

  /** 기다리는 사람들을 오래된 순으로 다시 맞춰 본다 (지역 우선 시간이 지난 사람이 맞을 수 있다). 1초마다 부른다 */
  async sweep(lang: string, now = Date.now(), max = 50): Promise<Pair[]> {
    const out: Pair[] = [];
    const waiting = await this.redis.zrange(`mq:${lang}`, 0, max - 1);
    for (const uid of waiting) {
      const t = await this.ticketOf(uid);
      if (!t) continue;
      const other = await this.run([uid, lang, t.sceneId ?? '', t.region, now, this.cfg.regionFirstMs, this.cfg.scanLimit, '0']);
      if (other && other !== 'gone') out.push(await this.pair(t, other, now));
    }
    return out;
  }

  /** 대기 취소 */
  async leave(userId: string): Promise<boolean> {
    const t = await this.ticketOf(userId);
    if (!t) return false;
    await this.redis.multi().zrem(`mq:${t.lang}`, userId).del(`mu:${userId}`).exec();
    return true;
  }

  /** 매칭 확인을 한쪽이 거절하거나 시간이 지났을 때: 확인한 사람은 원래 기다린 순서 그대로 대기열에 돌려놓는다 */
  async requeue(t: Ticket, originalTs: number): Promise<void> {
    await this.redis
      .multi()
      .zadd(`mq:${t.lang}`, originalTs, t.userId)
      .hset(`mu:${t.userId}`, { lang: t.lang, scene: t.sceneId ?? '', region: t.region, ts: originalTs })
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
