'use strict';
/**
 * §113 — F1 카드 체류시간 문구 · F3 공개 Gate 차분(differential) 검증.
 *
 * 운영 DB 연결 없음 (실제 DB 검증 아님). database/db 의 query 만 대체.
 * 제품 코드는 바꾸지 않는다. 같은 행 집합에서 한 행의 customer_public 값만 바꾸어,
 * 출력 변화의 원인이 공개 Gate 인지 확인한다.
 */
process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || 'sk-test-placeholder';
process.env.GUEST_JWT_SECRET = process.env.GUEST_JWT_SECRET || 'test-secret';

jest.mock('../../database/db', () => ({ query: jest.fn() }));
jest.mock('../../services/contextExtractionService');
jest.mock('../../services/sessionService');
jest.mock('../../services/sharedJourneyService', () => ({ extractSharedJourney: jest.fn().mockResolvedValue(null) }));
jest.mock('../../services/quoteContextService', () => ({
  extractQuoteContext: jest.fn().mockReturnValue({}), isQuotable: jest.fn().mockReturnValue(false),
  isComplexGroupHotel: jest.fn().mockReturnValue({ complex: false }), buildQuoteInput: jest.fn().mockReturnValue({}),
  _extractLeisure: jest.fn().mockReturnValue(null), _extractHotelCode: jest.fn().mockReturnValue(null),
  _extractDate: jest.fn().mockReturnValue(null), _extractGuestCount: jest.fn().mockReturnValue(null),
}), { virtual: true });

const db = require('../../database/db');
const contextSvc = require('../../services/contextExtractionService');
const sessionSvc = require('../../services/sessionService');
const { handleTravelRequest } = require('../../services/soyeowoolService');
const { isCustomerPublicPlace, LEGACY_APPROVED_BASELINE } = require('../../services/touristPublicGate');
const seed = require('../fixtures/public105/seed-13.copy.json');

const SEED_ROWS = (Array.isArray(seed) ? seed : (seed.rows || [])).map((r) => ({ ...r, country_code: 'KR', city_code: 'YEOSU' }));
const SYNTH_PRIVATE = {
  code: 'synthetic_private_test', zone_code: 'KR', country_code: 'KR', city_code: 'YEOSU',
  name_ko: '테스트 비공개 장소', address: '테스트 주소 000', avg_stay_minutes: 60, indoor_outdoor: 'indoor',
  customer_public: false, suitable_for: ['family'], weather_suitable: true, emotion_tags: ['test'], trust_level: 'high',
};
const JUNGANG = SEED_ROWS.find((r) => r.code === 'jungang_market');

let ROWS = [];
const withRows = (rows) => { ROWS = rows; };

beforeEach(() => {
  withRows([...SEED_ROWS, SYNTH_PRIVATE]);
  contextSvc.parseUserMessage = jest.fn().mockResolvedValue({
    people_type: 'solo', has_car: false, companion_constraints: { has_kids: false, has_elderly: false },
    meal_context: 'none', time_available_minutes: 120, group_size: null, mobility_type: 'mixed',
    _provenance: { people_type: 'UNKNOWN', has_car: 'UNKNOWN', mobility_type: 'UNKNOWN', time_available_minutes: 'UNKNOWN' },
  });
  sessionSvc.touchSession = jest.fn().mockResolvedValue({});
  sessionSvc.getSession = jest.fn().mockResolvedValue({ ok: true, journey_ctx: null });
  sessionSvc.updateJourneyContext = jest.fn().mockResolvedValue({});
  db.query.mockImplementation(async (sql, params) => {
    if (/FROM travel_places/i.test(sql)) {
      if (/WHERE code = \$1/i.test(sql)) return { rows: ROWS.filter((r) => r.code === params[0]) };
      return { rows: ROWS.filter((r) => r.country_code === params[0] && r.city_code === params[1]) };
    }
    return { rows: [] };
  });
});

let sid = 0;
const NOW_Q = '지금 한 시간 정도 둘러볼 곳 있어?';
const ask = (message) => handleTravelRequest({
  message, sessionId: `s113-${++sid}`, hotelId: null, principal: { principal_id: 's113', principal_type: 'GUEST' }, explicit_context: {},
});
const codesOf = (r) => r.payload.places.map((p) => p.place_code).sort();

describe('§113 F1 — 체류시간 카드 문구는 계획용 참고값이다', () => {
  test('카드 사유에 계획용 참고 표현이 쓰이고, 보장 표현 "둘러볼 수 있어요" 는 없다', async () => {
    const r = await ask(NOW_Q);
    expect(r.payload.places.length).toBeGreaterThan(0);
    for (const p of r.payload.places) {
      expect(p.reason).toMatch(/^계획할 때 참고할 체류시간은 약 \d+분이에요$/);
      expect(p.reason).not.toMatch(/둘러볼 수 있어요|정도 /);
    }
  });

  test('체류시간 데이터 값은 바뀌지 않는다 (avg_stay_minutes 그대로)', async () => {
    const r = await ask(NOW_Q);
    const hyang = r.payload.places.find((p) => p.place_code === 'hyangiram');
    expect(hyang).toBeDefined();
    expect(hyang.stay_minutes).toBe(120);
    expect(hyang.avg_stay_minutes).toBe(120);
    expect(hyang.reason).toBe('계획할 때 참고할 체류시간은 약 120분이에요');
  });

  test('카드는 방문 가능·영업·이동시간·완료를 보장하지 않는다 (상태 필드 unknown, 합계 null)', async () => {
    const r = await ask(NOW_Q);
    for (const p of r.payload.places) {
      expect(p.live_status).toBe('unknown');
      expect(p.travel_time_status).toBe('unknown');
      expect(p.total_required_time).toBeNull();
    }
    expect(r.payload.message_ko).toContain('이동시간이나 한 시간 안의 관람 완료도 보장하지 않아요');
  });
});

describe('§113 F3 — 공개 Gate 가 실제로 제외를 결정하는지 (차분 검증)', () => {
  test('기준: 합성 비공개 행과 중앙시장을 넣어도 추천 결과에 나타나지 않는다', async () => {
    const r = await ask(NOW_Q);
    const codes = codesOf(r);
    expect(codes).not.toContain('synthetic_private_test');
    expect(codes).not.toContain('jungang_market');
    expect(codes).toContain('hyangiram'); // 차분 기준으로 쓸 장소 (공개 허용 목록 안)
  });

  test('차분 1: 같은 장소의 customer_public 만 false 로 바꾸면 그 장소만 사라진다 (공개 Gate 의 명시 차단)', async () => {
    const base = codesOf(await ask(NOW_Q));
    withRows([...SEED_ROWS.map((r) => (r.code === 'hyangiram' ? { ...r, customer_public: false } : r)), SYNTH_PRIVATE]);
    const changed = codesOf(await ask(NOW_Q));
    expect(changed).not.toContain('hyangiram');
    // 추천 목록은 상한이 있어 빈 자리에 다른 허용 장소가 들어올 수 있다. 남은 장소는 그대로 있어야 하고, 새로 들어온 장소도 허용 목록 안이어야 한다.
    for (const c of base.filter((x) => x !== 'hyangiram')) expect(changed).toContain(c);
    for (const c of changed) expect(LEGACY_APPROVED_BASELINE).toContain(c);
    expect(isCustomerPublicPlace({ code: 'hyangiram', customer_public: false })).toBe(false);
  });

  test('차분 2: 허용 목록 밖 합성 행은 customer_public 이 true 여도 나오지 않는다 (허용 목록 제외)', async () => {
    const base = codesOf(await ask(NOW_Q));
    withRows([...SEED_ROWS, { ...SYNTH_PRIVATE, customer_public: true }]);
    const r = await ask(NOW_Q);
    expect(codesOf(r)).toEqual(base);
    expect(r.payload.message_ko).not.toContain('테스트 비공개 장소');
    expect(isCustomerPublicPlace({ code: 'synthetic_private_test', customer_public: true })).toBe(false);
  });

  test('차분 3: 중앙시장은 허용 목록에 있어도 추천 정책으로 제외된다 (공개 Gate 가 아닌 별도 정책)', async () => {
    const base = codesOf(await ask(NOW_Q));
    withRows([...SEED_ROWS, SYNTH_PRIVATE].map((r) => (r.code === 'jungang_market' ? { ...r, customer_public: true } : r)));
    const r = await ask(NOW_Q);
    expect(codesOf(r)).toEqual(base);
    expect(isCustomerPublicPlace({ code: 'jungang_market' })).toBe(true); // 허용 목록에는 있음
    expect(r.payload.message_ko).not.toContain('중앙시장');
  });

  test('차분 4: 합성 비공개 행의 이름·주소·코드는 고객 응답 어디에도 나오지 않는다', async () => {
    const r = await ask(NOW_Q);
    const blob = JSON.stringify(r.payload);
    for (const secret of ['테스트 비공개 장소', '테스트 주소 000', 'synthetic_private_test']) {
      expect(blob).not.toContain(secret);
    }
  });

  test('허용 목록 자체는 변하지 않았다 (13개 고정)', () => {
    expect(LEGACY_APPROVED_BASELINE).toHaveLength(13);
    expect(LEGACY_APPROVED_BASELINE).not.toContain('synthetic_private_test');
  });
});
