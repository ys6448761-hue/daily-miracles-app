'use strict';
/**
 * 관리자·고객 상품 혜택 조회 분리 (2026-12-05, A안).
 * - 관리자 GET /api/admin/dt/products/:id/benefits: adminAuth 필수, 미확정 혜택 포함
 * - 고객 /api/dt/products/:id, /route/:route: 제휴 확정 혜택만, 상품 정보 유지
 * - 여행안내 혜택 조회: 제휴 확정만, 모이핀 규칙 유지, 일반 카페 목록은 무변경
 * - 관리자 화면: 새 관리자 GET + 헤더 인증, 쿼리스트링 키 미사용
 * 모의 DB 사용 (운영 DB 접속 없음). 제휴 조건은 SQL 문자열 검사 + 모의 실행으로 확인한다.
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const http = require('http');

jest.mock('../../database/db', () => ({ query: jest.fn() }));
jest.mock('../../services/sessionService', () => ({ touchSession: jest.fn(), getSession: jest.fn(), updateJourneyContext: jest.fn() }));
jest.mock('../../services/fallbackService', () => ({ getFallback: jest.fn() }));

const db = require('../../database/db');

const ROOT = path.join(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const TEST_ADMIN_KEY = 'unit-test-admin-key';
const PRODUCT_ID = '11111111-2222-4333-8444-555555555555';

// 모의 DB: 제휴 확정 조건이 SQL에 있으면 그 조건을 적용한다 (운영 DB 아님)
function applyAffiliation(sql, rows) {
  return /affiliation_status\s*=\s*'confirmed'/.test(sql)
    ? rows.filter((r) => r.affiliation_status === 'confirmed')
    : rows;
}

const BENEFIT_ROWS = [
  { id: 'bc', benefit_id: 'bc', product_id: PRODUCT_ID, benefit_type: 'discount', title: '확정 혜택', display_copy: 'CONFIRMED-COPY-OK', description: null, location_hint: null, valid_from: null, valid_to: null, partner_id: 'pc', partner_name: '확정카페', partner_category: 'cafe', address: null, lat: null, lng: null, display_order: 1, affiliation_status: 'confirmed', info_status: 'verified' },
  { id: 'bu', benefit_id: 'bu', product_id: PRODUCT_ID, benefit_type: 'free', title: '미확정 혜택', display_copy: 'UNCONFIRMED-COPY-XYZ', description: null, location_hint: null, valid_from: null, valid_to: null, partner_id: 'pu', partner_name: '미확정식당', partner_category: 'restaurant', address: null, lat: null, lng: null, display_order: 2, affiliation_status: 'negotiating', info_status: 'verified' },
];
const PRODUCT_ROW = { id: PRODUCT_ID, product_code: 'P1', city_code: 'yeosu', city_name: '여수', country_code: 'KR', route_type: 'night', title: '별빛 1박 상품', price: 189000, tag: null, benefit_types: ['free'] };

function startApp(mountPath, router) {
  const app = express();
  app.use(mountPath, router);
  return new Promise((resolve) => {
    const server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(server));
  });
}
function call(server, method, p, headers = {}) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(body); } catch (e) { json = null; }
        resolve({ status: res.statusCode, text: body, json });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

let savedKey;
beforeAll(() => { savedKey = process.env.ADMIN_API_KEY; process.env.ADMIN_API_KEY = TEST_ADMIN_KEY; });
afterAll(() => { process.env.ADMIN_API_KEY = savedKey; });
beforeEach(() => { db.query.mockReset(); });

describe('관리자 GET /api/admin/dt/products/:id/benefits', () => {
  let server;
  beforeAll(async () => { server = await startApp('/api/admin/dt', require('../../routes/dtAdminBenefitRoutes')); });
  afterAll(() => new Promise((r) => server.close(r)));

  test('인증 헤더가 없으면 401, DB를 호출하지 않는다', async () => {
    const r = await call(server, 'GET', `/api/admin/dt/products/${PRODUCT_ID}/benefits`);
    expect(r.status).toBe(401);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('잘못된 키 헤더는 401', async () => {
    const r = await call(server, 'GET', `/api/admin/dt/products/${PRODUCT_ID}/benefits`, { 'X-Admin-Key': 'wrong' });
    expect(r.status).toBe(401);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('올바른 헤더면 미확정 혜택을 포함해 연결 정보를 반환한다 (benefits[].id = 혜택 ID)', async () => {
    db.query.mockImplementation(async () => ({ rows: BENEFIT_ROWS }));
    const r = await call(server, 'GET', `/api/admin/dt/products/${PRODUCT_ID}/benefits`, { 'X-Admin-Key': TEST_ADMIN_KEY });
    expect(r.status).toBe(200);
    expect(r.json.ok).toBe(true);
    expect(r.json.benefits.map((b) => b.id).sort()).toEqual(['bc', 'bu']);
    expect(r.json.benefits.find((b) => b.id === 'bu').affiliation_status).toBe('negotiating');
  });

  test('이 경로의 SQL은 제휴 조건을 적용하지 않는다 (관리자는 미확정도 확인)', async () => {
    db.query.mockImplementation(async () => ({ rows: BENEFIT_ROWS }));
    await call(server, 'GET', `/api/admin/dt/products/${PRODUCT_ID}/benefits`, { 'X-Admin-Key': TEST_ADMIN_KEY });
    const sql = db.query.mock.calls[0][0];
    expect(sql).toMatch(/FROM dt_product_benefits pb/);
    expect(sql).not.toMatch(/affiliation_status\s*=\s*'confirmed'/);
  });

  test('UUID가 아닌 상품 ID는 400', async () => {
    const r = await call(server, 'GET', '/api/admin/dt/products/P1/benefits', { 'X-Admin-Key': TEST_ADMIN_KEY });
    expect(r.status).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('연결 혜택이 없으면 빈 배열 (200)', async () => {
    db.query.mockImplementation(async () => ({ rows: [] }));
    const r = await call(server, 'GET', `/api/admin/dt/products/${PRODUCT_ID}/benefits`, { 'X-Admin-Key': TEST_ADMIN_KEY });
    expect(r.status).toBe(200);
    expect(r.json.benefits).toEqual([]);
  });
});

describe('고객 상품 조회 — 제휴 확정 혜택만, 상품 정보 유지', () => {
  let server;
  beforeAll(async () => { server = await startApp('/api/dt/products', require('../../routes/dtProductRoutes')); });
  afterAll(() => new Promise((r) => server.close(r)));

  test('/:id: 확정 혜택만 응답, 미확정 문구 없음, 상품명·가격 유지', async () => {
    db.query.mockImplementation(async (sql) => {
      if (/FROM dt_products p\s+JOIN dt_regions/.test(sql)) return { rows: [PRODUCT_ROW] };
      if (/FROM dt_product_benefits pb/.test(sql)) return { rows: applyAffiliation(sql, BENEFIT_ROWS) };
      return { rows: [] };
    });
    const r = await call(server, 'GET', `/api/dt/products/${PRODUCT_ID}`);
    expect(r.status).toBe(200);
    expect(r.json.product.title).toBe('별빛 1박 상품');
    expect(r.json.product.price).toBe(189000);
    expect(r.json.benefits.map((b) => b.id)).toEqual(['bc']);
    expect(r.text).not.toMatch(/UNCONFIRMED-COPY-XYZ|미확정식당/);
  });

  test('/:id: 미확정 혜택만 있으면 benefits 빈 배열, 상품은 그대로', async () => {
    db.query.mockImplementation(async (sql) => {
      if (/FROM dt_products p\s+JOIN dt_regions/.test(sql)) return { rows: [PRODUCT_ROW] };
      if (/FROM dt_product_benefits pb/.test(sql)) return { rows: applyAffiliation(sql, [BENEFIT_ROWS[1]]) };
      return { rows: [] };
    });
    const r = await call(server, 'GET', `/api/dt/products/${PRODUCT_ID}`);
    expect(r.status).toBe(200);
    expect(r.json.benefits).toEqual([]);
    expect(r.json.product.title).toBe('별빛 1박 상품');
  });

  test('/route/:route: 확정 혜택만, 상품 목록 필드 유지', async () => {
    db.query.mockImplementation(async (sql) => {
      if (/FROM dt_products\s+WHERE city_code/.test(sql)) return { rows: [PRODUCT_ROW] };
      if (/FROM dt_product_benefits pb/.test(sql)) return { rows: applyAffiliation(sql, BENEFIT_ROWS.map((b) => ({ ...b, product_id: PRODUCT_ID }))) };
      return { rows: [] };
    });
    const r = await call(server, 'GET', '/api/dt/products/route/night');
    expect(r.status).toBe(200);
    const prod = r.json.products[0];
    expect(prod.title).toBe('별빛 1박 상품');
    expect(prod.benefits.map((b) => b.benefit_id)).toEqual(['bc']);
    expect(r.text).not.toMatch(/UNCONFIRMED-COPY-XYZ|미확정식당/);
  });

  test('고객 상품 라우트의 혜택 SQL에 확정 조건이 두 곳 있다', () => {
    const src = read('routes/dtProductRoutes.js');
    expect((src.match(/AND pt\.affiliation_status = 'confirmed'/g) || []).length).toBe(2);
  });
});

describe('여행안내 혜택 조회 — 제휴 확정만, 일반 카페 목록 무변경', () => {
  const svc = require('../../services/travelGuideService');

  test('_getBenefits: 미확정 업체 혜택 제외, 모이핀 규칙 유지', async () => {
    const rows = [
      { id: 'bc', partner_id: 'pc', benefit_type: 'discount', title: 'C', description: null, partner_name: '확정카페', affiliation_status: 'confirmed', display_copy: 'CONFIRMED-COPY-OK' },
      { id: 'bu', partner_id: 'pu', benefit_type: 'discount', title: 'U', description: null, partner_name: '미확정식당', affiliation_status: 'negotiating', display_copy: 'UNCONFIRMED-COPY-XYZ' },
      { id: 'bm', partner_id: 'pm', benefit_type: 'free', title: 'M', description: null, partner_name: '모이핀', affiliation_status: 'confirmed', display_copy: 'MOIPIN-FREE' },
    ];
    db.query.mockImplementation(async (sql) => ({ rows: applyAffiliation(sql, rows) }));
    const out = await svc._getBenefits('KR', 'YEOSU');
    expect(out.map((b) => b.id)).toEqual(['bc']);
    expect(JSON.stringify(out)).not.toMatch(/UNCONFIRMED-COPY-XYZ|MOIPIN-FREE/);
  });

  test('_getBenefitsForCafes: 확정 업체 카페 혜택만 반환', async () => {
    const rows = [
      { partner_id: 'pc', title: 'C', display_copy: 'CONFIRMED-COPY-OK', is_active: true, affiliation_status: 'confirmed' },
      { partner_id: 'pu', title: 'U', display_copy: 'UNCONFIRMED-COPY-XYZ', is_active: true, affiliation_status: 'none' },
    ];
    db.query.mockImplementation(async (sql) => ({ rows: applyAffiliation(sql, rows) }));
    const out = await svc._getBenefitsForCafes('KR', 'YEOSU');
    expect(out.map((b) => b.partner_id)).toEqual(['pc']);
  });

  test('일반 카페 목록 _getCafePartners: 제휴 조건을 추가하지 않는다 (미확정 카페도 목록에 유지)', async () => {
    const cafes = [
      { id: 'pc', name: '확정카페', category: 'cafe', phone: null, address: null },
      { id: 'pu', name: '미확정카페', category: 'cafe', phone: null, address: null },
    ];
    db.query.mockImplementation(async () => ({ rows: cafes }));
    const out = await svc._getCafePartners('KR', 'YEOSU');
    expect(out.map((c) => c.name)).toEqual(['확정카페', '미확정카페']);
    const sql = db.query.mock.calls[0][0];
    expect(sql).not.toMatch(/affiliation_status/);
  });

  test('모이핀 규칙과 두 혜택 쿼리의 확정 조건이 소스에 있다', () => {
    const src = read('services/travelGuideService.js');
    expect(src).toMatch(/benefit\.partner_name === '모이핀'/);
    expect((src.match(/AND p\.affiliation_status = 'confirmed'/g) || []).length).toBe(2);
  });
});

describe('관리자 화면 — 새 관리자 GET + 헤더 인증 (쿼리스트링 키 미사용)', () => {
  const PAGE = read('dreamtown-frontend/src/pages/AdminBenefitPage.jsx');

  test('연결 확인은 관리자 GET을 헤더 키와 함께 호출한다', () => {
    expect(PAGE).toContain("fetch(`${API}/products/${p.id}/benefits`, { headers: { 'X-Admin-Key': adminKey } })");
  });

  test('공개 상품 상세 조회(PAPI/product_code)로 연결을 확인하지 않는다', () => {
    expect(PAGE).not.toMatch(/\$\{PAPI\}\/\$\{p\.product_code\}/);
  });

  test('연결 확인 의존성에 adminKey가 포함된다', () => {
    expect(PAGE).toContain('}, [benefitId, products, adminKey]);');
  });

  test('새 호출 줄에 admin_key 쿼리나 키 노출 형태가 없다', () => {
    const line = PAGE.split('\n').find((l) => l.includes('/products/${p.id}/benefits'));
    expect(line).toBeDefined();
    expect(line).not.toMatch(/admin_key|[?&]key=|VITE_|process\.env/);
  });
});
