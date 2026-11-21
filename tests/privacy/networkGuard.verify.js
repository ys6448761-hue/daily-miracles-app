'use strict';
/**
 * §122 독립 차단 검증 (합성). 실행: node tests/privacy/networkGuard.verify.js
 *
 * - Privacy Hotfix 본 테스트를 로드하지 않는다.
 * - OpenAI 를 로드하거나 호출하지 않는다. API 키를 읽지 않는다.
 * - 외부 서버에 접속하지 않는다. 차단 대상은 루프백 포트 1 이며, 차단된 호출은 소켓을 만들지 않는다.
 * - 이 파일은 Jest 수집 대상이 아니다 (*.test.js 아님).
 */
const path = require('path');
const { spawnSync } = require('child_process');
const dgram = require('dgram');
const net = require('net');
const tls = require('tls');
const http = require('http');
const https = require('https');
const dns = require('dns');
const http2 = require('http2');
const assert = require('assert');

const GUARD = path.join(__dirname, 'networkGuard.js').replace(/\\/g, '/');
const rows = [];
const record = (status, name, detail) => rows.push({ status, name, detail: detail || '' });

function child(script) {
  const r = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 20000 });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

// ── 1. Mock 활성 확인 ──────────────────────────────────────────────────────
{
  const noSentinel = child(`const g=require(${JSON.stringify(GUARD)}); g.assertMockActive({}); console.log('AFTER');`);
  try {
    assert.strictEqual(noSentinel.status, 2);
    assert.ok(!noSentinel.stdout.includes('AFTER'), 'code ran after failed sentinel');
    record('PASS', '1a. Sentinel 누락 시 즉시 종료(2), 이후 코드 미실행');
  } catch (e) { record('FAIL', '1a. Sentinel 누락 시 즉시 종료(2), 이후 코드 미실행', e.message); }

  const wrongValue = child(`const g=require(${JSON.stringify(GUARD)}); g.assertMockActive({__privacyFake:'x'}); console.log('AFTER');`);
  try {
    assert.strictEqual(wrongValue.status, 2);
    assert.ok(!wrongValue.stdout.includes('AFTER'));
    record('PASS', '1b. 잘못된 Sentinel 값이면 즉시 종료(2)');
  } catch (e) { record('FAIL', '1b. 잘못된 Sentinel 값이면 즉시 종료(2)', e.message); }

  const okSentinel = child(`const g=require(${JSON.stringify(GUARD)}); g.installNetworkGuard(); g.assertMockActive({__privacyFake: g.MOCK_SENTINEL}); console.log('AFTER');`);
  try {
    assert.strictEqual(okSentinel.status, 0);
    assert.ok(okSentinel.stdout.includes('AFTER'));
    record('PASS', '1c. Sentinel 일치 시 정상 진행(0)');
  } catch (e) { record('FAIL', '1c. Sentinel 일치 시 정상 진행(0)', e.message); }

  // §123: 가드 미설치 상태에서는 Sentinel 이 맞아도 서비스를 로드하지 않는다 (종료 2).
  const noGuard = child(`const g=require(${JSON.stringify(GUARD)}); g.assertMockActive({__privacyFake: g.MOCK_SENTINEL}); console.log('AFTER');`);
  try {
    assert.strictEqual(noGuard.status, 2);
    assert.ok(!noGuard.stdout.includes('AFTER'), 'services path reached without guard');
    assert.ok(noGuard.stderr.includes('network guard not installed'));
    record('PASS', '1d. 가드 미설치 + Sentinel 일치여도 서비스 로드 전 종료(2)');
  } catch (e) { record('FAIL', '1d. 가드 미설치 + Sentinel 일치여도 서비스 로드 전 종료(2)', e.message); }
}

// ── 2. 외부 네트워크 차단 (in-process, 루프백 포트 1, 소켓 미생성) ──────────
const realExit = process.exit.bind(process); // 가드가 process.exit 를 바꾸기 전에 보관
const guard = require('./networkGuard');
guard.installNetworkGuard();

function expectBlockedSync(name, fn) {
  try {
    fn();
    record('FAIL', `2. 차단: ${name}`, 'call returned without throwing');
  } catch (e) {
    if (e && e.code === 'EXTERNAL_BLOCKED') record('PASS', `2. 차단: ${name}`);
    else record('FAIL', `2. 차단: ${name}`, 'unexpected error: ' + (e && e.code));
  }
}

const before = guard.guardState().attempts;
expectBlockedSync('net.connect', () => net.connect({ host: '127.0.0.1', port: 1 }));
expectBlockedSync('net.createConnection', () => net.createConnection({ host: '127.0.0.1', port: 1 }));
expectBlockedSync('net.Socket#connect', () => new net.Socket().connect({ host: '127.0.0.1', port: 1 }));
expectBlockedSync('tls.connect', () => tls.connect({ host: '127.0.0.1', port: 1 }));
expectBlockedSync('http.request', () => http.request('http://127.0.0.1:1/'));
expectBlockedSync('http.get', () => http.get('http://127.0.0.1:1/'));
expectBlockedSync('https.request', () => https.request('https://127.0.0.1:1/'));
expectBlockedSync('https.get', () => https.get('https://127.0.0.1:1/'));
expectBlockedSync('dns.lookup', () => dns.lookup('localhost', () => {}));
expectBlockedSync('dns.resolve', () => dns.resolve('localhost', () => {}));
expectBlockedSync('http2.connect', () => http2.connect('http://127.0.0.1:1'));
{
  const sock = dgram.createSocket('udp4');
  expectBlockedSync('dgram.send', () => sock.send(Buffer.from('x'), 1, '127.0.0.1'));
  sock.close();
}

(async () => {
  try {
    await globalThis.fetch('http://127.0.0.1:1/');
    record('FAIL', '2. 차단: fetch', 'resolved without error');
  } catch (e) {
    if (e && e.code === 'EXTERNAL_BLOCKED') record('PASS', '2. 차단: fetch');
    else record('FAIL', '2. 차단: fetch', 'unexpected error: ' + (e && e.code));
  }

  const after = guard.guardState();
  const expectedNew = 13; // 위 동기 호출 12 + fetch 1
  if (after.attempts - before === expectedNew) record('PASS', `2z. 차단 시도 카운트 = ${expectedNew}`);
  else record('FAIL', '2z. 차단 시도 카운트', `expected ${expectedNew}, got ${after.attempts - before}`);

  // ── 3. Fail-closed 종료 (자식 프로세스) ─────────────────────────────────
  const failClosed = child(`const g=require(${JSON.stringify(GUARD)}); g.installNetworkGuard();
    try { require('net').connect({host:'127.0.0.1',port:1}); } catch(e) {}
    process.exit(0);`);
  if (failClosed.status === 1) record('PASS', '3a. 차단 시도 후 process.exit(0) 은 실패(1)로 종료');
  else record('FAIL', '3a. 차단 시도 후 process.exit(0) 은 실패(1)로 종료', `status ${failClosed.status}`);

  const cleanExit = child(`const g=require(${JSON.stringify(GUARD)}); g.installNetworkGuard(); process.exit(0);`);
  if (cleanExit.status === 0) record('PASS', '3b. 차단 시도 없으면 정상 종료(0) 유지 (오탐 없음)');
  else record('FAIL', '3b. 차단 시도 없으면 정상 종료(0) 유지', `status ${cleanExit.status}`);

  // ── 4. 본 테스트 파일 구문 검사 (실행 아님) ─────────────────────────────
  const syntax = spawnSync(process.execPath, ['--check', path.join(__dirname, 'privacyHotfix.node.js')], { encoding: 'utf8' });
  if (syntax.status === 0) record('PASS', '4. privacyHotfix.node.js 구문 검사 통과 (실행 아님, --check)');
  else record('FAIL', '4. privacyHotfix.node.js 구문 검사', (syntax.stderr || '').slice(0, 200));

  // ── 결과 ────────────────────────────────────────────────────────────────
  for (const r of rows) console.log(`${r.status}  ${r.name}${r.detail ? '  :: ' + r.detail : ''}`);
  const fails = rows.filter((r) => r.status === 'FAIL').length;
  console.log(`\nnetworkGuard verify: ${rows.length - fails} passed, ${fails} failed`);
  console.log('UNVERIFIED (차단 대상 아님, 미확인): worker_threads, child_process, 네이티브 애드온, process.binding, dns.promises, undici 직접 import');
  realExit(fails > 0 ? 1 : 0);
})();
