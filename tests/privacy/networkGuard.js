'use strict';
/**
 * §122 — Node Privacy 테스트 전용 안전장치 (최소).
 *
 * 1) fail-closed 외부 네트워크 차단: 아래 전송 경로를 호출 시점에 예외로 막는다.
 *    net / tls / http / https / dns / dgram / http2 / fetch.
 *    차단된 시도는 "종류(kind)"만 센다. 목적지·payload 는 기록하지 않는다.
 *    차단 시도가 1건 이라도 있으면 process.exit 가 성공(0)으로 끝나지 않는다.
 * 2) Mock sentinel 검사: OpenAI 가짜 모듈에 표식이 있는지 확인하고, 없으면 서비스 로드 전에 종료한다.
 *
 * 이 모듈은 외부 서버에 접속하지 않는다. API 키를 읽지 않는다. OpenAI 클라이언트를 만들지 않는다.
 * 검증되지 않은 전송 경로 (worker_threads, child_process, 네이티브 애드온, process.binding 등) 는 차단 대상이 아니다.
 */
const net = require('net');
const tls = require('tls');
const http = require('http');
const https = require('https');
const dns = require('dns');
const dgram = require('dgram');
const http2 = require('http2');

const MOCK_SENTINEL = 'privacy-hotfix-openai-fake-v1';
const state = { installed: false, attempts: 0, kinds: {} };

function blockedError(kind) {
  state.attempts += 1;
  state.kinds[kind] = (state.kinds[kind] || 0) + 1;
  const err = new Error('EXTERNAL_NETWORK_BLOCKED: ' + kind);
  err.code = 'EXTERNAL_BLOCKED';
  return err;
}

function wrapSync(obj, key, kind) {
  obj[key] = function blockedSync() { throw blockedError(kind); };
}

function installNetworkGuard() {
  if (state.installed) return;
  state.installed = true;

  wrapSync(net.Socket.prototype, 'connect', 'net.Socket.connect');
  wrapSync(net, 'connect', 'net.connect');
  wrapSync(net, 'createConnection', 'net.createConnection');
  wrapSync(tls, 'connect', 'tls.connect');
  wrapSync(http, 'request', 'http.request');
  wrapSync(http, 'get', 'http.get');
  wrapSync(https, 'request', 'https.request');
  wrapSync(https, 'get', 'https.get');
  wrapSync(dns, 'lookup', 'dns.lookup');
  wrapSync(dns, 'resolve', 'dns.resolve');
  wrapSync(dgram.Socket.prototype, 'send', 'dgram.send');
  wrapSync(http2, 'connect', 'http2.connect');
  globalThis.fetch = async function blockedFetch() { throw blockedError('fetch'); };

  // fail-closed: 차단 시도가 있었다면 성공 종료(0)를 허용하지 않는다.
  const realExit = process.exit.bind(process);
  process.exit = function guardedExit(code) {
    return realExit(state.attempts > 0 ? 1 : code);
  };
}

/**
 * Mock 활성 확인. 표식이 없으면 서비스 로드 전에 종료한다 (exit 2).
 * 이 함수는 OpenAI 클라이언트를 생성하거나 호출하지 않는다.
 */
function assertMockActive(mod) {
  // §123: 네트워크 가드가 설치되지 않았으면 서비스를 로드하지 않는다 (가드 미설치 상태의 서비스 로딩 방지).
  if (!state.installed) {
    process.stderr.write('ABORT: network guard not installed; services not loaded; no request issued\n');
    process.exit(2);
  }
  if (!mod || mod.__privacyFake !== MOCK_SENTINEL) {
    process.stderr.write('ABORT: OpenAI mock sentinel missing; services not loaded; no request issued\n');
    process.exit(2);
  }
}

function guardState() {
  return { installed: state.installed, attempts: state.attempts, kinds: { ...state.kinds } };
}

module.exports = { installNetworkGuard, assertMockActive, guardState, MOCK_SENTINEL };
