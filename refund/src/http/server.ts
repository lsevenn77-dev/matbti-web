// HTTP API (설계서 9절) + WebSocket 실시간 채널
//
// WebSocket: /v1/ws?token=...
//   → {t:'hb', callId}                 5초마다. ← {t:'lease', callId, leaseUntil, remainingSec, warn?}
//   → {t:'voice', callId, op, ...}     SDP 교환 (realtime-voice.js 형식)
//   ← match · match_cancelled · call_start · call_end · public_stopped · voice

import http from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Db } from '../db/pool.ts';
import type { Wallet } from '../wallet/wallet.ts';
import type { Tokens } from '../auth/tokens.ts';
import type { AppConfig } from '../config/app-config.ts';
import { ServiceError, type CallService } from '../calls/call-service.ts';
import type { AuthService } from '../auth/auth-service.ts';
import { AuthError } from '../auth/providers.ts';
import type { AdultService } from '../auth/adult.ts';
import type { Scenes } from '../scenes/scenes.ts';
import type { Safety } from '../safety/safety.ts';
import type { WatchService } from '../watch/watch.ts';
import type { Ratings } from '../calls/ratings.ts';
import { CONVERSATION_LANGS } from '../calls/call-service.ts';
import type { CallMode } from '../match/matcher.ts';

export interface ServerDeps {
  db: Db;
  wallet: Wallet;
  tokens: Tokens;
  config: AppConfig;
  calls: CallService;
  auth: AuthService;
  adult: AdultService;
  scenes: Scenes;
  safety: Safety;
  watch: WatchService;
  ratings: Ratings;
  /** 개발용 로그인 (POST /v1/auth/dev). 운영에서는 끈다 */
  devAuth?: boolean;
}

type Handler = (ctx: { userId: number | null; body: any; params: string[]; url: URL; platform: string }) => Promise<unknown>;

const LANGS = new Set(['ko', 'en', 'ja', 'es', 'pt']);

export class Hub {
  private sockets = new Map<number, Set<WebSocket>>();

  add(userId: number, ws: WebSocket): void {
    let s = this.sockets.get(userId);
    if (!s) this.sockets.set(userId, (s = new Set()));
    s.add(ws);
  }

  remove(userId: number, ws: WebSocket): boolean {
    const s = this.sockets.get(userId);
    s?.delete(ws);
    if (s && !s.size) this.sockets.delete(userId);
    return !this.sockets.has(userId);
  }

  send(userId: number, msg: Record<string, unknown>): void {
    const data = JSON.stringify(msg);
    for (const ws of this.sockets.get(userId) ?? []) if (ws.readyState === ws.OPEN) ws.send(data);
  }
}

export function createServer(d: ServerDeps, hub: Hub): http.Server {
  const routes: [string, RegExp, Handler, boolean][] = [];
  const route = (method: string, path: string, h: Handler, auth = true) => {
    routes.push([method, new RegExp(`^${path.replace(/:[a-z]+/g, '([^/]+)')}$`), h, auth]);
  };

  if (d.devAuth) {
    // 개발용: 소셜 로그인 없이 회원을 만들고, 원하면 성인 확인 · 규칙 동의 · 통화권까지 해 둔다
    route('POST', '/v1/auth/dev', async ({ body }) => {
      const language = String(body?.language ?? 'ko');
      if (!LANGS.has(language)) throw new ServiceError(400, 'bad_language');
      const s = await d.auth.login('dev', '', { country: body?.country ?? 'KR', language, nickname: body?.nickname ?? '테스트' });
      if (body?.verified !== false) {
        await d.db.query(`UPDATE users SET adult_verified_at = now(), adult_method = 'self_declared', rules_version = $2, rules_agreed_at = now() WHERE id = $1`, [s.userId, d.config.get('rules_version')]);
      }
      const grant = Number(body?.grantCallSec ?? 0);
      if (grant > 0) await d.wallet.grant({ userId: s.userId, kind: 'CALL', source: 'admin', seconds: Math.floor(grant), idemKey: `dev-grant:${s.userId}` });
      const watchGrant = Number(body?.grantWatchSec ?? 0);
      if (watchGrant > 0) await d.wallet.grant({ userId: s.userId, kind: 'WATCH', source: 'admin', seconds: Math.floor(watchGrant), idemKey: `dev-grant-watch:${s.userId}` });
      if (body?.unlimitedWatch) {
        await d.db.query(`INSERT INTO subscriptions (user_id, product_id, platform, purchase_token, status, expires_at) VALUES ($1, 'watch_unlimited_monthly', 'google', $2, 'active', now() + interval '30 days')`, [s.userId, `dev-${s.userId}`]);
      }
      return s;
    }, false);
  }

  route('POST', '/v1/auth/refresh', async ({ body }) => d.auth.refresh(String(body?.refresh_token ?? '')), false);

  route('POST', '/v1/auth/:provider', async ({ params, body }) => {
    const p = params[0];
    if (p !== 'apple' && p !== 'google' && p !== 'kakao') throw new ServiceError(404, 'unknown_provider');
    return d.auth.login(p, String(body?.credential ?? ''), { country: body?.country, language: body?.language, nickname: body?.nickname });
  }, false);

  // 로그아웃: 이 계정의 리프레시 토큰을 모두 무효로
  route('POST', '/v1/auth/logout', async ({ userId }) => {
    await d.auth.logoutAll(userId!);
    return { ok: true };
  });

  // 탈퇴: 계정을 탈퇴 상태로 바꾸고 로그인을 끊는다. 남은 유료 통화권은 소멸(약관 고지).
  // 본인인증 CI 해시 · 차단 기록은 무료 통화권 중복 수령 · 제재 회피 방지를 위해 남긴다 (설계서 7절)
  route('DELETE', '/v1/me', async ({ userId }) => {
    if (d.calls.state(userId!)) throw new ServiceError(409, 'in_match_or_call');
    await d.db.query(`UPDATE users SET status = 'deleted', deleted_at = now(), nickname = '탈퇴한 회원' WHERE id = $1`, [userId]);
    await d.auth.logoutAll(userId!);
    return { deleted: true };
  });

  route('GET', '/v1/me/adult-verification', async ({ userId }) => d.adult.status(userId!));

  route('POST', '/v1/me/adult-verification', async ({ userId, body }) => {
    if (body?.method === 'self_declared') {
      await d.adult.declareAge(userId!, Number(body?.birth_year));
      return { verified: true, freeGrantedSec: 0 };
    }
    return { verified: true, ...(await d.adult.verifyKr(userId!, String(body?.token ?? ''))) };
  });

  route('POST', '/v1/me/rules-agreement', async ({ userId, body }) => {
    await d.adult.agreeRules(userId!, Number(body?.version));
    return { agreed: true };
  });

  // 대화 언어에서 보이는 장면 25개 (공통 15 + 그 언어 특화 10)
  route('GET', '/v1/scenes', async ({ url }) => ({ scenes: await d.scenes.list(url.searchParams.get('language') ?? url.searchParams.get('locale') ?? 'en') }), false);

  // 지금 싸우는 중 (진행 중 공개 상황극). 로그인하면 내 통화 · 차단 관계인 방은 빠진다
  route('GET', '/v1/live', async ({ userId, url }) => {
    const sort = url.searchParams.get('sort') === 'recent' ? 'recent' : 'listeners';
    return d.watch.list(userId, url.searchParams.get('language') ?? 'en', sort);
  });
  route('POST', '/v1/live/:id/watch', async ({ userId, params, platform }) => (assertUserCallPlatform(platform), d.watch.start(userId!, params[0])));
  route('POST', '/v1/watch/:id/end', async ({ userId, params }) => {
    await d.watch.end(userId!, params[0]);
    return { ended: true };
  });

  // 판매 상품 (가격은 앱이 Google Play 에서 받아 보여 준다)
  route('GET', '/v1/store/products', async () => ({
    products: (await d.db.query('SELECT product_id, kind, grant_sec, badge FROM products WHERE active ORDER BY sort_order')).rows,
  }));

  // 광고 보고 구경권 받기: 지금 들을 수 있는 공개 상황극이 없으면 광고를 시작하지 못하게 한다
  route('POST', '/v1/ads/reward-intent', async ({ userId }) => {
    const me = (await d.db.query<{ language: string }>('SELECT language FROM users WHERE id = $1', [userId])).rows[0];
    const live = await d.watch.list(userId, me?.language ?? 'en');
    if (live.count === 0) throw new ServiceError(409, 'no_public_calls');
    return { customData: `${userId}.${Date.now()}`, rewardSec: d.config.get('ad_reward_watch_sec') };
  });

  route('POST', '/v1/reports', async ({ userId, body }) =>
    d.safety.report(userId!, { callId: String(body?.call_id ?? ''), reason: String(body?.reason ?? ''), detail: body?.detail, targetRole: body?.target_role }));

  route('GET', '/v1/blocks', async ({ userId }) => ({ blocks: await d.safety.listBlocks(userId!) }));
  route('POST', '/v1/blocks', async ({ userId, body }) => d.safety.block(userId!, { callId: String(body?.call_id ?? ''), targetRole: body?.target_role }));
  route('DELETE', '/v1/blocks/:id', async ({ userId, params }) => ({ unblocked: await d.safety.unblock(userId!, params[0]) }));

  route('GET', '/v1/config', async () => d.config.publicValues(), false);

  // 설정: 대화 언어(기본으로 매칭할 상대 언어)
  route('PATCH', '/v1/me', async ({ userId, body }) => {
    if (body?.language !== undefined) {
      if (!CONVERSATION_LANGS.includes(String(body.language))) throw new ServiceError(400, 'bad_language');
      await d.db.query('UPDATE users SET language = $2 WHERE id = $1', [userId, String(body.language)]);
    }
    return { ok: true };
  });

  route('GET', '/v1/me', async ({ userId }) => {
    const u = (await d.db.query('SELECT public_id, nickname, country, language, status FROM users WHERE id = $1', [userId])).rows[0];
    if (!u) throw new ServiceError(404, 'user_not_found');
    const [call, watch, unlimited, adult, ratings] = await Promise.all([
      d.wallet.balance(userId!, 'CALL'),
      d.wallet.balance(userId!, 'WATCH'),
      d.watch.hasUnlimited(userId!),
      d.adult.status(userId!),
      d.ratings.summary(userId!),
    ]);
    return {
      ...u,
      balances: { callSec: call, watchSec: watch, unlimitedWatch: unlimited },
      adult,
      ratings,
      state: d.calls.state(userId!),
      watchingSession: d.watch.current(userId!),
    };
  });

  // 이용자끼리 통화는 허용된 플랫폼(기본 Android)에서만. 앱은 X-Client-Platform 헤더를 보낸다
  const assertUserCallPlatform = (platform: string) => {
    if (!d.config.get('user_call_platforms').includes(platform)) throw new ServiceError(403, 'platform_not_supported');
  };

  route('POST', '/v1/match/requests', async ({ userId, body, platform }) => (assertUserCallPlatform(platform), d.calls.requestMatch(userId!, { mode: String(body?.mode ?? '') as CallMode, language: body?.language ? String(body.language) : null })));

  route('DELETE', '/v1/match/requests/current', async ({ userId }) => ({ cancelled: await d.calls.cancelMatch(userId!) }));

  route('POST', '/v1/calls/:id/confirm', async ({ userId, params, body }) => d.calls.confirm(userId!, params[0], body?.accept !== false));

  // 반대 역할로 한 번 더 (통화가 끝난 뒤 잠깐 동안)
  route('POST', '/v1/calls/:id/rematch', async ({ userId, params, platform }) => (assertUserCallPlatform(platform), d.calls.requestRematch(userId!, params[0])));

  // 상대 평가: 연기 점수 · 재미 점수 (1~5)
  route('POST', '/v1/calls/:id/rating', async ({ userId, params, body }) => {
    await d.ratings.rate(userId!, params[0], Number(body?.acting), Number(body?.fun));
    return { rated: true };
  });

  route('POST', '/v1/calls/:id/end', async ({ userId, params }) => {
    await d.calls.end(userId!, params[0]);
    return { ended: true };
  });

  route('POST', '/v1/calls/:id/public/stop', async ({ userId, params }) => {
    await d.calls.stopPublic(userId!, params[0]);
    return { isPublic: false };
  });

  const server = http.createServer(async (req, res) => {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    try {
      const url = new URL(req.url ?? '/', 'http://x');
      const hit = routes.map(([m, re, h, auth]) => ({ m, match: url.pathname.match(re), h, auth })).find((r) => r.m === req.method && r.match);
      if (!hit) return reply(404, { error: 'not_found' });
      const userId = d.tokens.verify(req.headers.authorization?.replace(/^Bearer /, ''));
      if (hit.auth && !userId) return reply(401, { error: 'unauthorized' });
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 64_000) return reply(413, { error: 'too_large' });
      }
      let body: unknown = {};
      if (raw) {
        try {
          body = JSON.parse(raw);
        } catch {
          return reply(400, { error: 'bad_json' });
        }
      }
      const platform = String(req.headers['x-client-platform'] ?? '').toLowerCase();
      reply(200, await hit.h({ userId, body, params: hit.match!.slice(1).map(decodeURIComponent), url, platform }));
    } catch (e) {
      if (e instanceof ServiceError) return reply(e.status, { error: e.code });
      if (e instanceof AuthError) return reply(e.code === 'provider_not_configured' ? 503 : 401, { error: e.code });
      console.error('[http]', e);
      reply(500, { error: 'internal' });
    }
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 64_000 });
  // 서버를 닫을 때 열린 실시간 연결도 끊는다 (그래야 close 가 끝난다)
  const close = server.close.bind(server);
  server.close = ((cb?: (err?: Error) => void) => {
    for (const c of wss.clients) c.terminate();
    return close(cb);
  }) as typeof server.close;
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const userId = url.pathname === '/v1/ws' ? d.tokens.verify(url.searchParams.get('token')) : null;
    if (!userId) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      hub.add(userId, ws);
      ws.on('message', (data) => {
        let msg: any;
        try {
          msg = JSON.parse(String(data));
        } catch {
          return;
        }
        try {
          if (msg.t === 'hb' && typeof msg.callId === 'string') {
            ws.send(JSON.stringify({ t: 'lease', callId: msg.callId, ...d.calls.heartbeat(userId, msg.callId) }));
          } else if (msg.t === 'whb' && typeof msg.sessionId === 'string') {
            ws.send(JSON.stringify({ t: 'watch_lease', ...d.watch.heartbeat(userId, msg.sessionId) }));
          } else if (msg.t === 'voice') {
            d.calls.voiceMessage(userId, msg);
          }
        } catch (e) {
          if (e instanceof ServiceError) ws.send(JSON.stringify({ t: 'error', error: e.code, callId: msg.callId }));
          else console.error('[ws]', e);
        }
      });
      ws.on('close', () => {
        if (hub.remove(userId, ws)) d.calls.disconnected(userId).catch(() => {});
      });
    });
  });
  return server;
}
