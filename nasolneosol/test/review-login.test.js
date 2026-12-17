import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FileStore } from '../server/store.js';
import { ensureReviewAccounts, reviewLogin } from '../server/review-login.js';

test('심사용 계정: 아이디·비밀번호 로그인', () => {
  const store = new FileStore(null);
  ensureReviewAccounts(store, { root: process.cwd() });
  ensureReviewAccounts(store, { root: process.cwd() }); // 두 번 불러도 하나만
  assert.equal([...store.users.values()].length, 1);
  const bad = reviewLogin(store, 'tossreview', 'wrong', '1.1.1.1');
  assert.equal(bad.status, 401);
  assert.equal(reviewLogin(store, 'nobody', 'x', '1.1.1.1').status, 401);
  for (let i = 0; i < 10; i++) reviewLogin(store, 'tossreview', 'wrong', '2.2.2.2');
  assert.equal(reviewLogin(store, 'tossreview', 'wrong', '2.2.2.2').status, 429);
  const u = [...store.users.values()][0];
  assert.equal(u.handle, 'tossreview');
  assert.ok(u.identities.includes('review:tossreview'));
  assert.ok(u.profile.age >= 19);
});
