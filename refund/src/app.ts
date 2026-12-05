// 부품을 조립한다 (index.ts 와 통합 테스트가 같이 쓴다)

import { Redis } from 'ioredis';
import type { Db } from './db/pool.ts';
import { Wallet } from './wallet/wallet.ts';
import { Matcher } from './match/matcher.ts';
import { CallSettlement } from './billing/settle.ts';
import { AppConfig } from './config/app-config.ts';
import { CallService, type VoiceSfu } from './calls/call-service.ts';
import { Tokens } from './auth/tokens.ts';
import { createServer, Hub } from './http/server.ts';
import { AuthService } from './auth/auth-service.ts';
import { SocialAuth } from './auth/providers.ts';
import { AdultService, UnconfiguredVerifier, type IdentityVerifier } from './auth/adult.ts';
import { Scenes } from './scenes/scenes.ts';
import { Safety } from './safety/safety.ts';
import { WatchService } from './watch/watch.ts';
import { Ratings } from './calls/ratings.ts';
// @ts-expect-error 나솔너솔에서 가져온 JS 모듈 (타입 없음)
import { RealtimeVoice, loadSfuConfig } from './voice/realtime-voice.js';

export interface AppOptions {
  db: Db;
  redis: Redis;
  authSecret: string;
  /** 본인인증 CI 해시 키 (32자 이상) */
  identitySecret: string;
  devAuth?: boolean;
  /** 본인인증 업체 연동. 없으면 국내 본인인증은 503 */
  identityVerifier?: IdentityVerifier;
  fetcher?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  log?: Pick<Console, 'log' | 'warn' | 'error'>;
}

export async function createApp(o: AppOptions) {
  const log = o.log ?? console;
  const config = new AppConfig(o.db);
  await config.refresh();
  const wallet = new Wallet(o.db);
  const settlement = new CallSettlement(o.db, wallet, log);
  const matcher = new Matcher(o.redis, { regionFirstMs: config.get('match_region_first_ms'), roleFirstMs: config.get('match_role_first_ms'), cooldownMs: config.get('rematch_cooldown_min') * 60_000 });
  const hub = new Hub();
  const sfu = loadSfuConfig(o.env ?? process.env);
  const voice: VoiceSfu | null = sfu ? new RealtimeVoice({ ...sfu, send: (uid: string, msg: object) => hub.send(Number(uid), msg as Record<string, unknown>), log }) : null;
  if (!voice) log.warn('[voice] REALTIME_SFU_APP_ID / SECRET 이 없어 음성은 꺼져 있다');
  const env = o.env ?? process.env;
  const scenes = new Scenes(o.db);
  const seeded = await scenes.seed();
  if (seeded) log.log(`[scenes] 장면 ${seeded}개 추가`);
  const adult = new AdultService(o.db, wallet, o.identityVerifier ?? new UnconfiguredVerifier(), {
    hashSecret: o.identitySecret,
    freeCallSec: () => config.get('free_call_sec'),
    rulesVersion: () => config.get('rules_version'),
    selfDeclaredMinAge: () => config.get('self_declared_min_age'),
  });
  const calls = new CallService({ db: o.db, wallet, matcher, settlement, config, notify: (u, m) => hub.send(u, m), voice, scenes, canJoin: (u) => adult.assertCanJoin(u), log });
  const tokens = new Tokens(o.authSecret);
  const list = (v?: string) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const social = new SocialAuth({ appleAudiences: list(env.APPLE_AUDIENCES), googleAudiences: list(env.GOOGLE_AUDIENCES), kakaoAppId: env.KAKAO_APP_ID || undefined }, o.fetcher);
  const auth = new AuthService(o.db, tokens, social);
  const watch = new WatchService({ db: o.db, wallet, calls, scenes, config, notify: (u, m) => hub.send(u, m), canJoin: (u) => adult.assertCanJoin(u), log });
  const safety = new Safety(o.db, calls, matcher, config, (m, d) => log.warn(`[운영자 알림] ${m}`, d));
  await safety.restoreBlocks();
  const server = createServer({ db: o.db, wallet, tokens, config, calls, auth, adult, scenes, safety, watch, ratings: new Ratings(o.db), devAuth: o.devAuth }, hub);

  // 재시작 전에 진행 중이던 통화는 마지막 정산까지만 빼고 끝낸다
  const orphans = await settlement.closeOrphans((id) => calls.billing.has(id), Date.now());
  if (orphans.length) log.warn(`[call] 재시작 전 통화 ${orphans.length}건 종료`);

  let ticking = false;
  const timer = setInterval(() => {
    if (ticking) return;
    ticking = true;
    Promise.all([calls.tick(), watch.tick()]).catch((e) => log.error('[tick]', e)).finally(() => (ticking = false));
  }, 1000);
  const cfgTimer = setInterval(() => config.refresh().catch((e) => log.error('[config]', e)), 30_000);

  return {
    server,
    calls,
    wallet,
    auth,
    adult,
    scenes,
    safety,
    watch,
    config,
    tokens,
    async close() {
      clearInterval(timer);
      clearInterval(cfgTimer);
      await calls.flush();
      await watch.flush();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
