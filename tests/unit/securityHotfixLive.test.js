'use strict';
/**
 * 긴급 보안 핫픽스 (운영 SHA 74a2924 기준, 2026-12-05).
 * - /api/dt/ai-unlock: 구매 완료·결제 성공 처리 비활성화 (503, DB 미호출)
 * - /api/daily: subject_id 단독 인증 제거, 이력 조회도 토큰 필수
 * - /api/ops/metrics: 쿼리스트링 키 fallback 제거, POST 쓰기 관리자 헤더 인증
 * 모의 DB·서비스 사용 (운영 DB 접속·비밀값 조회 없음).
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const http = require('http');

jest.mock('../../database/db', () => ({ query: jest.fn(), pool: null }));
jest.mock('../../services/pointService', () => ({
  getBalance: jest.fn(async () => 0),
  earnPoints: jest.fn(async () => ({ earned: 0 })),
  isFeatureEnabled: jest.fn(async () => false),
}));
jest.mock('../../services/aiGateway', () => ({
  getUserAiStatus: jest.fn(async () => ({ is_premium: false, ai_calls_used: 0, ai_calls_limit: 5 })),
  getStats: jest.fn(async () => ({})),
  logAiEvent: jest.fn(async () => ({})),
}));
jest.mock('../../services/experimentService', () => ({
  assignGroup: jest.fn(async () => ({ group: 'a', copy_cta: '', button_position: '', price_exposed: false })),
  logExposure: jest.fn(async () => ({})),
}));
jest.mock('../../services/agentMetricsService', () => ({
  ALLOWED_TYPES: ['task_start', 'task_complete', 'response_metrics'],
  logEvent: jest.fn(async () => ({ id: 1 })),
}));

const db = require('../../database/db');
const pointService = require('../../services/pointService');
const svc = require('../../services/agentMetricsService');

const ROOT = path.join(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const ADMIN_KEY = 'hotfix-test-admin-key';
const TOKEN = 'token-abcdefghijklmnop';

let savedKey;
beforeAll(() => { savedKey = process.env.ADMIN_API_KEY; process.env.ADMIN_API_KEY = ADMIN_KEY; });
afterAll(() => { process.env.ADMIN_API_KEY = savedKey; });
beforeEach(() => {
  db.query.mockReset();
  db.query.mockResolvedValue({ rows: [] });
  pointService.earnPoints.mockClear();
  svc.logEvent.mockClear();
});

function startApp(mount, router) {
  const app = express();
  app.use(express.json());
  app.use(mount, router);
  return new Promise((resolve) => {
    const s = http.createServer(app).listen(0, '127.0.0.1', () => resolve(s));
  });
}
function req(server, method, p, { headers = {}, body } = {}) {
  const { port } = server.address();
  const data = body ? JSON.stringify(body) : undefined;
  return new Promise((resolve, reject) => {
    const r = http.request({
      host: '127.0.0.1', port, path: p, method,
      headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}), ...headers },
    }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch (e) { json = null; }
        resolve({ status: res.statusCode, text, json });
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

// ─── /api/dt/ai-unlock: 구매 완료·결제 성공 비활성화 ────────────────────
describe('AI 구매 경로 비활성화 (/api/dt/ai-unlock)', () => {
  let server;
  beforeAll(async () => { server = await startApp('/api/dt/ai-unlock', require('../../routes/dtAiUnlockRoutes')); });
  afterAll(() => new Promise((r) => server.close(r)));

  test('POST /purchase 는 503, DB에 아무것도 쓰지 않는다', async () => {
    const r = await req(server, 'POST', '/api/dt/ai-unlock/purchase', { body: { user_id: 'u1', product_type: 'x' } });
    expect(r.status).toBe(503);
    expect(r.json.errorCode).toBe('PURCHASE_TEMPORARILY_DISABLED');
    expect(db.query).not.toHaveBeenCalled();
  });

  test('POST /payment-success 도 503, 구매 처리로 넘어가지 않는다', async () => {
    const r = await req(server, 'POST', '/api/dt/ai-unlock/payment-success', { body: { user_id: 'u1', product_type: 'x', orderId: 'o1', tid: 't1' } });
    expect(r.status).toBe(503);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('회귀: 상품 목록 GET /products 는 기존처럼 200', async () => {
    const r = await req(server, 'GET', '/api/dt/ai-unlock/products');
    expect(r.status).toBe(200);
  });

  test('소스: 구매 핸들러 본문 앞에 차단 응답이 있다', () => {
    const src = read('routes/dtAiUnlockRoutes.js');
    expect((src.match(/PURCHASE_TEMPORARILY_DISABLED/g) || []).length).toBeGreaterThanOrEqual(2);
  });
});

// ─── /api/daily: 본인(토큰) 인증 필수 ────────────────────────────────
describe('일일 체크 본인 인증 (/api/daily)', () => {
  let server;
  beforeAll(async () => { server = await startApp('/api/daily', require('../../routes/dailyCheckRoutes')); });
  afterAll(() => new Promise((r) => server.close(r)));

  test('GET /history?subject_id 만 있으면 401 (이력 조회 불가)', async () => {
    const r = await req(server, 'GET', '/api/daily/history?subject_id=1');
    expect(r.status).toBe(401);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('GET /status?subject_id 만 있으면 401 (잔액·refCode 노출 불가)', async () => {
    const r = await req(server, 'GET', '/api/daily/status?subject_id=1');
    expect(r.status).toBe(401);
    expect(db.query).not.toHaveBeenCalled();
    expect(pointService.getBalance).not.toHaveBeenCalled();
  });

  test('POST /checkin 에 subject_id 만 있으면 401 (포인트 적립 불가)', async () => {
    const r = await req(server, 'POST', '/api/daily/checkin', { body: { subject_id: '1', subject_type: 'trial' } });
    expect(r.status).toBe(401);
    expect(pointService.earnPoints).not.toHaveBeenCalled();
  });

  test('관리자 쿼리 키가 맞아도 subject_id 단독 접근은 401', async () => {
    const r = await req(server, 'GET', `/api/daily/history?subject_id=1&admin_key=${ADMIN_KEY}`);
    expect(r.status).toBe(401);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('토큰이 유효하면 요청의 subject_id 를 무시하고 토큰의 본인 기준으로 조회', async () => {
    db.query.mockImplementation(async (sql, params) => {
      if (/FROM trials\s+WHERE token/.test(sql)) return { rows: [{ id: 7, token: TOKEN, phone: null, ref_code: 'R7', active: true }] };
      return { rows: [] };
    });
    const r = await req(server, 'GET', `/api/daily/history?token=${TOKEN}&subject_id=999`);
    expect(r.status).toBe(200);
    const histCall = db.query.mock.calls.find(([sql]) => /FROM daily_checks/.test(sql));
    expect(histCall).toBeDefined();
    expect(histCall[1][0]).toBe('trial');
    expect(histCall[1][1]).toBe('7');
  });

  test('토큰이 잘못되면 401', async () => {
    db.query.mockResolvedValue({ rows: [] });
    const r = await req(server, 'GET', '/api/daily/history?token=wrong-token-value-xyz');
    expect(r.status).toBe(401);
  });

  test('소스: subject_id 단독 인증 분기와 admin_key 참조가 제거되었다', () => {
    const src = read('routes/dailyCheckRoutes.js');
    expect(src).not.toMatch(/req\.query\.admin_key/);
    expect(src).not.toMatch(/SELECT id, ref_code FROM trials WHERE id/);
  });
});

// ─── /api/ops/metrics: 쓰기 관리자 인증, 쿼리 키 제거 ──────────────────
describe('운영 메트릭 (/api/ops/metrics)', () => {
  let server;
  beforeAll(async () => { server = await startApp('/api/ops/metrics', require('../../routes/agentMetricsRoutes')); });
  afterAll(() => new Promise((r) => server.close(r)));

  const body = { task_id: 't1', event_type: 'task_start', value: {} };

  test('인증 없는 POST 는 401, 기록하지 않는다', async () => {
    const r = await req(server, 'POST', '/api/ops/metrics', { body });
    expect(r.status).toBe(401);
    expect(svc.logEvent).not.toHaveBeenCalled();
  });

  test('쿼리스트링 admin_key 로는 POST 가 401', async () => {
    const r = await req(server, 'POST', `/api/ops/metrics?admin_key=${ADMIN_KEY}`, { body });
    expect(r.status).toBe(401);
    expect(svc.logEvent).not.toHaveBeenCalled();
  });

  test('관리자 헤더가 맞으면 POST 201 (정상 관리자 쓰기 유지)', async () => {
    const r = await req(server, 'POST', '/api/ops/metrics', { headers: { 'x-admin-key': ADMIN_KEY }, body });
    expect(r.status).toBe(201);
    expect(svc.logEvent).toHaveBeenCalledTimes(1);
  });

  test('GET 관리자 조회도 쿼리 키로는 401 (fallback 제거)', async () => {
    const r = await req(server, 'GET', `/api/ops/metrics/log?admin_key=${ADMIN_KEY}`);
    expect(r.status).toBe(401);
  });

  test('소스: requireAdmin 은 헤더만 읽는다', () => {
    const src = read('routes/agentMetricsRoutes.js');
    expect(src).not.toMatch(/req\.query\.admin_key/);
    expect(src).toMatch(/router\.post\('\/', requireAdmin, async/);
  });
});
