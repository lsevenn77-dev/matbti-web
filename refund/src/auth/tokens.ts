// 액세스 토큰: HMAC-SHA256 으로 서명한 짧은 토큰 (userId.만료.서명). 외부 라이브러리 없이 검증한다
// Apple · Google · Kakao 로그인 검증은 다음 단계(설계서 9절 POST /v1/auth/{provider})에서 붙인다

import crypto from 'node:crypto';

export class Tokens {
  private key: Buffer;
  private ttlMs: number;

  constructor(secret: string, ttlMs = 60 * 60_000) {
    if (secret.length < 32) throw new Error('AUTH_SECRET 은 32자 이상이어야 한다');
    this.key = Buffer.from(secret);
    this.ttlMs = ttlMs;
  }

  private sign(body: string): string {
    return crypto.createHmac('sha256', this.key).update(body).digest('base64url');
  }

  issue(userId: number, now = Date.now()): { token: string; expiresAt: number } {
    const expiresAt = now + this.ttlMs;
    const body = `${userId}.${expiresAt}`;
    return { token: `${body}.${this.sign(body)}`, expiresAt };
  }

  /** 맞으면 userId, 아니면 null */
  verify(token: string | undefined | null, now = Date.now()): number | null {
    if (!token) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [uid, exp, sig] = parts;
    const want = Buffer.from(this.sign(`${uid}.${exp}`));
    const got = Buffer.from(sig);
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
    if (Number(exp) < now) return null;
    const id = Number(uid);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }
}
