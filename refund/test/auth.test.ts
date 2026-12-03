import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Db } from '../src/db/pool.ts';
import { Tokens } from '../src/auth/tokens.ts';
import { SocialAuth, AuthError } from '../src/auth/providers.ts';
import { AuthService } from '../src/auth/auth-service.ts';
import { AdultService, isKrAdult, type IdentityVerifier } from '../src/auth/adult.ts';
import { Wallet } from '../src/wallet/wallet.ts';
import { freshDb } from './helpers.ts';

// 가짜 Apple · Google: 우리가 만든 RSA 키로 서명하고, JWKS 요청에 그 공개키를 돌려준다
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });

function jwt(payload: Record<string, unknown>, key = privateKey, kid = 'k1') {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid })).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${h}.${p}.${crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), key).toString('base64url')}`;
}

const fetcher = (async (url: string) => {
  if (url.includes('appleid.apple.com/auth/keys') || url.includes('googleapis.com/oauth2/v3/certs')) return new Response(JSON.stringify({ keys: [jwk] }));
  if (url.includes('kapi.kakao.com/v1/user/access_token_info')) return new Response(JSON.stringify({ id: 777, app_id: 1234 }));
  return new Response('{}', { status: 404 });
}) as typeof fetch;

const exp = () => Math.floor(Date.now() / 1000) + 600;
const social = new SocialAuth({ appleAudiences: ['com.refund.app'], googleAudiences: ['g-client'], kakaoAppId: '1234' }, fetcher);

test('Apple ID 토큰: 서명 · 발급자 · 대상 · 만료를 확인한다', async () => {
  const ok = await social.verify('apple', jwt({ iss: 'https://appleid.apple.com', aud: 'com.refund.app', sub: 'apple-1', exp: exp() }));
  assert.equal(ok.subject, 'apple-1');
  const bad = [
    jwt({ iss: 'https://appleid.apple.com', aud: 'com.refund.app', sub: 'x', exp: exp() }, other.privateKey),
    jwt({ iss: 'https://evil.example', aud: 'com.refund.app', sub: 'x', exp: exp() }),
    jwt({ iss: 'https://appleid.apple.com', aud: 'other.app', sub: 'x', exp: exp() }),
    jwt({ iss: 'https://appleid.apple.com', aud: 'com.refund.app', sub: 'x', exp: Math.floor(Date.now() / 1000) - 3600 }),
    'not.a.jwt',
  ];
  for (const t of bad) await assert.rejects(social.verify('apple', t), AuthError);
});

test('Google 은 인증된 이메일만, Kakao 는 우리 앱 토큰만', async () => {
  const g = await social.verify('google', jwt({ iss: 'https://accounts.google.com', aud: 'g-client', sub: 'g-1', exp: exp(), email: 'a@b.c', email_verified: false }));
  assert.equal(g.email, undefined);
  assert.equal((await social.verify('kakao', 'kakao-token')).subject, '777');
  const otherApp = new SocialAuth({ appleAudiences: [], googleAudiences: [], kakaoAppId: '9999' }, fetcher);
  await assert.rejects(otherApp.verify('kakao', 'kakao-token'), { code: 'bad_audience' });
  await assert.rejects(otherApp.verify('apple', 'x'), { code: 'provider_not_configured' });
});

test('국내 성인 기준: 만 19세가 되는 해 1월 1일부터', () => {
  const now = new Date('2026-12-03');
  assert.equal(isKrAdult('20071231', now), true);
  assert.equal(isKrAdult('20080101', now), false);
});

let db: Db | null;
before(async () => {
  db = await freshDb();
});
after(async () => db?.end());

test('로그인: 처음이면 회원을 만들고, 리프레시 토큰은 한 번만 쓸 수 있다', async (t) => {
  if (!db) return t.skip('DB 없음');
  const auth = new AuthService(db, new Tokens('s'.repeat(32)), social);
  const cred = jwt({ iss: 'https://appleid.apple.com', aud: 'com.refund.app', sub: 'apple-login', exp: exp() });
  const s1 = await auth.login('apple', cred, { country: 'kr', language: 'ko' });
  assert.equal(s1.isNew, true);
  const s2 = await auth.login('apple', cred, {});
  assert.equal(s2.isNew, false);
  assert.equal(s2.userId, s1.userId);
  const u = (await db.query('SELECT country, language FROM users WHERE id = $1', [s1.userId])).rows[0];
  assert.deepEqual(u, { country: 'KR', language: 'ko' });
  const s3 = await auth.refresh(s2.refreshToken);
  assert.equal(s3.userId, s1.userId);
  await assert.rejects(auth.refresh(s2.refreshToken), { code: 'bad_token' });
});

test('국내 본인인증: 무료 통화권은 사람당 한 번, 다른 계정 · 영구 제한 회원은 막는다', async (t) => {
  if (!db) return t.skip('DB 없음');
  const auth = new AuthService(db, new Tokens('s'.repeat(32)), social);
  const wallet = new Wallet(db);
  const people: Record<string, { ci: string; birthDate: string }> = { kim: { ci: 'CI-KIM', birthDate: '19900101' }, teen: { ci: 'CI-TEEN', birthDate: '20120505' } };
  const verifier: IdentityVerifier = { verify: async (tok) => people[tok] };
  const adult = new AdultService(db, wallet, verifier, { hashSecret: 'h'.repeat(32), freeCallSec: () => 600, rulesVersion: () => 1, selfDeclaredMinAge: () => 18 });
  const mk = async (country = 'KR') => (await auth.login('dev', '', { country, language: 'ko' })).userId;

  const a = await mk();
  await assert.rejects(adult.assertCanJoin(a), { code: 'adult_verification_required' });
  assert.equal((await adult.verifyKr(a, 'kim')).freeGrantedSec, 600);
  assert.equal(await wallet.balance(a, 'CALL'), 600);
  await assert.rejects(adult.assertCanJoin(a), { code: 'rules_agreement_required' });
  await adult.agreeRules(a, 1);
  await adult.assertCanJoin(a);
  const stored = (await db.query(`SELECT mark_hash FROM identity_marks WHERE user_id = $1`, [a])).rows[0].mark_hash;
  assert.ok(!stored.includes('CI-KIM'), 'CI 원문은 저장하지 않는다');

  const b = await mk();
  await assert.rejects(adult.verifyKr(b, 'kim'), { code: 'identity_in_use' });
  await assert.rejects(adult.verifyKr(b, 'teen'), { code: 'under_age' });

  // 탈퇴 후 재가입: 인증은 되지만 무료 통화권은 다시 주지 않는다
  await db.query(`UPDATE users SET status = 'deleted' WHERE id = $1`, [a]);
  const c = await mk();
  assert.equal((await adult.verifyKr(c, 'kim')).freeGrantedSec, 0);
  // 영구 제한된 사람의 재가입은 막는다
  await db.query(`UPDATE users SET status = 'banned' WHERE id = $1`, [c]);
  await assert.rejects(adult.verifyKr(await mk(), 'kim'), { code: 'identity_banned' });

  // 해외: 출생 연도 자기 신고, 국내 계정은 자기 신고 불가
  const us = await mk('US');
  await assert.rejects(adult.declareAge(us, new Date().getFullYear() - 18), { code: 'under_age' });
  await adult.declareAge(us, 1995);
  assert.equal((await adult.status(us)).verified, true);
  await assert.rejects(adult.declareAge(await mk('KR'), 1990), { code: 'kr_identity_required' });
  await assert.rejects(adult.verifyKr(us, 'kim'), { code: 'not_kr_account' });
});
