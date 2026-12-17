import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// vercel.json 에 보안 헤더 세 개가 모든 경로에 붙어 있는지 확인한다.
test('vercel.json 이 보안 헤더 세 개를 모든 경로에 붙인다', () => {
  const config = JSON.parse(readFileSync('vercel.json', 'utf8'));
  const rule = config.headers.find((h) => h.source === '/(.*)');
  assert.ok(rule, '/(.*) 경로 규칙이 있어야 한다');
  const map = Object.fromEntries(rule.headers.map((h) => [h.key, h.value]));
  assert.equal(map['X-Frame-Options'], 'DENY');
  assert.equal(map['X-Content-Type-Options'], 'nosniff');
  assert.equal(map['Referrer-Policy'], 'strict-origin-when-cross-origin');
  // CSP 는 일부러 넣지 않는다. 토스 결제위젯 스크립트와 충돌하기 쉽다.
  assert.equal(map['Content-Security-Policy'], undefined);
});

// ws 는 8.23 이상이어야 npm audit high 가 없다.
test('package.json 이 ws 를 8.23 이상으로 고정한다', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal(pkg.overrides.ws, '^8.23.0');
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  const [major, minor] = lock.packages['node_modules/ws'].version.split('.').map(Number);
  assert.equal(major, 8);
  assert.ok(minor >= 23, `ws 버전이 ${lock.packages['node_modules/ws'].version} 이다`);
});
