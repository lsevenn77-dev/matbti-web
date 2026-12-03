// 소셜 로그인 토큰 검증 (Apple · Google: ID 토큰 서명 확인, Kakao: 액세스 토큰으로 사용자 조회)
// 외부 라이브러리 없이 node:crypto 로 RS256 을 검증한다. 공개키(JWKS)는 1시간 캐시한다

import crypto from 'node:crypto';

export type Provider = 'apple' | 'google' | 'kakao';

export interface ProviderIdentity {
  provider: Provider;
  subject: string;
  email?: string;
}

export class AuthError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

type Fetcher = typeof fetch;

interface Jwk extends crypto.JsonWebKey {
  kid?: string;
}

export class JwksCache {
  private url: string;
  private fetcher: Fetcher;
  private keys: Jwk[] = [];
  private loadedAt = 0;

  constructor(url: string, fetcher: Fetcher = fetch) {
    this.url = url;
    this.fetcher = fetcher;
  }

  async key(kid: string): Promise<crypto.KeyObject> {
    let k = this.keys.find((x) => x.kid === kid);
    // 모르는 kid 면 (키가 바뀌었을 수 있으니) 한 번 새로 받는다. 단 10초 안에 다시 받지는 않는다
    if (!k && Date.now() - this.loadedAt > 10_000) {
      await this.load();
      k = this.keys.find((x) => x.kid === kid);
    } else if (Date.now() - this.loadedAt > 3_600_000) {
      await this.load();
      k = this.keys.find((x) => x.kid === kid);
    }
    if (!k) throw new AuthError('unknown_key');
    return crypto.createPublicKey({ key: k, format: 'jwk' });
  }

  private async load(): Promise<void> {
    const r = await this.fetcher(this.url, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new AuthError('jwks_unavailable');
    this.keys = ((await r.json()) as { keys: Jwk[] }).keys;
    this.loadedAt = Date.now();
  }
}

/** RS256 JWT 를 검증하고 payload 를 돌려준다 */
export async function verifyJwt(token: string, jwks: JwksCache, opts: { issuers: string[]; audiences: string[]; now?: number }): Promise<Record<string, any>> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new AuthError('bad_token');
  let header: any;
  let payload: any;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  } catch {
    throw new AuthError('bad_token');
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new AuthError('bad_alg');
  const key = await jwks.key(header.kid);
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
  if (!ok) throw new AuthError('bad_signature');
  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  if (typeof payload.exp !== 'number' || payload.exp < now - 60) throw new AuthError('expired');
  if (!opts.issuers.includes(payload.iss)) throw new AuthError('bad_issuer');
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.some((a: string) => opts.audiences.includes(a))) throw new AuthError('bad_audience');
  if (typeof payload.sub !== 'string' || !payload.sub) throw new AuthError('bad_subject');
  return payload;
}

export interface ProviderConfig {
  /** iOS 번들 ID · Services ID */
  appleAudiences: string[];
  /** Google OAuth 클라이언트 ID (iOS · Android · 웹) */
  googleAudiences: string[];
  /** Kakao 앱 ID (토큰이 우리 앱 것인지 확인) */
  kakaoAppId?: string;
}

export class SocialAuth {
  private cfg: ProviderConfig;
  private fetcher: Fetcher;
  apple: JwksCache;
  google: JwksCache;

  constructor(cfg: ProviderConfig, fetcher: Fetcher = fetch) {
    this.cfg = cfg;
    this.fetcher = fetcher;
    this.apple = new JwksCache('https://appleid.apple.com/auth/keys', fetcher);
    this.google = new JwksCache('https://www.googleapis.com/oauth2/v3/certs', fetcher);
  }

  async verify(provider: Provider, credential: string): Promise<ProviderIdentity> {
    if (typeof credential !== 'string' || !credential || credential.length > 8192) throw new AuthError('bad_token');
    if (provider === 'apple') {
      if (!this.cfg.appleAudiences.length) throw new AuthError('provider_not_configured');
      const p = await verifyJwt(credential, this.apple, { issuers: ['https://appleid.apple.com'], audiences: this.cfg.appleAudiences });
      return { provider, subject: p.sub, email: p.email };
    }
    if (provider === 'google') {
      if (!this.cfg.googleAudiences.length) throw new AuthError('provider_not_configured');
      const p = await verifyJwt(credential, this.google, { issuers: ['https://accounts.google.com', 'accounts.google.com'], audiences: this.cfg.googleAudiences });
      return { provider, subject: p.sub, email: p.email_verified ? p.email : undefined };
    }
    if (provider === 'kakao') {
      if (!this.cfg.kakaoAppId) throw new AuthError('provider_not_configured');
      const headers = { authorization: `Bearer ${credential}` };
      const info = await this.fetcher('https://kapi.kakao.com/v1/user/access_token_info', { headers, signal: AbortSignal.timeout(5000) });
      if (!info.ok) throw new AuthError('bad_token');
      const i = (await info.json()) as { id: number; app_id: number };
      if (String(i.app_id) !== this.cfg.kakaoAppId) throw new AuthError('bad_audience');
      return { provider, subject: String(i.id) };
    }
    throw new AuthError('unknown_provider');
  }
}
