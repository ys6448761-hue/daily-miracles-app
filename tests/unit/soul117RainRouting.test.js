'use strict';
/**
 * §117 — 우천 관광지 질문의 Flag ON 우회 차단 검증.
 *
 * 외부 호출 차단: OpenAI 클라이언트를 이 파일 안에서 전면 대체한다 (네트워크 전송 없음, 실제 키 사용 없음).
 * 기록 항목: 호출 횟수, 분기, 최종 응답. 호출 시도는 "차단된 시도"로만 센다.
 * 운영 DB 없음: database/db 의 query 만 대체 (repo Seed 복사본 + 합성 행).
 */
process.env.GUEST_JWT_SECRET = process.env.GUEST_JWT_SECRET || 'test-secret';

global.__S117 = { mode: 'unavailable', calls: 0 };
jest.mock(require.resolve('openai', { paths: ['C:/DEV/_worktrees/phx-soul-hybrid-v1/services'] }), () => ({
  OpenAI: class {
    constructor() {
      this.chat = { completions: { create: async () => {
        // 차단된 호출 시도: 네트워크 요청 없이 횟수만 센다.
        global.__S117.calls += 1;
        if (global.__S117.mode === 'general') {
          return { choices: [{ message: { content: JSON.stringify({ route: 'GENERAL_ANSWER', answer: '일반 답변 테스트 문장입니다.' }) } }] };
        }
        throw new Error('BLOCKED_IN_TEST: LLM unavailable');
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
const indoor = require('../fixtures/indoor103/indoor-candidates.fixture.json');

const SEED = (Array.isArray(seed) ? seed : (seed.rows || [])).map((r) => ({ ...r, country_code: 'KR', city_code: 'YEOSU' }));
const SYNTH = { code: 'synthetic_private_test', name_ko: '테스트 비공개 장소', country_code: 'KR', city_code: 'YEOSU', indoor_outdoor: 'indoor', avg_stay_minutes: 60, customer_public: false, suitable_for: ['family'], weather_suitable: true, emotion_tags: ['test'] };
const CANDS = indoor.candidates.map((c) => ({ code: c.code, name_ko: c.name_ko, country_code: 'KR', city_code: 'YEOSU', indoor_outdoor: 'indoor', avg_stay_minutes: 60, customer_public: false, suitable_for: ['family'], weather_suitable: true, emotion_tags: ['culture'] }));
const ROWS = [...SEED, SYNTH, ...CANDS];
const FORBIDDEN_NAMES = ['테스트 비공개 장소', '중앙시장', ...indoor.candidates.map((c) => c.name_ko)];

const NO_RESULT_TEXT = '비 오는 날 갈 수 있는 실내 장소 정보가 아직 충분히 확인되지 않았어요';
const RAIN_TOURISM_QS = ['비 오는 날 어디 가지?', '비 올 때 실내 어디 가지?', '비 오는 날 관광지 추천해줘.'];

beforeEach(() => {
  global.__S117 = { mode: 'unavailable', calls: 0 };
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
const FLAG = { OFF: () => { delete process.env.SOUL_HYBRID_V1; }, ON: () => { process.env.SOUL_HYBRID_V1 = '1'; } };
afterAll(() => { delete process.env.SOUL_HYBRID_V1; });

async function run(flag, mode, message) {
  flag === 'ON' ? FLAG.ON() : FLAG.OFF();
  global.__S117 = { mode, calls: 0 };
  const r = await handleTravelRequest({ message, sessionId: `s117-${++sid}`, hotelId: null, principal: { principal_id: 's117', principal_type: 'GUEST' }, explicit_context: {} });
  return { status: r.payload.status, mode: r.payload.presentation_mode, intent: r.payload.intent || null, places: (r.payload.places || []).map((p) => p.place_code), msg: r.payload.message_ko, llmCalls: global.__S117.calls };
}

describe('§117 — 우천 관광지 질문: Flag OFF/ON 동일 정보 부족 안내, LLM 우회 없음', () => {
  test.each(RAIN_TOURISM_QS)('Flag OFF = Flag ON (LLM 일반 답변 가능 상태) 최종 응답 동일: %s', async (q) => {
    const off = await run('OFF', 'general', q);
    const on = await run('ON', 'general', q);
    expect(on.msg).toBe(off.msg);
    expect(on.status).toBe(off.status);
    expect(on.mode).toBe(off.mode);
    expect(off.status).toBe('NO_RESULT');
    expect(on.msg).toContain(NO_RESULT_TEXT);
  });

  test.each(RAIN_TOURISM_QS)('Flag ON 에서 외부 LLM 호출 0회 (차단 시도 기준): %s', async (q) => {
    const on = await run('ON', 'general', q);
    expect(on.llmCalls).toBe(0);
    expect(on.status).not.toBe('DIRECT_RESPONSE');
    expect(on.intent).not.toBe('GENERAL_ADVICE');
  });

  test.each(RAIN_TOURISM_QS)('추천 장소 0곳, 미승인·중앙시장 노출 없음: %s', async (q) => {
    const on = await run('ON', 'general', q);
    expect(on.places).toEqual([]);
    for (const bad of FORBIDDEN_NAMES) expect(on.msg).not.toContain(bad);
  });
});

describe('§117 — 날씨 예보 질문은 관광지 추천으로 분류되지 않는다', () => {
  test.each(['ON', 'OFF'])('오늘 비 올까? (Flag %s): 장소 추천 없음, LLM 0회', async (flag) => {
    const r = await run(flag, 'general', '오늘 비 올까?');
    expect(r.places).toEqual([]);
    expect(r.msg).not.toContain(NO_RESULT_TEXT);
    expect(r.msg).not.toMatch(/가볼 만한 곳|추천 장소|골라봤어요/);
    expect(r.llmCalls).toBe(0);
  });
});

describe('§117 — 비우천 일반 질문은 Adaptive 경로를 유지한다', () => {
  test('Flag ON + 일반 답변: "실내에서 쉬고 싶어." 는 기존 일반 조언 경로 (LLM 1회, DIRECT)', async () => {
    const r = await run('ON', 'general', '실내에서 쉬고 싶어.');
    expect(r.llmCalls).toBe(1);
    expect(r.status).toBe('DIRECT_RESPONSE');
    expect(r.intent).toBe('DIRECT'); // 기존 직접 답변 분류 (§116 기록과 동일)
    expect(r.places).toEqual([]);
  });

  test('Flag OFF: 같은 질문은 LLM 을 쓰지 않는다 (기존 동작)', async () => {
    const r = await run('OFF', 'general', '실내에서 쉬고 싶어.');
    expect(r.llmCalls).toBe(0);
  });
});

describe('§117 — 기존 경계 유지', () => {
  test('뭐 먹지? 경로는 Flag ON/OFF 에서 같은 식당 안내 (우천 제외 조건과 무관)', async () => {
    const off = await run('OFF', 'general', '저녁 먹을 곳 알려줘');
    const on = await run('ON', 'general', '저녁 먹을 곳 알려줘');
    expect(on.msg).toBe(off.msg);
    expect(on.status).toBe(off.status);
    expect(on.status).toBe('PLACE_LOOKUP');
  });

  test('비우천 관광지 추천 질문은 우천 제외 조건에 걸리지 않는다 (지금 한 시간 → 기존 추천 경로)', async () => {
    const r = await run('ON', 'general', '지금 한 시간 정도 둘러볼 곳 있어?');
    expect(r.places.length).toBeGreaterThan(0);
    expect(r.msg).toContain('방문 가능 여부는 장소별 운영 조건이 확인된 경우에만');
  });
});
