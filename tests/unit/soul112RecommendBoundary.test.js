'use strict';
/**
 * §112 B — 추천 응답 경계 검증 (통합 테스트, DB 대체 공급).
 *
 * 주의: 운영·개발 DB 에 연결하지 않았다. 실제 DB 검증이 아니다.
 * - database/db 의 query 만 대체한다. 행 데이터는 repo 의 Seed 001 복사본 (tests/fixtures/public105/seed-13.copy.json)
 *   과 명백한 합성 비공개 행 1건이다.
 * - 추천 서비스 (travelGuideService.recommend), 공개 Gate, 우천 필터, 응답 조립, §110 안내 래퍼는 실제 코드가 실행된다.
 * - LLM 호출 없음 (contextExtractionService 대체).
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
const seed = require('../fixtures/public105/seed-13.copy.json');
const { LEGACY_APPROVED_BASELINE } = require('../../services/touristPublicGate');

const SEED_ROWS = (Array.isArray(seed) ? seed : (seed.rows || [])).map((r) => ({ ...r, country_code: 'KR', city_code: 'YEOSU' }));
// 합성 비공개 행: 공개 허용 목록에 없고 customer_public=false. 노출되면 안 된다.
const SYNTH_PRIVATE = {
  code: 'synthetic_private_test', zone_code: 'KR', country_code: 'KR', city_code: 'YEOSU',
  name_ko: '테스트 비공개 장소', avg_stay_minutes: 60, indoor_outdoor: 'indoor', customer_public: false,
  suitable_for: ['family'], weather_suitable: true, emotion_tags: ['test'], trust_level: 'high',
};
const ROWS = [...SEED_ROWS, SYNTH_PRIVATE];

const VISIT_TEMPLATES = [
  '확인된 정규 운영조건으로는 이용 가능한 시간대예요',
  '확인된 정규 운영조건상 해당 시간에는 이용하기 어려워요',
  '확인된 정규 운영기간 기준으로는 그 날짜의 공연을 보장하기 어려워요', // §128 B3 (날짜만 주어진 분수 질문)
  '운영시간이나 이용조건이 충분히 확인되지 않아 가능 여부를 단정하기 어려워요',
];
const NOTICE = '방문 가능 여부는 장소별 운영 조건이 확인된 경우에만 안내할 수 있어요';
const PRIVATE_CODES = ['synthetic_private_test', 'jungang_market', 'aquaplanet_yeosu'];

beforeEach(() => {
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

// §113: 이 검증은 플래그 unset 경로 기준이다. 플래그 1 경로의 우천 질문은 기존부터 DIRECT_RESPONSE 로 답한다 (9e13863 에서도 동일).
beforeAll(() => { delete process.env.SOUL_HYBRID_V1; });

let sid = 0;
const ask = (message) => handleTravelRequest({
  message, sessionId: `s112-${++sid}`, hotelId: null, principal: { principal_id: 's112', principal_type: 'GUEST' }, explicit_context: {},
});
const hasVisitTemplate = (m) => VISIT_TEMPLATES.some((t) => m.includes(t));

describe('§112 B — 실제 추천 경로 (DB 대체 공급, 실제 DB 검증 아님)', () => {
  test('1. "지금 한 시간 정도 둘러볼 곳" 은 기존 추천 경로를 유지한다 (추천 엔진 실행, 방문시간 템플릿 없음)', async () => {
    const r = await ask('지금 한 시간 정도 둘러볼 곳 있어?');
    expect(r.payload.status).toBe('PARTIAL');
    expect(r.payload.presentation_mode).toBe('DISCOVERING');
    expect(r.payload.places.length).toBeGreaterThan(0);
    expect(hasVisitTemplate(r.payload.message_ko)).toBe(false);
  });

  test('2. 추천 장소는 공개 허용 목록 안에서만 나온다', async () => {
    const r = await ask('지금 한 시간 정도 둘러볼 곳 있어?');
    for (const p of r.payload.places) {
      expect(LEGACY_APPROVED_BASELINE).toContain(p.place_code);
    }
  });

  test('3. 중앙시장·비공개 합성 장소·비허용 장소는 노출되지 않는다', async () => {
    const r = await ask('지금 한 시간 정도 둘러볼 곳 있어?');
    const codes = r.payload.places.map((p) => p.place_code);
    for (const bad of PRIVATE_CODES) expect(codes).not.toContain(bad);
    expect(r.payload.message_ko).not.toContain('테스트 비공개 장소');
    expect(r.payload.message_ko).not.toContain('중앙시장');
  });

  test('4. 운영시간 미확인 장소를 "지금 열려 있다·방문 가능" 으로 단정하지 않는다', async () => {
    const r = await ask('지금 한 시간 정도 둘러볼 곳 있어?');
    for (const p of r.payload.places) {
      expect(p.live_status).toBe('unknown');
      expect(p.operating_hours == null).toBe(true);
    }
    expect(r.payload.message_ko).not.toMatch(/지금 (열려 있어요|운영 중이에요|방문 가능해요|갈 수 있어요)/);
  });

  test('5. §110 제한 안내가 최종 고객 응답에 포함된다', async () => {
    const r = await ask('지금 한 시간 정도 둘러볼 곳 있어?');
    expect(r.payload.message_ko).toContain(NOTICE);
    expect(r.payload.message_ko).toContain('지금 열려 있는지는 확인하지 않았고');
  });

  test('6. 이동시간과 한 시간 내 관광 완료를 보장하지 않는다 (이동시간 미계산, 합계 없음)', async () => {
    const r = await ask('지금 한 시간 정도 둘러볼 곳 있어?');
    expect(r.payload.message_ko).toContain('이동시간이나 한 시간 안의 관람 완료도 보장하지 않아요');
    for (const p of r.payload.places) {
      expect(p.travel_time_status).toBe('unknown');
      expect(p.total_required_time).toBeNull();
      expect(p.total_required_time_status).toBe('unknown');
    }
  });

  test('7. 비 오는 날 추천은 기존 우천 경계를 유지한다 (실내 공개 장소 없음 → 결과 없음 안내)', async () => {
    const r = await ask('비 오는 날 어디 가지?');
    expect(r.payload.status).toBe('NO_RESULT');
    expect(r.payload.places).toEqual([]);
    expect(r.payload.message_ko).toContain('비 오는 날 갈 수 있는 실내 장소 정보가 아직 충분히 확인되지 않았어요');
    expect(hasVisitTemplate(r.payload.message_ko)).toBe(false);
    expect(r.payload.message_ko).not.toContain(NOTICE);
  });

  test('8. 뭐 먹지? 경로는 방문시간·추천 안내를 받지 않는다', async () => {
    const r = await ask('저녁 먹을 곳 알려줘');
    expect(r.payload.status).toBe('PLACE_LOOKUP');
    expect(r.payload.message_ko).toContain('확인되지 않은 식당은 추천하지 않았어요');
    expect(hasVisitTemplate(r.payload.message_ko)).toBe(false);
    expect(r.payload.message_ko).not.toContain(NOTICE);
  });

  test('9. 방문시간 질문은 추천 경로와 분리되어 템플릿으로 답한다', async () => {
    const r = await ask('오늘 오후 3시 오동도 동백열차 탈 수 있어?');
    expect(r.payload.message_ko).toContain('확인된 정규 운영조건으로는 이용 가능한 시간대예요');
    expect(r.payload.message_ko).not.toContain(NOTICE);
  });
});
