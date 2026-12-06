'use strict';
/**
 * AI Unlock 잔여 위험 임시 차단 (2026-12-06).
 * - GET /api/dt/ai-unlock/status: 사용자 ID 기반 조회 차단 (503), 서비스 미호출
 * - POST /api/dt/ai-unlock/event: 무인증 이벤트 쓰기 차단 (503), 기록·노출 로직 미호출
 * - GET /products 등 나머지 경로는 그대로 200
 * 모의 DB·서비스 사용. 운영 DB·실제 사용자 정보 없음.
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const http = require('http');

jest.mock('../../database/db', () => ({ query: jest.fn(), pool: null }));
jest.mock('../../services/aiGateway', () => ({
  getUserAiStatus: jest.fn(async () => ({ is_premium: false, ai_calls_used: 0, ai_calls_limit: 5 })),
  getStats: jest.fn(async () => ({})),
  logAiEvent: jest.fn(async () => ({})),
}));
jest.mock('../../services/experimentService', () => ({
  assignGroup: jest.fn(async () => ({ group: 'a', copy_cta: '', button_position: '', price_exposed: false })),
  logExposure: jest.fn(async () => ({})),
}));

const db = require('../../database/db');
const aiGateway = require('../../services/aiGateway');
const experimentSvc = require('../../services/experimentService');

const ROOT = path.join(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

let server;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/dt/ai-unlock', require('../../routes/dtAiUnlockRoutes'));
  server = await new Promise((resolve) => {
    const s = http.createServer(app).listen(0, '127.0.0.1', () => resolve(s));
  });
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
  db.query.mockReset();
  db.query.mockResolvedValue({ rows: [] });
  aiGateway.getUserAiStatus.mockClear();
  aiGateway.logAiEvent.mockClear();
  experimentSvc.assignGroup.mockClear();
  experimentSvc.logExposure.mockClear();
});

function req(method, p, body) {
  const { port } = server.address();
  const data = body ? JSON.stringify(body) : undefined;
  return new Promise((resolve, reject) => {
    const r = http.request({
      host: '127.0.0.1', port, path: p, method,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
    }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch (e) { json = null; }
        resolve({ status: res.statusCode, json });
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

describe('GET /status — 사용자 ID 기반 조회 차단', () => {
  test('user_id 가 있어도 503, 상태·실험 서비스를 호출하지 않는다', async () => {
    const r = await req('GET', '/api/dt/ai-unlock/status?user_id=some-user');
    expect(r.status).toBe(503);
    expect(r.json.errorCode).toBe('AI_UNLOCK_TEMPORARILY_DISABLED');
    expect(aiGateway.getUserAiStatus).not.toHaveBeenCalled();
    expect(experimentSvc.assignGroup).not.toHaveBeenCalled();
    expect(db.query).not.toHaveBeenCalled();
  });

  test('user_id 가 없어도 503 (익명 조회도 차단)', async () => {
    const r = await req('GET', '/api/dt/ai-unlock/status');
    expect(r.status).toBe(503);
    expect(aiGateway.getUserAiStatus).not.toHaveBeenCalled();
  });
});

describe('POST /event — 무인증 이벤트 쓰기 차단', () => {
  test('503, 이벤트 기록·실험 노출 기록을 하지 않는다', async () => {
    const r = await req('POST', '/api/dt/ai-unlock/event', {
      user_id: 'x', event_name: 'upgrade_clicked', stage: 'limit', group: 'a',
    });
    expect(r.status).toBe(503);
    expect(r.json.errorCode).toBe('AI_UNLOCK_TEMPORARILY_DISABLED');
    expect(aiGateway.logAiEvent).not.toHaveBeenCalled();
    expect(experimentSvc.logExposure).not.toHaveBeenCalled();
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('회귀 — 나머지 공개 경로 유지', () => {
  test('GET /products 는 200', async () => {
    const r = await req('GET', '/api/dt/ai-unlock/products');
    expect(r.status).toBe(200);
  });
});

describe('소스 검사', () => {
  test('두 경로에 차단 응답이 있고, 차단 코드가 서비스 호출보다 앞에 있다', () => {
    const src = read('routes/dtAiUnlockRoutes.js');
    const statusIdx = src.indexOf("router.get('/status'");
    const eventIdx = src.indexOf("router.post('/event'");
    const blockCount = (src.match(/AI_UNLOCK_TEMPORARILY_DISABLED/g) || []).length;
    expect(blockCount).toBe(2);
    expect(src.indexOf('AI_UNLOCK_TEMPORARILY_DISABLED', statusIdx))
      .toBeLessThan(src.indexOf('aiGateway.getUserAiStatus', statusIdx));
    expect(src.indexOf('AI_UNLOCK_TEMPORARILY_DISABLED', eventIdx))
      .toBeLessThan(src.indexOf('aiGateway.logAiEvent', eventIdx));
  });
});
