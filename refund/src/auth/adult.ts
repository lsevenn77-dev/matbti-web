// 성인 확인 · 이용 규칙 동의 · 첫 무료 통화권 (설계서 10절 3-1, 7절)
//
// - 국내(country = KR) 계정: 휴대폰 본인인증. 결과의 CI 를 HMAC 으로 해시해 저장하고, 같은 사람의 두 번째 계정 ·
//   영구 제한 회원의 재가입을 막는다. 무료 통화권 10분은 이 시점에 CI 당 한 번만 준다
// - 해외 계정: 출생 연도 자기 신고. 무료 통화권은 기기 확인(DeviceCheck · Play Integrity)을 붙인 뒤에 준다
// - 본인인증 업체는 IdentityVerifier 로 갈아 끼운다 (업체 연동은 그 업체 문서대로 구현)

import crypto from 'node:crypto';
import { withTx, type Db } from '../db/pool.ts';
import type { Wallet } from '../wallet/wallet.ts';
import { ServiceError } from '../calls/call-service.ts';

export interface VerifiedIdentity {
  /** 연계정보 (88자). 원문은 저장하지 않는다 */
  ci: string;
  /** YYYYMMDD */
  birthDate: string;
}

export interface IdentityVerifier {
  /** 앱이 본인인증 창을 마치고 받은 결과 토큰(업체마다 이름이 다름)을 업체 서버에 확인한다 */
  verify(token: string): Promise<VerifiedIdentity>;
}

/** 업체를 아직 연결하지 않았을 때 */
export class UnconfiguredVerifier implements IdentityVerifier {
  async verify(): Promise<VerifiedIdentity> {
    throw new ServiceError(503, 'identity_provider_not_configured');
  }
}

/** 청소년보호법 기준: 만 19세가 되는 해의 1월 1일부터 성인 */
export function isKrAdult(birthDate: string, now = new Date()): boolean {
  const y = Number(birthDate.slice(0, 4));
  return Number.isInteger(y) && now.getFullYear() - y >= 19;
}

export interface AdultOptions {
  hashSecret: string;
  freeCallSec: () => number;
  rulesVersion: () => number;
  selfDeclaredMinAge: () => number;
}

export class AdultService {
  private db: Db;
  private wallet: Wallet;
  private verifier: IdentityVerifier;
  private o: AdultOptions;

  constructor(db: Db, wallet: Wallet, verifier: IdentityVerifier, o: AdultOptions) {
    if (o.hashSecret.length < 32) throw new Error('IDENTITY_HASH_SECRET 은 32자 이상이어야 한다');
    this.db = db;
    this.wallet = wallet;
    this.verifier = verifier;
    this.o = o;
  }

  private hash(kind: string, value: string): string {
    return crypto.createHmac('sha256', this.o.hashSecret).update(`${kind}:${value}`).digest('hex');
  }

  async status(userId: number) {
    const r = await this.db.query<{ country: string; adult_verified_at: Date | null; adult_method: string | null; rules_version: number | null }>(
      'SELECT country, adult_verified_at, adult_method, rules_version FROM users WHERE id = $1',
      [userId],
    );
    const u = r.rows[0];
    if (!u) throw new ServiceError(404, 'user_not_found');
    return {
      method: u.country === 'KR' ? 'kr_identity' : 'self_declared',
      verified: Boolean(u.adult_verified_at),
      rulesAgreed: (u.rules_version ?? 0) >= this.o.rulesVersion(),
      rulesVersion: this.o.rulesVersion(),
    };
  }

  /** 매칭 · 구경 전에 확인 */
  async assertCanJoin(userId: number): Promise<void> {
    const s = await this.status(userId);
    if (!s.verified) throw new ServiceError(403, 'adult_verification_required');
    if (!s.rulesAgreed) throw new ServiceError(403, 'rules_agreement_required');
  }

  /** 국내 본인인증 결과 등록 */
  async verifyKr(userId: number, token: string): Promise<{ freeGrantedSec: number }> {
    const u = (await this.db.query<{ country: string; adult_verified_at: Date | null }>('SELECT country, adult_verified_at FROM users WHERE id = $1', [userId])).rows[0];
    if (!u) throw new ServiceError(404, 'user_not_found');
    if (u.country !== 'KR') throw new ServiceError(400, 'not_kr_account');
    if (u.adult_verified_at) return { freeGrantedSec: 0 };
    const id = await this.verifier.verify(String(token ?? ''));
    if (!isKrAdult(id.birthDate)) throw new ServiceError(403, 'under_age');
    const mark = this.hash('ci', id.ci);
    const grant = await withTx(this.db, async (tx) => {
      const prev = (
        await tx.query<{ user_id: string; free_granted: boolean; status: string }>(
          `SELECT m.user_id, m.free_granted, u.status FROM identity_marks m JOIN users u ON u.id = m.user_id
            WHERE m.kind = 'ci' AND m.mark_hash = $1 FOR UPDATE OF m`,
          [mark],
        )
      ).rows[0];
      let freeGranted = false;
      if (prev && Number(prev.user_id) !== userId) {
        if (prev.status === 'banned') throw new ServiceError(403, 'identity_banned');
        if (prev.status !== 'deleted') throw new ServiceError(409, 'identity_in_use');
        // 탈퇴한 예전 계정의 표시를 새 계정으로 옮긴다. 무료 통화권을 받은 적이 있으면 다시 주지 않는다
        freeGranted = prev.free_granted;
        await tx.query(`UPDATE identity_marks SET user_id = $2 WHERE kind = 'ci' AND mark_hash = $1`, [mark, userId]);
      } else if (prev) {
        freeGranted = prev.free_granted;
      } else {
        await tx.query(`INSERT INTO identity_marks (kind, mark_hash, user_id) VALUES ('ci', $1, $2)`, [mark, userId]);
      }
      await tx.query(`UPDATE users SET adult_verified_at = now(), adult_method = 'kr_identity' WHERE id = $1`, [userId]);
      if (!freeGranted) await tx.query(`UPDATE identity_marks SET free_granted = true WHERE kind = 'ci' AND mark_hash = $1`, [mark]);
      return !freeGranted;
    });
    const sec = grant ? this.o.freeCallSec() : 0;
    if (sec > 0) await this.wallet.grant({ userId, kind: 'CALL', source: 'free', seconds: sec, idemKey: `free-call:ci:${mark}` });
    return { freeGrantedSec: sec };
  }

  /** 해외 계정: 출생 연도 자기 신고 */
  async declareAge(userId: number, birthYear: number): Promise<void> {
    const u = (await this.db.query<{ country: string }>('SELECT country FROM users WHERE id = $1', [userId])).rows[0];
    if (!u) throw new ServiceError(404, 'user_not_found');
    if (u.country === 'KR') throw new ServiceError(400, 'kr_identity_required');
    if (!Number.isInteger(birthYear) || birthYear < 1900) throw new ServiceError(400, 'bad_birth_year');
    // 생일을 모르므로 올해 생일이 안 지났다고 보고 보수적으로 계산한다
    if (new Date().getFullYear() - birthYear - 1 < this.o.selfDeclaredMinAge()) throw new ServiceError(403, 'under_age');
    await this.db.query(`UPDATE users SET adult_verified_at = now(), adult_method = 'self_declared' WHERE id = $1 AND adult_verified_at IS NULL`, [userId]);
  }

  async agreeRules(userId: number, version: number): Promise<void> {
    if (version !== this.o.rulesVersion()) throw new ServiceError(409, 'rules_version_mismatch');
    await this.db.query('UPDATE users SET rules_version = $2, rules_agreed_at = now() WHERE id = $1', [userId, version]);
  }
}
