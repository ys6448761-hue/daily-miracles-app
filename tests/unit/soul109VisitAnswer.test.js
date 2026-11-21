'use strict';
/**
 * §109 — 방문시간 판단의 고객 답변 최소 연결 검증.
 * 외부 LLM·DB 호출 없음. 현재 시각은 setVisitClock 으로 고정한다 (Asia/Seoul 2026-11-21 10:00).
 */
process.env.OPENAI_API_KEY   = process.env.OPENAI_API_KEY   || 'sk-test-placeholder';
process.env.GUEST_JWT_SECRET = process.env.GUEST_JWT_SECRET || 'test-secret';

jest.mock('../../services/contextExtractionService');
jest.mock('../../services/travelGuideService');
jest.mock('../../services/sessionService');
jest.mock('../../services/sharedJourneyService', () => ({ extractSharedJourney: jest.fn().mockResolvedValue(null) }));
jest.mock('../../services/quoteEngine', () => ({ calculateQuote: jest.fn(), sanitizeForCustomer: jest.fn() }), { virtual: true });
jest.mock('../../services/quoteContextService', () => ({
  extractQuoteContext: jest.fn().mockReturnValue({}), isQuotable: jest.fn().mockReturnValue(false),
  isComplexGroupHotel: jest.fn().mockReturnValue({ complex: false }), buildQuoteInput: jest.fn().mockReturnValue({}),
  _extractLeisure: jest.fn().mockReturnValue(null), _extractHotelCode: jest.fn().mockReturnValue(null),
  _extractDate: jest.fn().mockReturnValue(null), _extractGuestCount: jest.fn().mockReturnValue(null),
}), { virtual: true });

const A = require('../../services/visitTimeAnswer');
const V = require('../../services/tourismVisitTime');
const contextSvc     = require('../../services/contextExtractionService');
const travelGuideSvc = require('../../services/travelGuideService');
const sessionSvc     = require('../../services/sessionService');
const { handleTravelRequest } = require('../../services/soyeowoolService');
const { parseVisitQuestion } = require('../../services/visitTimeIntent');

const { POSSIBLE: POS, NOT_POSSIBLE: NOT, NEEDS: NEEDS } = V.VERDICT;
const SENT_POS = '확인된 정규 운영조건으로는 이용 가능한 시간대예요. 당일 운영은 별도로 확인해 주세요.';
const SENT_NOT = '확인된 정규 운영조건상 해당 시간에는 이용하기 어려워요.';
const DATE_NOT = '확인된 정규 운영기간 기준으로는 그 날짜의 공연을 보장하기 어려워요.';
const SENT_NEEDS = '운영시간이나 이용조건이 충분히 확인되지 않아 가능 여부를 단정하기 어려워요.';

// 고객 문장에 내부 판단 값·개발 코드가 새면 실패
const INTERNAL_LEAK = /CONDITION_|NEEDS_CONFIRMATION|NOT_POSSIBLE|OUT_OF_SEASON|HOURS_UNKNOWN|LAST_ENTRY|OPENING_TIME_CONFLICT|DATE_REQUIRED|TIME_REQUIRED|NIGHT_WALK|opening_|always_open|evaluate|verdict|customer_public|trust_level/;
// 음악분수 종료 시각 (확인 대기) 은 고객 문장에 확정 시각으로 나오면 안 된다
const FOUNTAIN_END_CLAIM = /(19:00|20:00)[^\n]*(까지|종료)/;

const at = (iso) => () => new Date(iso);
const KST_0900_NOV21 = '2026-11-21T10:00:00+09:00';

beforeEach(() => { A.setVisitClock(at(KST_0900_NOV21)); });
afterAll(() => { A.setVisitClock(() => new Date()); });

describe('§109 — 요구 질문 10개 (고정 시각 2026-11-21 10:00 Asia/Seoul)', () => {
  test('1. 지금 한 시간 정도 둘러볼 곳 있어? → 방문시간 답변 없이 추천 경로에 맡김 (§110)', () => {
    expect(A.buildVisitTimeAnswer('지금 한 시간 정도 둘러볼 곳 있어?')).toBeNull();
    expect(A.isGeneralNowQuestion('지금 한 시간 정도 둘러볼 곳 있어?')).toBe(true);
  });

  test('2. 오늘 음악분수 볼 수 있어? → 11월은 정규 운영기간 밖, 공연 보장 없음', () => {
    const r = A.buildVisitTimeAnswer('오늘 음악분수 볼 수 있어?');
    expect(r.verdict).toBe(NOT);
    expect(r.text.startsWith(DATE_NOT)).toBe(true);
    expect(r.text).toContain('11월은 음악분수 정규 운영기간(3~10월) 밖이라 공연을 보장하지 않아요');
  });

  test('3. 11월에 오동도 음악분수 볼 수 있어? → 정규 운영기간 밖', () => {
    const r = A.buildVisitTimeAnswer('11월에 오동도 음악분수 볼 수 있어?');
    expect(r.verdict).toBe(NOT);
    expect(r.text).toContain('11월은 음악분수 정규 운영기간(3~10월) 밖');
  });

  test('4. 오동도 동백열차 막차 몇 시야? → 날짜·시각 없는 질문은 방문시간 답변 대상이 아님 (기존 §97 경로)', () => {
    expect(A.buildVisitTimeAnswer('오동도 동백열차 막차 몇 시야?')).toBeNull();
  });

  test('5. 오동도 밤 9시에 산책할 수 있어? → 야간 산책 공식 근거 미확인, 확인 필요', () => {
    const r = A.buildVisitTimeAnswer('오동도 밤 9시에 산책할 수 있어?');
    expect(r.verdict).toBe(NEEDS);
    expect(r.text.startsWith(SENT_NEEDS)).toBe(true);
    expect(r.text).toContain('야간 산책 가능 여부는 공식 근거가 확인되지 않았어요');
    expect(r.text).not.toMatch(/가실 수 있어요|갈 수 있어요\./);
  });

  test('6. 오후 5시에 아쿠아플라넷 갈 수 있어? → 공개 허용 목록 밖, 일반 확인 필요 문구만', () => {
    const r = A.buildVisitTimeAnswer('오후 5시에 아쿠아플라넷 갈 수 있어?');
    expect(r.verdict).toBe(NEEDS);
    expect(r.text).toBe(SENT_NEEDS);
    expect(r.text).not.toMatch(/출처|17:|16:|개장|충돌/);
  });

  test('7. 향일암 새벽 4시에 갈 수 있어? → 개방 시각 출처 충돌, 방문일 공식 확인', () => {
    const r = A.buildVisitTimeAnswer('향일암 새벽 4시에 갈 수 있어?');
    expect(r.verdict).toBe(NEEDS);
    expect(r.text).toContain('04:00 또는 05:00');
    expect(r.text).toContain('방문일 공식 확인 후 결정');
    expect(r.text).not.toMatch(/갈 수 있어요\./);
  });

  test('8. 케이블카 요금 알려줘 → 방문시간 답변 대상이 아님', () => {
    expect(A.buildVisitTimeAnswer('케이블카 요금 알려줘')).toBeNull();
  });

  test('9. 저녁 먹을 곳 알려줘 → 식당 경로 유지 (방문시간 답변 대상 아님)', () => {
    expect(A.buildVisitTimeAnswer('저녁 먹을 곳 알려줘')).toBeNull();
    expect(A.buildVisitTimeAnswer('오늘 저녁 먹을 곳 어디야?')).toBeNull();
    expect(A.buildVisitTimeAnswer('지금 저녁에 먹을 식당 있어?')).toBeNull();
  });

  test('10. 비 오는 날 어디 가지? → 우천 경로 유지 (방문시간 답변 대상 아님)', () => {
    expect(A.buildVisitTimeAnswer('비 오는 날 어디 가지?')).toBeNull();
    expect(A.buildVisitTimeAnswer('오늘 비 오는데 지금 어디 가지?')).toBeNull();
  });
});

describe('§109 — 날짜·시각 입력 규칙', () => {
  test('날짜만 있으면 시각을 가정하지 않는다 (동백열차는 시각을 묻는다)', () => {
    const r = A.buildVisitTimeAnswer('오늘 오동도 동백열차 탈 수 있어?');
    expect(r.verdict).toBe(NEEDS);
    expect(r.text).toContain('방문 시각을 알려주시면');
    expect(r.text).not.toMatch(/[가-힣]+ 막차는/);
  });

  test('시각만 있으면 날짜를 묻는다', () => {
    const r = A.buildVisitTimeAnswer('오후 3시에 오동도 동백열차 탈 수 있어?');
    expect(r.verdict).toBe(NEEDS);
    expect(r.text).toContain('방문 날짜를 알려주시면');
  });

  test('월만 있는 질문은 음악분수에서만 월 단위로 판단 (일자 가정 없음)', () => {
    const r = A.buildVisitTimeAnswer('6월에 오동도 음악분수 볼 수 있어?');
    expect(r.verdict).toBe(NEEDS);
    expect(r.text).toContain('공연 여부와 종료 시각은 확정되지 않았어요');
    expect(r.text).not.toMatch(FOUNTAIN_END_CLAIM);
  });

  test('월만 있는 동백열차 질문은 날짜를 묻는다', () => {
    const r = A.buildVisitTimeAnswer('11월에 오동도 동백열차 탈 수 있어?');
    expect(r.verdict).toBe(NEEDS);
    expect(r.text).toContain('방문 날짜를 알려주시면');
  });

  test('"1시간" 은 시각으로 읽지 않는다', () => {
    expect(parseVisitQuestion('지금 1시간 정도 둘러볼 곳', { date: '2026-11-21', time: '10:00' })).toEqual({ type: 'general_now' });
  });

  test('"밤 9시" = 21:00, "오후 5시" = 17:00, "새벽 4시" = 04:00', () => {
    const now = { date: '2026-11-21', time: '10:00' };
    expect(parseVisitQuestion('11월 21일 밤 9시 오동도 산책 가능?', now).at.time).toBe('21:00');
    expect(parseVisitQuestion('11월 21일 오후 5시 아쿠아플라넷 가능?', now).at.time).toBe('17:00');
    expect(parseVisitQuestion('11월 21일 새벽 4시 향일암 가능?', now).at.time).toBe('04:00');
  });

  test('잘못된 날짜는 판단하지 않고 확인 필요로 돌려준다', () => {
    const r = A.buildVisitTimeAnswer('2026-02-30 오후 3시 오동도 동백열차 탈 수 있어?');
    expect(r.verdict).toBe(NEEDS);
  });

  test('"오늘" 은 Asia/Seoul 날짜다 (UTC 기준 전날이어도 서울 날짜로 본다)', () => {
    A.setVisitClock(at('2026-11-21T23:30:00Z')); // Asia/Seoul 2026-11-22 08:30
    const r = A.buildVisitTimeAnswer('오늘 오후 3시 오동도 동백열차 탈 수 있어?');
    expect(r.verdict).toBe(POS); // 2026-11-22 (11월 시즌, 15:00 은 운행 시간 안)
  });

  test('"지금" 은 주입된 시각을 쓴다 (실시간 운영 확인이 아님을 문구로 남긴다)', () => {
    A.setVisitClock(at('2026-06-10T12:00:00+09:00'));
    const r = A.buildVisitTimeAnswer('지금 음악분수 볼 수 있어?');
    expect(r.verdict).toBe(NEEDS);
    expect(r.text).toContain('공연 여부와 종료 시각은 확정되지 않았어요');
  });

  test('"지금 오동도 갈 수 있어?" → 접근 조건 미검증, 확인 필요 (§110: 24시간 접근 단정 없음)', () => {
    const r = A.buildVisitTimeAnswer('지금 오동도 갈 수 있어?');
    expect(r.verdict).toBe(NEEDS);
    expect(r.text).toContain('접근 조건이 확인되지 않았어요');
    expect(r.text).not.toMatch(/조건상 가능|24시간|언제든|상시 개방 공간으로 확인/);
  });
});


describe('§109 — 고객 문장 비노출·공개 경계', () => {
  const SAMPLE = [
    '오늘 음악분수 볼 수 있어?', '11월에 오동도 음악분수 볼 수 있어?',
    '오동도 밤 9시에 산책할 수 있어?', '오후 5시에 아쿠아플라넷 갈 수 있어?', '향일암 새벽 4시에 갈 수 있어?',
    '오늘 오후 5시에 케이블카 갈 수 있어?', '오늘 오후 3시 오동도 동백열차 탈 수 있어?', '오늘 오동도 동백열차 탈 수 있어?',
    '오후 3시에 오동도 동백열차 탈 수 있어?', '6월에 오동도 음악분수 볼 수 있어?', '오늘 오동도 갈 수 있어?',
  ];
  test.each(SAMPLE)('내부 값 노출 없음: %s', (q) => {
    const r = A.buildVisitTimeAnswer(q);
    expect(r).not.toBeNull();
    expect(r.text).not.toMatch(INTERNAL_LEAK);
    expect(r.text).not.toMatch(FOUNTAIN_END_CLAIM);
  });

  test('아쿠아플라넷 (공개 허용 목록 밖): 상세 운영 정보가 새지 않는다', () => {
    const r = A.buildVisitTimeAnswer('오늘 오후 5시에 아쿠아플라넷 갈 수 있어?');
    expect(r.text).toBe(SENT_NEEDS);
  });

  test('세 템플릿 외 판정 문장을 쓰지 않는다', () => {
    for (const q of SAMPLE) {
      const r = A.buildVisitTimeAnswer(q);
      expect([SENT_POS, SENT_NOT, DATE_NOT, SENT_NEEDS]).toContain(r.text.split('\n')[0]);
    }
  });

  test('음악분수 종료 시각 19:00/20:00 을 확정 문구로 쓰지 않는다', () => {
    A.setVisitClock(at('2026-06-10T12:00:00+09:00'));
    const r = A.buildVisitTimeAnswer('오늘 저녁 8시에 음악분수 볼 수 있어?');
    expect(r.text).not.toMatch(/19:00|20:00/);
    expect(r.verdict).toBe(NEEDS);
  });
});

describe('§109 — 기존 기능 불변 (범위 밖 질문은 null)', () => {
  test.each([
    '오동도 어디 좋아?',
    '여수 맛집 추천해줘',
    '음악분수 여름 저녁에 볼 수 있어?',   // 시각·날짜 없음 → §97 경로
    '케이블카 운영 시간 알려줘',           // 방문 시점 없음 → 기존 경로
    '여수 케이블카는 지금 운행하고 있어?', // 실시간 상태 질문 → 기존 LIVE_UNAVAILABLE 경로 (§64)
    '지금 오동도 음악분수 운영 중이야?',   // 실시간 상태 질문 → 기존 경로
  ])('null: %s', (q) => {
    expect(A.buildVisitTimeAnswer(q)).toBeNull();
  });
});

describe('§109 — handleTravelRequest 연결 (고객 응답 경로)', () => {
  const PRINCIPAL = { principal_id: 's109-user', principal_type: 'GUEST' };
  const ODONGDO = { code: 'odongdo', name_ko: '오동도', avg_stay_minutes: 120, type: 'attraction' };
  const mkCtx = () => ({
    people_type: 'solo', has_car: false, companion_constraints: { has_kids: false, has_elderly: false },
    meal_context: 'none', time_available_minutes: 120, group_size: null, mobility_type: 'mixed',
    _provenance: { people_type: 'UNKNOWN', has_car: 'UNKNOWN', mobility_type: 'UNKNOWN', time_available_minutes: 'UNKNOWN' },
  });
  let sid = 0;
  beforeAll(() => { delete process.env.SOUL_HYBRID_V1; });
  beforeEach(() => {
    jest.clearAllMocks();
    contextSvc.parseUserMessage = jest.fn().mockResolvedValue(mkCtx());
    sessionSvc.getSession = jest.fn().mockResolvedValue({ ok: true, journey_ctx: null });
    sessionSvc.updateJourneyContext = jest.fn().mockResolvedValue({});
    travelGuideSvc.getPlaceByCode = jest.fn().mockImplementation(async (c) => (c === 'odongdo' ? ODONGDO : null));
    travelGuideSvc.recommend = jest.fn().mockResolvedValue({ places: [ODONGDO], why_details: [], status: 'OK', understood_context: {} });
  });
  const ask = (message) => handleTravelRequest({
    message, sessionId: `s109-${++sid}`, hotelId: null, principal: PRINCIPAL, explicit_context: {},
  });

  test('오늘 음악분수 → 방문시간 답변 (PLACE_SPECIFIC_QUERY), 추천 엔진 미호출', async () => {
    const r = await ask('오늘 음악분수 볼 수 있어?');
    expect(r.payload.status).toBe('PLACE_SPECIFIC_QUERY');
    expect(r.payload.message_ko.startsWith(DATE_NOT)).toBe(true);
    expect(r.payload.message_ko).toContain('11월은 음악분수 정규 운영기간(3~10월) 밖');
    expect(travelGuideSvc.recommend).not.toHaveBeenCalled();
  });

  test('지금 한 시간 둘러볼 곳 → 추천 경로 유지 + 운영 확인 한계 안내 부착 (§110)', async () => {
    const r = await ask('지금 한 시간 정도 둘러볼 곳 있어?');
    expect(travelGuideSvc.recommend).toHaveBeenCalled();
    expect(r.payload.message_ko).toContain('지금 열려 있는지는 확인하지 않았고');
    expect(r.payload.message_ko).toContain('이동시간이나 한 시간 안의 관람 완료도 보장하지 않아요');
    expect(r.payload.message_ko).not.toMatch(/지금 (열려 있어요|방문 가능해요|갈 수 있어요)/);
  });

  test('저녁 먹을 곳 → 방문시간 템플릿이 나오지 않는다 (식당 경로 유지)', async () => {
    const r = await ask('저녁 먹을 곳 알려줘');
    expect(r.payload.message_ko).not.toContain(SENT_POS);
    expect(r.payload.message_ko).not.toContain(SENT_NOT);
    expect(r.payload.message_ko).not.toContain(SENT_NEEDS);
  });

  test('비 오는 날 어디 가지? → 방문시간 템플릿이 나오지 않는다 (우천 경로 유지)', async () => {
    const r = await ask('비 오는 날 어디 가지?');
    expect(r.payload.message_ko).not.toContain(SENT_POS);
    expect(r.payload.message_ko).not.toContain(SENT_NOT);
    expect(r.payload.message_ko).not.toContain(SENT_NEEDS);
  });
});

describe('§110 — 안전 경계 보정', () => {
  const ORIG = () => new Date('2026-11-21T10:00:00+09:00');
  beforeEach(() => { A.setVisitClock(ORIG); });
  const PRINCIPAL = { principal_id: 's110-user', principal_type: 'GUEST' };
  let sid110 = 0;

  test('결정 B: 오동도 always_open 설정 제거, 개방형 접근 미검증으로 판정', () => {
    const { getFacility } = require('../../services/visitTimeRegistry');
    const odo = getFacility('odongdo');
    expect(odo.always_open).toBeUndefined();
    expect(odo.open_area).toBe(true);
    expect(odo.access_verified).toBe(false);
  });

  test.each([
    '오늘 오후 3시 오동도 갈 수 있어?',
    '오동도 밤 11시에 갈 수 있어?',
    '2026-11-21 새벽 2시 오동도 갈 수 있어?',
  ])('오동도 전체 24시간 방문 가능 단정 없음: %s', (q) => {
    const r = A.buildVisitTimeAnswer(q);
    expect(r.verdict).not.toBe(POS);
    expect(r.text).not.toMatch(/24시간|언제든|조건상 가능|상시 개방 공간으로 확인/);
  });

  test('§108 개방형 장소 접근 조건 판정은 그대로: 접근 미검증이면 확인 필요', () => {
    const r = V.evaluateFacility({ open_area: true, access_verified: false, closed_day: '', holidays: {}, opening_hours_json: null }, { date: '2026-11-21', time: '15:00' });
    expect(r.verdict).toBe(NEEDS);
    expect(r.reasons).toContain('ACCESS_UNVERIFIED');
  });

  test('연육교 산책은 동백열차·음악분수와 별개로 확인 필요 (검증된 산책 조건 없음)', () => {
    const r = A.buildVisitTimeAnswer('11월 21일 오후 3시 오동도 산책 가능해?');
    expect(r.verdict).toBe(NEEDS);
    expect(r.text).toContain('야간 산책 가능 여부는 공식 근거가 확인되지 않았어요');
  });

  test('동백열차는 검증된 계절표로 여전히 판단한다 (섬 조건과 분리)', () => {
    const r = A.buildVisitTimeAnswer('11월 21일 오후 3시 오동도 동백열차 탈 수 있어?');
    expect(r.verdict).toBe(POS);
  });

  test('결정 C: 사유 한 줄은 템플릿 뒤 검증된 사유에만 붙는다 (19:00/20:00 음악분수 종료 확정 없음)', () => {
    A.setVisitClock(() => new Date('2026-06-10T12:00:00+09:00'));
    const r = A.buildVisitTimeAnswer('오늘 저녁 8시에 음악분수 볼 수 있어?');
    expect(r.text).not.toMatch(/19:00|20:00|종료 시각은 (19|20)/);
    expect(r.text).toContain('공연 여부와 종료 시각은 확정되지 않았어요');
  });

  test('결정 A: 추천 응답의 안내 문구는 "지금 둘러볼 곳" 에만 붙고 방문시간 답변에는 붙지 않는다', async () => {
    const { handleTravelRequest } = require('../../services/soyeowoolService');
    const r = await handleTravelRequest({ message: '오늘 음악분수 볼 수 있어?', sessionId: `s110-${++sid110}`, hotelId: null, principal: PRINCIPAL, explicit_context: {} });
    expect(r.payload.message_ko).not.toContain('지금 열려 있는지는 확인하지 않았고');
  });

  test('결정 A: 지금 둘러볼 곳 추천은 기존 추천 엔진 결과를 유지한다 (엔진 호출됨)', async () => {
    const travelGuideSvc = require('../../services/travelGuideService');
    const { handleTravelRequest } = require('../../services/soyeowoolService');
    travelGuideSvc.recommend = jest.fn().mockResolvedValue({ places: [], why_details: [], status: 'OK', understood_context: {} });
    const r = await handleTravelRequest({ message: '지금 한 시간 정도 둘러볼 곳 있어?', sessionId: `s110-${++sid110}`, hotelId: null, principal: PRINCIPAL, explicit_context: {} });
    expect(travelGuideSvc.recommend).toHaveBeenCalled();
    expect(r.payload.message_ko).toMatch(/이동시간이나 한 시간 안의 관람 완료도 보장하지 않아요/);
  });
});
