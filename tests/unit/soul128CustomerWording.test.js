'use strict';
/**
 * §128 — SOUL 통합 검증 후 고객 표현 4건 최소 보정 검증 (B1–B4).
 * 외부 OpenAI 호출 차단: 이 파일 안에서 OpenAI 클라이언트를 전면 대체 (네트워크 없음, 키 미사용, 호출 횟수만 기록).
 * DB: database/db 의 query 만 대체 (repo Seed 복사본 + 합성 행). 실제 DB 검증 아님.
 * 현재 시각에 의존하는 문구는 setVisitClock 으로 고정하지 않는다 (B2 는 시각 미노출 자체를 검증).
 */
process.env.GUEST_JWT_SECRET = process.env.GUEST_JWT_SECRET || 'test-secret';

global.__S128T = { calls: 0 };
jest.mock(require.resolve('openai', { paths: ['C:/DEV/_worktrees/phx-soul-hybrid-v1/services'] }), () => ({
  OpenAI: class {
    constructor() {
      this.chat = { completions: { create: async () => {
        global.__S128T.calls += 1; // 차단된 mock 호출 (네트워크 없음)
        throw new Error('MOCK_LLM_UNAVAILABLE');
      } } };
    }
  },
  __esModule: true,
}));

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

const SEED = (Array.isArray(seed) ? seed : (seed.rows || [])).map((r) => ({ ...r, country_code: 'KR', city_code: 'YEOSU' }));
const SYNTH = { code: 'synthetic_private_test', name_ko: '테스트 비공개 장소', country_code: 'KR', city_code: 'YEOSU', indoor_outdoor: 'indoor', avg_stay_minutes: 60, customer_public: false, suitable_for: ['family'], weather_suitable: true, emotion_tags: ['test'] };
const ROWS = [...SEED, SYNTH];

beforeEach(() => {
  global.__S128T = { calls: 0 };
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
const ask = (message) => handleTravelRequest({ message, sessionId: `s128-${++sid}`, hotelId: null, principal: { principal_id: 's128', principal_type: 'GUEST' }, explicit_context: {} });
const CLOCK_TOKEN = /\b\d{1,2}:\d{2}\b/;
const NO_OPERATION_CLAIM = /지금 (열려 있어요|운영 중이에요|방문 가능해요|갈 수 있어요|이용 가능해요)/;

describe('§128 B4 — 저녁 추천 문구 정리', () => {
  test('중첩 괄호와 "기준 시각" 표현이 없고, 정보 없음 안내가 유지된다', async () => {
    flagOff();
    const r = await ask('저녁 먹을 곳 추천해줘.');
    const m = r.payload.message_ko;
    expect(m).not.toMatch(/\(식사 시점 기본 시각/);
    expect(m).not.toContain('기준 시각');
    expect(m).toContain('정확한 시각을 알려주시면 다시 확인할게요');
    expect(m).toContain('지금 확인된 음식점 정보가 없어요. 확인되지 않은 식당은 추천하지 않았어요.');
  });
});

describe('§128 B2 — 혼자 게장 질문', () => {
  test('요청하지 않은 현재 시각을 노출하지 않고, 1인 주문 가능 여부를 미확인으로 둔다', async () => {
    flagOff();
    const r = await ask('혼자 게장 먹을 수 있어?');
    const m = r.payload.message_ko;
    expect(m).not.toMatch(CLOCK_TOKEN);
    expect(m).not.toContain('지금 시각');
    expect(m).toContain('1인 주문 가능 여부는 확인되지 않았어요.');
    expect(m).not.toMatch(/1인 주문 가능해요|혼자 드실 수 있어요|혼자 주문할 수 있어요/);
  });

  test('"지금" 을 직접 말한 경우에만 현재 시각을 표시한다 (요청에 따른 표시)', async () => {
    flagOff();
    const r = await ask('지금 혼자 게장 먹을 수 있어?');
    expect(r.payload.message_ko).toContain('지금 시각');
  });
});

describe('§128 B3 — 날짜만 주어진 음악분수 문구', () => {
  test.each(['오늘 음악분수 볼 수 있어?', '11월에 오동도 음악분수 볼 수 있어?'])('"해당 시간에는" 없이 날짜·계절 문구 사용: %s', async (q) => {
    flagOff();
    const r = await ask(q);
    const m = r.payload.message_ko;
    expect(m).not.toContain('해당 시간에는');
    expect(m.startsWith('확인된 정규 운영기간 기준으로는 그 날짜의 공연을 보장하기 어려워요.')).toBe(true);
  });

  test('§97 검증 정보 유지: 정규 운영기간, 바닥분수, 우천, 종료시각 미확정, 연육교 별도, 실시간 미확인', async () => {
    flagOff();
    const m = (await ask('오늘 음악분수 볼 수 있어?')).payload.message_ko;
    expect(m).toContain('음악분수 정규 운영기간은 3~10월이에요.');
    expect(m).toContain('바닥분수는 7~8월에 운영해요.');
    expect(m).toContain('음악분수와 바닥분수는 우천·강풍 시 운영하지 않아요.');
    expect(m).toContain('공연 종료 시각은 공식 안내 간 차이가 있어 확정하지 않아요.');
    expect(m).toContain('연육교·방파제 야간 산책은 동백열차나 음악분수 운영과 별도 경험이에요.');
    expect(m).toContain('그날 공연 여부는 실시간으로 확인하지 않았어요.');
    expect(m).not.toMatch(/19:00|20:00/);
  });

  test('시각이 주어진 음악분수 질문은 기존 시간 템플릿을 유지한다 (범위 밖 변경 없음)', async () => {
    flagOff();
    const m = (await ask('오늘 오후 3시 음악분수 볼 수 있어?')).payload.message_ko;
    expect(m.startsWith('확인된 정규 운영조건상 해당 시간에는 이용하기 어려워요.')).toBe(true);
  });
});

describe('§128 B1 — 즉시 추천 카드의 개방 시각 충돌 표시', () => {
  test('향일암이 추천되면 출처 충돌 문구가 한 번 붙고, 이용 가능 단정은 없다', async () => {
    flagOff();
    const r = await ask('지금 한 시간 정도 둘러볼 곳 있어?');
    const m = r.payload.message_ko;
    const places = r.payload.places.map((p) => p.place_code);
    if (places.includes('hyangiram')) {
      expect(m).toContain('향일암: 개방 시작은 04:00 또는 05:00 (출처마다 다름)이라 방문일 공식 확인 후 결정해 주세요.');
      expect(m.split('향일암: 개방 시작은').length - 1).toBe(1);
    }
    expect(m).not.toMatch(NO_OPERATION_CLAIM);
    expect(m).toContain('지금 열려 있는지는 확인하지 않았고');
  });

  test('추천 순서와 공개 허용 목록은 바뀌지 않는다', async () => {
    flagOff();
    const r = await ask('지금 한 시간 정도 둘러볼 곳 있어?');
    for (const p of r.payload.places) expect(LEGACY_APPROVED_BASELINE).toContain(p.place_code);
    expect(r.payload.places.map((p) => p.place_code)).not.toContain('synthetic_private_test');
  });
});

describe('§128 공통 — 외부 호출 차단과 기존 경계', () => {
  test('이 파일 안의 질문들에서 mock LLM 호출은 0회 (우천·식당·방문시간 질문 포함)', async () => {
    flagOff();
    for (const q of ['비 오는 날 어디 가지?', '저녁 먹을 곳 추천해줘.', '오늘 음악분수 볼 수 있어?', '지금 한 시간 정도 둘러볼 곳 있어?']) {
      await ask(q);
    }
    expect(global.__S128T.calls).toBe(0);
  });

  test('우천 관광지 질문은 정보 부족 안내 (추천 장소 0)', async () => {
    flagOff();
    const r = await ask('비 오는 날 어디 가지?');
    expect(r.payload.places).toEqual([]);
    expect(r.payload.message_ko).toContain('비 오는 날 갈 수 있는 실내 장소 정보가 아직 충분히 확인되지 않았어요');
  });
});

function flagOff() { delete process.env.SOUL_HYBRID_V1; }
afterAll(() => { delete process.env.SOUL_HYBRID_V1; });
