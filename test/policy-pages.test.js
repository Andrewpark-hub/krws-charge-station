import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';

const publicDir = new URL('../public/', import.meta.url);
const pages = readdirSync(publicDir).filter(name => name.endsWith('.html'));

test('환불정책과 고객센터를 포함한 정적 페이지가 모두 200 으로 열린다', async t => {
  // local.js 와 같이 public 폴더를 그대로 내보내는 서버를 띄운다
  const server = express().use(express.static(fileURLToPath(publicDir))).listen(0);
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  for (const name of ['refund.html', 'support.html', ...pages]) {
    const res = await fetch(base + '/' + name);
    assert.equal(res.status, 200, name);
  }
});

test('모든 html 에 푸터 링크 네 개와 사업자 정보 줄이 있다', () => {
  assert.ok(pages.includes('refund.html') && pages.includes('support.html'));
  for (const name of pages) {
    const html = readFileSync(new URL(name, publicDir), 'utf8');
    for (const link of ['/terms.html', '/privacy.html', '/refund.html', '/support.html']) {
      assert.ok(html.includes(`<a href="${link}">`), name + ' 에 ' + link + ' 링크가 없다');
    }
    assert.ok(html.includes('사업자등록번호, 통신판매업 신고번호: 해당 없음'), name + ' 에 사업자 정보가 없다');
  }
});

test('환불정책에는 시행일과 버전이, 약관에는 버전과 시행일이 적혀 있다', () => {
  const refund = readFileSync(new URL('refund.html', publicDir), 'utf8');
  const terms = readFileSync(new URL('terms.html', publicDir), 'utf8');
  assert.match(refund, /버전 v2 · 시행일 2026년 12월 17일/);
  assert.match(terms, /버전 v2 · 시행일 2026년 12월 17일/);
  assert.ok(terms.includes('href="/refund.html"'));
});
