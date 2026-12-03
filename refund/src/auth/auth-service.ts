// 로그인 · 토큰 갱신 (설계서 9절 POST /v1/auth/{provider}, /v1/auth/refresh)

import crypto from 'node:crypto';
import { withTx, type Db } from '../db/pool.ts';
import type { Tokens } from './tokens.ts';
import { AuthError, type Provider, type SocialAuth } from './providers.ts';

const LANGS = new Set(['ko', 'en', 'ja', 'es', 'pt']);
const REFRESH_TTL_MS = 60 * 24 * 60 * 60_000; // 60일

export interface Session {
  userId: number;
  token: string;
  expiresAt: number;
  refreshToken: string;
  isNew: boolean;
}

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export class AuthService {
  private db: Db;
  private tokens: Tokens;
  private social: SocialAuth;

  constructor(db: Db, tokens: Tokens, social: SocialAuth) {
    this.db = db;
    this.tokens = tokens;
    this.social = social;
  }

  private async issue(userId: number, isNew: boolean): Promise<Session> {
    const refreshToken = crypto.randomBytes(32).toString('base64url');
    await this.db.query('INSERT INTO refresh_tokens (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [sha(refreshToken), userId, new Date(Date.now() + REFRESH_TTL_MS)]);
    return { userId, ...this.tokens.issue(userId), refreshToken, isNew };
  }

  /**
   * 소셜 토큰으로 로그인. 처음이면 회원을 만든다.
   * country · language 는 앱이 기기 지역 · 언어로 보낸다 (country 는 국내 본인인증 대상 여부에 쓴다)
   */
  async login(provider: Provider | 'dev', credential: string, profile: { country?: string; language?: string; nickname?: string }, devSubject?: string): Promise<Session> {
    const id = provider === 'dev' ? { provider: 'dev' as const, subject: devSubject ?? crypto.randomUUID(), email: undefined } : await this.social.verify(provider, credential);
    const found = await this.db.query<{ user_id: string; status: string }>(
      'SELECT a.user_id, u.status FROM auth_identities a JOIN users u ON u.id = a.user_id WHERE a.provider = $1 AND a.subject = $2',
      [id.provider, id.subject],
    );
    if (found.rows[0]) {
      const { user_id, status } = found.rows[0];
      if (status === 'deleted') throw new AuthError('account_deleted');
      if (status === 'banned') throw new AuthError('account_banned');
      return this.issue(Number(user_id), false);
    }
    const language = LANGS.has(String(profile.language)) ? String(profile.language) : 'en';
    const country = /^[A-Z]{2}$/.test(String(profile.country ?? '').toUpperCase()) ? String(profile.country).toUpperCase() : 'ZZ';
    const nickname = String(profile.nickname ?? '').trim().slice(0, 20) || `회원${crypto.randomInt(1000, 9999)}`;
    const userId = await withTx(this.db, async (tx) => {
      const u = await tx.query<{ id: string }>('INSERT INTO users (public_id, nickname, country, language) VALUES ($1, $2, $3, $4) RETURNING id', [crypto.randomUUID(), nickname, country, language]);
      await tx.query('INSERT INTO auth_identities (provider, subject, user_id, email) VALUES ($1, $2, $3, $4)', [id.provider, id.subject, u.rows[0].id, id.email ?? null]);
      return Number(u.rows[0].id);
    });
    return this.issue(userId, true);
  }

  /** 리프레시 토큰을 한 번 쓰면 새 것으로 바꾼다 (탈취된 토큰 재사용 방지) */
  async refresh(refreshToken: string): Promise<Session> {
    if (typeof refreshToken !== 'string' || !refreshToken) throw new AuthError('bad_token');
    const r = await this.db.query<{ user_id: string; status: string }>(
      `UPDATE refresh_tokens t SET revoked_at = now() FROM users u
        WHERE t.token_hash = $1 AND t.revoked_at IS NULL AND t.expires_at > now() AND u.id = t.user_id
        RETURNING t.user_id, u.status`,
      [sha(refreshToken)],
    );
    const row = r.rows[0];
    if (!row) throw new AuthError('bad_token');
    if (row.status !== 'active' && row.status !== 'suspended') throw new AuthError('account_unavailable');
    return this.issue(Number(row.user_id), false);
  }

  async logoutAll(userId: number): Promise<void> {
    await this.db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
  }
}
