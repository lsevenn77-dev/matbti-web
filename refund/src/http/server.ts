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

export interface ServerDeps {
  db: Db;
  wallet: Wallet;
  tokens: Tokens;
  config: AppConfig;
  calls: CallService;
  /** 개발용 로그인 (POST /v1/auth/dev). 운영에서는 끈다 */
  devAuth?: boolean;
}

type Handler = (ctx: { userId: number | null; body: any; params: string[]; url: URL }) => Promise<unknown>;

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
    route('POST', '/v1/auth/dev', async ({ body }) => {
      const language = String(body?.language ?? 'ko');
      if (!LANGS.has(language)) throw new ServiceError(400, 'bad_language');
      const country = String(body?.country ?? 'KR').toUpperCase().slice(0, 2);
      const nickname = String(body?.nickname ?? '테스트').slice(0, 20);
      const r = await d.db.query<{ id: string }>('INSERT INTO users (public_id, nickname, country, language) VALUES (gen_random_uuid()::text, $1, $2, $3) RETURNING id', [nickname, country, language]);
      const userId = Number(r.rows[0].id);
      const grant = Number(body?.grantCallSec ?? 0);
      if (grant > 0) await d.wallet.grant({ userId, kind: 'CALL', source: 'admin', seconds: Math.floor(grant), idemKey: `dev-grant:${userId}` });
      return { userId, ...d.tokens.issue(userId) };
    }, false);
  }

  route('GET', '/v1/config', async () => d.config.publicValues(), false);

  route('GET', '/v1/me', async ({ userId }) => {
    const u = (await d.db.query('SELECT public_id, nickname, country, language, status FROM users WHERE id = $1', [userId])).rows[0];
    if (!u) throw new ServiceError(404, 'user_not_found');
    const [call, watch] = await Promise.all([d.wallet.balance(userId!, 'CALL'), d.wallet.balance(userId!, 'WATCH')]);
    return { ...u, balances: { callSec: call, watchSec: watch }, state: d.calls.state(userId!) };
  });

  route('POST', '/v1/match/requests', async ({ userId, body }) =>
    d.calls.requestMatch(userId!, { sceneId: body?.scene_id ? String(body.scene_id) : null, publicConsent: Boolean(body?.public_consent) }));

  route('DELETE', '/v1/match/requests/current', async ({ userId }) => ({ cancelled: await d.calls.cancelMatch(userId!) }));

  route('POST', '/v1/calls/:id/confirm', async ({ userId, params, body }) => d.calls.confirm(userId!, params[0], body?.accept !== false));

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
      reply(200, await hit.h({ userId, body, params: hit.match!.slice(1).map(decodeURIComponent), url }));
    } catch (e) {
      if (e instanceof ServiceError) return reply(e.status, { error: e.code });
      console.error('[http]', e);
      reply(500, { error: 'internal' });
    }
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 64_000 });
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
