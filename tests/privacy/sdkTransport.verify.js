'use strict';
/**
 * §124 — OpenAI SDK 전송 경로 합성 검증 (네트워크 없음).
 * 실행: node tests/privacy/sdkTransport.verify.js
 *
 * - 실제 OpenAI 엔드포인트에 접속하지 않는다. 기본 주소는 .invalid 합성 주소이며 해석되지 않는다.
 * - API 키는 합성 문자열이다. 환경변수를 읽지 않는다 (모든 옵션을 명시 전달, 기본값 평가 회피).
 * - 요청은 SDK 의 fetch 주입점으로 전달된 메모리 내 합성 Transport 가 처리한다. 소켓을 만들지 않는다.
 * - Privacy Hotfix 본 테스트를 로드하지 않는다.
 * - 이 파일은 Jest 수집 대상이 아니다 (*.test.js 아님).
 */
const path = require('path');
const assert = require('assert');

const realExit = process.exit.bind(process);
const guard = require('./networkGuard');
// 가드는 SDK 클라이언트를 만들기 전에 설치되어야 한다 (SDK 는 생성 시점의 fetch 를 고정한다).
guard.installNetworkGuard();

const SYNTH_BASE = 'https://synthetic-transport.invalid/v1';
const SYNTH_KEY = 'synthetic-key-not-real';
const rows = [];
const record = (status, name, detail) => rows.push({ status, name, detail: detail || '' });

(async () => {
  const OpenAI = require('openai').OpenAI; // 실제 SDK 모듈 로드 (네트워크 없음)
  const before = guard.guardState().attempts;

  // ── 1–3. 합성 Transport 주입 시 SDK 요청 조립 경로 ─────────────────────────
  const calls = [];
  // 헤더 존재 여부만 본다 (값은 읽거나 기록하지 않는다). Headers 인스턴스와 평범한 객체를 모두 처리.
  const hasAuthHeader = (h) => {
    if (!h) return false;
    if (typeof h.get === 'function') return h.get('authorization') != null;
    return Object.keys(h).some((k) => k.toLowerCase() === 'authorization');
  };
  const syntheticFetch = async (url, init) => {
    calls.push({ url: String(url), method: init && init.method, hasAuth: hasAuthHeader(init && init.headers), hasBody: !!(init && init.body) });
    const body = JSON.stringify({
      id: 'synthetic-1', object: 'chat.completion', created: 0, model: 'synthetic',
      choices: [{ index: 0, message: { role: 'assistant', content: 'SYNTHETIC_REPLY' }, finish_reason: 'stop', logprobs: null }],
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const client = new OpenAI({
    apiKey: SYNTH_KEY,
    baseURL: SYNTH_BASE,
    organization: null,
    project: null,
    webhookSecret: null,
    logLevel: 'warn',
    maxRetries: 0,
    timeout: 5000,
    fetch: syntheticFetch,
  });

  let reply = null;
  try {
    const res = await client.chat.completions.create({
      model: 'synthetic-model',
      messages: [{ role: 'user', content: 'synthetic input' }],
    });
    reply = res && res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content;
  } catch (e) {
    reply = 'ERROR: ' + (e && e.message);
  }

  try {
    assert.strictEqual(calls.length, 1, 'synthetic transport call count');
    assert.strictEqual(reply, 'SYNTHETIC_REPLY', 'reply: ' + reply);
    record('PASS', '1. SDK 가 주입된 합성 Transport 를 사용 (호출 1회, 합성 응답 수신)');
  } catch (e) { record('FAIL', '1. SDK 가 주입된 합성 Transport 를 사용', e.message); }

  try {
    const c = calls[0] || {};
    assert.ok(c.url.startsWith(SYNTH_BASE), 'url base');
    assert.ok(c.url.endsWith('/chat/completions'), 'url path');
    assert.strictEqual(c.method, 'POST');
    assert.ok(c.hasBody, 'body present');
    record('PASS', '3. 요청 조립 경로: POST, 합성 기본주소 + /chat/completions, 본문 존재 (내용 미기록)');
  } catch (e) { record('FAIL', '3. 요청 조립 경로', e.message); }

  try {
    assert.ok(calls[0] && calls[0].hasAuth, 'auth header');
    record('PASS', '3b. 인증 헤더 존재 (값은 기록하지 않음, 합성 키)');
  } catch (e) { record('FAIL', '3b. 인증 헤더 존재', e.message); }

  const afterSynth = guard.guardState().attempts;
  try {
    assert.strictEqual(afterSynth - before, 0, 'network function attempts during synthetic run');
    record('PASS', '2. 합성 Transport 실행 중 실제 네트워크 함수 시도 0회 (가드 카운트 0)');
  } catch (e) { record('FAIL', '2. 실제 네트워크 함수 시도 0회', e.message); }

  // ── 4. Transport 가 없을 때: 가드가 SDK 기본 경로를 차단 (fail-closed) ──────
  const clientNoTransport = new OpenAI({
    apiKey: SYNTH_KEY,
    baseURL: SYNTH_BASE,
    organization: null,
    project: null,
    webhookSecret: null,
    logLevel: 'warn',
    maxRetries: 0,
    timeout: 5000,
  });
  let blockedMsg = null;
  try {
    await clientNoTransport.chat.completions.create({ model: 'synthetic-model', messages: [{ role: 'user', content: 'synthetic input' }] });
    blockedMsg = 'resolved';
  } catch (e) {
    blockedMsg = (e && e.message ? e.message : '') + ' | ' + (e && e.cause && e.cause.message ? e.cause.message : '');
  }
  try {
    assert.ok(blockedMsg !== 'resolved', 'request was not blocked');
    assert.ok(blockedMsg.includes('EXTERNAL_NETWORK_BLOCKED'), 'block marker missing: ' + blockedMsg.slice(0, 120));
    const kinds = guard.guardState().kinds;
    assert.ok((kinds.fetch || 0) >= 1, 'fetch kind not counted');
    record('PASS', '4. Transport 미주입 시 SDK 기본 fetch 가 가드에서 차단됨 (fail-closed)');
  } catch (e) { record('FAIL', '4. Transport 미주입 시 가드 차단', e.message); }

  // ── 5. 미확인 경계 기록 ────────────────────────────────────────────────────
  rows.push({ status: 'NOTE', name: '5. Guard 미설치 상태의 SDK 기본 경로', detail: '미실행 (실제 전역 fetch 가 호출되어 외부 요청이 날 수 있어 실행하지 않음). §123 의 Mock·Guard 순서 보장과 정적 확인으로 갈음' });
  rows.push({ status: 'NOTE', name: 'SDK 실제 소켓 경로 (undici 내부)', detail: '미확인: 합성 Transport 주입 시 undici 까지 내려가지 않음. 기본 fetch 경로는 가드가 함수 수준에서 차단하는 것만 확인' });

  // ── 결과 ─────────────────────────────────────────────────────────────────
  for (const r of rows) console.log(`${r.status}  ${r.name}${r.detail ? '  :: ' + r.detail : ''}`);
  const fails = rows.filter((r) => r.status === 'FAIL').length;
  console.log(`\nsdkTransport verify: ${rows.filter((r) => r.status === 'PASS').length} passed, ${fails} failed`);
  realExit(fails > 0 ? 1 : 0);
})().catch((e) => {
  console.log('FAIL  unexpected: ' + (e && e.message));
  realExit(1);
});
