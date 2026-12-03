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
// @ts-expect-error 나솔너솔에서 가져온 JS 모듈 (타입 없음)
import { RealtimeVoice, loadSfuConfig } from './voice/realtime-voice.js';

export interface AppOptions {
  db: Db;
  redis: Redis;
  authSecret: string;
  devAuth?: boolean;
  env?: NodeJS.ProcessEnv;
  log?: Pick<Console, 'log' | 'warn' | 'error'>;
}

export async function createApp(o: AppOptions) {
  const log = o.log ?? console;
  const config = new AppConfig(o.db);
  await config.refresh();
  const wallet = new Wallet(o.db);
  const settlement = new CallSettlement(o.db, wallet, log);
  const matcher = new Matcher(o.redis, { regionFirstMs: config.get('match_region_first_ms'), cooldownMs: config.get('rematch_cooldown_min') * 60_000 });
  const hub = new Hub();
  const sfu = loadSfuConfig(o.env ?? process.env);
  const voice: VoiceSfu | null = sfu ? new RealtimeVoice({ ...sfu, send: (uid: string, msg: object) => hub.send(Number(uid), msg as Record<string, unknown>), log }) : null;
  if (!voice) log.warn('[voice] REALTIME_SFU_APP_ID / SECRET 이 없어 음성은 꺼져 있다');
  const calls = new CallService({ db: o.db, wallet, matcher, settlement, config, notify: (u, m) => hub.send(u, m), voice, log });
  const tokens = new Tokens(o.authSecret);
  const server = createServer({ db: o.db, wallet, tokens, config, calls, devAuth: o.devAuth }, hub);

  // 재시작 전에 진행 중이던 통화는 마지막 정산까지만 빼고 끝낸다
  const orphans = await settlement.closeOrphans((id) => calls.billing.has(id), Date.now());
  if (orphans.length) log.warn(`[call] 재시작 전 통화 ${orphans.length}건 종료`);

  let ticking = false;
  const timer = setInterval(() => {
    if (ticking) return;
    ticking = true;
    calls.tick().catch((e) => log.error('[tick]', e)).finally(() => (ticking = false));
  }, 1000);
  const cfgTimer = setInterval(() => config.refresh().catch((e) => log.error('[config]', e)), 30_000);

  return {
    server,
    calls,
    wallet,
    config,
    tokens,
    async close() {
      clearInterval(timer);
      clearInterval(cfgTimer);
      await calls.flush();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
