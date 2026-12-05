'use strict';
/**
 * 공개 소원패스 혜택 API — 제휴 확정 업체만 응답 (2026-12-05).
 * - 모의 DB 사용 (운영 DB 접속 없음). 실제 라우트 코드와 응답 직전 가드를 검사한다.
 * - SQL 조건(affiliation_status='confirmed')은 쿼리 문자열로 확인하고,
 *   혼합 행이 와도 응답이 확정 업체만 남는지는 모의 행으로 확인한다.
 */
jest.mock('../../database/db', () => ({ query: jest.fn() }));

const express = require('express');
const http = require('http');
const db = require('../../database/db');
const router = require('../../routes/dtBenefitPublicRoutes');

function partner(over) {
  return Object.assign({
    id: 'x', name: 'x', category: 'cafe', address: null, lat: null, lng: null, phone: null,
    location_group: 'hotel_vicinity', is_night: false, affiliation_status: 'confirmed',
    has_coupon: true, naver_map_url: null,
    benefits: [{ id: 'b', benefit_type: 'discount', title: 't', display_copy: 'COPY', description: null, location_hint: null }],
  }, over);
}

let server; let base;
beforeAll(async () => {
  const app = express();
  app.use('/api/dt/benefits', router);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => { await new Promise((r) => server.close(r)); });

function get(path) {
  return new Promise((resolve, reject) => {
    http.get(base + path, (res) => {
      let body = ''; res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(body), raw: body }));
    }).on('error', reject);
  });
}

beforeEach(() => { db.query.mockReset(); });

describe('SQL 조건', () => {
  test('쿼리는 제휴 확정 조건(affiliation_status=confirmed)을 포함한다', async () => {
    db.query.mockResolvedValue({ rows: [] });
    await get('/api/dt/benefits/starlight?city_code=yeosu');
    const sql = db.query.mock.calls[0][0];
    expect(sql).toMatch(/p\.info_status\s+=\s+'verified'/);
    expect(sql).toMatch(/p\.affiliation_status\s+=\s+'confirmed'/);
  });
});

describe('응답 가드 — 모의 행', () => {
  test('1. 확정 업체만 있으면 그대로 반환한다', async () => {
    db.query.mockResolvedValue({ rows: [
      partner({ id: 'c1', name: '확정A', location_group: 'hotel_vicinity' }),
      partner({ id: 'c2', name: '확정B', location_group: 'yeosu_city' }),
    ] });
    const r = await get('/api/dt/benefits/starlight?city_code=yeosu');
    expect(r.status).toBe(200);
    expect(r.json.hotel_vicinity.map((p) => p.name)).toEqual(['확정A']);
    expect(r.json.yeosu_city.map((p) => p.name)).toEqual(['확정B']);
  });

  test('2. 미확정 업체만 있으면 빈 결과 (카드·혜택 문구 없음)', async () => {
    db.query.mockResolvedValue({ rows: [
      partner({ id: 'u1', name: '미확정A', affiliation_status: 'negotiating', has_coupon: false,
        benefits: [{ id: 'bu', display_copy: 'UNCONFIRMED-COPY-XYZ' }] }),
    ] });
    const r = await get('/api/dt/benefits/starlight?city_code=yeosu');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ hotel_vicinity: [], yeosu_city: [] });
    expect(r.raw).not.toMatch(/UNCONFIRMED-COPY-XYZ|미확정A/);
  });

  test('3. 혼합이면 확정 업체만 반환한다 (미확정 문구 0건)', async () => {
    db.query.mockResolvedValue({ rows: [
      partner({ id: 'c1', name: '확정A', benefits: [{ id: 'bc', display_copy: 'CONFIRMED-COPY-OK' }] }),
      partner({ id: 'u1', name: '미확정A', affiliation_status: 'none', has_coupon: false,
        benefits: [{ id: 'bu', display_copy: 'UNCONFIRMED-COPY-XYZ' }] }),
    ] });
    const r = await get('/api/dt/benefits/starlight?city_code=yeosu');
    expect(r.json.hotel_vicinity.map((p) => p.name)).toEqual(['확정A']);
    expect(r.raw).toMatch(/CONFIRMED-COPY-OK/);
    expect(r.raw).not.toMatch(/UNCONFIRMED-COPY-XYZ|미확정A/);
  });

  test('4. 업체가 없으면 정상 빈 결과 (200)', async () => {
    db.query.mockResolvedValue({ rows: [] });
    const r = await get('/api/dt/benefits/starlight?city_code=yeosu');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ hotel_vicinity: [], yeosu_city: [] });
  });

  test('5. info_status 만 verified 인 업체는 확정으로 보지 않는다', async () => {
    db.query.mockResolvedValue({ rows: [
      partner({ id: 'v1', name: '검증만', affiliation_status: 'negotiating', has_coupon: false }),
    ] });
    const r = await get('/api/dt/benefits/starlight?city_code=yeosu');
    expect(r.json).toEqual({ hotel_vicinity: [], yeosu_city: [] });
  });

  test('6. affiliation_status 가 빠진 행은 확정으로 보지 않는다 (기본 거부)', async () => {
    const row = partner({ id: 'n1', name: '상태없음' });
    delete row.affiliation_status;
    db.query.mockResolvedValue({ rows: [row] });
    const r = await get('/api/dt/benefits/starlight?city_code=yeosu');
    expect(r.json).toEqual({ hotel_vicinity: [], yeosu_city: [] });
  });
});
