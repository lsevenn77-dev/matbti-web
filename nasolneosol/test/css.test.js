import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 괄호 하나가 빠지면 그 아래 스타일이 통째로 @media 안에 갇혀 PC 에서 결제·인증 창이 깨진다
test('style.css 의 중괄호 짝이 맞는다', () => {
  const css = readFileSync(new URL('../client/public/style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  let depth = 0;
  for (const c of css) {
    if (c === '{') depth++;
    if (c === '}') assert.ok(--depth >= 0, '닫는 괄호가 더 많다');
  }
  assert.equal(depth, 0);
  assert.doesNotMatch(css, /\{[^{}]*\{[^{}]*\{/); // @media 안에 @media 가 갇힌 곳이 없다
});
