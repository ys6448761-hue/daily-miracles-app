/**
 * Soyeowool Service (소여울 / SOUL)
 * Phase 1 thin orchestration boundary — TRAVEL_INTELLIGENCE
 *
 * D6: UNKNOWN → PARTIAL + DOMAIN_FALLBACK + soft clarification
 * D7: SOUL owns conversational explanation (natural time units)
 * D8: SOWON_ID through-carry, no new DB
 * D9: Session lifecycle owned by caller (travelInputRoutes)
 * D10: Single-intent only — multi-intent is V0.2 (MULTI_INTENT_V02_REQUIRED)
 * D11: confidence = null — TRAVEL_INTELLIGENCE semantics undefined in Phase 1
 */

'use strict';

const { v4: uuidv4 } = require('uuid');
const contextExtractionService = require('./contextExtractionService');
const travelGuideService = require('./travelGuideService');
const sharedJourneyService = require('./sharedJourneyService');
const quoteContextService = require('./quoteContextService');
const quoteEngine = require('./quoteEngine');
const sessionService = require('./sessionService');
const { isHybridV1Enabled } = require('./soulHybridFlag');
const { isRouteSkeletonEnabled } = require('./routeSkeletonGate'); // §52 Route Exposure Gate (fail-closed)
const { classifyDirect, generateDirectReply } = require('./soulDirectResponse');
const { eligibleForAdaptive, adaptiveGeneralAnswer } = require('./soulAdaptive');
const { sanitizeForExternal, BLOCKED_NOTICE } = require('./soulPrivacyGuard');
const { classifyFastPath } = require('./soulFastPath');
const munmeokjiIntent = require('./munmeokjiIntent'); // §81 머먹지 식당 질문 의도 (결정적 파싱)
const { detectRainyIntent } = require('./travelWeatherIntent'); // §88 고객 메시지의 우천 신호 → 기존 _passesWeather 필터 연결
const { isCustomerPublicPlace } = require('./touristPublicGate'); // §106 고객 응답 조회 경로 공개 판단
const { buildVisitTimeAnswer, isGeneralNowQuestion, generalNowPlaceNotes, GENERAL_NOW_NOTICE } = require('./visitTimeAnswer'); // §109 방문시간 판단 고객 답변 (해당 질문만 처리) · §110 지금 둘러볼 곳 안내 문구
// §106: 고객 응답에 쓰는 장소 조회. 명시 허용 목록 밖 장소는 null 로 취급해 이름·상세를 노출하지 않는다.
// 관리·내부 조회는 travelGuideService.getPlaceByCode 를 그대로 쓴다 (변경 없음).
async function _getCustomerPlace(code) {
  const p = await travelGuideService.getPlaceByCode(code);
  return isCustomerPublicPlace(p) ? p : null;
}
const { buildMunmeokjiAnswer, isDevPreviewEnabled } = require('./munmeokjiRoute'); // §81

const CAPABILITY = 'TRAVEL_INTELLIGENCE';
const SOURCE = 'travelGuideService/8-filter-cascade';

// ─── Route Corpus (C-4: journey course) ──────────────────────────────────────
// Loaded once at startup. Fails gracefully if file missing.
const _ROUTE_CORPUS = (() => {
  try { return require('../docs/knowledge/YEOSU_ROUTE_CORPUS_V0_1.json'); } catch (_) { return null; }
})();
// Pre-select R032 (2층버스 주간코스, yeosu.go.kr verified) as default half-day course reference.
const _ROUTE_HALFDAY_DEFAULT = _ROUTE_CORPUS?.routes?.find(r => r.route_id === 'R032') || null;

// ─── PLACE_LOOKUP: alias map ──────────────────────────────────────────────────
// Maps Korean name/alias → travel_places.code
// Only verified travel_places codes. Alias ≠ unverified place name.
const PLACE_ALIAS_MAP = {
  '이순신광장':     'lee_soon_shin_plaza',
  '이순신 광장':    'lee_soon_shin_plaza',
  '오동도':         'odongdo',
  '향일암':         'hyangiram',
  '케이블카':       'cablecar',
  '해상케이블카':   'cablecar',
  '여수 해상케이블카': 'cablecar',
  '자산공원':       'jaisan_park',
  '돌산대교':       'dolsan_daegyo',
  '돌산공원':       'dolsan_nightscape',
  '낭만포차거리':   'romantic_pojangmacha',
  '포차거리':       'romantic_pojangmacha',
  '낭만포차':       'romantic_pojangmacha',
  '중앙시장':       'jungang_market',
  '여수중앙시장':   'jungang_market',
  '스카이타워':     'sky_tower',
  '해양공원':       'marine_park',
  '종포해양공원':   'marine_park',
  '하멜등대':       'hamel_lighthouse',
  '엑스포공원':     'yeosu_expo_park',
  '여수엑스포장':   'yeosu_expo_park',
  '엑스포장':       'yeosu_expo_park',
};

// Strong lookup verbs — unambiguously signal "tell me ABOUT this place"
// 20-char proximity window from alias end
const STRONG_LOOKUP = /에 대해|설명해줘|설명해주세요|어떤 곳이야|이란 뭐|뭐야/;
const STRONG_PROXIMITY = 20;

// Medium lookup verbs — proximity window from alias end.
// Korean is SOV: judgment verb often comes at sentence end ("향일암은 부모님이 가기 괜찮아?").
// 15-char window covers end-of-sentence verbs without spanning unrelated clauses.
// False-positive guard: DISCOVERY_OVERRIDES fires first for "포함/얼마/일정" messages.
const MEDIUM_LOOKUP = /알려줘|알려주세요|어때\??|어떤가요|은\?|는\?|이야\??|괜찮아\??/;
const MEDIUM_PROXIMITY = 15;

// Suitability-intent subset of MEDIUM_LOOKUP — evaluative/judgment framing vs pure informational.
// 알려줘/알려주세요 = informational only → isSuitabilityQuery:false
// Remainder = "how is it / is it ok?" → isSuitabilityQuery:true → Judgment V0.1 invoked
const SUITABILITY_LOOKUP = /어때\??|어떤가요|은\?|는\?|이야\??|괜찮아\??/;

// DISCOVERY overrides — when any of these appear, treat as DISCOVERY
// even if a known place alias is present in the message
const DISCOVERY_OVERRIDES = /근처|어디 갈|어디가 좋|갈만|가볼 만|추천해|뭐 할까|뭐 하지|뭐하지|어디서|같이 갈|같이 어디|타고 싶|가고 싶|하고 싶|일정|비용|얼마|포함/;

// ─── COURSE_PLANNING Time Gate — secondary intent classifier (advisory) ───────
// Primary restore condition is pending_course_awaiting_time session flag.
// This function is used for logging only — it does NOT gate the restore decision.
function _isCoursePendingTimeProvision(msg) {
  if (!msg) return false;
  const t = msg.trim();
  if (/^여수에서 (2~3|5|8)시간 있어요\. 어디 갈까요\?$/.test(t)) return true;
  if (/^(\d+~?\d*시간|하루|반나절|종일)(이요|요|\.|\!|있어요?|정도)?$/.test(t)) return true;
  if (/^(\d+~?\d*시간|하루|반나절|종일).{0,15}있어요/.test(t) &&
      !/맛집|식당|카페|커피|숙박|호텔|펜션/.test(t)) return true;
  if (/(코스|일정).*(짜줘|짜주세요|만들어줘|만들어주세요|구성해줘)/.test(t)) return true;
  return false;
}

// ─── City Context Safety Guard V0.1 ──────────────────────────────────────────
// Purpose: block fabricated routing of unsupported-city requests to Yeosu results.
// Scope: soyeowoolService only. DB/Schema/Route/JSX changes: NONE.
// city_code is always 'YEOSU' in v0.1; CITY_DISPLAY_NAME is a hook for future multi-city.

const UNSUPPORTED_CITY_KO  = ['순천', '광양'];
const CITY_DISPLAY_NAME    = '여수'; // v0.1 constant — all response text uses this

// Comparison: "여수와 순천 중" — city comparison question, not a booking request
const _CITY_COMPARISON_RE      = /(여수|순천|광양)\s*(와|과)\s*(여수|순천|광양).{0,8}(중|사이|간)/;
// Unsupported city deferred: "순천은 다음에" — unsupported is NOT the current destination
const _UNSUPPORTED_DEFERRED_RE = /(순천|광양)\s*(은|는)?\s*(다음에|나중에|언젠가)/;
// Unsupported city excluded: "광양은 빼고" — request focuses on Yeosu
const _CITY_EXCLUDE_RE         = /(순천|광양)\s*(은|는)?\s*(빼고|제외|없이)/;
// Multi-night multi-city: requires explicit night/day token spanning two different cities
const _MULTI_CITY_NIGHTS_RE    = /(여수|순천|광양).{0,25}(1박|2박|3박|하루|이틀|사흘).{0,25}(여수|순천|광양)/;

// ─── G1 City Detection V0.1 ──────────────────────────────────────────────────
// Runs BEFORE _classifyCityIntent. Handles new cities (부산/서울/제주 등).
// 순천/광양은 레거시 Guard 전담. D3.1 예외만 LEGACY_ORIGIN_RE로 처리.
const _G1_DETECTABLE_NEW_CITIES = {
  BUSAN:     ['부산', '해운대', '광안리'],
  SEOUL:     ['서울', '명동', '강남', '홍대'],
  JEJU:      ['제주', '제주도'],
  GWANGJU:   ['광주'],
  JEONJU:    ['전주', '한옥마을'],
  TONGYEONG: ['통영'],
  GEOJE:     ['거제'],
};
// 여수 목적지 확정 마커 — 케이블카 제외 (통영/부산도 보유, 모호성)
const _G1_YEOSU_DEST_RE     = /여수|오동도|이순신광장|향일암|돌산대교|돌산공원|하멜등대|종포해양공원/;
// 여수가 연기 맥락에 있으면 목적지 아님 (Gate A-3)
const _G1_YEOSU_DEFERRED_RE = /여수\s*(는|은)?\s*(다음에|나중에|언젠가)/;
// 여수 장소가 제외 맥락에 있으면 목적지 아님 (Gate A-4)
const _G1_YEOSU_EXCLUDED_RE = /(여수|오동도|이순신광장|향일암|돌산대교|돌산공원|하멜등대|종포해양공원)\s*(말고|빼고|제외)/;
// D3.1: 순천·광양이 출발지이고 여수 장소가 목적지인 경우
const _G1_LEGACY_ORIGIN_RE  = /(순천|광양).{0,10}에서.{0,20}(여수|오동도|이순신광장|향일암|돌산|하멜등대|종포)/;
// 신규 도시 다박 (여수 포함): _buildMultiCityPayload 하드코딩 재사용 금지
const _G1_MULTI_NIGHT_RE    = /(여수).{0,30}(1박|2박|3박|하루|이틀|사흘).{0,30}(부산|서울|제주|광주|전주|통영|거제)/;
const _G1_MULTI_NIGHT_REV   = /(부산|서울|제주|광주|전주|통영|거제).{0,30}(1박|2박|3박|하루|이틀|사흘).{0,30}여수/;
// 개별 도시 deferred/excluded 맥락
const _G1_DEFERRED_CTX_RE   = /(은|는)?\s*(다음에|나중에|언젠가)/;
const _G1_EXCLUDED_CTX_RE   = /(은|는)?\s*(빼고|제외하고|없이)/;
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Classify whether a message targets an unsupported city.
 *   null                 → no unsupported city, or safely deferred/excluded → normal flow
 *   'AMBIGUOUS'          → comparison question, intent unclear → clarification
 *   'MULTI_CITY_REQUEST' → explicit multi-night multi-city plan → partial support msg
 *   'UNSUPPORTED_PRIMARY'→ user requests unsupported city as current destination
 */
function _classifyCityIntent(message) {
  const hasUnsupported = UNSUPPORTED_CITY_KO.some(c => message.includes(c));
  if (!hasUnsupported) return null;

  if (_CITY_COMPARISON_RE.test(message))      return 'AMBIGUOUS';
  if (_MULTI_CITY_NIGHTS_RE.test(message))    return 'MULTI_CITY_REQUEST';
  if (_UNSUPPORTED_DEFERRED_RE.test(message)) return null; // unsupported city deferred → yeosu flow
  if (_CITY_EXCLUDE_RE.test(message))         return null; // unsupported city excluded → yeosu flow

  return 'UNSUPPORTED_PRIMARY';
}

function _buildUnsupportedCityPayload(cityName, sessionId) {
  return {
    ok: true,
    payload: {
      session_id: sessionId,
      understood_context: {},
      places: [],
      why_details: [],
      message_ko: `${cityName}${_koreanParticle(cityName, '은', '는')} 아직 제가 안내드릴 수 있는 지역이 아니에요.\n현재는 ${CITY_DISPLAY_NAME} 여행을 도와드릴 수 있어요.\n${CITY_DISPLAY_NAME}에서 비슷한 경험을 찾아드릴까요?`,
      status: 'CITY_UNSUPPORTED',
      presentation_mode: 'CLARIFICATION',
      resolved_code: null,
      quote: null,
      route: null,
      shared_journey: null,
      next_options: [`${CITY_DISPLAY_NAME}에서 찾아드릴게요`],
      timestamp: new Date().toISOString(),
    },
  };
}

function _buildMultiCityPayload(sessionId) {
  return {
    ok: true,
    payload: {
      session_id: sessionId,
      understood_context: {},
      places: [],
      why_details: [],
      message_ko: `${CITY_DISPLAY_NAME}·순천·광양 여정을 계획하고 계시는군요.\n현재 ${CITY_DISPLAY_NAME} 구간은 도와드릴 수 있어요. 순천·광양은 아직 준비 중이에요.\n${CITY_DISPLAY_NAME}부터 함께 계획해드릴까요?`,
      status: 'MULTI_CITY_PARTIAL',
      presentation_mode: 'CLARIFICATION',
      resolved_code: null,
      quote: null,
      route: null,
      shared_journey: null,
      next_options: [`${CITY_DISPLAY_NAME}부터 계획해요`],
      timestamp: new Date().toISOString(),
    },
  };
}

function _buildAmbiguousCityPayload(sessionId) {
  return {
    ok: true,
    payload: {
      session_id: sessionId,
      understood_context: {},
      places: [],
      why_details: [],
      message_ko: `어느 지역을 먼저 여행하고 싶으신지 알려주세요.\n현재는 ${CITY_DISPLAY_NAME} 여행을 도와드릴 수 있어요.`,
      status: 'CITY_AMBIGUOUS',
      presentation_mode: 'CLARIFICATION',
      resolved_code: null,
      quote: null,
      route: null,
      shared_journey: null,
      next_options: [`${CITY_DISPLAY_NAME}로 계획할게요`],
      timestamp: new Date().toISOString(),
    },
  };
}
// ─────────────────────────────────────────────────────────────────────────────

// ─── G1 _detectCityCode ───────────────────────────────────────────────────────
// Returns { role, detected_city_name?, is_supported }
// role: 'ORIGIN_TO_YEOSU' | 'AMBIGUOUS' | 'UNSUPPORTED_PRIMARY' | null
function _detectCityCode(message) {
  const hasYeosu   = /여수/.test(message);
  const allAliases = Object.values(_G1_DETECTABLE_NEW_CITIES).flat();
  const hasNewCity = allAliases.some(a => message.includes(a));

  // ① 신규 도시 미포함 → D3.1 예외만 확인, 나머지 레거시 Guard 위임
  if (!hasNewCity) {
    if (_G1_LEGACY_ORIGIN_RE.test(message)) {
      return { role: 'ORIGIN_TO_YEOSU', is_supported: true };
    }
    return { role: null, is_supported: true };
  }

  // ② Gate B: 복수 신규 도시 → 첫 번째 도시 단일 확정 금지
  const mentionedCount = Object.values(_G1_DETECTABLE_NEW_CITIES)
    .filter(aliases => aliases.some(a => message.includes(a))).length;
  if (mentionedCount >= 2) {
    return { role: 'AMBIGUOUS', is_supported: false };
  }

  // ③ 신규 도시 + 여수 포함 다박 → AMBIGUOUS (_buildMultiCityPayload 순천/광양 하드코딩 재사용 금지)
  if (_G1_MULTI_NIGHT_RE.test(message) || _G1_MULTI_NIGHT_REV.test(message)) {
    return { role: 'AMBIGUOUS', is_supported: false };
  }

  // ④ 신규 도시 개별 감지
  for (const [, aliases] of Object.entries(_G1_DETECTABLE_NEW_CITIES)) {
    for (const alias of aliases) {
      if (!message.includes(alias)) continue;
      const idx        = message.indexOf(alias);
      const shortAfter = message.slice(idx + alias.length, idx + alias.length + 8);
      // 12자 창: "은 다음에" / "은 빼고" 등 도시 바로 뒤 연기·제외 패턴 감지
      // (30자로 하면 "여수는 다음에" 같은 다른 장소의 연기 맥락이 오인식됨)
      const ctxWindow  = message.slice(idx + alias.length, idx + alias.length + 12);

      // Deferred/excluded 맥락 → 레거시 Guard에 위임
      if (_G1_DEFERRED_CTX_RE.test(ctxWindow) || _G1_EXCLUDED_CTX_RE.test(ctxWindow)) break;

      const isOriginCity = /에서/.test(shortAfter);

      // Gate A: 출발지 + 여수 목적지 확정 (연기/제외 맥락 제외) → Guard 우회
      if (isOriginCity
          && _G1_YEOSU_DEST_RE.test(message)
          && !_G1_YEOSU_DEFERRED_RE.test(message)
          && !_G1_YEOSU_EXCLUDED_RE.test(message)) {
        return { role: 'ORIGIN_TO_YEOSU', is_supported: true };
      }

      // 여수 + 신규 도시(비원점) → 복수 여행 의도 → AMBIGUOUS
      if (hasYeosu) {
        return { role: 'AMBIGUOUS', is_supported: false };
      }

      // 여수 없음, 비원점 → 미지원 도시 단독 요청
      return { role: 'UNSUPPORTED_PRIMARY', detected_city_name: alias, is_supported: false };
    }
  }

  return { role: null, is_supported: true };
}
// ─────────────────────────────────────────────────────────────────────────────

// ─── Short Operational Query Gate V0.1 ───────────────────────────────────────
// Short messages (< 5 chars) that are clearly place-specific operational queries
// but carry no place context → PLACE_CONTEXT_REQUIRED clarification in MuyojeongHomePage.
// When explicit place_code IS present → gate is skipped (falls through to PSQ path).
// Anchor pattern: full message must be just the keyword (optional trailing punctuation).
const SHORT_OPERATIONAL_RE = /^(주차|요금|입장료|화장실|운영시간|운행시간|예약|계단|가격|전화)[?!？]?$/;

function _buildPlaceContextClarificationPayload(keyword, sessionId) {
  // Use keyword+"정보" to avoid Korean subject-particle mismatch (가 vs 이).
  // All result strings end in "보" (vowel) → "정보가" is always grammatically correct.
  return {
    ok: true,
    payload: {
      session_id: sessionId,
      understood_context: {},
      places: [],
      why_details: [],
      message_ko: `${keyword} 정보가 궁금하신 장소를 알려주세요.\n예: '오동도 ${keyword}', '케이블카 ${keyword}'처럼 장소 이름과 함께 물어보시면 바로 답해드릴게요.`,
      status: 'PLACE_CONTEXT_REQUIRED',
      presentation_mode: 'CLARIFICATION',
      resolved_code: null,
      quote: null,
      route: null,
      shared_journey: null,
      next_options: [`오동도 ${keyword}`, `케이블카 ${keyword}`],
      timestamp: new Date().toISOString(),
    },
  };
}
// ─────────────────────────────────────────────────────────────────────────────

// ─── Place-Specific Query V0.1 — verified inline knowledge for 3 Golden Places ─
// Trust levels: VERIFIED=batch-verified, NON_OFFICIAL=blog source, UNKNOWN=no data.
// Fields: phone (inquiry), ride_duration_ko, price_ko, hours_ko, roundtrip_ko,
//         odongdo_connection_ko, weather_ko, wheelchair_ko, stairs_ko.
const _PLACE_KNOWLEDGE = {
  cablecar: {
    phone: '061-664-7301',
    ride_duration_ko: '편도 약 13분',
    ride_trust: 'NON_OFFICIAL',
    // §93 C4: 성인 요금 출처 충돌 — 단정하지 않고 두 값을 함께 안내한다.
    price_ko: '성인 요금은 출처마다 달라요(여수시 안내 15,000원, 여수시 연휴 안내 왕복 17,000원). 캐빈 종류별 요금은 방문 전 확인해 주세요.',
    price_trust: 'NON_OFFICIAL',
    // §64 Q63-2: 운영시간 공식 출처 미확인 → 확정 표기 금지 (null = 미확인 안내)
    hours_ko: null,
    hours_trust: 'UNVERIFIED',
    roundtrip_ko: '왕복권과 편도권 모두 있어요. 차를 가져오셨다면 한쪽 역에 주차하고 편도로 타신 후 반대편에서 이동하는 방법도 있어요. 왕복은 타신 곳으로 돌아오는 방식이에요.',
    odongdo_connection_ko: '자산역(여수 쪽)에서 오동도 입구까지 버스 연계 동선으로 이어갈 수 있어요.',
    weather_ko: '실외 고공 구간이 있어서, 강풍이나 기상 악화 시 운행이 중단될 수 있어요. 당일 날씨를 미리 확인해보세요.',
    parking_ko: '자산(해야)·돌산(놀아) 양쪽 정류장 모두 접근 가능해요. 자산 탑승장은 주차 후 엘리베이터로 이동해요. 돌산 탑승장은 주차 후 도보로 이동해요.',
    experience_ko: '여수 바다 위를 가로지르는 해상 케이블카예요. 바다와 섬, 항구를 높은 곳에서 바라보며 잠시 시야를 넓힐 수 있어요. 익숙한 풍경도 조금 다른 눈으로 바라보게 되는 시간이 될 수 있어요.',
    emotional_role: '상승 / 시야 확장',
  },
  odongdo: {
    phone: '061-659-1819',
    admission_ko: '무료',
    // §64 Q63-3: 섬 개방시간과 동백열차 시설시간을 분리. 09:00~17:00 는 섬 전체 운영시간으로 쓰지 않는다.
    hours_ko: '상시 개방 (연중무휴)',
    hours_trust: 'OFFICIAL',
    facility_hours_ko: '09:30~18:00 (동절기 11~2월은 17:00까지, 12~13시 미운행)',
    // §93 C1: 동백열차 종료 시각 출처 충돌 (기존 기록 18:00 · 2026 추석 안내 18:00 · 여수시 하절기 안내 17:30). 확정하지 않는다.
    facility_conflict_ko: '동백열차 운행 종료 시각은 출처마다 달라요(기존 기록 18:00, 11~2월 17:00 · 2026 추석 안내 18:00 · 여수시 하절기 안내 17:30). 기존 기록상 12~13시 미운행이에요. 방문일 시간표를 확인해 주세요.',
    // §97 K1 (Founder 확정): 음악분수 정규 3~10월, 바닥분수 7~8월, 우천·강풍 시 미운영. 종료 시각(19:00/20:00)은 확인 대기.
    fountain_regular_season_ko: '음악분수 정규 운영기간은 3~10월이에요.',
    floor_fountain_season_ko: '바닥분수는 7~8월에 운영해요.',
    fountain_weather_ko: '음악분수와 바닥분수는 우천·강풍 시 운영하지 않아요.',
    ferry_last_train_ko: '동백열차 막차는 계절별·방향별로 달라요. 3~10월 들어가는 17:50, 나오는 17:40이고, 11~2월은 들어가는 17:00, 나오는 16:45예요.',
    night_walk_ko: '연육교·방파제 야간 산책은 동백열차나 음악분수 운영과 별도 경험이에요. 기상·조명·현장 통제는 방문 전 확인해 주세요.',
    facility_trust: 'OFFICIAL',
    // §64 Q63-1: 일정 배정 시간대 (섬 개방시간 아님). 검증 corpus 에 있어야 응답 가드가 통과시킨다.
    schedule_slot_ko: '09:00~10:30',
    experience_ko: '오동도는 바다 풍경과 계절의 자연을 느끼며 산책할 수 있는 곳이에요. 방파제 길과 섬 안쪽의 산책 경험을 자신의 속도에 맞춰 즐겨보세요.',
    emotional_role: '재충전 / 자연 회복',
    fit_ko: '자연과 바다를 천천히 즐기고 싶은 분께 잘 어울려요. 부모님이나 아이와 함께라면 걷는 거리와 쉬는 시간을 고려해 동선을 정해보세요.',
    // §64 F2: 출처 확인된 사실만 사용 (여수시 방파제·오동도 안내). 계단은 2019 열린관광 기록으로 날짜 표기.
    walking_ok: '오동도 입구 주차장에서 방파제 길을 따라 약 15분 걸으면 도착해요. 방파제 길은 약 768m이며, 동백열차를 타거나 걸어서 들어갈 수 있어요. 섬 안에는 숲 산책로 2.5km가 있어요. 구간별로 걷는 부담은 확인되지 않았어요.',
    stairs_ko: '2019년 한국관광공사 열린관광 기록에는 가파른 계단 구간이 있어 유모차 접근이 어려운 구간이 있다고 나와요. 현재 여부는 확인되지 않았어요.',
    parking_ko: null,
    parking_trust: 'UNKNOWN',
  },
  hyangiram: {
    phone: null,
    admission_ko: '무료',
    // §93 C2: 개방 시작 시각 출처 충돌 (기존 04:00 · 관광공사·여수시 추석 05:00). 종료 19:00 은 양쪽 일치.
    hours_ko: '개방 시작 04:00 또는 05:00 (출처마다 다름), 종료 19:00',
    hours_trust: 'NON_OFFICIAL',
    stairs_ko: '경내 계단 구간이 있어요. 거동이 불편하신 분은 주의가 필요해요.',
    routes_ko: '두 경로로 오를 수 있어요. 한 쪽은 가파른 편이고 (약 10분), 다른 쪽은 상대적으로 완만해요 (약 15분). 완만한 길도 계단이 없지는 않아요. 올라온 길 또는 다른 경로로 내려갈 수 있어요.',
    experience_ko: '향일암은 바다와 바위 절벽의 풍경을 바라보며 잠시 마음을 가다듬을 수 있는 곳이에요. 경사와 계단이 있는 장소이니, 풍경을 즐기는 마음과 함께 자신의 이동 여건도 살펴보세요.',
    fit_ko: '조용한 풍경과 사찰의 분위기를 느끼고 싶은 분께 어울려요. 부모님이나 아이와 함께라면 계단과 경사 구간을 고려해 무리하지 않는 방문 계획을 세워보세요.',
    walking_ok: '향일암은 경사와 계단 구간이 있어 걷는 부담이 생길 수 있어요. 이동에 어려움이 있다면 방문 전 접근 경로를 확인하고, 무리하지 않는 계획을 세워보세요.',
    parking_ko: '혼잡할 때는 임포주차장을 이용한 후 도보로 이동하는 방법도 있어요. 실제 운영 상황과 이용 가능 여부는 방문 당일 현장에서 확인해보세요.',
    parking_trust: 'NON_OFFICIAL',
  },
  // ── BROAD places — Phoenix-verified evidence only ──────────────────────────
  lee_soon_shin_plaza: {
    phone: null,
    admission_ko: '무료예요.',
    hours_ko: '야외 광장으로 연중개방이에요.',
    experience_ko: '이순신 장군을 기리는 역사 광장이에요. 거북선 외관을 가까이 볼 수 있어요. 내부 관람 운영 상황은 현장 확인이 필요해요. 미남크루즈 코스와 2층버스 주간코스에도 포함돼요.',
    fit_ko: '역사에 관심 있는 분이나 아이와 함께 오기 좋아요. 크루즈나 2층버스 여행 동선에 자연스럽게 포함돼요.',
    unknown_boundary: '거북선 내부 탑승 여부 등 세부 사항은 현장에서 확인해보세요.',
    parking_ko: null,
    parking_trust: 'UNKNOWN',
  },
  // ── PARKING LIFECYCLE (dolsan_nightscape) ────────────────────────────────────
  // Archive — past operation (date unconfirmed):
  //   admission_ko (old): '무료예요. 주차도 무료예요 (승용차 150대, 대형차 15대).'
  //   Background: 과거 무료 운영 → 현재 유료 전환. 대형버스 공간 → 승용차 공간으로 전환.
  //   Source: Founder 2026-10-09 확인. DO NOT restore old values.
  //
  // Current (Founder-confirmed 2026-10-09):
  //   면수: Founder 확인 235대. 운영주체 자료 249대와 집계 범위 차이 미해결 Evidence.
  //   235대는 집계 범위가 명확해질 때까지 서비스 미노출.
  //   요금: 최초 1시간 무료, 이후 10분당 200원. 현장 안내판 우선.
  dolsan_nightscape: {
    phone: '061-659-4628',
    admission_ko: '무료예요.',
    parking_ko: '공영주차장이 있어요. 최초 1시간 무료, 이후 10분당 200원이에요. 방문 전 현장 안내판을 확인해보세요.',
    hours_ko: '연중개방 (24시간)이에요.',
    experience_ko: '돌산공원은 여수의 야경을 높은 곳에서 바라볼 수 있는 공간이에요. 밤이 되면 돌산대교와 바다, 도시의 불빛이 한눈에 들어와요. 하루를 돌아보며 마음속에 남은 생각을 조용히 정리할 수 있는 곳이에요.',
    emotional_role: '여운·다짐·마무리',
    fit_ko: '야경 감상에 좋아요. 반려동물 동반 가능해요. 2층버스 종점이라 대중교통으로도 오기 편해요.',
    unknown_boundary: '야경 최적 시간대는 계절에 따라 달라요. 현장에서 확인해보세요.',
  },
  marine_park: {
    phone: '061-690-2342',
    phone_hamel: '061-659-5706',
    admission_ko: '공원과 하멜전시관 모두 무료예요.',
    hours_ko: null,
    hamel_hours_ko: '하멜전시관은 09:00~18:00, 월요일 휴무예요.',
    experience_ko: '바다를 따라 산책할 수 있는 해안 공원이에요. 공원 안에 하멜전시관이 있어요.',
    emotional_role: '쉼 / 정리·고요함',
    fit_ko: '산책·휴식을 즐기기 좋아요. 하멜과 여수의 인연이 궁금한 분께 하멜전시관을 추천해요.',
    unknown_boundary: '공원 야간 개방 여부는 확인이 필요해요.',
  },
  dolsan_daegyo: {
    phone: null,
    admission_ko: null,
    hours_ko: null,
    experience_ko: '돌산대교는 여수 시내와 돌산도를 이어주는 다리예요. 밤이 되면 다리 위의 불빛과 바다가 어우러져 여수의 풍경을 조금 다르게 느낄 수 있어요. 한쪽에서 다른 쪽으로 이어지는 길을 바라보며, 마음도 천천히 다음 순간으로 넘어가는 시간을 가져보세요.',
    emotional_role: '흐름·전환',
    fit_ko: '야경 감상 동선에 포함돼요. 크루즈에서도 볼 수 있어요.',
    unknown_boundary: '도보로 건너는 게 가능한지는 현장에서 확인해보세요.',
  },
  // ── hamel_lighthouse — Phase 1 Minimal (2026-10-19) ─────────────────────────
  // Operational info (phone/hours/admission) UNVERIFIED — not included.
  // experience_ko: Founder-approved Q2 text (2026-10-19).
  hamel_lighthouse: {
    experience_ko: '하멜등대는 여수 바다를 바라보며 잠시 마음을 가다듬을 수 있는 장소예요. DreamTown에서는 소원을 품고 다시 희망을 바라보는 별빛 항로의 중요한 장소예요.',
    // §93 C3: SSOT-LOC-001 (정본) 6. 하멜등대 — 역할 "전환", 감정 "소원 / 별". 이전 값 "연결 / 공명"은 Visual Style SSOT 의 시각 가이드 문구였다.
    emotional_role: '전환 / 소원·별',
    unknown_boundary: '운영 및 접근 세부 정보는 현장에서 확인해주세요.',
  },
};

// §97 M4: 시각·야간 표현이 있는 방문 가능 질문은 방문 가능을 단정하지 않는다.
function _hasNightOrTimeExpr(message) { return /(새벽|아침|저녁|밤|야경|야간|오전|오후|\d{1,2}\s*시)/.test(message || ''); }
function _timedFeasibilitySafeText(placeCode, ko) {
  if (placeCode === 'hyangiram') return '향일암 개방 시작 시각은 출처마다 달라요(04:00 또는 05:00). 방문 가능 여부는 방문일 공식 확인 후 결정해 주세요.';
  if (placeCode === 'odongdo') return '오동도 섬은 상시 개방이에요. 다만 동백열차 막차와 음악분수 운영은 계절과 시간에 따라 달라서 방문 가능 여부를 확정하지 않을게요. 방문일 시간표를 확인해 주세요.';
  return ko + '의 해당 시각 운영 여부는 확인되지 않았어요. 방문 가능 여부는 방문일 공식 확인 후 결정해 주세요.';
}

// §97 K1/M6: 오동도 음악분수 질문 (관광지 시설 질문). 식사 단어가 있으면 식당 경로에 맡긴다.
const _FOUNTAIN_RE = /음악분수|바닥분수|분수쇼|분수대|분수/;
function _isOdongdoFountainQuestion(message) {
  const m = message || '';
  if (!_FOUNTAIN_RE.test(m)) return false;
  if (/먹|식당|맛집|밥|식사/.test(m)) return false;
  return /(볼 수|보러|볼까|갈 수|가도|있어\?|있나요|언제|몇 시|까지|운영|열어|해\?|해요\?|\?)/.test(m);
}
function _buildOdongdoFountainAnswer(message) {
  const k = _PLACE_KNOWLEDGE.odongdo || {};
  const m = message || '';
  const lines = [];
  const mo = m.match(/(\d{1,2})\s*월/);
  if (mo) {
    const month = Number(mo[1]);
    if (month >= 3 && month <= 10) lines.push(month + '월은 음악분수 정규 운영기간 안이에요. 다만 그날 공연 여부와 시각은 확정하지 않아요.');
    else lines.push(month + '월은 음악분수 정규 운영기간(3~10월) 밖이라 공연을 보장하지 않아요.');
  } else if (/여름|한여름/.test(m)) {
    lines.push('여름은 음악분수 정규 운영기간 안이에요. 다만 그날 공연 여부와 시각은 확정하지 않아요.');
  }
  if (/여름|7월|8월|바닥분수/.test(m)) lines.push(k.floor_fountain_season_ko);
  if (/비|우천|강풍|바람/.test(m)) lines.push(k.fountain_weather_ko + ' 비가 오는 날에는 공연이 없어요.');
  if (/(\d{1,2})\s*시|저녁|밤|야간|야경|몇 시|까지|언제까지|마감|종료/.test(m)) lines.push('공연 종료 시각은 공식 안내 간 차이가 있어 확정하지 않아요. 방문 전 여수시 공식 안내를 확인해 주세요.');
  if (lines.length === 0) lines.push(k.fountain_regular_season_ko, k.floor_fountain_season_ko, k.fountain_weather_ko);
  lines.push('정규 운영기간 밖의 공연은 보장하지 않아요. ' + k.night_walk_ko);
  return lines.filter(Boolean).join('\n');
}

// §93 C1: 동백열차 운행시간 문장. 출처 충돌(facility_conflict_ko)이 있으면 충돌 문장만 출력한다.
function _facilitySentence(knowledge) {
  if (knowledge.facility_conflict_ko) return knowledge.facility_conflict_ko;
  return `동백열차 운행시간은 ${knowledge.facility_hours_ko}이에요.`;
}

// §93 C5: SSOT-LOC-001 에 감정 역할이 정의된 장소만 고객 전환 문장에 역할을 출력한다.
// 정의되지 않은 코드 전용 역할(오동도·돌산공원·돌산대교)은 데이터에 남기되 고객 안내에 확정 역할로 출력하지 않는다.
const _SSOT_ROLE_PLACE = new Set(['cablecar', 'marine_park', 'hamel_lighthouse']);

// Place-like noun suffixes — for unknown place detection
const PLACE_SUFFIX_RE = /공원|시장|광장|대교|타워|암자|향일암|해변|마을|포차거리|케이블카|전망대|박물관|기념관|해수욕/;

// Strong lookup for full-message unknown-place check
const STRONG_LOOKUP_ANY = /에 대해|설명해줘|설명해주세요/;

/**
 * Detect PLACE_LOOKUP intent from raw message.
 * Returns { isPlaceLookup, placeName, resolvedCode }
 *
 * Rules:
 * 1. No DISCOVERY override signals → otherwise DISCOVERY wins.
 * 2. KNOWN alias: STRONG lookup within 20 chars OR MEDIUM lookup within 6 chars of alias end.
 * 3. UNKNOWN place (no alias): PLACE_SUFFIX + STRONG_LOOKUP_ANY anywhere in message.
 */
function _detectPlaceLookupIntent(message) {
  if (!message) return { isPlaceLookup: false };

  // DISCOVERY override always wins
  if (DISCOVERY_OVERRIDES.test(message) || _isRainDiscoveryQuestion(message)) return { isPlaceLookup: false }; // §97 M5

  // Try to match a known alias (longest-first for specificity)
  const aliases = Object.keys(PLACE_ALIAS_MAP).sort((a, b) => b.length - a.length);
  for (const alias of aliases) {
    const idx = message.indexOf(alias);
    if (idx === -1) continue;
    const afterAlias = message.slice(idx + alias.length);
    if (STRONG_LOOKUP.test(afterAlias.slice(0, STRONG_PROXIMITY))) {
      return { isPlaceLookup: true, placeName: alias, resolvedCode: PLACE_ALIAS_MAP[alias], isSuitabilityQuery: false };
    }
    if (MEDIUM_LOOKUP.test(afterAlias.slice(0, MEDIUM_PROXIMITY))) {
      const isSuitabilityQuery = SUITABILITY_LOOKUP.test(afterAlias.slice(0, MEDIUM_PROXIMITY));
      return { isPlaceLookup: true, placeName: alias, resolvedCode: PLACE_ALIAS_MAP[alias], isSuitabilityQuery };
    }
    // Exact alias match: entire message IS the place name with no trailing content
    // DISCOVERY_OVERRIDES already filtered above; verb-based paths already handled above.
    if (message.trim() === alias) {
      return { isPlaceLookup: true, placeName: alias, resolvedCode: PLACE_ALIAS_MAP[alias], isSuitabilityQuery: false };
    }
  }

  // No known alias — check if message mentions an unknown place-like noun with a strong lookup verb
  if (PLACE_SUFFIX_RE.test(message) && STRONG_LOOKUP_ANY.test(message)) {
    const verbMatch = message.match(/^(.+?)\s*(에 대해|설명해줘|설명해주세요)/);
    const placeName = verbMatch ? verbMatch[1].trim() : message.replace(/[?!。，,.]/g, '').trim();
    return { isPlaceLookup: true, placeName, resolvedCode: null };
  }

  return { isPlaceLookup: false };
}

// ── PHX-SOUL-QA-001 Phase 1 (REPAIR): 장소 인식과 질문 Intent 분리 ──────────────
// - _detectPlacesInMessage: 메시지에 등장한 장소 code 목록 (중복 제거, 긴 alias 우선 소비)
// - 장소 정보 질문(체류/운영시간)·추천 요청·카페 요청·이전 질문 참조를 각각 판정한다.
// - 기존 Discovery / Journey / PSQ 경로의 판정 함수는 변경하지 않는다.
// PHX-SOUL-QA-001 H2: 추출 없이 확정 응답을 만드는 공통 payload (기존 응답 스키마와 같은 키).
function _buildFastPathPayload(sessionId, status, intent, text) {
  return {
    session_id: sessionId,
    understood_context: {},
    places: [],
    why_details: [],
    message_ko: text,
    status,
    intent,
    presentation_mode: 'PLACE_KNOWLEDGE',
    next_options: [],
    timestamp: new Date().toISOString(),
    shared_journey: null,
    quote: null,
    route: null,
  };
}

const _PLACE_NAME_KO_OVERRIDE = { marine_park: '종포해양공원' };
function _placeNameKo(code) {
  if (_PLACE_NAME_KO_OVERRIDE[code]) return _PLACE_NAME_KO_OVERRIDE[code];
  let best = null;
  for (const [alias, c] of Object.entries(PLACE_ALIAS_MAP)) {
    if (c === code && (best === null || alias.length < best.length)) best = alias;
  }
  return best || code;
}

function _detectPlacesInMessage(message) {
  if (!message) return [];
  const found = [];
  let rest = String(message);
  const aliases = Object.keys(PLACE_ALIAS_MAP).sort((a, b) => b.length - a.length);
  for (const alias of aliases) {
    if (!rest.includes(alias)) continue;
    const code = PLACE_ALIAS_MAP[alias];
    if (!found.includes(code)) found.push(code);
    rest = rest.split(alias).join(' '.repeat(alias.length));
  }
  return found;
}

// 관람/체류 소요시간 질문. 운영시간(hours_ko)과 구분하기 위해 별도 판정한다.
// "얼마나 걸려"는 PSQ 이동시간 질문과 겹치므로 STAY 키워드에 넣지 않는다 (REPAIR-01 범위 제한).
const _STAY_QUESTION_RE = /(관람|체류|머무|둘러보는 데|둘러보려면|한 바퀴|얼마나 (봐|보|둘러|머물|있)|얼마 동안|몇 시간|몇 분|시간.{0,4}(잡|필요|얼마|정도))/;
const _HOURS_QUESTION_RE = /(운영시간|운영 시간|영업시간|개방 시간|언제까지|몇 시에|몇 시부터|들어갈 수|관람 가능|입장 (가능|시간|시작)|개장|언제부터)/;
// PHX-SOUL-QA-001 REPAIR-01: 질문 의미 기준 분류.
// OPEN(개장·입장·관람 가능 시간) > STAY(관람 소요·머무는 시간) > FACT. "관람 가능 시간"은 OPEN이다.
function _timeIntentKind(message) {
  const m = message || '';
  if (_HOURS_QUESTION_RE.test(m)) return 'OPEN';
  // "관람은 몇 시까지"처럼 체류 키워드와 함께 와도 종료 시각 질문은 운영시간이다.
  if (/몇 시까지|몇 시부터/.test(m)) return 'OPEN';
  if (_STAY_QUESTION_RE.test(m)) return 'STAY';
  return 'FACT';
}
const _RECOMMEND_RE = /(추천|어디 갈|어디가 좋|갈 만한|갈만한|가볼 만한|가볼만한|둘러볼 만한|좋은 곳|뭐 할까|뭐 하지)/;
function _isStayTimeQuestion(message) { return _STAY_QUESTION_RE.test(message || ''); }
function _isHoursQuestion(message) { return _HOURS_QUESTION_RE.test(message || ''); }
function _isRecommendationRequest(message) { return _RECOMMEND_RE.test(message || '') || _isRainDiscoveryQuestion(message); }
// §97 M5: 우천 신호 + 탐색 어휘 + 장소 없음 → 기존 추천 경로 (detectRainyIntent 재사용).
function _isRainDiscoveryQuestion(message) {
  const m = message || '';
  return detectRainyIntent(m) && /(어디|갈 만|좋아|가볼|가자|갈까)/.test(m) && _detectPlacesInMessage(m).length === 0;
}
function _isCafeQuestion(message) {
  const m = message || '';
  if (!/(카페|커피)/.test(m)) return false;
  if (/(일정|코스|반나절|하루|\d박)/.test(m)) return false;
  return /(추천|알려|어디|찾|있어|있나|있을까|좋은)/.test(m);
}
function _isPreviousTurnReference(message) {
  return /(아까|방금|이전|앞서|조금 전|직전).{0,8}(질문|말|얘기|대답|답변)/.test(message || '');
}

// 아이 동반 표현이 메시지에 없으면 family_with_kids로 추론하지 않는다 (Founder Q2).
const _CHILD_PHRASES = ['아이', '자녀', '애기', '아기', '어린이', '유아', '초등', '아들', '딸', '애들', '손주'];
function _correctFamilyWithoutKids(message, soulContext) {
  if (!soulContext || soulContext.people_type !== 'family_with_kids') return soulContext;
  const msg = message || '';
  if (_CHILD_PHRASES.some(p => msg.includes(p))) return soulContext;
  return {
    ...soulContext,
    people_type: 'group',
    has_kids: false,
    companion_constraints: { ...(soulContext.companion_constraints || {}), has_kids: false },
    _provenance: { ...(soulContext._provenance || {}), people_type: 'AI_INFERENCE' },
  };
}

// §64 stay_policy: 공식·검증 근거가 없는 체류시간은 안내하지 않는다.
// - odongdo: DB 평균(120)은 근거 미확인 → 일정 배정 90분만 "일정 배정" 으로 표기 (Q63-1)
// - cablecar: DB 평균(45)은 근거 미확인 → 평균 미확인 (Q63-2)
// 그 외 장소는 기존 DB avg_stay_minutes 를 그대로 사용한다.
const _STAY_POLICY = {
  odongdo: {
    kind: 'SCHEDULE',
    label: '일정 배정 약 90분 (평균 체류 미확인)',
    sentence: (n) => `${n}${_koreanParticle(n, '은', '는')} 일정에서 약 90분 (${_PLACE_KNOWLEDGE.odongdo.schedule_slot_ko})으로 배정되어 있어요. 평균 체류시간은 확인되지 않았어요.`,
  },
  cablecar: {
    kind: 'UNCONFIRMED',
    label: '평균 이용시간 미확인',
    sentence: (n) => `${n}의 평균 이용시간은 확인되지 않았어요.`,
  },
};
function _stayPolicyFor(code, place) {
  if (code && Object.prototype.hasOwnProperty.call(_STAY_POLICY, code)) return _STAY_POLICY[code];
  const m = place && place.avg_stay_minutes;
  return m ? { kind: 'DB_AVG', minutes: m } : { kind: 'NONE' };
}

// 장소 정보 응답. 체류시간은 stay_policy 를 따르고, 운영시간(hours_ko)은 관람 소요시간으로 쓰지 않는다.
function _buildPlaceInfoPayload(code, place, sessionId, kind, message) {
  const name = _placeNameKo(code);
  const knowledge = _PLACE_KNOWLEDGE[code] || {};
  const lines = [];
  if (kind === 'STAY') {
    const _sp = _stayPolicyFor(code, place);
    if (_sp.kind === 'SCHEDULE' || _sp.kind === 'UNCONFIRMED') {
      lines.push(_sp.sentence(name));
    } else if (_sp.kind === 'DB_AVG') {
      lines.push(`${name}${_koreanParticle(name, '은', '는')} 평균적으로 약 ${_sp.minutes}분 정도 머무는 곳으로 안내하고 있어요.`);
    } else {
      lines.push(`${name}의 관람 소요시간 정보는 아직 확인되지 않았어요.`);
    }
    if (knowledge.hours_ko) lines.push(`운영시간은 ${knowledge.hours_ko}예요.`);
    if (knowledge.facility_hours_ko) lines.push(_facilitySentence(knowledge));
  } else {
    if (knowledge.hours_ko) lines.push(`${name}의 운영시간은 ${knowledge.hours_ko}예요.`);
    else lines.push(`${name}의 운영시간은 아직 확인되지 않았어요.`);
    if (knowledge.facility_hours_ko) lines.push(_facilitySentence(knowledge));
    if (/(들어갈|몇 시부터|시작)/.test(message || '')) {
      lines.push('정확한 입장 시작 시간은 확인되지 않았어요. 위 운영시간을 참고해 주세요.');
    }
  }
  if (knowledge.hours_trust === 'NON_OFFICIAL') lines.push('운영 상황은 방문 전에 한 번 더 확인해 주세요.');
  return {
    session_id: sessionId,
    understood_context: {},
    places: [],
    why_details: [],
    message_ko: lines.join('\n'),
    status: 'PLACE_LOOKUP',
    intent: kind === 'STAY' ? 'PLACE_STAY_INFO' : 'PLACE_HOURS_INFO',
    presentation_mode: 'PLACE_KNOWLEDGE',
    resolved_code: code,
    next_options: [],
    timestamp: new Date().toISOString(),
    shared_journey: null,
    quote: null,
    route: null,
  };
}

// 복수 장소 요청: 두 장소를 모두 유지하고, 일정 구성은 아직 불가하다고 명시한다.
function _buildMultiPlaceInfoPayload(codes, places, sessionId) {
  const lines = codes.map((code, i) => {
    const place = places[i];
    const knowledge = _PLACE_KNOWLEDGE[code] || {};
    const _sp = _stayPolicyFor(code, place);
    const stayText = _sp.kind === 'DB_AVG' ? `평균 약 ${_sp.minutes}분 머무는 곳`
      : (_sp.label || '관람 소요시간 미확인');
    const hoursText = knowledge.hours_ko ? `, 운영시간 ${knowledge.hours_ko}` : '';
    return `• ${_placeNameKo(code)}: ${stayText}${hoursText}`;
  });
  return {
    session_id: sessionId,
    understood_context: {},
    places: [],
    why_details: [],
    message_ko: [
      '말씀하신 장소들의 정보를 먼저 안내해 드릴게요.',
      ...lines,
      '두 장소를 묶은 반나절 일정은 아직 구성해 드릴 수 없어요.',
    ].join('\n'),
    status: 'MULTI_PLACE_INFO',
    intent: 'MULTI_PLACE_INFO',
    presentation_mode: 'PLACE_KNOWLEDGE',
    resolved_codes: codes,
    next_options: [],
    timestamp: new Date().toISOString(),
    shared_journey: null,
    quote: null,
    route: null,
  };
}

// ─── PHX-SOUL-QA-001 §70: 검증된 바다 전망 카페 (H07·H15) ───────────────────
// Founder §70: 검증된 바다 전망 카페 정보만 추천. 충돌하는 주소·전화·영업시간은 싣지 않는다.
// 제휴 혜택 (아메리카노 무료 등) 은 이 경로에서 다루지 않는다 (고객 노출은 별도 승인, §68).
// 포트앤포트 (엘리스테이 여수 4층): 공식 사이트 "오션뷰" 소개 · 영업 11:00~21:00 (공식 페이지, 기준일 미표기).
// 제외: 번지 (28-52 / 28-58), 전화 (CSV 0507-1371-2956 vs 공식 0507-1429-5241) — 자료 간 충돌.
// 그 밖의 카페 (프롬나드, 더 포레스트랜드, 라또아, 카프아일랜드, 메리엘, 하루 한방카페, 모이핀) 는 바다 전망 미검증 → 추천 안 함.
const _SEA_VIEW_CAFE_KNOWLEDGE = [
  {
    name_ko: '포트앤포트',
    location_ko: '엘리스테이 여수 4층 (돌산 백초길)',
    sea_view_ko: '공식 사이트에서 모든 자리가 창가인 오션뷰 레스토랑 & 카페로 소개하고 있어요.',
    hours_ko: '매일 11:00~21:00 (브레이크타임 15:00~17:00)',
    sea_view_status: 'VERIFIED',
    hours_status: 'VERIFIED',
  },
];
function _isSeaViewCafeQuestion(message) {
  return /바다/.test(message || '') && _isCafeQuestion(message);
}
function _buildSeaViewCafePayload(sessionId, message) {
  const cafes = _SEA_VIEW_CAFE_KNOWLEDGE.filter(c => c.sea_view_status === 'VERIFIED');
  if (cafes.length === 0) return _buildCafeNotSupportedPayload(sessionId);
  const c = cafes[0];
  const lines = [`공식 자료에서 오션뷰 카페로 소개하는 곳은 ${c.name_ko}예요. ${c.location_ko}에 있어요.`, c.sea_view_ko];
  if (c.hours_status === 'VERIFIED') lines.push(`영업시간은 ${c.hours_ko}이에요.`);
  if (_detectPlacesInMessage(message).includes('odongdo')) {
    lines.push('오동도와의 거리는 확인되지 않아서 오동도 근처라고 말할 수 없어요.');
  }
  lines.push('다른 카페의 바다 전망은 아직 확인되지 않아 추천하지 않았어요.');
  return {
    session_id: sessionId,
    understood_context: {},
    places: [],
    why_details: [],
    message_ko: lines.join('\n'),
    status: 'PLACE_LOOKUP',
    intent: 'CAFE_RECOMMENDATION',
    presentation_mode: 'PLACE_KNOWLEDGE',
    resolved_code: null,
    next_options: [],
    timestamp: new Date().toISOString(),
    shared_journey: null,
    quote: null,
    route: null,
  };
}
// ─────────────────────────────────────────────────────────────────────────

function _buildCafeNotSupportedPayload(sessionId) {
  return {
    session_id: sessionId,
    understood_context: {},
    places: [],
    why_details: [],
    message_ko: '카페 추천 기능은 아직 준비 중이에요. 관광지 정보는 장소 이름을 말씀해 주시면 안내해 드릴게요.',
    status: 'NOT_SUPPORTED_YET',
    intent: 'CAFE_RECOMMENDATION',
    presentation_mode: 'PLACE_KNOWLEDGE',
    next_options: [],
    timestamp: new Date().toISOString(),
    shared_journey: null,
    quote: null,
    route: null,
  };
}

function _buildContextUnavailablePayload(sessionId) {
  return {
    session_id: sessionId,
    understood_context: {},
    places: [],
    why_details: [],
    message_ko: '직전 질문 내용은 아직 기억하지 못해요. 질문을 다시 보내 주시면 바로 답변해 드릴게요.',
    status: 'CONTEXT_NOT_AVAILABLE',
    intent: 'PREVIOUS_TURN_REFERENCE',
    presentation_mode: 'CLARIFICATION',
    next_options: [],
    timestamp: new Date().toISOString(),
    shared_journey: null,
    quote: null,
    route: null,
  };
}

// ── PLACE_IDENTITY_KO: verified identity descriptions per code ─────────────────
// Derived from: place name, zone location (seed), emotion_tags (seed), verified public knowledge.
// DATA GAP: description_short is NULL for all 12 places (seed 001 + migrations 1–216).
// Update this map when description_short is populated via future data migration.
const PLACE_IDENTITY_KO = {
  hyangiram:           '돌산도에 자리한 암자예요. 바위 절벽 위에서 바다가 내려다보이는 일출 명소로 알려져 있고, 기도와 명상을 위해 찾는 분들도 많아요.',
  lee_soon_shin_plaza: '이순신 장군을 기리는 여수의 대표 광장이에요. 역사적인 분위기와 함께 여수항 풍경을 만날 수 있어요.',
  romantic_pojangmacha:'해질 무렵부터 열리는 여수의 포장마차 거리예요. 여수식 음식을 즐기며 현지 거리 분위기를 경험할 수 있어요.',
  odongdo:             '여수 앞바다에 자리한 섬이에요. 방파제 길을 걸으며 계절마다 다른 꽃과 바다 풍경을 즐길 수 있어요.',
  cablecar:            '여수 바다 위를 가로지르는 해상 케이블카예요. 케이블카 안에서 바다와 섬·항구를 내려다볼 수 있어요.',
  dolsan_daegyo:       '여수와 돌산도를 연결하는 대교예요. 야경과 일몰이 아름다워 저녁 시간대에 즐겨 찾는 곳이에요.',
  dolsan_nightscape:   '돌산도에서 여수 도심과 바다를 바라보는 야경 포인트예요. 야경 감상과 사진 촬영을 즐기는 분들이 많이 찾아요.',
  jaisan_park:         '언덕 위에 자리한 공원으로 여수 항구와 시내를 조용히 내려다볼 수 있어요.',
  sky_tower:           '여수엑스포장 근처의 전망 타워예요. 사방으로 여수 바다와 섬들을 감상할 수 있어요.',
  marine_park:         '바다 옆에 자리한 공원이에요. 탁 트인 바다 풍경과 함께 가볍게 산책하기 좋아요.',
  jungang_market:      '여수의 전통시장이에요. 현지 먹거리와 서민적인 일상 분위기를 경험할 수 있어요.',
  yeosu_expo_park:     '여수세계박람회가 열렸던 공원이에요. 넓은 야외 공간에서 산책과 다양한 이벤트를 즐길 수 있어요.',
};

// ── CURRENT_PLACE_KO: Korean name for known Living Detail places ──────────────
// Used by V0.1 place-aware SOUL message framing (DISCOVERY context).
const CURRENT_PLACE_KO = { cablecar: '케이블카', odongdo: '오동도', hyangiram: '향일암' };

// ── Prepared Knowledge (PU) — static constants for Judgment V0.1 ──────────────
// Source: docs/research/SOUL_YEOSU_3_PLACE_PREPARATION_UNITS_V0_1.md
// These encode ONLY facts from PREPARED/VERIFIED corpus. Do not expand without authorization.

// PU-HY-003: Elder ASK trigger — MANDATORY ASK when family_elderly + high difficulty
// Provenance: PU-HY-003 (PREPARED) ← ER HY-001, HY-002, HY-003, HY-005
const PU_HY_003_ASK_EXAMPLES = [
  '평소 계단 오르내리기 불편하신 부분 있으세요?',
  '어느 정도 등산이나 걷기 무리 없으신 편인가요?',
];

// PU-HY-005: Visit Duration range
// Provenance: PU-HY-005 (PREPARED) ← ER HY-006 (VERIFIED_FOR_PREPARATION)
const PU_HY_005_STAY_RANGE = { min: 45, max: 90 }; // minutes; max maps to avg_stay_minutes=90

// PU-HY-001: Route options — conditional (surfaced only when ASK triggered)
// Provenance: PU-HY-001 (PREPARED) ← ER HY-001, HY-005
const PU_HY_001_ROUTE_OPTIONS = {
  stairsMinutes: 10,   // 계단길 — 급경사, 약 10분
  flatMinutes: 15,     // 평지길 — 완만, 약 15분
  descentOption: true, // 하산: 별도 완만한 우회 경로 존재
};

// ── Lightweight traveler extraction for PLACE_LOOKUP path (no GPT) ────────────
// Mirrors contextExtractionService.js:187 ELDERLY/KIDS arrays.
const _ELDERLY_PHRASES = ['부모님과', '부모님이랑', '어머니와', '엄마랑', '아버지와', '아빠랑'];
const _KIDS_PHRASES    = ['아이와', '아이랑', '아이들과', '어린이와', '자녀와', '애들과'];

function _extractPeopleLightweight(message) {
  if (_ELDERLY_PHRASES.some(p => message.includes(p))) {
    return { people_type: 'family_elderly', companion_has_elderly: true };
  }
  if (_KIDS_PHRASES.some(p => message.includes(p))) {
    return { people_type: 'family_with_kids', companion_has_elderly: false };
  }
  return { people_type: null, companion_has_elderly: false };
}

// ── Judgment V0.1 ─────────────────────────────────────────────────────────────
// Decides WHAT matters for a suitability query. Composer decides HOW to say it.
// Scope: PU-HY-003 + PU-HY-005 + PU-HY-001 (conditional). V0.1 only.
function _judgePlaceLookup(place, people_type, companion_has_elderly) {
  const hasElderlyContext = people_type === 'family_elderly' || companion_has_elderly === true;
  const isHighDifficulty  = place.physical_difficulty === 'high';

  // PU-HY-003: MANDATORY ASK when elderly context + high physical difficulty
  const askRequired = hasElderlyContext && isHighDifficulty;

  // PU-HY-005: stay-time range — hyangiram only (only place with VERIFIED range evidence)
  const stayRange = place.code === 'hyangiram' ? PU_HY_005_STAY_RANGE : null;

  // PU-HY-001: route options — conditional (only when ASK triggered, only hyangiram)
  const routeOptions = (askRequired && place.code === 'hyangiram') ? PU_HY_001_ROUTE_OPTIONS : null;

  return {
    askRequired,
    stayRange,
    routeOptions,
    askCategory:  askRequired ? 'mobility_stairs' : null,
    askExamples:  askRequired ? PU_HY_003_ASK_EXAMPLES : [],
    knowledgeRefs: [
      ...(stayRange    ? ['PU-HY-005'] : []),
      ...(askRequired  ? ['PU-HY-003'] : []),
      ...(routeOptions ? ['PU-HY-001'] : []),
    ],
  };
}

// Suitable_for → brief Korean audience label (pilgrimage/foodies surface first — most specific)
const SUITABLE_PRIORITY = ['pilgrimage', 'foodies', 'couples', 'friends', 'solo', 'young_adults', 'family', 'kids_ok', 'elderly', 'groups'];
const SUITABLE_KO = {
  pilgrimage: '순례·기도 목적으로도', foodies: '미식가들에게도', couples: '커플',
  friends: '친구끼리', solo: '혼자', young_adults: '2030', family: '가족',
  kids_ok: '아이 동반', elderly: '어르신 동반', groups: '단체',
};

function _buildSuitableForLine(suitableFor) {
  if (!suitableFor || suitableFor.length === 0) return null;
  const special = SUITABLE_PRIORITY.slice(0, 2).filter(k => suitableFor.includes(k)); // pilgrimage / foodies
  if (special.length > 0) return `${SUITABLE_KO[special[0]]} 많이 찾는 곳이에요.`;
  const general = SUITABLE_PRIORITY.slice(5).filter(k => suitableFor.includes(k)).slice(0, 2);
  if (general.length === 0) return null;
  return `${general.map(k => SUITABLE_KO[k]).join(', ')} 여행에 잘 어울려요.`;
}

function _buildTimingHint(weather) {
  if (!weather || weather.length === 0) return null;
  if (weather.includes('sunrise'))                         return '특히 일출 무렵이 가장 아름다워요.';
  if (weather.includes('sunset'))                          return '석양이 질 무렵이 특히 아름다워요.';
  if (weather.includes('night') && weather.includes('evening')) return '저녁부터 밤까지 분위기가 좋아요.';
  if (weather.includes('night'))                           return '밤에도 분위기가 좋아요.';
  if (weather.includes('evening'))                         return '저녁 시간대가 특히 좋아요.';
  if (weather.includes('spring'))                          return '봄에 특히 아름다운 곳이에요.';
  return null;
}

/**
 * Build SOUL explanation for a known verified place.
 * Uses emotion_tags / suitable_for / weather_suitable from DB + PLACE_IDENTITY_KO map.
 * description_short is a DATA GAP for all 12 places — enrichment via identity map instead.
 * Never fabricates: all copy is derived from verified DB fields or the place name itself.
 */
// judgedContext: optional output from _judgePlaceLookup (null → existing behavior, no Judgment)
function _buildPlaceLookupMessage(place, judgedContext = null) {
  const parts = [];
  const name = place.name_ko;

  parts.push(`${name}에 대해 알려드릴게요.`);

  // Identity + experience line
  // Prefer experience_ko from _PLACE_KNOWLEDGE when present (richer content for BROAD places).
  // Falls back to PLACE_IDENTITY_KO (all 12 places), then structural fallback.
  if (place.description_short) {
    parts.push(place.description_short);
  } else {
    const placeKnowledge = _PLACE_KNOWLEDGE[place.code] || {};
    if (placeKnowledge.experience_ko) {
      parts.push(placeKnowledge.experience_ko);
    } else {
      const identity = PLACE_IDENTITY_KO[place.code] || null;
      if (identity) {
        parts.push(identity);
      } else {
        // Structural fallback — rare (only for unknown codes)
        const io = place.indoor_outdoor;
        if (io === 'outdoor')                              parts.push('야외 공간이에요.');
        else if (io === 'indoor')                         parts.push('실내 시설이에요.');
        else if (io === 'indoor_outdoor' || io === 'mixed') parts.push('실내·외 혼합 공간이에요.');
      }
    }
  }

  // Suitable-for qualifier (surface only when adds real value: pilgrimage / foodies)
  const suitableLine = _buildSuitableForLine(place.suitable_for);
  if (suitableLine) parts.push(suitableLine);

  // Timing hint from weather_suitable
  const timingHint = _buildTimingHint(place.weather_suitable);
  if (timingHint) parts.push(timingHint);

  // Stay duration
  // Judgment V0.1: range from PU-HY-005 when available (suitability queries only)
  if (judgedContext && judgedContext.stayRange) {
    const { min, max } = judgedContext.stayRange;
    const fmtMin = min < 60 ? `${min}분` : `${Math.floor(min/60)}시간`;
    const fmtMax = max < 60 ? `${max}분` : (max % 60 === 0 ? `${max/60}시간` : `${Math.floor(max/60)}시간 ${max%60}분`);
    parts.push(`빠르면 ${fmtMin}, 여유 있게 ${fmtMax} 정도 머물 수 있어요.`);
  } else if (_stayPolicyFor(place.code, place).kind === 'DB_AVG') {
    const t = place.avg_stay_minutes;
    // Exact hours+minutes display avoids Math.round() overstating non-round values (e.g. 90 min → 1h30m not 2h)
    const tHours = Math.floor(t / 60);
    const tMins = t % 60;
    const tLabel = tHours === 0 ? `약 ${t}분` : tMins === 0 ? `약 ${tHours}시간` : `약 ${tHours}시간 ${tMins}분`;
    parts.push(`보통 ${tLabel} 정도 머물러요.`);
  }

  // Admission fee
  const fee = place.admission_fee_json;
  if (fee && typeof fee.adult === 'number') {
    if (fee.adult === 0) {
      parts.push('무료로 둘러볼 수 있어요.');
    } else {
      const feeStr = fee.adult.toLocaleString();
      const extraFees = [];
      if (typeof fee.youth === 'number')  extraFees.push(`청소년 ${fee.youth.toLocaleString()}원`);
      if (typeof fee.senior === 'number') extraFees.push(`경로 ${fee.senior.toLocaleString()}원`);
      if (typeof fee.child === 'number')  extraFees.push(`어린이 ${fee.child.toLocaleString()}원`);
      const extraStr = extraFees.length ? ` / ${extraFees.join(' / ')}` : '';
      parts.push(`성인 입장료 ${feeStr}원이에요${extraStr}.`);
    }
  } else if (fee === null && place.code === 'cablecar') {
    parts.push('이용 요금이 있어요. 상세 금액은 예약 시 안내드려요.');
  }

  // Opening hours (verified hours suppress generic live_status warning below)
  const hours = place.opening_hours_json;
  let hasVerifiedHours = false;
  if (hours) {
    // hours.summary: single-string fallback for places without day-of-week breakdown (e.g. hyangiram)
    const hourStr = hours.mon || hours.tue || hours.wed || hours.thu || hours.fri || hours.sat || hours.sun || hours.summary;
    if (hourStr) {
      parts.push(`운영시간 ${hourStr}.`);
      hasVerifiedHours = true;
    }
  }

  // Physical difficulty
  if (place.physical_difficulty === 'high') {
    parts.push('경사와 계단이 많아 올라가는 데 체력이 필요해요.');
  }

  // Judgment V0.1: route context (PU-HY-001) + ASK (PU-HY-003) — family_elderly + high difficulty
  if (judgedContext && judgedContext.askRequired) {
    if (judgedContext.routeOptions) {
      parts.push(`계단길(약 ${judgedContext.routeOptions.stairsMinutes}분)과 완만한 평지 길(약 ${judgedContext.routeOptions.flatMinutes}분) 두 코스가 있어요.`);
    }
    // Use first example question from PU-HY-003 (most concise mobility question)
    if (judgedContext.askExamples && judgedContext.askExamples.length > 0) {
      parts.push(judgedContext.askExamples[0]);
    }
  }

  // Live status caution — suppress when: live_status_required=false OR hours are verified
  if (place.live_status_required && !hasVerifiedHours) {
    parts.push('방문 전 운영 여부를 꼭 확인해보세요.');
  }

  return parts.join('\n');
}

/**
 * Client payload for a successfully resolved PLACE_LOOKUP.
 * presentation_mode='PLACE_KNOWLEDGE' — frontend suppresses generic recommendation cards.
 */
function _buildPlaceLookupClientPayload(place, sessionId, judgedContext = null) {
  return {
    session_id: sessionId,
    understood_context: {},
    places: [place],
    why_details: [],
    message_ko: _buildPlaceLookupMessage(place, judgedContext),
    place_identity_ko: place.description_short || PLACE_IDENTITY_KO[place.code] || null,
    status: 'PLACE_LOOKUP',
    intent: 'PLACE_LOOKUP',
    presentation_mode: 'PLACE_KNOWLEDGE',
    resolved_code: place.code,
    next_options: [],
    timestamp: new Date().toISOString(),
    shared_journey: null,
    quote: null,
    route: null,
  };
}

/**
 * Client payload for an UNKNOWN named-place query.
 * presentation_mode='PLACE_KNOWLEDGE' — suppresses unrelated recommendation substitution.
 */
function _buildUnknownPlacePayload(placeName, sessionId) {
  const safeName = (placeName || '').replace(/[<>]/g, '').trim();
  return {
    session_id: sessionId,
    understood_context: {},
    places: [],
    why_details: [],
    message_ko: [
      `${safeName}에 대해 물어보셨군요.`,
      `현재 제가 가진 검증된 장소 정보에서는 찾을 수 없어요.`,
      `가고 싶은 분위기나 조건을 알려주시면, 맞는 곳을 찾아드릴게요.`,
    ].join('\n'),
    status: 'PLACE_UNKNOWN',
    intent: 'PLACE_LOOKUP',
    presentation_mode: 'PLACE_KNOWLEDGE',
    resolved_code: null,
    next_options: ['가고 싶은 분위기를 알려주세요'],
    timestamp: new Date().toISOString(),
    shared_journey: null,
    quote: null,
    route: null,
  };
}

// Founder decision 2026-10-15 Policy B: 중앙시장 관광 안내·추천 전면 제외
// Returns when user asks about jungang_market directly (PLACE_LOOKUP or PSQ).
function _buildJungangPolicyNotice(sessionId) {
  return {
    session_id: sessionId,
    understood_context: {},
    places: [],
    why_details: [],
    message_ko: '여수 중앙시장은 현재 DreamTown 추천 여행지에 포함되어 있지 않아요. 다른 여수 여행지를 안내해 드릴게요.',
    status: 'PLACE_EXCLUDED',
    intent: 'PLACE_LOOKUP',
    presentation_mode: 'PLACE_KNOWLEDGE',
    resolved_code: null,
    next_options: ['다른 여수 여행지 추천해줘'],
    timestamp: new Date().toISOString(),
    shared_journey: null,
    quote: null,
    route: null,
  };
}

// ─── Private: Understand ─────────────────────────────────────────────────────

// Deterministic post-extraction correction for couple/partner language.
// contextExtractionService._applyExplicitCompanionGuard checks message.includes('친구랑'),
// which is a substring of '여자친구랑' and '남자친구랑' — causing those to be
// misclassified as people_type='group'. This guard corrects after extraction,
// without modifying the locked contextExtractionService.
const PARTNER_PHRASES = ['여자친구', '남자친구', '와이프', '남편', '아내', '배우자', '연인'];

function _correctCoupleClassification(message, soulContext) {
  if (soulContext.people_type !== 'group') return soulContext;
  const isPartner = PARTNER_PHRASES.some(p => message.includes(p));
  if (!isPartner) return soulContext;
  return {
    ...soulContext,
    people_type: 'couple',
    _provenance: {
      ...(soulContext._provenance || {}),
      people_type: 'USER_EXPLICIT'
    }
  };
}

async function _understand(message, options = {}) {
  const soulContext = await contextExtractionService.parseUserMessage(message);
  if (soulContext.error) {
    // PSQ messages are often short (e.g. "얼마야?" = 4 chars) and don't need full NL extraction.
    // When a place_code is set and the message matches PSQ patterns, return a minimal stub
    // so the PSQ gate downstream can handle it instead of returning HTTP 400.
    if (options.placeCode && _isPlaceSpecificQuery(message)) {
      return { ok: true, soulContext: { people_type: 'unknown', _provenance: {}, companion_constraints: {} } };
    }
    return { ok: false, error: soulContext.error };
  }
  return { ok: true, soulContext: _correctFamilyWithoutKids(message, _correctCoupleClassification(message, soulContext)) };
}

// ─── Traveler Profile Continuity V0.1 ────────────────────────────────────────
// Only USER_EXPLICIT values may establish or update persisted traveler facts.
// UNKNOWN / AI_INFERENCE values must not overwrite previously stored explicit values.

// Returns current-turn USER_EXPLICIT fields only; null for non-explicit fields.
function _extractExplicitTravelerFacts(soulContext) {
  const prov = soulContext._provenance || {};
  const cc = soulContext.companion_constraints || {};
  return {
    people_type:           prov.people_type === 'USER_EXPLICIT' ? soulContext.people_type : null,
    companion_has_elderly: prov.has_elderly  === 'USER_EXPLICIT' ? !!cc.has_elderly        : null,
    companion_has_kids:    prov.has_kids     === 'USER_EXPLICIT' ? !!cc.has_kids            : null,
    has_car:               prov.has_car      === 'USER_EXPLICIT' ? soulContext.has_car      : null,
  };
}

// Merges current explicit facts with stored profile.
// Current explicit always wins; stored fills gaps where current is null.
function _mergeProfileFacts(currentFacts, stored) {
  const s = stored || {};
  return {
    people_type:           currentFacts.people_type           != null ? currentFacts.people_type           : (s.people_type           ?? null),
    companion_has_elderly: currentFacts.companion_has_elderly != null ? currentFacts.companion_has_elderly : (s.companion_has_elderly ?? null),
    companion_has_kids:    currentFacts.companion_has_kids    != null ? currentFacts.companion_has_kids    : (s.companion_has_kids    ?? null),
    has_car:               currentFacts.has_car               != null ? currentFacts.has_car               : (s.has_car               ?? null),
  };
}

// Re-injects persisted explicit traveler profile into soulContext.
// Precedence: CURRENT USER_EXPLICIT > PERSISTED USER_EXPLICIT > CURRENT DEFAULT/UNKNOWN.
function _applyPersistedTravelerProfile(soulContext, storedProfile) {
  if (!storedProfile) return soulContext;
  const prov = soulContext._provenance || {};
  const merged = { ...soulContext };
  const mergedProv = { ...prov };
  const mergedConstraints = { ...(soulContext.companion_constraints || {}) };
  let constraintsChanged = false;

  if (prov.people_type !== 'USER_EXPLICIT' && storedProfile.people_type != null) {
    merged.people_type = storedProfile.people_type;
    mergedProv.people_type = 'USER_EXPLICIT';
  }
  if (prov.has_elderly !== 'USER_EXPLICIT' && storedProfile.companion_has_elderly != null) {
    mergedConstraints.has_elderly = storedProfile.companion_has_elderly;
    mergedProv.has_elderly = 'USER_EXPLICIT';
    constraintsChanged = true;
  }
  if (prov.has_kids !== 'USER_EXPLICIT' && storedProfile.companion_has_kids != null) {
    mergedConstraints.has_kids = storedProfile.companion_has_kids;
    mergedProv.has_kids = 'USER_EXPLICIT';
    constraintsChanged = true;
  }
  if (prov.has_car !== 'USER_EXPLICIT' && storedProfile.has_car != null) {
    merged.has_car = storedProfile.has_car;
    mergedProv.has_car = 'USER_EXPLICIT';
  }

  merged._provenance = mergedProv;
  if (constraintsChanged) merged.companion_constraints = mergedConstraints;
  return merged;
}

// ─── UI-001: Explicit context chip supplement ─────────────────────────────────
// Supplements GPT-extracted soulContext with chip values ONLY for UNKNOWN fields.
// USER_EXPLICIT text provenance always wins over chip. Chip wins over session persisted.
// Mirrors _applyPersistedTravelerProfile pattern.
function _applyExplicitContextChip(soulContext, explicit_context) {
  if (!explicit_context || Object.keys(explicit_context).length === 0) return soulContext;
  const prov = soulContext._provenance || {};
  const merged = { ...soulContext };
  const mergedProv = { ...prov };
  const mergedConstraints = { ...(soulContext.companion_constraints || {}) };
  let constraintsChanged = false;

  if (prov.people_type !== 'USER_EXPLICIT' && explicit_context.people_type) {
    merged.people_type = explicit_context.people_type;
    mergedProv.people_type = 'USER_EXPLICIT';
    if (explicit_context.people_type === 'family_elderly') {
      mergedConstraints.has_elderly = true;
      mergedProv.has_elderly = 'USER_EXPLICIT';
      constraintsChanged = true;
    } else if (explicit_context.people_type === 'family_with_kids') {
      mergedConstraints.has_kids = true;
      mergedProv.has_kids = 'USER_EXPLICIT';
      constraintsChanged = true;
    }
  }

  // Fix 1: explicit_context.companion → people_type (UI-state companion overrides GPT text inference)
  // companion=parents → family_elderly, companion=family → family_with_kids
  // companion field from UI chip represents what the traveler has already set — usually authoritative.
  // Exception: when the current turn's GPT extraction has USER_EXPLICIT provenance (user said "나 혼자"
  // or "엄마는 안 가고"), that explicit text overrides the stale chip state.
  const COMPANION_PEOPLE_MAP = { parents: 'family_elderly', family: 'family_with_kids' };
  if (explicit_context.companion && COMPANION_PEOPLE_MAP[explicit_context.companion] &&
      prov.people_type !== 'USER_EXPLICIT') {
    const mappedType = COMPANION_PEOPLE_MAP[explicit_context.companion];
    merged.people_type = mappedType;
    mergedProv.people_type = 'USER_EXPLICIT';
    if (mappedType === 'family_elderly') {
      mergedConstraints.has_elderly = true;
      mergedProv.has_elderly = 'USER_EXPLICIT';
      constraintsChanged = true;
    } else if (mappedType === 'family_with_kids') {
      mergedConstraints.has_kids = true;
      mergedProv.has_kids = 'USER_EXPLICIT';
      constraintsChanged = true;
    }
  }

  if (prov.has_car !== 'USER_EXPLICIT' && explicit_context.has_car != null) {
    merged.has_car = explicit_context.has_car;
    mergedProv.has_car = 'USER_EXPLICIT';
  }

  merged._provenance = mergedProv;
  if (constraintsChanged) merged.companion_constraints = mergedConstraints;
  return merged;
}

// ─── Private: Shared Journey (V0.2) ──────────────────────────────────────────

async function _extractSharedJourney(message) {
  return sharedJourneyService.extractSharedJourney(message);
}

/**
 * Derive minimum domain-relevant signals from sharedJourney.
 * Rules:
 *   - EXPERIENCED items → NEVER added to exclude_place_ids (EXPERIENCED ≠ EXCLUDE)
 *   - repeat_intent night condition → supplement time_of_day if not already set
 *   - companion mobility_hint=low_walking → supplement mobility_constraint if not already set
 *   - Companion relationship labels not forwarded to domain
 */
function _supplementDomainFromSharedJourney(domainContext, sharedJourney) {
  if (!sharedJourney) return domainContext;

  const supplemented = Object.assign({}, domainContext);

  // Supplement time_of_day from repeat_intent conditions
  if (!supplemented.time_of_day && sharedJourney.repeat_intent) {
    const conds = sharedJourney.repeat_intent.conditions || [];
    if (conds.includes('night'))   supplemented.time_of_day = 'night';
    else if (conds.includes('morning')) supplemented.time_of_day = 'morning';
    else if (conds.includes('evening')) supplemented.time_of_day = 'evening';
  }

  // Supplement mobility_constraint from companion voices
  if (!supplemented.mobility_constraint) {
    const hasLowWalking = (sharedJourney.companion_voices || []).some(
      cv => cv.mobility_hint === 'low_walking'
    );
    if (hasLowWalking) supplemented.mobility_constraint = 'low_walking';
  }

  // EXPERIENCED ≠ EXCLUDE: explicitly do not add experienced to exclude_place_ids
  // (no-op guard — just documents the invariant)

  // P-NEW-1: Forward EXPLICIT want items as must_visit_place_ids.
  // sharedJourney.want[].specificity=EXPLICIT → user explicitly named these places.
  // Resolve place_hint → place_code via PLACE_ALIAS_MAP (verified codes only).
  const explicitWants = (sharedJourney.want || []).filter(w => w.specificity === 'EXPLICIT');
  if (explicitWants.length > 0) {
    const mustVisitIds = supplemented.must_visit_place_ids
      ? [...supplemented.must_visit_place_ids]
      : [];
    for (const want of explicitWants) {
      const code = PLACE_ALIAS_MAP[want.place_hint];
      if (code && !mustVisitIds.includes(code)) {
        mustVisitIds.push(code);
      }
    }
    if (mustVisitIds.length > 0) supplemented.must_visit_place_ids = mustVisitIds;
  }

  return supplemented;
}

// ─── Private: Domain context (D5 + DOMAIN_FALLBACK) ─────────────────────────

function _identifyDomainFallbacks(provenance) {
  if (!provenance) return [];
  return Object.keys(provenance).filter(field => provenance[field] === 'UNKNOWN');
}

function _buildDomainContext(soulContext, sessionId, hotelId) {
  return {
    session_id: sessionId,
    entry_point: hotelId || soulContext.entry_point || 'YEOSU_GENERAL',
    user_mode: soulContext.user_mode || 'DEFAULT',
    country_code: soulContext.country_code || 'KR',
    city_code: soulContext.city_code || 'YEOSU',
    time_available_minutes: soulContext.time_available_minutes,
    people_type: soulContext.people_type,
    companion_constraints: soulContext.companion_constraints,
    meal_context: soulContext.meal_context,
    has_car: soulContext.has_car,
    mobility_type: soulContext.mobility_type,
    wish_context: soulContext.wish_context,
    exclude_place_ids: soulContext.exclude_place_ids || [],
    must_visit_place_ids: soulContext.must_visit_place_ids || [],
    // Phase 2 additive fields
    time_of_day: soulContext.time_of_day || null,
    preference_type: soulContext.preference_type || null,
    budget_constraint: soulContext.budget_constraint || null,
    group_size: soulContext.group_size || null,
    requested_count: soulContext.requested_count || null,
    mobility_constraint: soulContext.mobility_constraint || null,
    _domainFallbacks: _identifyDomainFallbacks(soulContext._provenance)
    // D5: sowon_id, phone, name, wish_text excluded — not forwarded to domain
  };
}

// ─── Private: Request envelope ───────────────────────────────────────────────

function _buildRequestEnvelope(principal, soulContext, sessionId) {
  return {
    request_id: uuidv4(),
    sowon_id: (principal && principal.sowon_id) || null,
    capability: CAPABILITY,
    intent: 'travel_recommendation',
    context: {
      // D5 minimum — no PII forwarded
      people_type: soulContext.people_type,
      time_available_minutes: soulContext.time_available_minutes,
      provenance: soulContext._provenance
    },
    constraints: {},
    requested_output: ['places', 'why_factors'],
    timestamp: new Date().toISOString(),
    source: 'SOYEOWOOL',
    session_id: sessionId
  };
}

// ─── Private: Route to domain ────────────────────────────────────────────────

async function _routeToTravelIntelligence(domainContext) {
  try {
    const tgResult = await travelGuideService.recommend(domainContext);
    return { ok: true, tgResult };
  } catch (err) {
    console.error('[SOUL_ROUTE_ERROR]', { message: err.message });
    return { ok: false, error: err.message };
  }
}

// ─── Private: Status ─────────────────────────────────────────────────────────

function _deriveStatus(tgResult, domainContext) {
  if (!tgResult || !Array.isArray(tgResult.places)) {
    return 'ERROR';
  }
  if (tgResult.places.length === 0) {
    return 'NO_RESULT';
  }
  if (
    domainContext._domainFallbacks &&
    domainContext._domainFallbacks.includes('time_available_minutes') &&
    !domainContext._isMultiDayTrip
  ) {
    return 'PARTIAL';
  }
  return 'SUCCESS';
}

// ─── Private: Why details ────────────────────────────────────────────────────

function _buildUserConditions(domainContext) {
  const conditions = [];

  const timeIsDefault = (domainContext._domainFallbacks && domainContext._domainFallbacks.includes('time_available_minutes')) || domainContext._isMultiDayTrip;
  if (domainContext.time_available_minutes && !timeIsDefault) {
    conditions.push(`${domainContext.time_available_minutes}분 가능`);
  }

  const pt = domainContext.people_type;
  if (pt === 'family_with_kids') {
    conditions.push('아이들과 함께');
    if (domainContext.companion_constraints && domainContext.companion_constraints.kids_age) {
      conditions.push(`(만 ${domainContext.companion_constraints.kids_age}세)`);
    }
  } else if (pt === 'couple') {
    conditions.push('둘이 함께');
  } else if (pt === 'family_elderly') {
    conditions.push('어르신과 함께');
  } else if (pt === 'group') {
    const gs = domainContext.group_size;
    conditions.push(gs && gs >= 5 ? '단체 여행' : '친구와 함께');
  } else {
    conditions.push('혼자');
  }

  const mc = domainContext.meal_context;
  if (mc === 'lunch') conditions.push('점심시간');
  else if (mc === 'dinner') conditions.push('저녁시간');

  return conditions;
}

const PLACE_TAG_KO = {
  family: '가족 여행', kids_ok: '아이와 함께', couple: '커플 추천',
  solo: '혼자 여행', elderly: '어르신 동반', group: '단체 여행',
  view: '전망 좋음', adventure: '액티비티', photo: '사진 명소',
  food: '맛집 인근', history: '역사·문화', nature: '자연', night: '야경',
  walking: '산책', waterfront: '해변·바다', indoor: '실내', outdoor: '야외',
};

function _buildPlaceFeatures(place) {
  const features = [];
  if (place.suitable_for && place.suitable_for.length > 0) {
    const translated = place.suitable_for.slice(0, 2).map(t => PLACE_TAG_KO[t] || null).filter(Boolean);
    features.push(...translated);
  }
  if (place.emotion_tags && place.emotion_tags.length > 0) {
    const translated = place.emotion_tags.slice(0, 2).map(t => PLACE_TAG_KO[t] || null).filter(Boolean);
    features.push(...translated);
  }
  if (_stayPolicyFor(place.code, place).kind === 'DB_AVG') {
    features.push(`${place.avg_stay_minutes}분 체류`);
  }
  if (place.accessibility_wheelchair) features.push('휠체어 접근 가능');
  if (place.accessibility_stroller) features.push('유모차 접근 가능');
  return features.slice(0, 4);
}

function _buildWhyDetails(tgResult, domainContext) {
  return (tgResult.places || []).map(place => ({
    user_conditions: _buildUserConditions(domainContext),
    place_features: _buildPlaceFeatures(place),
    confidence: place.matching_score || place.confidence_score || 0.7
  }));
}

// ─── Private: Group quote detection ─────────────────────────────────────────

function _isGroupQuoteRequest(soulContext) {
  const groupSize = soulContext.group_size;
  const pt = soulContext.people_type;
  // 5+ people AND a quote/cost intent → human consultation territory
  if (!groupSize) return false;
  return groupSize >= 5 && (pt === 'group');
}

function _buildGroupQuoteMessage(soulContext) {
  const size = soulContext.group_size;
  return [
    `친구 ${size}명이시군요.`,
    ``,
    `5명 이상 단체여행은 숙소·차량·식사와 일정에 따라`,
    `견적이 달라져요.`,
    ``,
    `무여정이 정확한 여행 준비를 위해`,
    `여수여행센터 담당자에게 연결해드릴게요.`
  ].join('\n');
}

// ─── Private: D7 Soul message ────────────────────────────────────────────────

function _isMultiDayTrip(message) {
  return /\d박\d일|\d박\s*\d일|1박|2박|3박/.test(message || '');
}

// Detect explicit itinerary-building intent.
// "일정 짜줘", "1박2일 일정 만들어줘", "2박3일 코스 짜줘" → true
// "일정 추천해줘", "야경 좋은 곳 알려줘" → false (추천해 is a recommendation override, not a construction verb)
function _isJourneyPlanningIntent(message) {
  if (!message) return false;
  // Overnight stay pattern always implies journey planning
  if (/\d박\s*\d일|\d박/.test(message)) return true;
  // Explicit construction verb attached to a planning noun ("동선" = route/itinerary)
  if (/(일정|코스|여행|계획|동선).*(짜줘|짜주세요|만들어줘|만들어주세요|세워줘|구성해줘)/.test(message)) return true;
  if (/(짜줘|짜주세요|만들어줘|만들어주세요).*(일정|코스|여행|동선)/.test(message)) return true;
  // Information-request verb attached to planning noun: "일정 알려줘", "코스 알려줘"
  // "동선 알려줘" 단독은 Discovery로 처리 ("동선 짜줘"는 line 1193에서 이미 매칭)
  if (/(일정|코스|여행 계획).*(알려줘|알려주세요|보여줘|보여주세요|알고 싶|궁금해|부탁해)/.test(message)) return true;
  return false;
}

// RC3 M5 보강: 골격에 실제 장소 항목(추천 장소 또는 선택 레저)이 하나라도 있는지 확인. 표지·숙소만 있는 골격은 false.
function _hasRoutePlaceItem(route) {
  return (route.days || []).some(d => (d.items || []).some(i =>
    i.source === 'SOUL_RECOMMENDED' || (i.commerce_code && i.type !== 'hotel')));
}

// Extract number of overnight stays from message.
// "1박2일" → 1, "2박3일" → 2. Caps at 7.
function _extractNights(message) {
  const m = (message || '').match(/(\d)박/);
  return m ? Math.min(parseInt(m[1], 10), 7) : 1;
}

// Detect a pure date provision message — user responding with just a date.
// "10월 17일", "10월17일이에요", "10월 17일로 해줘" → true
// Disqualified when competing journey/discovery signals are present.
function _isDateProvisionMessage(message) {
  if (!message) return false;
  if (!/\d{1,2}월\s*\d{1,2}일/.test(message)) return false;
  if (/추천해|일정 짜|코스 짜|어디 갈|갈 만한|\d박/.test(message)) return false;
  return true;
}

// Detect a pure guest-count provision message — user providing headcount only.
// "2명이야", "3명이에요", "둘이서", "혼자야" → true
// Disqualified when competing journey/discovery signals are present.
function _isGuestCountProvisionMessage(message) {
  if (!message) return false;
  if (!/(\d+명|혼자|둘이|둘이서|세명|네명|한명)/.test(message)) return false;
  if (/추천해|일정 짜|코스 짜|어디 갈|갈 만한|\d박|비용|얼마|견적/.test(message)) return false;
  return true;
}

// Detect explicit price/quote follow-up intent.
// "이 정도면 얼마야?", "견적 보여줘", "가격 알려줘" → true
// "야경 추천해줘", "일정 짜줘" → false
function _isCommerceFollowUpIntent(message) {
  if (!message) return false;
  return /(얼마야|얼마에요|얼마예요|얼마 들|얼마나 들|가격 알려|견적 보여|견적 뽑|견적 알려|이 정도면|이 일정.*(얼마|가격)|이 코스.*(얼마|가격)|가격이 어)/.test(message);
}

// ─── Place-Specific Query V0.1 ────────────────────────────────────────────────
// Detects operational/factual questions about the CURRENT place (place_code must be set at call site).
// These questions presuppose the place is already chosen — the user wants depth about it.
// Placed AFTER Journey Decision Gate so journey modifications ("빼줘", "가능해") take priority.
function _isPlaceSpecificQuery(message) {
  if (!message) return false;
  if (/(얼마나 걸|몇 분|소요시간|걸리나요|걸려요|걸려\??)/.test(message)) return true;
  if (/(얼마야|얼마예요|요금|입장료|가격|티켓)/.test(message)) return true;
  if (/(왕복|편도)/.test(message)) return true;
  if (/(휠체어|유모차|접근성|장애|배리어)/.test(message)) return true;
  if (/(지금.*탈|지금.*가도|지금.*갈|영업.*해|운영.*해|열었|탈 수 있|타도 돼|탈 수 있어|운행.*해|운행.*돼|운행 중|지금.*운행)/.test(message)) return true;
  if (/(비 오면|비 오|비가 오|날씨|우천|기상|눈이|바람이|태풍)/.test(message)) return true;
  if (/(오동도.*갔다가|오동도.*후에|오동도.*타도|오동도.*케이블|향일암.*갔다가|향일암.*후에)/.test(message)) return true;
  if (/(포토존|사진 어디|사진.*찍기|사진.*찍어|어디서.*찍|찍기 좋은 곳)/.test(message)) return true;
  if (/(알려 줘)/.test(message)) return true; // spaced form not in MEDIUM_LOOKUP
  if (/(몇 시까지|언제까지|마감|몇 시에 (열|닫|시작)|닫나요|닫아요|막차)/.test(message)) return true; // §97 M3
  if (/(주차|주차장|주차비|주차요금|차 세우|차 대는)/.test(message)) return true;
  if (/(화장실|운영시간|운행시간)/.test(message)) return true; // short operational — need place context
  return false;
}

// Build a deterministic response for place-specific operational/factual questions.
// Uses inline verified knowledge (_PLACE_KNOWLEDGE) + DB place fields.
// KNOWLEDGE SAFETY: answer only from known data; hedge on NON_OFFICIAL; UNKNOWN → VERIFY.
function _buildPlaceSpecificQueryPayload(message, place, soulContext, sessionId) {
  const msg = message;
  const code = place.code || '';
  const knowledge = _PLACE_KNOWLEDGE[code] || {};
  const name = place.name_ko || code;
  const phone = knowledge.phone || place.phone_inquiry || null;
  const verifyNote = phone
    ? `\n\n정확한 정보는 ${phone}에 문의하시거나 현장에서 확인해보세요.`
    : '\n\n현장에서 직원에게 문의해보세요.';

  let answer = null;
  // §97 K1/M3: 동백열차 막차 (계절·방향별 확정 원문). 운영 요약과 분리해 안내한다.
  if (/막차|동백열차|열차/.test(msg) && knowledge.ferry_last_train_ko) {
    answer = knowledge.ferry_last_train_ko + ' 점심시간 12:00~13:00에는 운행하지 않아요. 막차 시각을 연육교 산책 종료 시각으로 쓰지는 않아요.';
  }

  // Duration
  if (/(얼마나 걸|몇 분|소요시간|걸리나요|걸려요|걸려\??)/.test(msg)) {
    if (knowledge.ride_duration_ko) {
      answer = `${name}은 ${knowledge.ride_duration_ko}예요.`;
      if (knowledge.ride_trust === 'NON_OFFICIAL') answer += '\n(블로그 참고값이에요. 현장 상황에 따라 다를 수 있어요.)';
    } else {
      const _sp = _stayPolicyFor(place.code, place);
      if (_sp.kind === 'DB_AVG') answer = `${name} 평균 관람 시간은 약 ${_sp.minutes}분이에요.`;
      else if (_sp.kind === 'SCHEDULE' || _sp.kind === 'UNCONFIRMED') answer = _sp.sentence(name);
    }
  }

  // Roundtrip vs oneway
  else if (/(왕복|편도)/.test(msg)) {
    if (knowledge.roundtrip_ko) {
      answer = knowledge.roundtrip_ko;
      if (knowledge.price_ko) {
        answer += `\n\n요금 참고: ${knowledge.price_ko}`;
        if (knowledge.price_trust === 'NON_OFFICIAL') answer += `\n※ 공식 사이트 확인이 필요해요.${verifyNote}`;
      }
    }
  }

  // [A] Parking — checked BEFORE Price to prevent "주차비 얼마야?" matching admission_ko.
  // Compound "주차비 + 입장료" queries resolve to parking (more specific). Partial-response limitation acknowledged.
  else if (/(주차|차 세우|차 대|주차장)/.test(msg)) {
    if (knowledge.parking_ko) {
      answer = knowledge.parking_ko + verifyNote;
    } else if (knowledge.parking_trust === 'UNKNOWN') {
      answer = `${name} 주변 주차 정보는 방문 전에 확인하는 것이 좋아요. 실제 이용 가능 여부와 요금은 시점에 따라 달라질 수 있어요.${verifyNote}`;
    } else {
      answer = `${name}의 주차 정보는 현장 확인이 필요해요.${verifyNote}`;
    }
  }

  // [B] Geobukseon (거북선) unverified specifics — lee_soon_shin_plaza only.
  // Checked BEFORE Price so "거북선 얼마야?" is not answered with admission_ko.
  // Internal admission, operation, fees are unverified (CAND-INFO-001).
  // Exterior view queries do not reach PSQ via _isPlaceSpecificQuery, so they are unaffected.
  else if (
    code === 'lee_soon_shin_plaza' &&
    /(거북선).*(들어갈|들어가|입장|탑승|내부|안에|무료|유료|얼마|요금|운영|열었|지금|가능)/.test(msg)
  ) {
    answer = knowledge.unknown_boundary
      || `${name}의 거북선 관련 정보는 현장에서 확인해보세요.${verifyNote}`;
  }

  // Price / admission fee
  else if (/(얼마야|얼마예요|요금|입장료|가격|티켓|무료야|공짜야|유료야|무료인가|무료 인가|무료예요)/.test(msg)) {
    if (knowledge.admission_ko === '무료') {
      answer = `${name}은 무료예요.`;
    } else if (knowledge.admission_ko) {
      answer = knowledge.admission_ko + verifyNote;
    } else if (knowledge.price_ko) {
      answer = `${name} 요금 참고값이에요.\n${knowledge.price_ko}`;
      if (knowledge.price_trust === 'NON_OFFICIAL') answer += `\n\n※ 공식 사이트 확인이 필요해요.${verifyNote}`;
    } else if (place.admission_fee_json) {
      answer = `${name} 요금 정보가 있어요.${verifyNote}`;
    } else {
      answer = `${name} 요금 정보를 정확하게 알고 있지 않아요.${verifyNote}`;
    }
  }

  // Wheelchair / accessibility
  else if (/(휠체어|유모차|접근성|장애|배리어)/.test(msg)) {
    const wsStatus = place.accessibility_wheelchair_status;
    if (wsStatus === 'verified_yes') {
      answer = `${name}은 휠체어 접근이 가능해요.`;
    } else if (wsStatus === 'verified_no') {
      answer = `${name}은 휠체어 접근이 어렵습니다.`;
    } else {
      answer = `${name}의 휠체어 접근 여부는 아직 정확하게 확인되지 않았어요.${verifyNote}`;
    }
    if (knowledge.stairs_ko) answer += `\n\n참고: ${knowledge.stairs_ko}`;
  }

  // Place connection (e.g. 오동도 갔다가 케이블카 타도 돼?) — checked BEFORE operation
  // to prevent "타도 돼" substring from matching the operation branch first.
  else if (/(오동도.*갔다가|오동도.*후에|오동도.*타도|오동도.*케이블|향일암.*갔다가|향일암.*후에)/.test(msg)) {
    if (knowledge.odongdo_connection_ko) {
      answer = knowledge.odongdo_connection_ko;
    } else {
      answer = `두 장소를 함께 계획하신다면 일정을 확인해드릴게요. 어떤 순서로 생각하고 계세요?`;
    }
  }

  // Current operation / can we go now? / is it running?
  else if (/(지금.*탈|지금.*가도|지금.*갈|영업.*해|운영.*해|열었|탈 수 있|타도 돼|운행.*해|운행.*돼|운행 중|지금.*운행)/.test(msg)) {
    if (knowledge.hours_ko) {
      // [C] Avoid double suffix: if hours_ko is already a complete sentence ending with "요.",
      // use it as-is; otherwise append "예요." (preserves existing output for time-value formats).
      const _h = knowledge.hours_ko;
      answer = /요\.$/.test(_h)
        ? `${name} 운영시간은 ${_h}`
        : `${name} 운영시간은 ${_h}예요.`;
      if (knowledge.hours_trust === 'NON_OFFICIAL') answer += '\n(참고값이에요.)';
      if (knowledge.facility_hours_ko) answer += `\n${_facilitySentence(knowledge)}`;
      // If weather is also asked, surface weather policy inline rather than losing it to the else-if chain
      if (/(비|날씨|우천|기상|눈|바람|태풍)/.test(msg) && knowledge.weather_ko) {
        answer += `\n\n${knowledge.weather_ko}`;
      }
      answer += '\n현재 운영 여부는 현장 확인이 필요해요.' + verifyNote;
    } else {
      answer = `${name}의 현재 운영 여부는 현장 확인이 필요해요.${verifyNote}`;
    }
  }

  // Weather
  else if (/(비 오면|비 오|비가 오|날씨|우천|기상|눈이|바람이|태풍)/.test(msg)) {
    if (knowledge.weather_ko) {
      answer = knowledge.weather_ko + verifyNote;
    } else {
      answer = `${name}의 날씨 운영 정책은 현장 확인이 필요해요.${verifyNote}`;
    }
  }

  // Photo zone — TRUE KNOWLEDGE GAP for all current places
  else if (/(포토존|사진 어디|사진.*찍기|사진.*찍어|어디서.*찍|찍기 좋은 곳)/.test(msg)) {
    answer = `${name} 내 포토존 위치는 아직 정확하게 파악하지 못했어요. 현장에서 직원에게 문의해보세요.`;
  }

  // Hamel Exhibition Hall — marine_park specific.
  // Must precede the general hours branch: when hours_ko is null (marine_park), the hours else-clause
  // would shadow hamel_hours_ko responses for queries containing "열어" etc.
  // scope guard: hamel_lighthouse is an independent place; its context must not enter this branch.
  else if (code === 'marine_park' && /(하멜전시관|하멜 전시관|하멜|네덜란드|전시관)/.test(msg)) {
    if (knowledge.hamel_hours_ko) {
      const hamelPhone = knowledge.phone_hamel || knowledge.phone;
      const hamelVerify = hamelPhone
        ? `\n\n정확한 정보는 ${hamelPhone}에 문의하시거나 현장에서 확인해보세요.`
        : '\n\n현장에서 직원에게 문의해보세요.';
      answer = knowledge.hamel_hours_ko + hamelVerify;
    } else if (knowledge.experience_ko) {
      answer = knowledge.experience_ko + verifyNote;
    }
  }

  // Hours — alternative phrasings not caught by the operation branch ("몇 시까지", "마감", "열어")
  else if (/(몇 시까지|마감|닫어|닫나요|닫아|언제까지|열어|몇 시에 열|언제 열)/.test(msg)) {
    if (knowledge.hours_ko) {
      // [C] Same double-suffix guard as operation branch above.
      const _h = knowledge.hours_ko;
      answer = /요\.$/.test(_h)
        ? `${name} 운영시간은 ${_h}`
        : `${name} 운영시간은 ${_h}예요.`;
      if (knowledge.hours_trust === 'NON_OFFICIAL') answer += '\n(참고값이에요.)';
      if (knowledge.facility_hours_ko) answer += `\n${_facilitySentence(knowledge)}`;
      answer += verifyNote;
    } else {
      answer = `${name}의 운영시간 정보가 아직 없어요.${verifyNote}`;
    }
  }

  // Stairs / alternate route — prefer routes_ko (full context) over stairs_ko alone
  // Never append false "대안 경로 정보 없어요" when routes_ko is present.
  else if (/(계단|다른 길|우회|올라가는 길|내려가는 길)/.test(msg)) {
    if (knowledge.routes_ko) {
      answer = knowledge.routes_ko + verifyNote;
    } else if (knowledge.stairs_ko) {
      answer = knowledge.stairs_ko + verifyNote;
    } else {
      answer = `${name}의 경로 정보가 아직 없어요.${verifyNote}`;
    }
  }

  // Odongdo "어때요" — odongdo-scoped before generic experience pattern (Founder C2a guardrail)
  else if (code === 'odongdo' && /어때요/.test(msg)) {
    if (knowledge.experience_ko) answer = knowledge.experience_ko;
  }

  // Hyangiram "어때요" — hyangiram-scoped (H-1)
  else if (code === 'hyangiram' && /어때요/.test(msg)) {
    if (knowledge.experience_ko) answer = knowledge.experience_ko;
  }

  // Cablecar "어때요" — cablecar-scoped (CBL-1)
  else if (code === 'cablecar' && /어때요/.test(msg)) {
    if (knowledge.experience_ko) answer = knowledge.experience_ko;
  }

  // Dolsan Park "어때요" — dolsan_nightscape-scoped (DNP-1)
  else if (code === 'dolsan_nightscape' && /어때요/.test(msg)) {
    if (knowledge.experience_ko) answer = knowledge.experience_ko;
  }

  // Marine Park "어때요" — marine_park-scoped (MRP-1)
  else if (code === 'marine_park' && /어때요/.test(msg)) {
    if (knowledge.experience_ko) answer = knowledge.experience_ko;
  }

  // Hamel Lighthouse "어때요" — hamel_lighthouse-scoped (HML-1)
  else if (code === 'hamel_lighthouse' && /어때요/.test(msg)) {
    if (knowledge.experience_ko) answer = knowledge.experience_ko;
  }

  // Walking guidance — fires when walking_ok present
  else if (knowledge.walking_ok && /(걸어야|걷기|걷는|보행)/.test(msg)) {
    answer = knowledge.walking_ok;
  }

  // Odongdo vehicle query — parking UNKNOWN (O-5: no companion, Living Detail Fallback path)
  else if (code === 'odongdo' && /(차로|자가용으로)/.test(msg)) {
    answer = `${name} 주변 주차 정보는 방문 전에 확인하는 것이 좋아요. 실제 이용 가능 여부와 요금은 시점에 따라 달라질 수 있어요.${verifyNote}`;
  }

  // Hyangiram vehicle query — uses parking_ko when available (H-5: no companion, Living Detail Fallback path)
  else if (code === 'hyangiram' && /(차로|자가용으로)/.test(msg)) {
    answer = knowledge.parking_ko
      ? `${knowledge.parking_ko}${verifyNote}`
      : `${name} 주변 주차 정보는 방문 전에 확인하는 것이 좋아요. 실제 이용 가능 여부와 요금은 시점에 따라 달라질 수 있어요.${verifyNote}`;
  }

  // Experience / Place Identity — preference over raw field dump for BROAD places
  else if (/(어떤 곳|어떤 데|어떤 장소|소개|설명해|알고 싶어|알려줘|뭐 하는 곳|뭐가 있어|뭐 볼|뭐해)/.test(msg)) {
    if (knowledge.experience_ko) {
      answer = knowledge.experience_ko + verifyNote;
    }
  }

  // Fit / Companion — only fires when fit_ko present; does not invent judgments
  else if (/(누구랑|어울려|잘 맞|가기 좋|어울리|적합|노인|어린이|어린|친구|혼자|커플|연인)/.test(msg)) {
    if (knowledge.fit_ko) {
      answer = knowledge.fit_ko + verifyNote;
    }
  }

  // Access / Transportation
  else if (/(어떻게 가|교통|가는 법|대중교통|버스로|접근)/.test(msg)) {
    if (knowledge.access_ko) {
      answer = knowledge.access_ko + verifyNote;
    }
  }

  // "알려 줘" spaced-form fallback — prefer experience_ko for BROAD places
  else if (/(알려 줘)/.test(msg)) {
    if (knowledge.experience_ko) {
      answer = knowledge.experience_ko + verifyNote;
    } else if (knowledge.hours_ko) {
      answer = `${name}에 대해 알려드릴게요.\n`;
      if (knowledge.ride_duration_ko) answer += `이동시간: ${knowledge.ride_duration_ko}\n`;
      if (knowledge.hours_ko) answer += `운영시간: ${knowledge.hours_ko}\n`;
      if (knowledge.price_ko) answer += `요금(참고): ${knowledge.price_ko}\n※ 공식 확인 필요`;
    } else {
      answer = `${name}에 대해 더 구체적으로 알고 싶은 것이 있으신가요?`;
    }
  }

  // Default — should rarely happen given _isPlaceSpecificQuery patterns
  if (!answer) {
    answer = `${name}에 대한 정보를 확인 중이에요.${verifyNote}`;
  }

  return {
    ok: true,
    payload: {
      session_id: sessionId,
      understood_context: {
        people_type: (soulContext && soulContext.people_type) || null,
        group_size: (soulContext && soulContext.group_size) || null,
      },
      places: [],
      why_details: [],
      message_ko: answer,
      status: 'PLACE_SPECIFIC_QUERY',
      presentation_mode: 'PLACE_KNOWLEDGE',
      quote: null,
      route: null,
      shared_journey: null,
      timestamp: new Date().toISOString(),
      next_options: [],
    }
  };
}

// ─── Semantic Role Extraction ─────────────────────────────────────────────────
// Departure and lodging roles are additive — the same place can have both.
// Uses MVP_HOTELS mapping from quoteContextService; no new resolver added.
const _DEPARTURE_SUFFIX = /에서\s*출발/;
const _LODGING_SUFFIX   = /에서\s*(숙박|1박|묵)/;
const _HOTEL_CODE_TO_KO = { ramada: '라마다', kenny: '켄싱턴 호텔', shinra_stay_yeosu: '신라스테이 여수' };

function _extractSemanticRoles(message) {
  if (!message) return { departure_origin: null, hotel_lodging: null };
  const hotelCode = quoteContextService._extractHotelCode(message);
  if (!hotelCode) return { departure_origin: null, hotel_lodging: null };
  const name = _HOTEL_CODE_TO_KO[hotelCode] || hotelCode;
  return {
    departure_origin: _DEPARTURE_SUFFIX.test(message)
      ? { name, canonical_code: hotelCode, role: 'departure' } : null,
    hotel_lodging: _LODGING_SUFFIX.test(message)
      ? { name, canonical_code: hotelCode, role: 'lodging' } : null,
  };
}

// Determines hotel_code to pass to routeSkeletonService.
// departure_origin alone does NOT trigger lodging skeleton.
// hotel_lodging (or no explicit role = legacy path) → uses hotel_code for skeleton.
function _hotelCodeForSkeleton(message, quoteCtx) {
  const { departure_origin, hotel_lodging } = _extractSemanticRoles(message);
  if (departure_origin && !hotel_lodging) return null; // departure-only → no lodging nodes
  if (hotel_lodging) return hotel_lodging.canonical_code; // explicit lodging → use code
  return quoteCtx ? quoteCtx.hotel_code : null; // no explicit role → legacy hotel_id path
}

// Merge stored journey_ctx with message-extracted overrides.
// Explicit current-message values always win over stored journey values.
function _mergeJourneyQuoteCtx(journeyCtx, messageCtx) {
  return {
    hotel_code:  messageCtx.hotel_code  || journeyCtx.hotel_code   || null,
    leisure:     messageCtx.leisure     || journeyCtx.leisure_code  || null,
    travel_date: messageCtx.travel_date || journeyCtx.travel_date   || null,
    guest_count: messageCtx.guest_count || journeyCtx.guest_count   || null,
    cable_car_type: messageCtx.cable_car_type || null,
    region: 'yeosu',
  };
}

// Build a CLARIFICATION payload — not DISCOVERING, no place cards.
function _buildClarificationPayload(sessionId, messageKo, sharedJourney) {
  return {
    session_id: sessionId,
    understood_context: {},
    places: [],
    why_details: [],
    message_ko: messageKo,
    status: 'CLARIFICATION',
    presentation_mode: 'CLARIFICATION',
    quote: null,
    route: null,
    shared_journey: sharedJourney || null,
    timestamp: new Date().toISOString(),
    next_options: [],
  };
}

// Detect POSITIVE discovery intent — recommendation/exploration verbs required.
// Discovery fires ONLY on positive evidence. Default is NO DISCOVERY.
// "추천해줘", "어디 갈까", "갈 만한 곳" → true
// "케이블카 타고 싶어", "일정 괜찮아?", "안녕" → false
function _isDiscoveryIntent(message) {
  // §97 M1: 장소명 + 요금·입장료·운영 시각 질문은 탐색이 아니라 장소별 이용정보 (PSQ) 로 보낸다 (추천 어휘 없을 때).
  if (message && /(요금|입장료|이용료|탑승료|가격|얼마|몇 시|언제까지|마감|운영시간|운행시간|막차)/.test(message) && !/추천|찾아|보여/.test(message) && _detectPlacesInMessage(message).length > 0) return false;
  // §97 M5: 우천 신호 + 탐색 어휘 + 장소 없음 → 기존 추천 경로 (§88 신호 재사용).
  if (_isRainDiscoveryQuestion(message)) return true;
  if (!message) return false;
  // Explicit recommendation verbs
  if (/(추천해|추천해줘|추천해주|추천좀|추천 좀|알려줘|알려주세요|보여줘|보여주세요|찾아줘|찾아주세요)/.test(message)) return true;
  // Discovery question forms — "어디 갈까", "어디가 좋아", "갈 곳 뭐 있어?"
  if (/(어디 갈까|어디갈까|어디 가면|어디가면|어디가 좋|어디 가도|어디에 가|근처에 어디|어디 뭐|갈 곳 뭐|갈곳 뭐)/.test(message)) return true;
  // Activity-seeking — "뭐 할까?", "뭐 하지?" (post-visit next-step)
  if (/(뭐 할까|뭐할까|무얼 할까|무엇을 할까|뭐 하지|뭐하지|무얼 하지)/.test(message)) return true;
  // Post-visit directional — "그 다음 어디 가?", "어딜 가?"
  if (/(어딜 가|어디 가\??$)/.test(message)) return true;
  // Discovery noun phrases — "갈 만한 곳", "가볼 만한 곳", "좋은 곳"
  if (/(갈 만한|갈만한|가볼 만한|가볼만한|좋은 곳|좋은곳|가봐야|가야 할 곳|볼 곳|볼곳)/.test(message)) return true;
  // Sightseeing intent
  if (/(구경하고 싶|구경하고싶|구경 하고 싶)/.test(message)) return true;
  return false;
}

// §58 Q-K1: 첫 여수 여행 추천 의도. 여수·여행 문맥 + 어디부터|어디서부터.
// 장소 문맥(explicit place_code)이 있는 요청은 호출 측에서 제외한다.
function _isFirstVisitTripIntent(message) {
  if (!message) return false;
  // 혜택·실시간 문의는 기존 분류기가 먼저 판정한다 (해당하면 첫 방문 추천이 아님)
  if (classifyFastPath(message, _detectPlacesInMessage(message).length)) return false;
  return /(어디부터|어디서부터)/.test(message) && /(여수|여행)/.test(message);
}

// §58 4-C: 고객이 혼자라고 명시하지 않았으면 추출된 solo 를 명시 값으로 두지 않는다 (UNKNOWN 강등).
// 세션에 저장된 명시 동반 정보는 _applyPersistedTravelerProfile 병합이 그대로 적용한다 (USER_EXPLICIT 가 아닐 때만 덮어씀).
function _guardUnconfirmedSolo(soulContext, message) {
  const prov = soulContext._provenance || {};
  if (soulContext.people_type !== 'solo' || prov.people_type !== 'USER_EXPLICIT') return soulContext;
  if (/혼자|혼자서|홀로|단독|혼행|1인|솔로/.test(message || '')) return soulContext;
  // 미확인 동반자: null (= 알 수 없음). travelGuideService 는 null 을 동반 적합도 0 으로 처리한다.
  return { ...soulContext, people_type: null, _provenance: { ...prov, people_type: 'UNKNOWN' } };
}

// §58 4-A: 명시적 걷기 신호, 또는 추출(명시)과 어휘 감지가 일치하는 동반 신호가 있는지.
function _hasAnswerFirstSignal(soulContext, message) {
  const prov = soulContext._provenance || {};
  if (soulContext.mobility_type === 'walk' && prov.mobility_type === 'USER_EXPLICIT') return true;
  const pt = soulContext.people_type;
  if (prov.people_type === 'USER_EXPLICIT' && (pt === 'family_with_kids' || pt === 'family_elderly')) {
    return _extractPeopleLightweight(message).people_type === pt;
  }
  return false;
}

// §58 4-A: 검증된 장소 정보로 먼저 답한다. 도보·동반 신호가 있을 때만 해당 검증 문구를 덧붙인다.
// 기존 Knowledge 에 없는 도보 정보는 만들지 않고 "확인되지 않았어요"로 명시한다 (Q-K3).
function _buildPlaceAnswerFirstPayload(code, soulContext, sessionId) {
  if (code === 'jungang_market') return null;
  const k = _PLACE_KNOWLEDGE[code];
  if (!k) return null;
  const name = _placeNameKo(code);
  const prov = soulContext._provenance || {};
  const walk = soulContext.mobility_type === 'walk' && prov.mobility_type === 'USER_EXPLICIT';
  const pt = soulContext.people_type;
  const companion = prov.people_type === 'USER_EXPLICIT' && (pt === 'family_with_kids' || pt === 'family_elderly');
  const lines = [];
  if (companion && pt === 'family_with_kids') lines.push('아이와 함께하는 여행이시군요.');
  else if (companion && pt === 'family_elderly') lines.push('부모님과 함께하는 여행이시군요.');
  if (k.experience_ko) lines.push(k.experience_ko);
  if (walk) lines.push(k.walking_ok || `${name}의 도보 적합성은 아직 확인되지 않았어요.`);
  if (companion && k.fit_ko) lines.push(k.fit_ko);
  // §64 F2: 오동도 + 아이 동반 → 계단 구간은 2019 기록임을 날짜와 함께 표기 (현행 여부 미확인)
  if (companion && pt === 'family_with_kids' && code === 'odongdo' && k.stairs_ko) lines.push(k.stairs_ko);
  if (k.hours_ko) {
    lines.push(`운영시간은 ${k.hours_ko}예요.` + (k.hours_trust === 'NON_OFFICIAL' ? ' 운영 상황은 방문 전에 한 번 더 확인해 주세요.' : ''));
  }
  if (walk || companion) lines.push('장소 사이의 도보 연결과 이동시간은 아직 확인되지 않았어요.');
  return {
    session_id: sessionId,
    understood_context: { people_type: companion ? pt : null, group_size: soulContext.group_size || null },
    places: [],
    why_details: [],
    message_ko: lines.join('\n'),
    status: 'PLACE_LOOKUP',
    intent: 'PLACE_ANSWER_FIRST',
    presentation_mode: 'PLACE_KNOWLEDGE',
    resolved_code: code,
    next_options: [],
    timestamp: new Date().toISOString(),
    shared_journey: null,
    quote: null,
    route: null,
  };
}

// Phase B V0.1: 밤바다 산책/즐기기 feasibility 질문 감지.
// D1: 호텔명 불필요. "밤바다" + 걷기/산책/즐기기/코스 결합 패턴으로 제한.
// D1: 차량 접근 패턴("차로 가기 좋은") 제외 — 기존 _isCarInfoQuery 경로와 의도 분리.
function _isNighttimeWalkQuery(message) {
  if (!message) return false;
  const hasNightSea    = /밤바다/.test(message);
  const hasTravelIntent = /(걷|산책|즐길|즐기|코스|거닐|해안을|해변을)/.test(message);
  const isCarAccess    = /(차로|자차로|차량으로).*(가기|이동|좋은|추천)/.test(message);
  return hasNightSea && hasTravelIntent && !isCarAccess;
}

// Phase B V0.1: 밤바다 산책 안내 응답 빌더.
// D2: SSOT-ROUTE-003 전체 1.2km 수치 미사용. 검증된 Evidence만 사용.
// D3: 신라스테이 여수만 hotel-specific 거리 표시 (Evidence: Founder 네이버 지도 2026-10-24).
// 미검증 항목(야간 안전성·복귀시간·주차·별빛혜택) 확정 안내 금지.
function _buildNighttimeWalkPayload(sessionId, message) {
  const hotelCode = quoteContextService._extractHotelCode(message || '');
  let hotelLine = '';
  if (hotelCode === 'shinra_stay_yeosu') {
    hotelLine = '신라스테이에서 이순신광장까지 걸어서 약 26분(1.7km) 거리예요.\n';
  }
  const body = hotelLine
    + '이순신광장 해안을 따라 종포해양공원, 하멜등대까지\n'
    + '천천히 걸으며 여수 밤바다를 즐길 수 있어요.\n'
    + '종포해양공원에서 잠시 쉬어가고, 하멜등대에서 밤바다를 바라보는 코스예요.\n'
    + '돌아올 때는 같은 길을 걷거나, 늦은 시간에는 택시를 이용하는 방법도 있어요.';
  return _buildClarificationPayload(sessionId, body);
}

// Generate a meaningful SOUL clarification response for non-discovery contexts.
// SOUL is always responsible for the next turn — never silent, never blank.
function _generateClarificationMessage(soulContext, message, journeyCtx) {
  const msg  = message || '';
  const pt   = (soulContext && soulContext.people_type) || null;
  const jctx = journeyCtx || {};

  const guestKnown   = !!(jctx.guest_count && jctx.guest_count >= 1);
  const dateKnown    = !!jctx.travel_date;
  const cableInRoute = (jctx.leisure_code === 'cable') && !!jctx.route_id;

  // Build cable-car clarification with known-field suppression
  const _cableClar = () => {
    if (cableInRoute) {
      return dateKnown
        ? '케이블카는 현재 일정에 포함되어 있어요.'
        : '케이블카는 현재 일정에 포함되어 있어요.\n날짜를 확정하시면 더 정확한 일정을 잡아드릴게요.';
    }
    const asks = [];
    if (!guestKnown) asks.push('인원');
    if (!dateKnown)  asks.push('날짜');
    if (asks.length === 0) return '케이블카를 꼭 타고 싶으시군요. 일정을 새로 구성해 드릴까요?';
    return `케이블카를 꼭 타고 싶으시군요.\n${asks.join('와 ')}을 알려주시면 일정에 바로 포함해 드릴게요.`;
  };

  // Cable car explicit negation ("케이블카는 빼고 싶어")
  if (/케이블카|케이블 카/.test(msg) && /빼고|빼줘|제외|없이|빼겠|뺄/.test(msg)) {
    if (jctx.route_id) {
      return '현재 일정을 직접 수정하는 기능은 아직 준비 중이에요.\n케이블카 없이 새 일정을 다시 짜드릴까요?';
    }
    return '알겠어요. 케이블카 없이 일정을 구성해 드릴게요.\n출발 날짜와 인원을 알려주세요.';
  }

  // Cable car positive intent (or "일정에 넣어줘" reference)
  // Strong-intent verbs: explicit desire or future-plan ("탈거야" = will ride = intent, not curiosity)
  // PHX-SOUL-QA-001 RC2: 다른 장소가 함께 언급되면 케이블카 전용 clarification을 쓰지 않는다.
  const _otherPlaces = _detectPlacesInMessage(msg).filter(c => c !== 'cablecar');
  if (/케이블카|케이블 카/.test(msg) && _otherPlaces.length === 0) {
    if (/(꼭|반드시|타고 싶|타야|태워|일정에 넣|일정에 포함|일정에 추가|탈거야|탈 거야|탈거예요|탈려고|타러|탈 예정)/.test(msg)) {
      return _cableClar();
    }
    return '케이블카에 대해 알고 싶으신 게 있으신가요?';
  }

  // Walking constraint about companion
  if (/(걷는 걸 싫어|걷기 싫어|걷기 힘들|걷지 못|걷기 어려|보행 어려)/.test(msg)) {
    return '걷는 게 부담스럽지 않은 일정이 필요하시군요.\n현재 일정에서 덜 걷는 코스로 바꿔드릴까요?';
  }

  // Journey feedback — "이 일정 괜찮아?", "그거 괜찮아?"
  if (/(이 일정|이 코스|이거|그거|그 일정).*(괜찮|좋아|어때)/.test(msg) ||
      /^(괜찮아|어때|좋아)\??\s*$/.test(msg.trim())) {
    return '어떤 부분이 마음에 걸리시나요?\n말씀해 주시면 함께 살펴볼게요.';
  }

  // Greeting
  if (/^(안녕|안녕하세요|반가워|하이|hello|hi)\s*[!.?]?\s*$/i.test(msg.trim())) {
    return `안녕하세요! ${CITY_DISPLAY_NAME} 여행을 도와드릴게요.\n어떤 여행을 생각하고 계신가요?`;
  }

  // Indecision / open
  if (/(잘 모르겠|모르겠어|뭐가 좋을|뭐 해야|어떡하|어쩌)/.test(msg)) {
    return `괜찮아요. 천천히 얘기해주세요.\n${CITY_DISPLAY_NAME}에서 어떤 경험을 하고 싶으신가요?`;
  }

  // Specific operational/photo question — do NOT replace with companion context.
  // These questions have a clear factual intent; companion framing would be confusing.
  if (/(운행|운영|열었|오픈|마감|비 오|날씨|기상|사진|찍어|찍을|포토|얼마나|걸려|요금|입장|가격)/.test(msg)) {
    // PHX-SOUL-QA-001 RC1: 장소명이 메시지에 있으면 장소를 다시 묻지 않는다.
    const _namedPlaces = _detectPlacesInMessage(msg);
    if (_namedPlaces.length === 1) {
      return `${_placeNameKo(_namedPlaces[0])}에 대해 어떤 게 궁금하신가요? 관람시간, 운영시간, 주차처럼 구체적으로 물어봐 주시면 답해 드릴게요.`;
    }
    return '더 정확히 알아볼게요. 어느 장소에 대해 궁금하신가요?';
  }

  // Comparison intent — criterion is present but comparison targets are missing.
  // "어디가 더 편해?" → criterion="편함", targets=missing.
  // Do NOT discard the criterion with a generic companion greeting.
  // Do NOT invent comparison targets.
  if (/(어디가 더|어디가 편한|더 편해|더 편한|어느 쪽이 더|어느 곳이 더)/.test(msg)) {
    const isComfortComparison = /(편해|편한|편안|쉬워|수월)/.test(msg);
    if (isComfortComparison) {
      const companionPrefix = pt === 'family_elderly' ? '부모님이 ' : '';
      return `어디와 어디를 비교해드릴까요?\n${companionPrefix}더 편하게 다녀올 수 있는 곳을 기준으로 비교해볼게요.`;
    }
    return '어디와 어디를 비교해드릴까요?\n비교해드릴 장소를 알려주시면 바로 살펴볼게요.';
  }

  // Companion-aware generic fallback
  if (pt === 'family_with_kids') {
    return '아이와 함께하는 여행이시군요.\n어떤 경험을 찾고 계신지 조금 더 말씀해 주실 수 있나요?';
  }
  if (pt === 'couple') {
    return '둘이 함께하는 여행이시군요.\n어디를 가고 싶으신지, 또는 일정 도움이 필요하신가요?';
  }
  if (pt === 'family_elderly') {
    return '부모님과 함께하는 여행이시군요.\n어떤 도움이 필요하신가요?';
  }

  return `${CITY_DISPLAY_NAME} 여행을 더 잘 도와드릴 수 있도록, 어떤 여행을 계획하고 계신지 말씀해 주세요.`;
}

function _generateSoulMessage(soulContext, status, message, quoteCtx, currentPlaceCode = null, effectiveMobility = null, allPlaceWarnings = new Set(), messageOpts = {}) {
  const provenance = soulContext._provenance || {};
  const pt = soulContext.people_type;
  const timeMinutes = soulContext.time_available_minutes;
  const timeKnown = provenance.time_available_minutes !== 'UNKNOWN';
  const timeOfDay = soulContext.time_of_day;
  const pref = soulContext.preference_type;
  const budget = soulContext.budget_constraint;

  // Companion acknowledgement
  let companionLine;
  if (pt === 'family_elderly') companionLine = '부모님과 함께';
  else if (pt === 'family_with_kids') companionLine = '아이들과 함께';
  else if (pt === 'couple') companionLine = '둘이 함께';
  else if (pt === 'group') companionLine = '일행과 함께';
  else companionLine = null; // solo — omit companion line, use situation instead

  // Build situation line
  // Multi-day trips: time_of_day from GPT may reflect hotel "overnight" context,
  // not the user's desired activity time. Guard before timeOfDay check.
  let situationLine;
  if (_isMultiDayTrip(message)) {
    situationLine = companionLine
      ? `${companionLine} 여행이시군요.`
      : `${CITY_DISPLAY_NAME} 여행을 계획하고 계시군요.`;
  } else if (timeOfDay === 'night' || timeOfDay === 'evening') {
    situationLine = companionLine
      ? `${companionLine} 밤 시간이 남으셨군요.`
      : '밤에 시간이 남으셨군요.';
  } else if (pref === 'photo') {
    situationLine = companionLine
      ? `${companionLine} 사진 찍기 좋은 곳을 찾으시는군요.`
      : '사진 찍기 좋은 곳을 찾으시는군요.';
  } else if (budget === 'free' || budget === 'low') {
    situationLine = companionLine
      ? `${companionLine} 가볍게 즐길 수 있는 곳을 찾으시는군요.`
      : '부담 없이 즐길 수 있는 곳을 찾으시는군요.';
  } else if (timeKnown && timeMinutes) {
    // Exact hours+minutes — Math.round() overstates non-round values (e.g. 270 min → 4.5h → round 5h)
    const timeLabel = timeMinutes < 60
      ? `${timeMinutes}분`
      : timeMinutes % 60 === 0
        ? `${Math.floor(timeMinutes / 60)}시간`
        : `${Math.floor(timeMinutes / 60)}시간 ${timeMinutes % 60}분`;
    situationLine = companionLine
      ? `${companionLine} ${timeLabel} 정도 시간이 있으시군요.`
      : `${timeLabel} 정도 시간이 있으시군요.`;
  } else if (companionLine) {
    situationLine = `${companionLine} 여행이시군요.`;
  } else {
    situationLine = '지금 상황에 맞는 곳을 찾아볼게요.';
  }

  const mobilityConstraint = effectiveMobility || soulContext.mobility_constraint;
  const requestedCount = soulContext.requested_count;

  // C-4: Journey course — no booking context, explicit "코스 짜줘" intent.
  // _noBookingCtx: quoteCtx is always an object (extractQuoteContext never returns null),
  // so check hotel_code + leisure fields to detect "no journey started" state.
  // Uses R032 (낭만버스 2층버스 주간코스, yeosu.go.kr verified) as default half-day course.
  // C-3 guard: excludes "동선을 알려줘" vehicle-discovery queries via narrow pattern.
  const _isCourseIntent = /(코스|일정).*(짜줘|짜주세요|만들어줘|만들어주세요|구성해줘)/.test(message);
  const _noBookingCtx = !quoteCtx?.hotel_code && !quoteCtx?.leisure;
  if (_noBookingCtx && _isCourseIntent && status !== 'NO_RESULT' && _ROUTE_HALFDAY_DEFAULT && !currentPlaceCode) {
    const stops = (_ROUTE_HALFDAY_DEFAULT.stops || [])
      .filter(s => s.category !== 'TRANSPORT_HUB' && s.category !== 'ACCOMMODATION')
      .map(s => s.entity_name);
    return `여수 낭만버스 2층버스 주간 코스를 소개해드릴게요.\n${stops.join(' → ')}\n\n버스가 실제 경유하는 코스예요. 자차나 대중교통으로도 방문할 수 있어요.`;
  }

  // Fix 2: Narrow journey acknowledgement — grounded, only when both hotel+leisure resolved.
  // Acknowledges explicit resolved choices naturally. Does NOT enumerate every field.
  // Only fires for journey planning intent — NOT Discovery, NOT clarification.
  const HOTEL_NAME_KO   = { ramada: '라마다', kenny: '켄싱턴 호텔' };
  const LEISURE_NAME_KO = { cable: '케이블카' };
  if (quoteCtx && _isJourneyPlanningIntent(message) && status !== 'NO_RESULT' && status !== 'ERROR') {
    const hotelName   = quoteCtx.hotel_code ? (HOTEL_NAME_KO[quoteCtx.hotel_code] || null) : null;
    const leisureName = quoteCtx.leisure    ? (LEISURE_NAME_KO[quoteCtx.leisure]  || null) : null;
    if (hotelName && leisureName) {
      const base = `좋아요. ${hotelName}에서 묵고 ${leisureName}를 타는 일정으로 잡아볼게요.`;
      if (!quoteCtx.travel_date && /비용|얼마|가격|견적/.test(message)) {
        return `${base}\n날짜를 알려주시면 숙박비와 ${leisureName} 요금도 바로 계산해 드릴게요.`;
      }
      if (quoteCtx.travel_date && !quoteCtx.guest_count && /비용|얼마|가격|견적/.test(message)) {
        return `${base}\n몇 분이세요? 인원을 알려주시면 숙박비와 ${leisureName} 요금을 바로 계산해 드릴게요.`;
      }
      return base;
    }
    if (hotelName) {
      return `좋아요. ${hotelName} 일정으로 잡아볼게요.`;
    }
    if (leisureName) {
      return `좋아요. ${leisureName}를 포함해서 일정을 잡아볼게요.`;
    }
  }

  if (status === 'NO_RESULT') {
    // §97 M5: 우천 탐색인데 검증된 실내 장소가 없으면 장소를 만들지 않고 정보 부족을 안내한다.
    if (detectRainyIntent(message)) {
      return '비 오는 날 갈 수 있는 실내 장소 정보가 아직 충분히 확인되지 않았어요. 추천 장소를 만들지 않았어요. 방문 전 날씨와 시설 운영을 직접 확인해 주세요.';
    }
    return `${situationLine}\n조건에 맞는 장소를 찾지 못했어요. 시간이나 조건을 조정해보실래요?`;
  }

  // Fix 4: place-aware prefix for PARTIAL — reflect current Living Detail context
  const curPlaceNamePartial = currentPlaceCode ? (CURRENT_PLACE_KO[currentPlaceCode] || null) : null;
  const placePrefix = curPlaceNamePartial ? `${curPlaceNamePartial}에서 이어지는 여행이에요.` : null;

  // D6 soft clarification for UNKNOWN time (PARTIAL)
  if (status === 'PARTIAL') {
    // M4 (RC3 Q2): 실제 추천 후보가 없으면 "골라봤어요" 같은 추천 완료 표현을 쓰지 않는다 (장소 문맥 없는 일반 발견 요청만).
    if (messageOpts.hasCandidates === false && !currentPlaceCode) {
      return `${situationLine}\n아직 확인된 장소 후보가 없어요. 여행 지역이나 가고 싶은 분위기를 알려주시면 다시 찾아볼게요.`;
    }
    // Multi-day first: "1박2일" makes time_available clarification contradictory.
    if (_isMultiDayTrip(message)) {
      return placePrefix
        ? `${placePrefix}\n${CITY_DISPLAY_NAME}에서 가볼 만한 곳을 골라봤어요.`
        : `${situationLine}\n${CITY_DISPLAY_NAME}에서 가볼 만한 곳을 골라봤어요.`;
    }
    if (pref === 'photo') {
      const countNote = requestedCount ? `${requestedCount}곳 요청하셨는데, ` : '';
      const base = placePrefix ? `${placePrefix}\n${situationLine}` : situationLine;
      return `${base}\n${countNote}사진 찍기 좋은 곳 위주로 골라봤어요.`;
    }
    if (mobilityConstraint === 'low_walking') {
      const base = placePrefix ? `${placePrefix}\n${situationLine}` : situationLine;
      return `${base}\n걷기 부담이 적은 곳을 고르려 했는데, 지금 장소 데이터에 보행 난이도 정보가 없어요.\n방문 전 각 장소의 도보 거리를 꼭 확인해보세요.`;
    }
    // Fix 2: family_elderly + hyangiram (high difficulty) without mobility signal
    // → walking state is the decision-critical UNKNOWN, not time
    if (pt === 'family_elderly' && currentPlaceCode === 'hyangiram' && !mobilityConstraint) {
      return `${placePrefix || situationLine}\n이동 부담이 적은 곳으로 골라봤어요. 걷기 많이 힘드신가요?`;
    }
    if (timeOfDay === 'night' || timeOfDay === 'evening') {
      const base = placePrefix ? `${placePrefix}\n${situationLine}` : situationLine;
      return `${base}\n지금 갈 수 있는 야간 명소를 골라봤어요.`;
    }
    if (budget === 'free' || budget === 'low') {
      const base = placePrefix ? `${placePrefix}\n${situationLine}` : situationLine;
      return `${base}\n부담 적은 곳 위주로 골라봤는데, 입장료는 직접 확인이 필요해요.`;
    }
    // Companion category chip: family_elderly/family_with_kids/has_car without currentPlaceCode
    // → return recommendation message, skip time question (category click is a complete request)
    if (!currentPlaceCode) {
      if (pt === 'family_elderly') return `부모님과 함께 여행이시군요.\n부모님과 함께 둘러볼 만한 곳을 골라봤어요.`;
      if (pt === 'family_with_kids') return `아이들과 함께 여행이시군요.\n아이와 함께 즐길 수 있는 곳을 골라봤어요.`;
      // Guard: USER_EXPLICIT only — backward-compat default (null→true) must not trigger car intro
      if (soulContext.has_car === true && (soulContext._provenance || {}).has_car === 'USER_EXPLICIT') return `차를 가져오셨군요. 이동이 한결 자유롭겠어요.\n자차로 다니기 좋은 곳을 골라봤어요.`;
    }
    // M4 (RC3 Q2): 일정 요청인데 일정이 없으면, 장소 후보는 연결 미검증 후보로만 구분해 안내한다.
    // §58 4-D: 여정 요청, 또는 장소 문맥 없는 첫 방문 추천(어디부터)일 때만 연결 미검증 안내를 쓴다.
    const _firstVisitOnly = !currentPlaceCode && _isFirstVisitTripIntent(message) && !_isJourneyPlanningIntent(message);
    if (messageOpts.hasRoute !== true && (_isJourneyPlanningIntent(message) || _firstVisitOnly)) {
      const baseLine = placePrefix ? `${placePrefix}\n${situationLine}` : situationLine;
      const _askLine = _firstVisitOnly
        ? '당일 여행이신가요, 아니면 숙박하시나요?'
        : '시간이 얼마나 남으셨어요?';
      return `${baseLine}\n확인된 장소 후보를 알려드릴게요. 장소 사이의 도보 연결과 이동시간은 아직 확인되지 않았어요.\n${_askLine}`;
    }
    // Default PARTIAL — place-aware if current place known
    if (placePrefix) {
      return `${placePrefix}\n${situationLine}\n가볼 만한 곳을 골라봤어요.\n시간이 얼마나 남으셨어요?`;
    }
    return `${situationLine}\n가볼 만한 곳을 골라봤어요.\n시간이 얼마나 남으셨어요?`;
  }

  // SUCCESS — second line based on companion + situation
  // V0.1: Place-aware Discovery framing — acknowledge transition from current Living Detail page.
  const curPlaceName = currentPlaceCode ? (CURRENT_PLACE_KO[currentPlaceCode] || null) : null;
  const isDiscovery  = _isDiscoveryIntent(message);
  let secondLine;
  if (mobilityConstraint === 'low_walking') {
    secondLine = '걷기 부담이 적은 곳으로 골라봤는데, 보행 난이도 정보가 없어 방문 전 확인을 권장해요.';
  } else if (pt === 'family_elderly') {
    if (allPlaceWarnings.has('elderly_fit_unverified')) {
      // elderly_fit_unverified = 추천 태그 부재 (이동 경로 미확인이 아님)
      secondLine = '함께 둘러볼 만한 장소를 찾아봤어요. 일부 장소는 어르신 동반 방문 정보가 아직 확인되지 않았으니, 방문 전에 확인해 주세요.';
    } else {
      // 'elderly' 태그 존재 = 어르신 방문 사례 있음 (물리적 편의 확인 아님)
      secondLine = curPlaceName && isDiscovery
        ? `${curPlaceName} 다음으로 함께 둘러볼 만한 곳을 찾아봤어요.`
        : '함께 둘러볼 만한 곳을 찾아봤어요.';
    }
  } else if (pref === 'photo') {
    const countNote = requestedCount ? `${requestedCount}곳 ` : '';
    secondLine = `사진 잘 나오는 ${countNote}뷰 포인트를 골라봤어요.`;
  } else if (budget === 'free' || budget === 'low') {
    secondLine = '부담 적은 곳 위주로 골라봤는데, 입장료는 방문 전 확인을 권장해요.';
  } else if (timeOfDay === 'night' || timeOfDay === 'evening') {
    secondLine = '지금 가도 분위기 좋은 곳으로 골라봤어요.';
  } else {
    secondLine = curPlaceName && isDiscovery
      ? `${curPlaceName} 다음으로 갈 곳을 골라봤어요.`
      : '장소 사이 이동시간은 아직 확인되지 않아 계산에 넣지 않았어요.';
  }

  return `${situationLine}\n${secondLine}`;
}

// ─── Private: Result envelope ────────────────────────────────────────────────

function _buildResultEnvelope(request, tgResult, domainContext, status, soulHints = {}) {
  const constraints = [];
  if (
    status === 'PARTIAL' &&
    domainContext._domainFallbacks &&
    domainContext._domainFallbacks.includes('time_available_minutes')
  ) {
    constraints.push('시간 미확인 — 2시간 기준 DOMAIN_FALLBACK 적용');
  }

  const nextOptions = [];
  if (status === 'NO_RESULT') {
    nextOptions.push('시간 조건을 늘리면 더 많은 곳을 추천할 수 있어요');
    nextOptions.push('제약 조건을 변경해보세요');
  } else if (status === 'PARTIAL') {
    // Fix 2: Decision-critical question priority
    // family_elderly + high-difficulty place + no mobility signal → ask walking state first
    const { currentPlaceCode } = soulHints;
    if (domainContext.people_type === 'family_elderly' && currentPlaceCode === 'hyangiram' && !domainContext.mobility_constraint) {
      nextOptions.push('걷기 많이 힘드신가요?');
    } else {
      nextOptions.push('시간이 얼마나 남으셨어요?');
    }
  }

  let why;
  if (status === 'SUCCESS') {
    why = '여행 컨텍스트 기준으로 추천했어요';
  } else if (status === 'PARTIAL') {
    why = '시간을 2시간 기준으로 적용했어요 — 더 정확한 추천을 위해 시간을 알려주세요';
  } else if (status === 'NO_RESULT') {
    why = '현재 조건에 맞는 장소를 찾지 못했어요';
  } else {
    why = '서비스 처리 중 오류가 발생했어요';
  }

  return {
    request_id: request.request_id,
    sowon_id: request.sowon_id,
    capability: CAPABILITY,
    status,
    result: tgResult || {},
    why,
    confidence: null, // D11: Phase 1 — TRAVEL_INTELLIGENCE confidence semantics not defined
    source: SOURCE,
    constraints,
    valid_until: null,
    next_options: nextOptions,
    timestamp: new Date().toISOString()
  };
}

// ─── Private: Client payload ─────────────────────────────────────────────────

function _buildClientPayload(result, tgResult, whyDetails, soulMessage, sessionId, soulContext, sharedJourney, quoteResult, routeSkeleton) {
  // Derive presentation_mode from authoritative backend artifacts.
  // Priority: QUOTE_READY > ROUTE_READY > DISCOVERING
  // PLACE_KNOWLEDGE is set in _buildPlaceLookupClientPayload / _buildUnknownPlacePayload (never reaches here).
  const presentationMode = (() => {
    if (quoteResult && quoteResult.status === 'CALCULATED') return 'QUOTE_READY';
    if (routeSkeleton && routeSkeleton.days && routeSkeleton.days.length > 0) return 'ROUTE_READY';
    return 'DISCOVERING';
  })();

  return {
    // Backward-compatible — LumiTravelPage contract preserved
    session_id: sessionId,
    understood_context: {
      people_type: soulContext.people_type,
      time_available_minutes: soulContext.time_available_minutes,
      meal_context: soulContext.meal_context,
      companion_constraints: soulContext.companion_constraints,
      // Phase 2 additive
      time_of_day: soulContext.time_of_day || null,
      preference_type: soulContext.preference_type || null,
      budget_constraint: soulContext.budget_constraint || null,
      group_size: soulContext.group_size || null,
      requested_count: soulContext.requested_count || null,
      mobility_constraint: soulContext.mobility_constraint || null
    },
    places: (tgResult && tgResult.places) ? tgResult.places : [],
    why_details: whyDetails,
    message_ko: soulMessage,
    // Additive Protocol fields (forward-compatible — frontend ignores unknown fields)
    request_id: result.request_id,
    sowon_id: result.sowon_id,
    status: result.status,
    confidence: result.confidence,
    source: result.source,
    next_options: result.next_options,
    timestamp: result.timestamp,
    // Front-of-house Journey mode — controls which blocks the frontend renders as primary
    presentation_mode: presentationMode,
    // V0.2: Shared Journey context (SOUL preserves; domain only got minimum signals)
    shared_journey: sharedJourney || null,
    // Commerce: Route→Quote bridge result (null if not quotable)
    // COST/margin excluded by sanitizeForCustomer()
    quote: quoteResult || null,
    // MY ROUTE: deterministic skeleton (null for single-day trips)
    route: routeSkeleton || null,
    // JOURNEY COMPOSER V0: rich course blocks (place/transition/meal/cafe)
    // Previously dropped here — restored as additive field. null when not generated.
    course: (tgResult && tgResult.course) || null
  };
}

// ─── SOUL MINIMUM JOURNEY CONTINUITY V0.1 ─────────────────────────────────────
// 5 Decision Types within the current conversation session.
// Journey state: journey_ctx.conversation_journey — no new DB schema.
// Scope: cablecar / odongdo / hyangiram / marine_park / dolsan_nightscape / dolsan_daegyo.
// All physical_difficulty data read from DB via getPlaceByCode() — not hardcoded.

const _CONV_GOLDEN_KO = {
  odongdo: '오동도',
  cablecar: '케이블카',
  hyangiram: '향일암',
  marine_park: '종포해양공원',
  dolsan_nightscape: '돌산공원',
  dolsan_daegyo: '돌산대교',
  hamel_lighthouse: '하멜등대',
};

function _extractGoldenPlaceCode(message) {
  if (/오동도/.test(message)) return 'odongdo';
  if (/케이블카|케이블 카/.test(message)) return 'cablecar';
  if (/향일암/.test(message)) return 'hyangiram';
  if (/종포해양공원|해양공원/.test(message)) return 'marine_park';
  if (/돌산공원/.test(message)) return 'dolsan_nightscape';
  if (/돌산대교/.test(message)) return 'dolsan_daegyo';
  if (/하멜등대/.test(message)) return 'hamel_lighthouse';
  return null;
}

// Korean particle selector: afterConsonant vs afterVowel based on last character
function _koreanParticle(word, afterConsonant, afterVowel) {
  if (!word) return afterConsonant;
  const code = word.charCodeAt(word.length - 1) - 0xAC00;
  if (code < 0 || code > 11171) return afterConsonant;
  return code % 28 === 0 ? afterVowel : afterConsonant;
}

// Detection order: JOURNEY_MODIFY > CONSTRAINT_UPDATE > FEASIBILITY > JOURNEY_ADD > JOURNEY_PREFERENCE
function _detectJourneyDecisionType(message) {
  const msg = message || '';
  if (/(하나 빼|빼줘|빼주세요|제외해줘|하나만 빼|뭐 빼)/.test(msg)) return 'JOURNEY_MODIFY';
  if (/(걷는 건 힘|걷기 힘|걸으면 힘|힘들어하|다리 아|무릎 아|걷기 많이|많이 걷는)/.test(msg)) return 'CONSTRAINT_UPDATE';
  if (/(가능해|가능한가요|갈 수 있어|될까|가봐도 될|갈 수 있을까|가도 돼|가도 되|가도 될까|걸어도 돼|걸어도 되)/.test(msg)) return 'FEASIBILITY';
  if (/(도 탈래|도 갈래|도 넣어|탈래|도 타고|도 가볼까)/.test(msg)) return 'JOURNEY_ADD';
  if (/(먼저 가고 싶|가고 싶어|가고싶어)/.test(msg)) return 'JOURNEY_PREFERENCE';
  // Multi-place sequence: "케이블카 타고 향일암 갔다 올 거야" — user states an ordered visit plan
  if (/(갔다 올|갔다가|들렀다가|타고.*갔다)/.test(msg)) {
    const mentionedCodes = [...new Set(
      Object.entries(PLACE_ALIAS_MAP)
        .filter(([alias]) => msg.includes(alias))
        .map(([, code]) => code)
    )];
    if (mentionedCodes.length >= 2) return 'JOURNEY_MULTI_PLACE';
    if (mentionedCodes.length === 1) return 'JOURNEY_PREFERENCE';
  }
  return null;
}

function _readConvJourney(journeyCtx) {
  const cj = (journeyCtx && journeyCtx.conversation_journey) || null;
  if (!cj) return { places: [], constraints: {} };
  return { places: Array.isArray(cj.places) ? cj.places : [], constraints: cj.constraints || {} };
}

function _convJourneyPlace(convJourney, code) {
  return convJourney.places.find(p => p.code === code) || null;
}

function _convJourneyUpsertPlace(convJourney, code, update) {
  const existing = convJourney.places.find(p => p.code === code);
  if (existing) {
    return convJourney.places.map(p => p.code === code ? { ...p, ...update } : p);
  }
  return [...convJourney.places, { code, ...update }];
}

function _convJourneyRemovePlace(convJourney, code) {
  return { ...convJourney, places: convJourney.places.filter(p => p.code !== code) };
}

function _convJourneyIncludedKo(convJourney) {
  return convJourney.places
    .filter(p => p.status === 'included' || p.status === 'proposed')
    .map(p => {
      const ko = _CONV_GOLDEN_KO[p.code] || p.code;
      return p.status === 'proposed' ? `${ko}(검토중)` : ko;
    })
    .join(', ');
}

async function _handleJourneyDecision({ decisionType, message, soulContext, convJourney, journeyCtxForClar, sessionId, placeCodeHint }) {
  const placeCode = _extractGoldenPlaceCode(message) || placeCodeHint || null;
  const pt = soulContext.people_type;
  const hasLowWalking = convJourney.constraints.low_walking || false;

  let soulMsg = null;
  let nextOptions = [];
  let updatedConvJourney = { places: [...convJourney.places], constraints: { ...convJourney.constraints } };

  // A. JOURNEY_PREFERENCE
  if (decisionType === 'JOURNEY_PREFERENCE' && placeCode) {
    if (placeCode === 'lee_soon_shin_plaza') {
      // Living detail page context — not a journey destination. Provide place-aware response.
      if (pt === 'family_elderly') {
        soulMsg = '이순신광장은 야외 광장으로 부모님과 함께 천천히 걸으며 둘러보기 좋아요.\n거북선 외관을 가까이 볼 수 있어요. 이동 동선을 미리 확인해두시면 편하게 돌아보실 수 있어요.';
        nextOptions = ['주차는 어떻게 돼요?', '걷기 많이 힘드세요?'];
      } else if (pt === 'family_with_kids') {
        soulMsg = '이순신광장에는 거북선을 가까이서 볼 수 있는 공간이 있어요.\n아이와 함께 역사 이야기를 나누기 좋아요. 거북선 내부 관람 운영 여부는 현장에서 확인해보세요.';
        nextOptions = ['거북선 내부 관람 되나요?', '입장료는요?'];
      } else {
        soulMsg = '이순신광장을 여정에 넣어볼게요.\n역사 광장으로 거북선 외관을 볼 수 있어요. 미남크루즈나 2층버스 코스와도 잘 어울려요.';
        nextOptions = ['추가하고 싶은 곳이 있으신가요?'];
      }
      // Do not add lee_soon_shin_plaza to conversation journey — it is a living detail context.
    } else {
      const ko = _CONV_GOLDEN_KO[placeCode];
      const isFirst = updatedConvJourney.places.length === 0 || /먼저/.test(message);
      updatedConvJourney.places = _convJourneyUpsertPlace(updatedConvJourney, placeCode, {
        status: 'included', ...(isFirst ? { preference: 'first' } : {}),
      });
      if (placeCode === 'odongdo' && pt === 'family_elderly') {
        soulMsg = `${ko}를 여정에 넣을게요.\n방파제 길로 산책하기 좋아요. 부모님과 함께라면 걷는 거리와 쉬는 시간을 고려해 동선을 정해보세요.`;
        nextOptions = ['많이 걸어야 하나요?', '주차는 어떻게 돼요?'];
      } else if (placeCode === 'odongdo' && pt === 'family_with_kids') {
        soulMsg = `${ko}를 여정에 넣을게요.\n자연과 바다를 아이와 함께 즐기기 좋아요.`;
        nextOptions = ['얼마나 걸어요?'];
      } else if (placeCode === 'hyangiram' && pt === 'family_elderly') {
        soulMsg = `${ko}를 여정에 넣을게요.\n계단과 경사가 있는 장소예요. 이동에 어려운 부분이 있으세요?`;
        nextOptions = ['걷기 많이 힘드신가요?'];
      } else if (placeCode === 'hyangiram' && pt === 'family_with_kids') {
        soulMsg = `${ko}를 여정에 넣을게요.\n경사와 계단이 있어요. 아이와 함께라면 이동 여건을 미리 살펴보세요.`;
        nextOptions = ['걱정되는 부분 있어요?', '넣어줘'];
      } else {
        soulMsg = isFirst
          ? `${ko}를 첫 번째 장소로 넣을게요.\n추가하고 싶은 곳이 있으신가요?`
          : `${ko}를 여행에 넣을게요.\n추가하고 싶은 곳이 있으신가요?`;
        nextOptions = ['케이블카도 탈래', '향일암까지 가능해?'];
      }
    }
  }

  // B. JOURNEY_ADD
  else if (decisionType === 'JOURNEY_ADD' && placeCode) {
    const ko = _CONV_GOLDEN_KO[placeCode];
    // Level B: capture prior included places before upsert (proposal form — do not assert visits)
    const priorIncluded = updatedConvJourney.places.filter(p => p.status === 'included' && p.code !== placeCode);
    updatedConvJourney.places = _convJourneyUpsertPlace(updatedConvJourney, placeCode, { status: 'included' });
    const includedKo = _convJourneyIncludedKo(updatedConvJourney);
    soulMsg = `${ko}도 함께 넣을게요.\n지금까지: ${includedKo}.`;
    // Level B: emotional transition sentence — only when prior included place exists and both have confirmed roles
    const priorPlace = priorIncluded.length > 0 ? priorIncluded[priorIncluded.length - 1] : null;
    if (priorPlace) {
      const priorKnowledge = _PLACE_KNOWLEDGE[priorPlace.code];
      const nextKnowledge = _PLACE_KNOWLEDGE[placeCode];
      const priorRole = priorKnowledge && priorKnowledge.emotional_role;
      const nextRole = nextKnowledge && nextKnowledge.emotional_role;
      if (priorRole && nextRole && _SSOT_ROLE_PLACE.has(priorPlace.code) && _SSOT_ROLE_PLACE.has(placeCode)) {
        const priorKo = _CONV_GOLDEN_KO[priorPlace.code] || priorPlace.code;
        const priorShort = priorRole.split(/[\/·]/)[0].trim();
        const nextShort = nextRole.split(/[\/·]/)[0].trim();
        const uro = _koreanParticle(nextShort, '으로', '로');
        soulMsg += `\n${priorKo}의 ${priorShort}에서, ${ko}의 ${nextShort}${uro} 이어지는 여정이에요.`;
      }
    }
    nextOptions = ['향일암까지 가능해?', '다른 곳은요?'];
  }

  // C. FEASIBILITY
  else if (decisionType === 'FEASIBILITY' && placeCode) {
    const ko = _CONV_GOLDEN_KO[placeCode];
    const placeData = await _getCustomerPlace(placeCode);
    const difficulty = placeData ? placeData.physical_difficulty : null;

    if (_hasNightOrTimeExpr(message)) {
      // §97 M4: 시각·야간 표현이 있으면 방문 가능을 단정하지 않는다.
      soulMsg = _timedFeasibilitySafeText(placeCode, ko);
      nextOptions = ['방문일 확인 후 다시 물어볼게요'];
    } else if (placeCode === 'hyangiram') {
      if (difficulty === 'high') {
        if (pt === 'family_elderly' && !hasLowWalking) {
          soulMsg = `향일암 자체는 갈 수 있어요. 다만 계단이 가파른 구간이 있어요.\n부모님이 계단 오르내리기 불편하신 편인가요?`;
          nextOptions = [PU_HY_003_ASK_EXAMPLES[0], '괜찮으세요'];
        } else if (pt === 'family_elderly' && hasLowWalking) {
          soulMsg = `향일암은 계단이 가파른 구간이 있어요. 걷기 부담이 있으신 상황에서 무리가 될 수 있어요.\n일정에 넣되 당일 체력 상태를 보고 결정하시는 걸 권장해요.`;
          nextOptions = ['그래도 가볼게요', '그럼 빼줘'];
        } else {
          soulMsg = `향일암은 계단이 가파른 구간이 있어요. 체력에 따라 다를 수 있어요.\n일정에 넣어볼까요?`;
          nextOptions = ['네, 넣어주세요', '조금 더 생각해볼게요'];
        }
      } else if (!difficulty) {
        soulMsg = `향일암은 갈 수 있어요. 보행 난이도 정보가 충분하지 않아서 방문 전 확인을 권장해요.\n일정에 넣어볼까요?`;
        nextOptions = ['네, 넣어주세요'];
      } else {
        soulMsg = `향일암은 갈 수 있어요. 일정에 넣어볼까요?`;
        nextOptions = ['네, 넣어주세요'];
      }
      updatedConvJourney.places = _convJourneyUpsertPlace(updatedConvJourney, placeCode, { status: 'proposed' });
    } else {
      soulMsg = `${ko}는 가실 수 있어요.\n일정에 넣어볼까요?`;
      nextOptions = ['네, 넣어주세요'];
      updatedConvJourney.places = _convJourneyUpsertPlace(updatedConvJourney, placeCode, { status: 'proposed' });
    }
  }

  // D. CONSTRAINT_UPDATE
  else if (decisionType === 'CONSTRAINT_UPDATE') {
    updatedConvJourney.constraints.low_walking = true;
    const hya = _convJourneyPlace(updatedConvJourney, 'hyangiram');
    const includedKo = _convJourneyIncludedKo(updatedConvJourney);

    if (hya && (hya.status === 'proposed' || hya.status === 'included')) {
      soulMsg = `알겠어요. 걷기 부담을 줄이는 방향으로 볼게요.\n현재 일정: ${includedKo}.\n향일암은 계단이 가파른 구간이 있어서 부담이 될 수 있어요. 어떻게 할까요?`;
      nextOptions = ['향일암 빼줘', '그래도 가볼게요'];
    } else {
      const listStr = includedKo || '아직 없어요';
      soulMsg = `알겠어요. 걷기 부담이 적은 일정으로 생각할게요.\n현재 일정: ${listStr}.`;
      nextOptions = ['다른 장소 추가하기'];
    }
  }

  // E. JOURNEY_MODIFY
  else if (decisionType === 'JOURNEY_MODIFY') {
    const includedPlaces = updatedConvJourney.places.filter(p => p.status === 'included' || p.status === 'proposed');
    if (includedPlaces.length === 0) return { ok: false };

    const placeDetails = await Promise.all(
      includedPlaces.map(async p => {
        const data = await _getCustomerPlace(p.code);
        return { ...p, physical_difficulty: data ? data.physical_difficulty : null };
      })
    );

    let toRemove = null;
    if (hasLowWalking || pt === 'family_elderly') {
      toRemove = placeDetails.find(p => p.physical_difficulty === 'high')
        || placeDetails.find(p => p.status === 'proposed')
        || null;
    } else {
      toRemove = placeDetails.find(p => p.status === 'proposed') || null;
    }

    if (toRemove) {
      const removeKo = _CONV_GOLDEN_KO[toRemove.code] || toRemove.code;
      const remaining = includedPlaces.filter(p => p.code !== toRemove.code);
      const remainingKo = remaining.map(p => _CONV_GOLDEN_KO[p.code] || p.code).join(', ');
      updatedConvJourney = _convJourneyRemovePlace(updatedConvJourney, toRemove.code);

      let reason = '';
      if (toRemove.physical_difficulty === 'high' && (hasLowWalking || pt === 'family_elderly')) {
        reason = hasLowWalking
          ? '걷기 부담이 있는 상황에서 계단이 가파른 구간이 있어요'
          : '계단이 가파른 구간이 있어 부모님께 부담이 될 수 있어요';
      } else if (toRemove.status === 'proposed') {
        reason = '아직 확정되지 않은 장소예요';
      } else {
        reason = '현재 일정에서 가장 부담이 될 수 있어요';
      }

      const eul = _koreanParticle(removeKo, '을', '를');
      soulMsg = remainingKo
        ? `${removeKo}${eul} 빼겠어요. ${reason}.\n남은 일정: ${remainingKo}.`
        : `${removeKo}${eul} 빼겠어요. ${reason}.`;
      nextOptions = ['저녁엔 어디 가면 좋아?'];
    } else {
      const placeNames = includedPlaces.map(p => _CONV_GOLDEN_KO[p.code] || p.code).join(', ');
      soulMsg = `현재 일정: ${placeNames}.\n어떤 장소를 빼고 싶으신가요?`;
      nextOptions = includedPlaces.map(p => `${_CONV_GOLDEN_KO[p.code] || p.code} 빼기`).slice(0, 3);
    }
  }

  // F. JOURNEY_MULTI_PLACE — ordered multi-place visit ("케이블카 타고 향일암 갔다 올 거야")
  else if (decisionType === 'JOURNEY_MULTI_PLACE') {
    const seen = new Set();
    const orderedCodes = [];
    Object.keys(PLACE_ALIAS_MAP)
      .sort((a, b) => message.indexOf(a) - message.indexOf(b))
      .filter(a => message.includes(a))
      .forEach(a => {
        const code = PLACE_ALIAS_MAP[a];
        if (!seen.has(code)) { seen.add(code); orderedCodes.push(code); }
      });
    for (const code of orderedCodes) {
      updatedConvJourney.places = _convJourneyUpsertPlace(updatedConvJourney, code, { status: 'included' });
    }
    const placeNames = orderedCodes.map(c => _CONV_GOLDEN_KO[c] || c).join(' → ');
    const carNote = soulContext.has_car === true ? ' 차로 이동하시면 편하게 둘 다 보실 수 있어요.' : '';
    soulMsg = `${placeNames} 순서로 계획해볼게요.${carNote}\n다른 곳도 추가하거나 변경이 필요하시면 말씀해 주세요.`;
    nextOptions = ['이동 시간 알려줘', '다른 장소도 추가'];
  }

  if (!soulMsg) return { ok: false };

  return {
    ok: true,
    updatedConvJourney,  // returned to caller for a single awaited session write
    payload: {
      session_id: sessionId,
      understood_context: {
        people_type: soulContext.people_type || null,
        group_size: soulContext.group_size || null,
        mobility_constraint: updatedConvJourney.constraints.low_walking ? 'low_walking' : null,
      },
      places: [],
      why_details: [],
      message_ko: soulMsg,
      status: 'JOURNEY_CONTINUITY',
      presentation_mode: 'CLARIFICATION',
      quote: null,
      route: null,
      shared_journey: null,
      timestamp: new Date().toISOString(),
      next_options: nextOptions,
      conversation_journey: { places: updatedConvJourney.places, constraints: updatedConvJourney.constraints },
    }
  };
}

// ─── Public API ───────────────────────────────────────────────────────────────

async function _handleTravelRequestCore({ message, sessionId, hotelId, principal, explicit_context = {} }) {
  // PHX-SOUL-QA-001 §29 (Feature Flag와 무관): 식별자·인증정보가 제거되지 않으면 외부 LLM 호출 없이 안내만 반환한다.
  if (sanitizeForExternal(message).blocked) {
    return { ok: true, payload: {
      session_id: sessionId, understood_context: {}, places: [], why_details: [],
      message_ko: BLOCKED_NOTICE, status: 'PRIVACY_BLOCKED', intent: 'PRIVACY_BLOCKED',
      presentation_mode: 'DIRECT_RESPONSE', next_options: [], timestamp: new Date().toISOString(),
      shared_journey: null, quote: null, route: null,
    } };
  }
  // ─── G1 City Detection (runs before legacy Guard) ────────────────────────────
  let _skipLegacyGuard = false;
  {
    const cityDet = _detectCityCode(message);
    if (cityDet.role === 'ORIGIN_TO_YEOSU') {
      _skipLegacyGuard = true;    // 여수 목적지 확정 — 레거시 Guard 건너뜀
    } else if (!cityDet.is_supported) {
      if (cityDet.role === 'UNSUPPORTED_PRIMARY')
        return _buildUnsupportedCityPayload(cityDet.detected_city_name || '해당 지역', sessionId);
      if (cityDet.role === 'AMBIGUOUS') return _buildAmbiguousCityPayload(sessionId);
    }
  }
  // ─────────────────────────────────────────────────────────────────────────────

  // ─── City Context Safety Guard V0.1 (코드 무수정) ────────────────────────────
  // Intercepts unsupported-city requests before PLACE_LOOKUP or DISCOVERY paths.
  // Must be the first gate — DISCOVERY_OVERRIDES includes "하고 싶" which would otherwise
  // bypass PLACE_LOOKUP and silently route "순천에서 하루 보내고 싶어" to Yeosu results.
  if (!_skipLegacyGuard) {
    const cityIntent = _classifyCityIntent(message);
    if (cityIntent === 'UNSUPPORTED_PRIMARY') {
      const detectedCity = UNSUPPORTED_CITY_KO.find(c => message.includes(c)) || '해당 지역';
      return _buildUnsupportedCityPayload(detectedCity, sessionId);
    }
    if (cityIntent === 'MULTI_CITY_REQUEST') return _buildMultiCityPayload(sessionId);
    if (cityIntent === 'AMBIGUOUS')          return _buildAmbiguousCityPayload(sessionId);
  }
  // ─────────────────────────────────────────────────────────────────────────────

  // ─── PHX-SOUL-QA-001 Phase 1: 질문 Intent 분리 (REPAIR) ─────────────────────
  // 기존 Discovery / Journey / PSQ 경로는 건드리지 않고, 명확한 경우만 먼저 분기한다.
  if (_isPreviousTurnReference(message)) {
    return { ok: true, payload: _buildContextUnavailablePayload(sessionId) };
  }
  // §109: 방문시간 판단 고객 답변. 장소·경험 + 날짜/시각/지금/오늘 + 이용 가능 질문에만 답하고, 그 밖(식당·우천·일반 추천)은 null 로 기존 경로에 맡긴다.
  const _visitTimeAnswer = buildVisitTimeAnswer(message);
  if (_visitTimeAnswer) {
    return { ok: true, payload: { session_id: sessionId, understood_context: {}, places: [], why_details: [], message_ko: _visitTimeAnswer.text, status: 'PLACE_SPECIFIC_QUERY', presentation_mode: 'PLACE_KNOWLEDGE', quote: null, route: null, shared_journey: null, timestamp: new Date().toISOString(), next_options: [] } };
  }
  // §97 M6/K1: 오동도 음악분수 질문은 관광지 시설 질문이다 (식당 '저녁' 오인식 방지).
  if (_isOdongdoFountainQuestion(message)) {
    return { ok: true, payload: { session_id: sessionId, understood_context: {}, places: [], why_details: [], message_ko: _buildOdongdoFountainAnswer(message), status: 'PLACE_SPECIFIC_QUERY', presentation_mode: 'PLACE_KNOWLEDGE', quote: null, route: null, shared_journey: null, timestamp: new Date().toISOString(), next_options: [] } };
  }
  // 카페 요청: 현재 장소 화면(place_code)의 PSQ 질문은 기존 PSQ 경로가 처리한다.
  // §81: 머먹지 식당 질문 (결정적 파싱, LLM 미사용). 관광지·코스·카페 질문은 기존 경로.
  if (!(explicit_context && explicit_context.place_code)
      && munmeokjiIntent.isMunmeokjiFoodQuestion(message)
      && _detectPlacesInMessage(message).length === 0) {
    const _mkNow = new Date();
    const _mkVisit = munmeokjiIntent.parseVisit(message, _mkNow);
    const _mkRows = await travelGuideService._getRestaurants('KR', 'YEOSU', _mkVisit.slot || 'lunch');
    return {
      ok: true,
      payload: buildMunmeokjiAnswer({ sessionId, message, rows: _mkRows, now: _mkNow, devPreview: isDevPreviewEnabled() }),
    };
  }
  if (!(explicit_context && explicit_context.place_code) && _isCafeQuestion(message)) {
    if (_isSeaViewCafeQuestion(message)) {
      return { ok: true, payload: _buildSeaViewCafePayload(sessionId, message) };
    }
    return { ok: true, payload: _buildCafeNotSupportedPayload(sessionId) };
  }
  {
    const _qaCodes = _detectPlacesInMessage(message);
    // 중앙시장은 Founder 정책 B에 따라 기존 경로에서만 처리한다.
    const _qaBlocked = _qaCodes.includes('jungang_market') || _isJourneyPlanningIntent(message) || _isRecommendationRequest(message);
    if (!_qaBlocked && _qaCodes.length === 1 && (_isStayTimeQuestion(message) || _isHoursQuestion(message))) {
      const _qaPlace = await _getCustomerPlace(_qaCodes[0]).catch(() => null);
      const _qaKind = _timeIntentKind(message) === 'STAY' ? 'STAY' : 'HOURS';
      return { ok: true, payload: _buildPlaceInfoPayload(_qaCodes[0], _qaPlace, sessionId, _qaKind, message) };
    }
  }
  // ─────────────────────────────────────────────────────────────────────────────

  // PLACE_LOOKUP DETECTION (deterministic, pre-GPT)
  // Exact/alias match → skip ranking. Unknown → PLACE_UNKNOWN (no substitution).
  // UI-001: chip place_code supplements when text has no alias but message has a lookup/suitability verb.
  // Text alias always wins over chip (Principle 1 of contract).
  let placeLookup = _detectPlaceLookupIntent(message);
  // §97 M1: 장소명 + 요금·입장료·운영 시각 질문은 장소 소개가 아니라 장소별 이용정보 (PSQ) 경로로 보낸다.
  if (placeLookup.isPlaceLookup && /(요금|입장료|이용료|탑승료|가격|얼마|몇 시|언제까지|마감|운영시간|운행시간|막차)/.test(message)) {
    placeLookup = { isPlaceLookup: false };
  }
  // PSQ guard: if message has specific operational intent (주차, 요금, 운영…), let PSQ handle it
  // rather than promoting to PLACE_LOOKUP. Prevents "주차와 이동 동선을 알려줘" from getting a
  // generic place-info response instead of the targeted parking guardrail.
  if (!placeLookup.isPlaceLookup && explicit_context.place_code && !DISCOVERY_OVERRIDES.test(message)
      && !_isPlaceSpecificQuery(message)) {
    const hasVerb = MEDIUM_LOOKUP.test(message) || STRONG_LOOKUP.test(message);
    if (hasVerb) {
      placeLookup = {
        isPlaceLookup: true,
        resolvedCode: explicit_context.place_code,
        isSuitabilityQuery: SUITABILITY_LOOKUP.test(message),
        source: 'EXPLICIT_CONTEXT',
      };
    }
  }

  if (placeLookup.isPlaceLookup) {
    if (placeLookup.resolvedCode) {
      // Founder decision 2026-10-15 Policy B: 중앙시장 직접 질문 차단 — 관광지 소개 금지
      if (placeLookup.resolvedCode === 'jungang_market') {
        return { ok: true, payload: _buildJungangPolicyNotice(sessionId) };
      }
      const place = await _getCustomerPlace(placeLookup.resolvedCode);
      if (place) {
        // Judgment V0.1 — only for suitability queries (어때?/괜찮아? etc.), not informational (알려줘)
        let judgedContext = null;
        if (placeLookup.isSuitabilityQuery) {
          // Traveler context precedence: current message text > chip > persisted session > null
          const msgPeople = _extractPeopleLightweight(message);
          let people_type = msgPeople.people_type;
          let companion_has_elderly = msgPeople.companion_has_elderly;
          // UI-001: chip supplement (text > chip > session)
          if (!people_type && explicit_context.people_type) {
            people_type = explicit_context.people_type;
            companion_has_elderly = (explicit_context.people_type === 'family_elderly');
          }
          if (!people_type) {
            try {
              const sd = await sessionService.getSession(sessionId);
              const stored = sd && sd.journey_ctx && sd.journey_ctx.traveler_profile;
              if (stored) {
                if (stored.people_type) people_type = stored.people_type;
                if (stored.companion_has_elderly != null) companion_has_elderly = stored.companion_has_elderly;
              }
            } catch (_) {}
          }
          judgedContext = _judgePlaceLookup(place, people_type, companion_has_elderly);
        }
        return { ok: true, payload: _buildPlaceLookupClientPayload(place, sessionId, judgedContext) };
      }
    }
    return { ok: true, payload: _buildUnknownPlacePayload(placeLookup.placeName, sessionId) };
  }

  // ─── Short Operational Query Gate V0.1 ────────────────────────────────────────
  // Intercepts short place-specific operational keywords (주차/요금/etc.) when NO
  // place context is available (MuyojeongHomePage). Returns CLARIFICATION asking
  // which place the user means — avoids HTTP 400 from contextExtraction length guard.
  // Messages with explicit place_code fall through to PSQ gate at line ~2343.
  if (!explicit_context.place_code && SHORT_OPERATIONAL_RE.test(message.trim())) {
    return _buildPlaceContextClarificationPayload(message.trim(), sessionId);
  }
  // ─────────────────────────────────────────────────────────────────────────────

  // ─── COMMERCE FOLLOW-UP (pre-GPT, uses stored journey_ctx) ──────────────────
  // "이 정도면 얼마야?", "견적 보여줘" etc. — never routes to DISCOVERY.
  // Merges stored Journey with explicit message overrides (message wins on conflict).
  // Guard: explicit place_code means user is asking about current place price, not journey quote.
  if (_isCommerceFollowUpIntent(message) && !explicit_context.place_code && _detectPlacesInMessage(message).length === 0) {
    let journeyCtx = null;
    try {
      const sessionCtx = await sessionService.getSession(sessionId);
      journeyCtx = sessionCtx && sessionCtx.journey_ctx ? sessionCtx.journey_ctx : null;
    } catch (_) {}

    if (!journeyCtx) {
      // No journey context at all → ask for minimum to build a quote
      return {
        ok: true,
        payload: _buildClarificationPayload(sessionId,
          '견적을 만들어드릴게요. 여행 인원과 숙소가 정해졌나요?'
        )
      };
    }

    // Merge stored context with explicit message overrides
    const msgCtx = quoteContextService.extractQuoteContext(message, {});
    const mergedCtx = _mergeJourneyQuoteCtx(journeyCtx, msgCtx);

    // No hotel in either stored or message → can't quote; ask for hotel
    if (!mergedCtx.hotel_code) {
      return {
        ok: true,
        payload: _buildClarificationPayload(sessionId,
          '어느 숙소로 견적을 드릴까요? 라마다 또는 켄싱턴 호텔 중 선택해주세요.'
        )
      };
    }

    // Hotel known but date unknown → ask for date (needed for room pricing)
    if (!mergedCtx.travel_date) {
      return {
        ok: true,
        payload: _buildClarificationPayload(sessionId,
          '여행 날짜를 알려주시면 정확한 견적을 계산해 드릴게요.'
        )
      };
    }

    // All required fields present → compute quote
    const guestCount = mergedCtx.guest_count || 2;
    mergedCtx.guest_count = guestCount;
    const complexCheck = quoteContextService.isComplexGroupHotel(mergedCtx, message);
    let quoteResult;
    if (complexCheck.complex) {
      quoteResult = { status: 'PENDING_HUMAN_QUOTE', reason: complexCheck.reason };
    } else {
      const raw = quoteEngine.calculateQuote(quoteContextService.buildQuoteInput(mergedCtx));
      if (raw.success) {
        const clean = quoteEngine.sanitizeForCustomer(raw);
        clean.status = 'CALCULATED';
        quoteResult = clean;
      } else {
        quoteResult = { status: 'CALCULATION_ERROR', error: raw.error };
      }
    }

    return {
      ok: true,
      payload: {
        session_id: sessionId,
        understood_context: { group_size: guestCount },
        places: [],
        why_details: [],
        message_ko: '견적을 계산했어요.',
        status: 'QUOTE_READY',
        presentation_mode: 'QUOTE_READY',
        quote: quoteResult,
        route: null,
        shared_journey: null,
        timestamp: new Date().toISOString(),
        next_options: [],
      }
    };
  }

  // ─── DATE PROVISION FOLLOW-UP ─────────────────────────────────────────────
  // Handles user providing a date in direct response to SOUL's date-ask.
  // Fires ONLY when stored journey_ctx has hotel_code but no travel_date.
  if (_isDateProvisionMessage(message)) {
    let storedCtx = null;
    try {
      const sessionData = await sessionService.getSession(sessionId);
      storedCtx = sessionData && sessionData.journey_ctx ? sessionData.journey_ctx : null;
    } catch (_) {}

    if (storedCtx && storedCtx.hotel_code && !storedCtx.travel_date) {
      const extractedDate = quoteContextService._extractDate(message);
      if (extractedDate) {
        const mergedCtx = {
          hotel_code:  storedCtx.hotel_code,
          leisure:     storedCtx.leisure_code || null,
          guest_count: storedCtx.guest_count  || 2,
          travel_date: extractedDate,
          region:      'yeosu',
        };

        let quoteResult = null;
        const complexCheck = quoteContextService.isComplexGroupHotel(mergedCtx, message);
        if (complexCheck.complex) {
          quoteResult = { status: 'PENDING_HUMAN_QUOTE', reason: complexCheck.reason };
        } else if (quoteContextService.isQuotable(mergedCtx)) {
          const raw = quoteEngine.calculateQuote(quoteContextService.buildQuoteInput(mergedCtx));
          if (raw.success) {
            const clean = quoteEngine.sanitizeForCustomer(raw);
            clean.status = 'CALCULATED';
            quoteResult = clean;
          } else {
            quoteResult = { status: 'CALCULATION_ERROR', error: raw.error };
          }
        }

        // Rebuild route skeleton with confirmed date — LOCKED items only (no fresh TG call)
        let routeSkeleton = null;
        if (isRouteSkeletonEnabled()) try { // §52 gate: OFF → skeleton not built (pre-RC3 path)
          const { buildSkeleton } = require('./routeSkeletonService');
          routeSkeleton = buildSkeleton({
            start_date:     extractedDate,
            hotel_code:     mergedCtx.hotel_code,
            leisure_code:   mergedCtx.leisure,
            leisure_source: 'USER_SELECTED',
            guest_count:    mergedCtx.guest_count,
            candidates:     [],
            nights:         storedCtx.nights || 1,
          });
        } catch (err) {
          console.error('[DATE_PROVISION_SKELETON_ERROR]', err.message);
        }

        // Persist confirmed date into session journey_ctx
        sessionService.updateJourneyContext(sessionId, {
          ...storedCtx,
          travel_date: extractedDate,
        }).catch(err => console.error('[DATE_PROVISION_CTX_WRITE]', err.message));

        const presentationMode = (quoteResult && quoteResult.status === 'CALCULATED') ? 'QUOTE_READY' : 'ROUTE_READY';
        const soulMsg = (quoteResult && quoteResult.status === 'CALCULATED')
          ? '날짜를 확인했어요. 숙박비와 케이블카 요금을 계산했어요.'
          : '날짜를 확인했어요.';

        return {
          ok: true,
          payload: {
            session_id: sessionId,
            understood_context: { group_size: mergedCtx.guest_count },
            places: [],
            why_details: [],
            message_ko: soulMsg,
            status: presentationMode,
            presentation_mode: presentationMode,
            quote: quoteResult,
            route: routeSkeleton,
            shared_journey: null,
            timestamp: new Date().toISOString(),
            next_options: [],
          }
        };
      }
    }
  }

  // ─── GUEST COUNT PROVISION FOLLOW-UP ─────────────────────────────────────
  // Handles user providing headcount in direct response to SOUL's count-ask.
  // Fires ONLY when stored journey_ctx has hotel_code + travel_date but no guest_count.
  if (_isGuestCountProvisionMessage(message)) {
    let storedCtx = null;
    try {
      const sessionData = await sessionService.getSession(sessionId);
      storedCtx = sessionData && sessionData.journey_ctx ? sessionData.journey_ctx : null;
    } catch (_) {}

    if (storedCtx && storedCtx.hotel_code && storedCtx.travel_date && !storedCtx.guest_count) {
      const extractedCount = quoteContextService._extractGuestCount(message, {});
      if (extractedCount && extractedCount >= 1) {
        const mergedCtx = {
          hotel_code:  storedCtx.hotel_code,
          leisure:     storedCtx.leisure_code || null,
          guest_count: extractedCount,
          travel_date: storedCtx.travel_date,
          region:      'yeosu',
        };

        let quoteResult = null;
        const complexCheck = quoteContextService.isComplexGroupHotel(mergedCtx, message);
        if (complexCheck.complex) {
          quoteResult = { status: 'PENDING_HUMAN_QUOTE', reason: complexCheck.reason };
        } else if (quoteContextService.isQuotable(mergedCtx)) {
          const raw = quoteEngine.calculateQuote(quoteContextService.buildQuoteInput(mergedCtx));
          if (raw.success) {
            const clean = quoteEngine.sanitizeForCustomer(raw);
            clean.status = 'CALCULATED';
            quoteResult = clean;
          } else {
            quoteResult = { status: 'CALCULATION_ERROR', error: raw.error };
          }
        }

        // Rebuild route skeleton with confirmed guest_count
        let routeSkeleton = null;
        if (isRouteSkeletonEnabled()) try { // §52 gate: OFF → skeleton not built (pre-RC3 path)
          const { buildSkeleton } = require('./routeSkeletonService');
          routeSkeleton = buildSkeleton({
            start_date:     mergedCtx.travel_date,
            hotel_code:     mergedCtx.hotel_code,
            leisure_code:   mergedCtx.leisure,
            leisure_source: 'USER_SELECTED',
            guest_count:    mergedCtx.guest_count,
            candidates:     [],
            nights:         storedCtx.nights || 1,
          });
        } catch (err) {
          console.error('[GUEST_COUNT_PROVISION_SKELETON_ERROR]', err.message);
        }

        // Persist confirmed guest_count into session journey_ctx
        sessionService.updateJourneyContext(sessionId, {
          ...storedCtx,
          guest_count: extractedCount,
        }).catch(err => console.error('[GUEST_COUNT_PROVISION_CTX_WRITE]', err.message));

        const presentationMode = (quoteResult && quoteResult.status === 'CALCULATED') ? 'QUOTE_READY' : 'ROUTE_READY';
        const soulMsg = (quoteResult && quoteResult.status === 'CALCULATED')
          ? `${extractedCount}명 확인했어요. 숙박비와 케이블카 요금을 계산했어요.`
          : `${extractedCount}명 확인했어요.`;

        return {
          ok: true,
          payload: {
            session_id: sessionId,
            understood_context: { group_size: extractedCount },
            places: [],
            why_details: [],
            message_ko: soulMsg,
            status: presentationMode,
            presentation_mode: presentationMode,
            quote: quoteResult,
            route: routeSkeleton,
            shared_journey: null,
            timestamp: new Date().toISOString(),
            next_options: [],
          }
        };
      }
    }
  }

  // PHX-SOUL-QA-001 H2 (Hybrid V1, 기본 비활성): 혜택 문의와 실시간 운행 문의는 검증된 사실만 추출 없이 답한다.
  if (isHybridV1Enabled()) {
    const _fpCodes = _detectPlacesInMessage(message);
    const _fp = classifyFastPath(message, _fpCodes.length);
    if (_fp === 'BENEFIT') {
      return { ok: true, payload: _buildFastPathPayload(sessionId, 'BENEFIT_NOT_CONFIRMED', 'BENEFIT_INQUIRY',
        '확인된 공식 혜택 정보를 찾지 못했어요. 혜택 여부는 소원패스 공식 안내나 현장에서 확인해 주세요.') };
    }
    if (_fp === 'LIVE') {
      const _lc = _fpCodes[0];
      const _lk = _PLACE_KNOWLEDGE[_lc] || {};
      const _lname = _placeNameKo(_lc);
      const _lhours = _lk.hours_ko ? `운영시간은 ${_lk.hours_ko}예요.` : '운영시간은 확인되지 않았어요.';
      const _lphone = _lk.phone ? ` 현장 운행 상황은 ${_lk.phone}으로 확인해 주세요.` : '';
      return { ok: true, payload: _buildFastPathPayload(sessionId, 'LIVE_UNAVAILABLE', 'LIVE_STATUS_INQUIRY',
        `${_lname}의 지금 운행 여부는 실시간 정보가 없어서 확인할 수 없어요. ${_lhours}${_lphone}`) };
    }
  }

  // PHX-SOUL-QA-001 H1 (Hybrid V1, 기본 비활성): 인사·공감·일반 상식은 조건 추출 없이 직접 답한다.
  // 장소·도시·PSQ·여정 게이트를 통과한 뒤에만 도달하므로 기존 게이트 순서는 바뀌지 않는다.
  if (isHybridV1Enabled() && !_isPreviousTurnReference(message)
      && !detectRainyIntent(message) && classifyDirect(message, _detectPlacesInMessage(message).length)) { // §117: 우천 관광지 질문은 일반 LLM 조언으로 우회하지 않는다
    const directText = await generateDirectReply(message);
    if (directText) {
      return { ok: true, payload: {
        session_id: sessionId,
        understood_context: {},
        places: [],
        why_details: [],
        message_ko: directText,
        status: 'DIRECT_RESPONSE',
        intent: 'DIRECT',
        presentation_mode: 'DIRECT_RESPONSE',
        next_options: [],
        timestamp: new Date().toISOString(),
        shared_journey: null,
        quote: null,
        route: null,
      } };
    }
    // LLM 실패 시 기존 흐름으로 되돌린다 (재질문을 새로 만들지 않음).
  }

  // PHX-SOUL-QA-001 Adaptive General Advice (Hybrid V1, 기본 비활성): 규칙이 놓친 일반 여행 조언만 LLM 1회로 분류·답변한다.
  // GENERAL_ANSWER일 때만 직접 답하고, 그 외 route나 실패는 기존 흐름으로 넘긴다. 응답은 라우트에서 가드를 거친다.
  if (isHybridV1Enabled() && !_isPreviousTurnReference(message)
      && !detectRainyIntent(message) && eligibleForAdaptive(sanitizeForExternal(message).text, _detectPlacesInMessage(message).length)) { // §117: 우천 관광지 질문은 일반 LLM 조언으로 우회하지 않는다
    const _ad = await adaptiveGeneralAnswer(message);
    if (_ad && _ad.route === 'GENERAL_ANSWER' && _ad.answer) {
      return { ok: true, payload: {
        session_id: sessionId,
        understood_context: {},
        places: [],
        why_details: [],
        message_ko: _ad.answer,
        status: 'DIRECT_RESPONSE',
        intent: 'GENERAL_ADVICE',
        presentation_mode: 'DIRECT_RESPONSE',
        next_options: [],
        timestamp: new Date().toISOString(),
        shared_journey: null,
        quote: null,
        route: null,
      } };
    }
  }

  // UNDERSTAND + SHARED JOURNEY EXTRACTION (parallel — independent AI calls)
  const [understandResult, sharedJourney] = await Promise.all([
    _understand(message, { placeCode: explicit_context && explicit_context.place_code }),
    _extractSharedJourney(message)
  ]);

  if (!understandResult.ok) {
    return { ok: false, httpStatus: 400, error: understandResult.error };
  }
  // UI-001: apply chip supplement after GPT extraction.
  // Text (USER_EXPLICIT) always wins; chip fills only UNKNOWN/non-explicit fields.
  let { soulContext } = understandResult;
  soulContext = _applyExplicitContextChip(soulContext, explicit_context);
  // §58 4-C: 명시되지 않은 solo 를 확정하지 않는다 (세션 명시 동반 정보는 아래 병합에서 보존)
  soulContext = _guardUnconfirmedSolo(soulContext, message);

  // GROUP QUOTE ROUTING — 5+ people with cost/quote intent → human consultation
  if (_isGroupQuoteRequest(soulContext)) {
    const quoteMessage = _buildGroupQuoteMessage(soulContext);
    const payload = {
      session_id: sessionId,
      understood_context: {
        people_type: soulContext.people_type,
        time_available_minutes: soulContext.time_available_minutes,
        meal_context: soulContext.meal_context,
        companion_constraints: soulContext.companion_constraints,
        group_size: soulContext.group_size
      },
      places: [],
      why_details: [],
      message_ko: quoteMessage,
      status: 'GROUP_CONSULTATION_REQUIRED',
      next_options: [`${CITY_DISPLAY_NAME} 관광지 먼저 둘러보기`],
      group_size: soulContext.group_size,
      timestamp: new Date().toISOString(),
      shared_journey: sharedJourney || null
    };
    return { ok: true, payload };
  }

  // ─── DISCOVERY GATE ──────────────────────────────────────────────────────────
  // Travel Intelligence fires ONLY on positive discovery or journey-planning intent.
  // Everything else → SOUL clarification. SOUL never goes silent.
  //
  //   DISCOVERY  = "추천해줘", "어디 갈까?", "갈 만한 곳" (positive verb/phrase required)
  //   JOURNEY    = "1박2일 일정 짜줘" → handled by skeleton gate inside Travel Intelligence
  //   EVERYTHING ELSE → clarification with meaningful message_ko
  //
  // DO NOT add negative exclusion patterns. Absence of positive evidence = no Discovery.
  // §58 4-B: 여수·여행 문맥의 첫 방문 추천 (장소 문맥 없는 요청만)
  const needsTravelIntelligence = _isDiscoveryIntent(message) || _isJourneyPlanningIntent(message)
    || (!explicit_context.place_code && _isFirstVisitTripIntent(message));

  if (!needsTravelIntelligence) {
    // Issue B: Bypass DISCOVERY GATE for pending course time provisions.
    // When pending_course_awaiting_time=true and message is a clear time response
    // ("8시간", "하루" etc.), skip the non-discovery path and route to Travel Intelligence.
    // This reads the session once here; the profile section reads it again at line ~2967.
    // Two reads are acceptable — this path fires only on the narrow bypass condition.
    nonDiscovery: {
      if (_isCoursePendingTimeProvision(message)) {
        try {
          const _bypassSd = await sessionService.getSession(sessionId);
          if (_bypassSd?.journey_ctx?.pending_course_awaiting_time === true) {
            break nonDiscovery; // skip non-discovery path → fall through to Travel Intelligence
          }
        } catch (_) {}
      }

    // Load journey_ctx for context-aware clarification (known-field suppression)
    let journeyCtxForClar = null;
    try {
      const sessionCtx = await sessionService.getSession(sessionId);
      journeyCtxForClar = sessionCtx && sessionCtx.journey_ctx ? sessionCtx.journey_ctx : null;
    } catch (_) {}

    // Traveler Profile Continuity: enrich soulContext from persisted profile BEFORE any gate uses it.
    // A non-companion turn ("차 가져가") must not overwrite an already-known explicit people_type.
    // Precedence: CURRENT USER_EXPLICIT > PERSISTED USER_EXPLICIT > CURRENT default/unknown.
    // _applyPersistedTravelerProfile is idempotent: if current turn already has USER_EXPLICIT, stored is ignored.
    const _earlyStoredProfile = (journeyCtxForClar && journeyCtxForClar.traveler_profile) || null;
    if (_earlyStoredProfile) {
      soulContext = _applyPersistedTravelerProfile(soulContext, _earlyStoredProfile);
    }

    // ── Place-Specific Query Gate (V0.1) — intercept before CLARIFICATION ────────
    // Handles operational/factual questions about the CURRENT place (place_code required).
    // Examples: 왕복이 나아?, 비 오면?, 휠체어 탈 수 있어?, 얼마나 걸려?, 얼마야?
    // Placed after Journey Decision Gate setup but before generic CLARIFICATION.
    // soulContext is already enriched with persisted traveler profile at this point.
    // Text alias wins over current page: "케이블카는 얼마야?" on Odongdo → cablecar PSQ.
    let _psqPlaceCode = explicit_context && explicit_context.place_code;
    // §97 M1: 장소명 + 요금·운영 시각 질문은 텍스트 별칭으로도 PSQ 장소를 잡는다 (명시 place_code 없이).
    if (!_psqPlaceCode && /(요금|입장료|이용료|탑승료|가격|얼마|몇 시|언제까지|마감|운영시간|운행시간|막차|닫)/.test(message)) {
      const _psqAliasOnly = Object.keys(PLACE_ALIAS_MAP).sort((a, b) => b.length - a.length).find(alias => message.includes(alias));
      if (_psqAliasOnly) _psqPlaceCode = PLACE_ALIAS_MAP[_psqAliasOnly];
    }
    if (_psqPlaceCode) {
      const _psqTextAlias = Object.keys(PLACE_ALIAS_MAP)
        .sort((a, b) => b.length - a.length)
        .find(alias => message.includes(alias));
      const _psqTextCode = _psqTextAlias ? PLACE_ALIAS_MAP[_psqTextAlias] : null;
      if (_psqTextCode && _psqTextCode !== _psqPlaceCode) _psqPlaceCode = _psqTextCode;
    }
    if (_psqPlaceCode && _isPlaceSpecificQuery(message)) {
      // Founder decision 2026-10-15 Policy B: 중앙시장 PSQ 차단
      if (_psqPlaceCode === 'jungang_market') {
        return { ok: true, payload: _buildJungangPolicyNotice(sessionId) };
      }
      try {
        const _psqPlace = await _getCustomerPlace(_psqPlaceCode);
        if (_psqPlace) {
          return _buildPlaceSpecificQueryPayload(message, _psqPlace, soulContext, sessionId);
        }
      } catch (_psqErr) {
        console.warn('[PLACE_SPECIFIC_QUERY_ERROR]', _psqErr.message);
        // Non-fatal: fall through to Journey Decision Gate / CLARIFICATION
      }
    }

    // ── Journey Decision Gate — intercept before generic CLARIFICATION ──────────
    const _journeyDecisionType = _detectJourneyDecisionType(message);
    if (_journeyDecisionType) {
      const _convJourney = _readConvJourney(journeyCtxForClar);
      const _journeyResult = await _handleJourneyDecision({
        decisionType: _journeyDecisionType,
        message,
        soulContext,
        convJourney: _convJourney,
        journeyCtxForClar,
        sessionId,
        placeCodeHint: _psqPlaceCode || null,
      });
      if (_journeyResult.ok) {
        // Single awaited write: conversation_journey + traveler facts merged to avoid race.
        const _jFacts = _extractExplicitTravelerFacts(soulContext);
        const _cj = _journeyResult.updatedConvJourney;
        const _writeData = {
          ...(journeyCtxForClar || {}),
          conversation_journey: { places: _cj.places, constraints: _cj.constraints },
        };
        if (Object.values(_jFacts).some(v => v != null)) {
          _writeData.traveler_profile = _mergeProfileFacts(_jFacts, (journeyCtxForClar && journeyCtxForClar.traveler_profile) || null);
        }
        await sessionService.updateJourneyContext(sessionId, _writeData).catch(err => console.error('[CONV_JOURNEY_WRITE_ERROR]', err.message));
        return { ok: true, payload: _journeyResult.payload };
      }
    }

    // ── Living Detail Fallback — unrecognized concrete questions on place pages ──────
    // When the PSQ gate didn't fire (pattern not in _isPlaceSpecificQuery) but a place_code
    // context exists, attempt PSQ rather than falling to a generic planning prompt.
    // _buildPlaceSpecificQueryPayload returns graceful "정보를 확인 중이에요" for unknown patterns.
    // Guard: skip for greetings, indecision, cable-car clarification intents, and
    // companion/category chip queries that need the planning path.
    // Narrow bypass: lee_soon_shin_plaza + confirmed vehicle + vehicle-movement expression.
    // Not a global "가요" bypass — scoped to place_code === 'lee_soon_shin_plaza' only.
    const _yisunsinVehicleBypass = _psqPlaceCode === 'lee_soon_shin_plaza'
      && soulContext.has_car
      && /(차로|자가용으로)/.test(message);
    // Odongdo companion+vehicle bypass — companion prefix required to exclude pure vehicle queries (O-5)
    const _odongdoVehicleBypass = _psqPlaceCode === 'odongdo'
      && soulContext.has_car
      && /(차로|자가용으로)/.test(message)
      && /(부모님과|아이와|가족과)/.test(message);
    // Hyangiram companion+vehicle bypass — companion prefix required to exclude pure vehicle queries (H-5)
    const _hyangiramVehicleBypass = _psqPlaceCode === 'hyangiram'
      && soulContext.has_car
      && /(차로|자가용으로)/.test(message)
      && /(부모님과|아이와|가족과)/.test(message);
    const _ldGuardBypass =
      /^(안녕|안녕하세요|반가워|하이|hello|hi)[\s!.?]*$/i.test(message.trim())
      || /(잘 모르겠|모르겠어|뭐가 좋을|뭐 해야|어떡하|어쩌)/.test(message)
      || (/케이블카|케이블 카/.test(message) && /(꼭|반드시|타고 싶|타야|빼고|빼줘|제외|일정에|탈거야)/.test(message))
      || /(부모님과|아이와|가족과).*(왔어|왔어요|왔는데|함께라면|함께 왔|와서|가려고)/.test(message)
      || /(이곳에서.*(즐기|어떻게)|어떻게.*즐기)/.test(message)
      || _yisunsinVehicleBypass
      || _odongdoVehicleBypass
      || _hyangiramVehicleBypass;
    if (_psqPlaceCode && !_ldGuardBypass) {
      try {
        const _ldPlace = await _getCustomerPlace(_psqPlaceCode);
        if (_ldPlace) {
          return _buildPlaceSpecificQueryPayload(message, _ldPlace, soulContext, sessionId);
        }
      } catch (_ldErr) {
        console.warn('[LIVING_DETAIL_FALLBACK_ERROR]', _ldErr.message);
        // Non-fatal: fall through to _generateClarificationMessage
      }
    }

    // ── Companion Chip Response — D1/D2: companion/category chips on place detail page ──────────
    // When _ldGuardBypass is true (companion chip bypassed Living Detail Fallback) and
    // place_code is set, return substantive place knowledge + companion fit note instead of
    // a pure CLARIFICATION question. Uses _PLACE_KNOWLEDGE experience_ko + fit_ko — no fabrication.
    const _isCompanionChipQuery =
      _psqPlaceCode && _ldGuardBypass &&
      (/(부모님과|아이와|가족과).*(왔어|왔어요|함께)/.test(message) ||
       /(부모님과|아이와|가족과).*(차로|자가용으로)/.test(message) ||
       /(이곳에서.*(즐기|어떻게)|어떻게.*즐기)/.test(message));
    if (_isCompanionChipQuery) {
      try {
        const _ccPlace = await _getCustomerPlace(_psqPlaceCode);
        if (_ccPlace) {
          const _ccKnowledge = _PLACE_KNOWLEDGE[_ccPlace.code] || {};
          const _ccName = _ccPlace.name_ko || _ccPlace.code;
          const _ccParts = [`${_ccName}에 대해 알려드릴게요.`];
          if (_ccKnowledge.experience_ko) _ccParts.push(_ccKnowledge.experience_ko);
          if (_ccKnowledge.fit_ko)        _ccParts.push(_ccKnowledge.fit_ko);
          if (soulContext.people_type === 'family_elderly') {
            if (_ccPlace.physical_difficulty === 'high') {
              _ccParts.push('경사나 계단이 있어요. 이동 동선을 미리 확인해보세요.');
            } else if (_ccPlace.code === 'odongdo') {
              // Odongdo: "이동 부담이 적어요" 미노출 — walking_ok로 보행 부담 신중 안내 (Founder C5 guardrail)
              if (_ccKnowledge.walking_ok) _ccParts.push(_ccKnowledge.walking_ok);
            } else if (Array.isArray(_ccPlace.suitable_for) && _ccPlace.suitable_for.includes('elderly')) {
              const _stayMin = _stayPolicyFor(_ccPlace.code, _ccPlace).kind === 'DB_AVG' ? _ccPlace.avg_stay_minutes : null;
              const _isOutdoor = _ccPlace.venue_type === 'outdoor';
              if (_isOutdoor && _stayMin) _ccParts.push(`야외 장소라 이동 부담이 적어요. 보통 약 ${_stayMin}분 정도 머물러요.`);
              else if (_isOutdoor)        _ccParts.push('야외 장소라 이동 부담이 적어요.');
              else if (_stayMin)          _ccParts.push(`보통 약 ${_stayMin}분 정도 머물러요.`);
            }
          }
          if (soulContext.people_type === 'family_with_kids') {
            if (_ccPlace.accessibility_stroller) {
              _ccParts.push('유모차 접근이 가능해요.');
            } else if (_ccPlace.code === 'hyangiram' && _ccPlace.physical_difficulty === 'high') {
              _ccParts.push('경사와 계단이 있어요. 아이와 함께라면 이동 여건을 미리 살펴보세요.');
            } else if (Array.isArray(_ccPlace.suitable_for) && _ccPlace.suitable_for.includes('kids_ok')) {
              const _stayMin = _stayPolicyFor(_ccPlace.code, _ccPlace).kind === 'DB_AVG' ? _ccPlace.avg_stay_minutes : null;
              const _isOutdoor = _ccPlace.venue_type === 'outdoor';
              if (_isOutdoor && _stayMin) _ccParts.push(`야외 장소라 아이와 자유롭게 둘러보기 좋아요. 보통 약 ${_stayMin}분 정도 머물러요.`);
              else if (_isOutdoor)        _ccParts.push('야외 장소라 아이와 자유롭게 둘러보기 좋아요.');
              else if (_stayMin)          _ccParts.push(`보통 약 ${_stayMin}분 정도 머물러요.`);
            }
          }
          if (soulContext.has_car && (_ccPlace.code === 'lee_soon_shin_plaza' || _ccPlace.code === 'odongdo' || _ccPlace.code === 'hyangiram')) {
            const _parkingTrust = _ccKnowledge.parking_trust;
            if (_parkingTrust === 'UNKNOWN') {
              _ccParts.push(`차로 이동하시는군요. ${_ccName} 인근 주차 정보는 방문 전에 확인해보세요.`);
            } else {
              _ccParts.push('차로 이동하시는 경우, 인근 주차 여건을 미리 확인해보세요.');
            }
          }
          const _ccAccessibilityQ =
            soulContext.people_type === 'family_elderly' &&
            _ccPlace.physical_difficulty === 'high' &&
            !soulContext.mobility_constraint
              ? ['걷기 많이 힘드신가요?'] : [];
          return {
            ok: true,
            payload: {
              ..._buildPlaceLookupClientPayload(_ccPlace, sessionId, null),
              message_ko: _ccParts.join('\n'),
              next_options: _ccAccessibilityQ,
            },
          };
        }
      } catch (_ccErr) {
        console.warn('[COMPANION_CHIP_ERROR]', _ccErr.message);
        // Non-fatal: fall through to _generateClarificationMessage
      }
    }

    // Phase B V0.1: 밤바다 산책 의도 → 최소 답변 생성.
    // 기존 DISCOVERY/PLACE_LOOKUP/CLARIFICATION 미연결 질문("즐길 수 있을까요?") 처리.
    if (_isNighttimeWalkQuery(message)) {
      return { ok: true, payload: _buildNighttimeWalkPayload(sessionId, message) };
    }

    // PHX-SOUL-QA-001 RC2: 복수 장소 요청은 기존 여정·PSQ 경로 이후, clarification 직전에 장소별 정보로 답한다.
    // 중앙시장 정책 B 대상이면 이 분기를 건너뛴다.
    {
      const _mpCodes = _detectPlacesInMessage(message);
      if (_mpCodes.length >= 2 && !_mpCodes.includes('jungang_market')) {
        const _mpPlaces = await Promise.all(_mpCodes.map(c => _getCustomerPlace(c).catch(() => null)));
        return { ok: true, payload: _buildMultiPlaceInfoPayload(_mpCodes, _mpPlaces, sessionId) };
      }
    }
    // §58 4-A: 단일 장소 + 명시적 걷기 또는 어휘로 확인된 동반 신호 → 검증된 장소 정보로 먼저 답한다.
    // 페이지 장소 문맥(explicit place_code)이 있으면 기존 Living Detail 경로를 건드리지 않는다.
    if (!explicit_context.place_code && _hasAnswerFirstSignal(soulContext, message)) {
      const _apCodes = _detectPlacesInMessage(message);
      if (_apCodes.length === 1 && !DISCOVERY_OVERRIDES.test(message)) {
        const _apPayload = _buildPlaceAnswerFirstPayload(_apCodes[0], soulContext, sessionId);
        if (_apPayload) return { ok: true, payload: _apPayload };
      }
    }
    const clarificationMsg = _generateClarificationMessage(soulContext, message, journeyCtxForClar);

    // Persist explicit leisure preference BEFORE returning response.
    // Awaited so Turn N+1 session read is guaranteed to see the written preference.
    // _extractLeisure returns null on negation — so we only write on genuine preference.
    const pendingLeisure = quoteContextService._extractLeisure(message);
    const cableNegated   = /케이블카|케이블 카/.test(message) && /빼고|빼줘|제외|없이|빼겠|뺄/.test(message);
    if (pendingLeisure) {
      try {
        const writeResult = await sessionService.updateJourneyContext(sessionId, {
          ...(journeyCtxForClar || {}),
          preferred_leisure: pendingLeisure,
        });
        void writeResult;
      } catch (err) {
        console.error('[JOURNEY_PREF_WRITE_ERROR]', err.message);
        // Non-fatal: log and continue — preference not persisted, next turn lacks continuity
      }
    } else if (cableNegated && journeyCtxForClar && journeyCtxForClar.preferred_leisure) {
      // Explicit negation clears stale preference so next route build excludes cablecar
      try {
        await sessionService.updateJourneyContext(sessionId, {
          ...journeyCtxForClar,
          preferred_leisure: null,
        });
      } catch (err) {
        console.error('[JOURNEY_PREF_CLEAR_ERROR]', err.message);
      }
    }

    // Persist USER_EXPLICIT traveler facts even on clarification turns (non-blocking).
    // e.g. "부모님이랑 갈 건데 어디 좋을까요?" — people_type written before Journey turn.
    const _clarFacts = _extractExplicitTravelerFacts(soulContext);
    if (Object.values(_clarFacts).some(v => v != null)) {
      sessionService.updateJourneyContext(sessionId, {
        ...(journeyCtxForClar || {}),
        traveler_profile: _mergeProfileFacts(_clarFacts, (journeyCtxForClar && journeyCtxForClar.traveler_profile) || null),
      }).catch(err => console.error('[TRAVELER_PROFILE_WRITE_ERROR]', err.message));
    }

    return {
      ok: true,
      payload: {
        session_id: sessionId,
        understood_context: {
          people_type: soulContext.people_type || null,
          group_size: soulContext.group_size || null,
        },
        places: [],
        why_details: [],
        message_ko: clarificationMsg,
        status: 'CLARIFICATION',
        presentation_mode: 'CLARIFICATION',
        quote: null,
        route: null,
        shared_journey: sharedJourney || null,
        timestamp: new Date().toISOString(),
        next_options: [],
      }
    };
    } // end nonDiscovery: labeled block
  }

  // ─── Traveler Profile Continuity V0.1 ──────────────────────────────────────
  // Single session read shared by: profile re-injection + skeleton write-back.
  // Must precede _buildDomainContext so enriched facts flow into Journey Composer.
  let _sessionCtxForTurn = null;
  try {
    const _sd = await sessionService.getSession(sessionId);
    _sessionCtxForTurn = (_sd && _sd.journey_ctx) ? _sd.journey_ctx : null;
  } catch (_) {}
  const _storedTravelerProfile = (_sessionCtxForTurn && _sessionCtxForTurn.traveler_profile) || null;
  const enrichedSoulContext = _applyPersistedTravelerProfile(soulContext, _storedTravelerProfile);

  // Write USER_EXPLICIT facts from this turn to persisted profile.
  // _hasTurnFacts is computed here; the actual write is deferred to after the
  // Time Gate check so Gate and profile writes can be merged into a single call.
  const _turnFacts = _extractExplicitTravelerFacts(soulContext);
  const _hasTurnFacts = Object.values(_turnFacts).some(v => v != null);

  // CONSTRUCT REQUEST ENVELOPE (internal audit — not returned to client directly)
  const request = _buildRequestEnvelope(principal, enrichedSoulContext, sessionId);

  // D5 DOMAIN CONTEXT + DOMAIN_FALLBACK labeling
  const baseDomainContext = _buildDomainContext(enrichedSoulContext, sessionId, hotelId);
  // §88: 고객이 직접 우천을 말한 경우에만 weather 를 설정한다 (추정·날씨 API 없음).
  if (detectRainyIntent(message)) {
    baseDomainContext.weather = { condition: 'rainy' };
  }

  // V0.1: Place-aware Discovery — exclude current Living Detail place from recommendations.
  // Course requests anchor the current place as must-visit instead of excluding it.
  const _isCourseQuery = /(코스|일정).*(짜줘|짜주세요|만들어줘|만들어주세요|구성해줘)/.test(message);
  // CAR_INFO V0.1: vehicle-access + parking-info discovery — not course/itinerary building.
  // Safety: _isCourseQuery takes priority; _isJourneyPlanningIntent construction verbs take priority.
  // Fires on "차로 가기 좋은 곳", "주차 정보를 알려줘". NOT on "코스 짜줘" or "동선 짜줘".
  const _isCarInfoQuery = (
    /(차로|자차로|차량으로).*(가기|이동|좋은|추천|알려줘|알려주세요)/.test(message) ||
    /주차.*정보/.test(message)
  ) && !_isCourseQuery && !_isJourneyPlanningIntent(message);
  if (explicit_context.place_code) {
    if (_isCourseQuery) {
      const _existingMust = baseDomainContext.must_visit_place_ids || [];
      if (!_existingMust.includes(explicit_context.place_code)) {
        baseDomainContext.must_visit_place_ids = [explicit_context.place_code, ..._existingMust];
      }
    } else if (!baseDomainContext.exclude_place_ids.includes(explicit_context.place_code)) {
      baseDomainContext.exclude_place_ids = [...baseDomainContext.exclude_place_ids, explicit_context.place_code];
    }
  }

  // V0.2: Supplement domain context with minimum Shared Journey signals
  // EXPERIENCED items are NEVER added to exclude_place_ids
  const domainContext = _supplementDomainFromSharedJourney(baseDomainContext, sharedJourney);

  // ─── COURSE_PLANNING Time Gate V0.1 ──────────────────────────────────────────
  // When user requests a course but time is DOMAIN_FALLBACK (not explicit),
  // save must_visit places + course-awaiting-time flag, then return time question.
  // On save failure: return safe retry guidance — do NOT return time question as
  // if pending was saved, and do NOT fall through to DISCOVERY with fake 120-min course.
  {
    const _gPending = (domainContext.must_visit_place_ids || []).filter(Boolean);
    if (_isCourseQuery &&
        domainContext._domainFallbacks?.includes('time_available_minutes')) {

      const _gCtx = {
        ...(_sessionCtxForTurn || {}),
        pending_must_visit_place_ids: _gPending,
        pending_course_awaiting_time: true,
        ...(_hasTurnFacts ? { traveler_profile: _mergeProfileFacts(_turnFacts, _storedTravelerProfile) } : {}),
      };

      try {
        await sessionService.updateJourneyContext(sessionId, _gCtx);
      } catch (err) {
        console.error('[COURSE_GATE_WRITE_ERROR]', err.message);
        // Pending not saved — return safe retry guidance (not a success CLARIFICATION).
        return {
          ok: true,
          payload: {
            status: 'CLARIFICATION',
            session_id: sessionId,
            message_ko: '일시적인 오류가 발생했어요. 장소와 시간을 함께 다시 입력해 주세요.',
            next_options: [],
            course: null,
            route: null,
            shared_journey: sharedJourney || null,
            timestamp: new Date().toISOString(),
          }
        };
      }

      return {
        ok: true,
        payload: {
          status: 'CLARIFICATION',
          session_id: sessionId,
          message_ko: '알겠어요! 여수에서 얼마나 시간이 있으세요?',
          next_options: ['시간이 얼마나 남으셨어요?'],
          course: null,
          route: null,
          shared_journey: sharedJourney || null,
          timestamp: new Date().toISOString(),
        }
      };
    }
  }

  // ─── Pending Must-Visit Restore V0.1 ─────────────────────────────────────────
  // Restores must_visit places from a prior Gate turn when user provides time.
  // PRIMARY condition: pending_course_awaiting_time session flag (set by Gate above).
  // _isCoursePendingTimeProvision() is logged for advisory purposes only.
  {
    const _rPending = (_sessionCtxForTurn?.pending_must_visit_place_ids || []).filter(Boolean);
    const _rAwaitingTime = _sessionCtxForTurn?.pending_course_awaiting_time === true;
    const _shouldRestore = (
      _rAwaitingTime &&                                                         // PRIMARY: session state
      _rPending.length > 0 &&                                                   // A: pending exists
      !domainContext._domainFallbacks?.includes('time_available_minutes') &&    // B: time explicit
      (domainContext.must_visit_place_ids?.length ?? 0) === 0                   // C: no new places this turn
    );

    if (_shouldRestore) {
      console.log('[COURSE_GATE_RESTORE]', {
        pending: _rPending,
        secondarySignal: _isCoursePendingTimeProvision(message),
      });
      domainContext.must_visit_place_ids = [..._rPending];
    }

    // Pending clear: single awaited write combining profile + clear.
    // await prevents stale context from re-applying pending on the next turn.
    // Runs on restore path only; non-restore non-gate path uses fire-and-forget below.
    if (_rAwaitingTime) {
      const _clearCtx = {
        ...(_sessionCtxForTurn || {}),
        pending_must_visit_place_ids: null,
        pending_course_awaiting_time: false,
        ...(_hasTurnFacts ? { traveler_profile: _mergeProfileFacts(_turnFacts, _storedTravelerProfile) } : {}),
      };
      try {
        await sessionService.updateJourneyContext(sessionId, _clearCtx);
      } catch (err) {
        console.error('[PENDING_CLEAR_WRITE_ERROR]', err.message);
        // Clear failed: pending_course_awaiting_time remains true.
        // Next-turn restore is still guarded by conditions A-C, limiting double-application.
      }
    } else if (_hasTurnFacts) {
      // Non-gate, non-restore path: fire-and-forget profile write (existing behavior).
      sessionService.updateJourneyContext(sessionId, {
        ...(_sessionCtxForTurn || {}),
        traveler_profile: _mergeProfileFacts(_turnFacts, _storedTravelerProfile),
      }).catch(err => console.error('[TRAVELER_PROFILE_WRITE_ERROR]', err.message));
    }
  }

  // ROUTE TO TRAVEL_INTELLIGENCE
  const routeResult = await _routeToTravelIntelligence(domainContext);
  if (!routeResult.ok) {
    return { ok: false, httpStatus: 500, error: routeResult.error };
  }
  const { tgResult } = routeResult;

  // ─── ROUTE → QUOTE BRIDGE (minimum, Phase 1) ────────────────────────────────
  // Prices come exclusively from quoteEngine/quotePriceData — GPT never generates prices.
  // sanitizeForCustomer() ensures COST/margin never reach the client payload.
  let quoteResult = null;
  let quoteCtx = null;
  try {
    quoteCtx = quoteContextService.extractQuoteContext(message, soulContext);
    // Complex group hotel check runs BEFORE isQuotable — PENDING_HUMAN_QUOTE
    // is valid even without a travel_date (human confirms all conditions anyway).
    const complexCheck = quoteContextService.isComplexGroupHotel(quoteCtx, message);
    if (complexCheck.complex) {
      quoteResult = {
        status: 'PENDING_HUMAN_QUOTE',
        reason: complexCheck.reason,
        quoteCtx
      };
    } else if (quoteContextService.isQuotable(quoteCtx)) {
      const raw = quoteEngine.calculateQuote(quoteContextService.buildQuoteInput(quoteCtx));
      if (raw.success) {
        const clean = quoteEngine.sanitizeForCustomer(raw);
        clean.status = 'CALCULATED';
        quoteResult = clean;
      } else {
        quoteResult = { status: 'CALCULATION_ERROR', error: raw.error, message: raw.message };
      }
    }
  } catch (err) {
    console.error('[SOUL_QUOTE_BRIDGE_ERROR]', err.message);
    // Non-fatal: travel recommendations still returned
  }

  // ─── MY ROUTE SKELETON (journey planning requests) ──────────────────────────
  // Fires for explicit itinerary-building intent regardless of whether a travel
  // date is provided. When travel_date is absent, the skeleton uses null dates
  // and the frontend renders "N일차" labels instead of calendar dates.
  // LOCKED items (hotel/leisure) are always present; AI cannot remove them.
  let routeSkeleton = null;
  let _resolvedLeisure = null;
  let _leisureSource   = null;
  // §52 gate: OFF → whole MY ROUTE block skipped (identical to pre-RC3 path where the module was absent)
  if (_isJourneyPlanningIntent(message) && quoteCtx && isRouteSkeletonEnabled()) {
    // Reuse session context already loaded for Traveler Profile Continuity above.
    const journeyCtxForSkeleton = _sessionCtxForTurn;

    // Priority: current message > stored traveler preference > null
    _resolvedLeisure = quoteCtx.leisure
      || (journeyCtxForSkeleton && journeyCtxForSkeleton.preferred_leisure)
      || null;
    _leisureSource = quoteCtx.leisure
      ? 'USER_SELECTED'
      : (_resolvedLeisure ? 'TRAVELER_REQUESTED' : null);
    try {
      const { buildSkeleton } = require('./routeSkeletonService');
      const nights = _extractNights(message);
      // M5 (RC3 Q2): 숙박 조건이 명시되지 않은 요청은 2일 일정을 만들지 않는다 (당일 일정 미지원 → 안전 처리).
      const _hasExplicitNights = /\d박/.test(message || '');
      const _skeletonHotelCode = _hotelCodeForSkeleton(message, quoteCtx);
      routeSkeleton = _hasExplicitNights ? buildSkeleton({
        start_date:     quoteCtx.travel_date || null,
        hotel_code:     _skeletonHotelCode,
        leisure_code:   _resolvedLeisure,
        leisure_source: _leisureSource,
        guest_count:    quoteCtx.guest_count || domainContext.group_size || 2,
        candidates:     tgResult.places || [],
        nights,
      }) : null;
      // M5 보강 (RC3): 실제 장소 항목이 없는 골격(도착·마무리 표지뿐)은 코스로 제시하지 않는다.
      if (routeSkeleton && !_hasRoutePlaceItem(routeSkeleton)) routeSkeleton = null;

      // Write-back: preserve existing journey_ctx fields + update route fields.
      // departure_origin / hotel_lodging stored as independent additive keys.
      // guest_count stored as null when not user-explicit — GUEST_COUNT_PROVISION fills it later.
      const _roles = _extractSemanticRoles(message);
      sessionService.updateJourneyContext(sessionId, {
        ...(journeyCtxForSkeleton || {}),
        route_id:         routeSkeleton ? routeSkeleton.route_id : ((journeyCtxForSkeleton && journeyCtxForSkeleton.route_id) || null),
        nights:           _hasExplicitNights ? nights : ((journeyCtxForSkeleton && journeyCtxForSkeleton.nights) || null),
        hotel_code:       _skeletonHotelCode,
        leisure_code:     _resolvedLeisure,
        guest_count:      quoteCtx.guest_count  || domainContext.group_size || null,
        travel_date:      quoteCtx.travel_date  || null,
        departure_origin: _roles.departure_origin || (journeyCtxForSkeleton && journeyCtxForSkeleton.departure_origin) || null,
        hotel_lodging:    _roles.hotel_lodging    || (journeyCtxForSkeleton && journeyCtxForSkeleton.hotel_lodging)    || null,
        traveler_profile: _mergeProfileFacts(_extractExplicitTravelerFacts(enrichedSoulContext), _storedTravelerProfile),
      }).catch(err => console.error('[JOURNEY_CTX_WRITE_ERROR]', err.message));

    } catch (err) {
      console.error('[SOUL_ROUTE_SKELETON_ERROR]', err.message);
      // Non-fatal: recommendations + quote still returned
    }
  }

  // For journey-planning requests: suppress "시간이 얼마나 남으셨어요?" PARTIAL and
  // "120분 가능" condition. Flag _isMultiDayTrip so _deriveStatus() and
  // _buildUserConditions() treat this as a multi-day context.
  if (routeSkeleton !== null && (_isMultiDayTrip(message) || _isJourneyPlanningIntent(message))) {
    domainContext._isMultiDayTrip = true;
  }

  // STATUS
  const status = _deriveStatus(tgResult, domainContext);

  // D7 SOUL MESSAGE
  const allPlaceWarnings = new Set(
    (tgResult && tgResult.places ? tgResult.places : []).flatMap(p => p.warnings || [])
  );
  let soulMessage = _generateSoulMessage(enrichedSoulContext, status, message, quoteCtx, explicit_context.place_code || null, domainContext.mobility_constraint || null, allPlaceWarnings, {
    hasCandidates: !!(tgResult && Array.isArray(tgResult.places) && tgResult.places.length > 0),
    hasRoute: !!(routeSkeleton && Array.isArray(routeSkeleton.days) && routeSkeleton.days.length > 0),
  });

  // §106: 공개 Gate 로 승인 장소가 모두 제외된 일반 추천 → 미승인 장소를 대신 말하지 않고 정보 부족을 안내한다.
  if (status === 'NO_RESULT' && (domainContext._publicGateRemoved || 0) > 0 && !detectRainyIntent(message)) {
    soulMessage = '지금 고객님께 안내할 수 있도록 확인된 관광지 정보가 아직 부족해요. 추천 장소를 만들지 않았어요. 방문 전 현장 운영을 직접 확인해 주세요.';
  }

  // Companion PARTIAL supplement: append place names in message for family_elderly/family_with_kids
  // so the UI shows actual recommendations.
  // (Founder decision 2026-10-15 Policy B: 중앙시장 TG·PSQ·PLACE_LOOKUP 전면 차단 — _ELDERLY_MSG_EXCLUDE 역할 종료).
  // Guard: skip for course-intent messages — 낭만버스 route reply is already self-contained.
  const _ELDERLY_MSG_EXCLUDE = new Set(['jungang_market']);
  const _isCourseMsg = /(코스|일정).*(짜줘|짜주세요|만들어줘|만들어주세요|구성해줘)/.test(message);

  // Fix B: Suppress time-clarification question when a real course was generated for a detail page.
  // Safety: fires only when course intent confirmed + place_code present + TG produced ≥2 places.
  // Non-course PARTIAL (discovery) and main-page responses are unaffected.
  // Q2 C: remove clarification question after course response — asking time again is contradictory.
  if (_isCourseMsg && explicit_context.place_code && (tgResult?.places?.length >= 2)) {
    soulMessage = soulMessage.replace('\n시간이 얼마나 남으셨어요?', '');
  }
  // CAR_INFO: strip time question from message — parking info responses don't need time input.
  if (_isCarInfoQuery) {
    soulMessage = soulMessage.replace('\n시간이 얼마나 남으셨어요?', '');
  }
  if (status === 'PARTIAL' && !explicit_context.place_code && tgResult?.places?.length && !_isCourseMsg) {
    const _mPt = enrichedSoulContext.people_type;
    // Guard: USER_EXPLICIT only — backward-compat null→true must not append parking tips
    const _hasCar = enrichedSoulContext.has_car === true && (enrichedSoulContext._provenance || {}).has_car === 'USER_EXPLICIT';
    if (_mPt === 'family_elderly' || _mPt === 'family_with_kids') {
      const _mPlaces = tgResult.places.filter(p =>
        !(_mPt === 'family_elderly' && _ELDERLY_MSG_EXCLUDE.has(p.place_code))
      );
      const _mNames = _mPlaces.map(p => p.name_ko).filter(Boolean);
      if (_mNames.length) soulMessage += '\n\n' + _mNames.map(n => `· ${n}`).join('\n');
    } else if (_hasCar) {
      // has_car PARTIAL — 장소명 + parking_ko 통합 표시 (실용적 이동 팁 바로 제공)
      // parking_ko가 없는 장소는 장소명만 표시, UNKNOWN 보존
      const _carEntries = tgResult.places.map(p => {
        const pk = p.place_code && _PLACE_KNOWLEDGE[p.place_code]?.parking_ko;
        return pk ? `· ${p.name_ko}\n  ${pk}` : `· ${p.name_ko}`;
      });
      if (_carEntries.length) soulMessage += '\n\n' + _carEntries.join('\n');
    }
  }

  // C-3: Parking supplement — append verified parking_ko for recommended places when has_car=true.
  // Uses _PLACE_KNOWLEDGE data only. Places without parking_ko are silently omitted (UNKNOWN preserved).
  // Guard 1: skip for course-intent messages
  // Guard 2: skip for PARTIAL has_car no-place_code — already integrated inline above
  const _isExplicitCar = enrichedSoulContext.has_car === true && (enrichedSoulContext._provenance || {}).has_car === 'USER_EXPLICIT';
  const _carPartialCovered = status === 'PARTIAL' && !explicit_context.place_code && _isExplicitCar;
  if (_isExplicitCar && tgResult?.places?.length && !_isCourseMsg && !_carPartialCovered) {
    const parkingLines = tgResult.places
      .filter(p => p.place_code && _PLACE_KNOWLEDGE[p.place_code]?.parking_ko)
      .map(p => `  · ${_PLACE_KNOWLEDGE[p.place_code].parking_ko}`);
    if (parkingLines.length) {
      soulMessage += '\n\n주차 정보:\n' + parkingLines.join('\n');
    }
  }

  // WHY DETAILS
  const whyDetails = _buildWhyDetails(tgResult, domainContext);

  // RESULT ENVELOPE
  const result = _buildResultEnvelope(request, tgResult, domainContext, status, { currentPlaceCode: explicit_context.place_code || null });

  // Suppress time-clarification next_option after a real course response (same guard as soulMessage fix above).
  if (_isCourseMsg && explicit_context.place_code && (tgResult?.places?.length >= 2)) {
    result.next_options = [];
  }
  // CAR_INFO: remove TIME_OPTIONS from next_options — parking info responses don't need time input.
  if (_isCarInfoQuery) {
    result.next_options = result.next_options.filter(o => o !== '시간이 얼마나 남으셨어요?');
  }
  // §61: 첫 방문 추천 응답 본문이 숙박 여부를 이미 묻는 경우, 같은 질문의 시간 Next Option 을 중복 제거한다.
  if (typeof soulMessage === 'string' && soulMessage.includes('당일 여행이신가요, 아니면 숙박하시나요?')) {
    result.next_options = result.next_options.filter(o => o !== '시간이 얼마나 남으셨어요?');
  }

  // CLIENT PAYLOAD
  // §58 Q-K2: 첫 방문 추천은 후보 목록이다. 추천 결과의 course(일정형 구조)는 노출하지 않는다.
  const _firstVisitCandidateOnly = !explicit_context.place_code
    && _isFirstVisitTripIntent(message) && !_isJourneyPlanningIntent(message);
  const _tgForPayload = (_firstVisitCandidateOnly && tgResult) ? { ...tgResult, course: null } : tgResult;
  const payload = _buildClientPayload(result, _tgForPayload, whyDetails, soulMessage, sessionId, enrichedSoulContext, sharedJourney, quoteResult, routeSkeleton);

  // CAR_INFO: suppress course — parking info responses must not render CourseDisplay.
  if (_isCarInfoQuery) payload.course = null;

  return { ok: true, payload };
}

// PHX-SOUL-QA-001 H3: 품질 가드가 쓰는 검증된 사실 대체 답변 (엔진 생성 없이 Knowledge만 사용).
function buildFactFallback(message) {
  const codes = _detectPlacesInMessage(message);
  if (!codes.length) return null;
  const code = codes[0];
  const k = _PLACE_KNOWLEDGE[code] || {};
  const name = _placeNameKo(code);
  // 지식 본문이 이미 장소명으로 시작하면 그대로 쓴다 (중복 방지).
  const exp = k.experience_ko || '';
  const intro = !exp ? `${name}${_koreanParticle(name, '은', '는')} 소개 정보가 아직 확인되지 않았어요.`
    : (exp.startsWith(name) ? exp : `${name}${_koreanParticle(name, '은', '는')} ${exp}`);
  const parts = [intro];
  if (k.hours_ko) parts.push(`운영시간은 ${k.hours_ko}예요.`);
  return parts.join(' ');
}

// 시각 검증용 지식 본문 (가드 전용, 응답에 포함되지 않음)
// §70: 바다 전망 카페 Knowledge 도 검증 corpus 에 포함 (응답 가드가 카페 영업시간을 검증할 수 있도록).
const _VERIFIED_KNOWLEDGE_TEXT = JSON.stringify({ ..._PLACE_KNOWLEDGE, _sea_view_cafes: _SEA_VIEW_CAFE_KNOWLEDGE });

// §110: "지금 둘러볼 곳" 추천 응답에는 운영 확인 한계 안내를 붙인다 (추천 경로 자체는 변경하지 않음).
async function handleTravelRequest(args) {
  const result = await _handleTravelRequestCore(args);
  if (result && result.payload && typeof result.payload.message_ko === 'string' && isGeneralNowQuestion(args.message)) {
    result.payload.message_ko = `${result.payload.message_ko}\n\n${GENERAL_NOW_NOTICE}${generalNowPlaceNotes(result.payload.places).map((n) => `\n${n}`).join('')}`;
  }
  return result;
}

module.exports = { handleTravelRequest, buildFactFallback, verifiedKnowledgeText: _VERIFIED_KNOWLEDGE_TEXT };
