'use strict';
/**
 * §109 — 방문시간 답변용 검증 Registry (코드 내 고정값).
 *
 * - DB 가 아니다. 운영 Seed 가 아니다. 신규 관광지를 추가하지 않는다.
 * - 값 출처: §108 격리 Fixture (tests/fixtures/visit108/visit-fixtures.json) 와 동일한 검증 값.
 *   Work V2 · 여수시 공식 시설안내 · 기존 Seed 의 검증된 운영 문구.
 * - 기록하지 않는 값: 음악분수·바닥분수 종료 시각 (19:00/20:00 미확정), 연육교 야간 산책 공식 근거 (미확인).
 * - 공개 여부는 여기서 판단하지 않는다. services/touristPublicGate.js 가 판단한다.
 *   검증 Registry 에 있어도 고객 공개 허용 목록에 없으면 답변하지 않는다.
 * - 아르떼뮤지엄·국립여수해양기상과학관 (Candidate, 공개 false) 은 등록하지 않는다.
 */

const ALL_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

function _sameHours(open, close) {
  const o = {};
  for (const d of ALL_DAYS) o[d] = { open, close };
  return o;
}

/** 장소 레코드 (키 = place code). evaluateFacility 입력 형식. */
const FACILITIES = Object.freeze({
  odongdo: Object.freeze({
    code: 'odongdo',
    name_ko: '오동도',
    // §110: 24시간 접근 가능 공식 근거가 없으므로 always_open 으로 두지 않는다 (개방형 장소, 접근 조건 미검증).
    // 출처의 '상시개방' 표기는 일별 시간 없음 이며 24시간 접근을 뜻하지 않는다.
    open_area: true,
    access_verified: false,
    // 고객 문구: 섬 전체 상시 개방·야간 접근은 확인되지 않았고, 시설별 이용 시간은 별도 확인이 필요함
    missing_note_ko: '오동도 전체의 상시 개방이나 야간 접근은 공식 근거로 확인되지 않았어요. 시설별 이용 시간은 방문일 시간표를 확인해 주세요.',
    closed_day: '',
    holidays: { verified: false, closed_dates: [] },
    seasons: null,
    opening_conflict: false,
    opening_hours_json: null,
  }),
  hyangiram: Object.freeze({
    code: 'hyangiram',
    name_ko: '향일암',
    closed_day: '',
    holidays: { verified: false, closed_dates: [] },
    seasons: null,
    // 출처별 개방 시작 시각이 04:00 / 05:00 으로 달라 확정하지 않는다 (§93 기록).
    opening_conflict: true,
    open_area: false,
    opening_hours_json: _sameHours('04:00', '19:00'),
    // 고객 문구: 출처별 개방 시작 시각이 달라 방문일 공식 확인 후 결정
    conflict_note_ko: '개방 시작은 04:00 또는 05:00 (출처마다 다름)이라 방문일 공식 확인 후 결정해 주세요.',
  }),
  cablecar: Object.freeze({
    code: 'cablecar',
    name_ko: '케이블카',
    closed_day: '',
    holidays: { verified: false, closed_dates: [] },
    seasons: null,
    opening_conflict: false,
    open_area: false,
    // 운영시간 UNVERIFIED (§64). 요일별 시간표를 만들지 않는다.
    opening_hours_json: null,
  }),
  aquaplanet_yeosu: Object.freeze({
    code: 'aquaplanet_yeosu',
    name_ko: '아쿠아플라넷 여수',
    closed_day: '',
    holidays: { verified: false, closed_dates: [] },
    seasons: null,
    // 출처 간 운영시간 충돌 (기존 인벤토리). 공개 승인 없음 → 고객 답변에서는 일반 확인 필요 문구만 쓴다.
    opening_conflict: true,
    open_area: false,
    opening_hours_json: null,
  }),
});

/** 오동도 경험 레코드 (키 = experience key). evaluateExperience 입력 형식. */
const EXPERIENCES = Object.freeze({
  train: Object.freeze({
    key: 'train',
    name_ko: '동백열차',
    kind: 'train',
    seasons: Object.freeze([
      Object.freeze({ months: Object.freeze([3, 4, 5, 6, 7, 8, 9, 10]), first_in: '09:30', last_in: '17:50', first_out: '09:15', last_out: '17:40' }),
      Object.freeze({ months: Object.freeze([11, 12, 1, 2]), first_in: '09:30', last_in: '17:00', first_out: '09:15', last_out: '16:45' }),
    ]),
    lunch_break: Object.freeze({ from: '12:00', to: '13:00' }),
  }),
  fountain_music: Object.freeze({
    key: 'fountain_music',
    name_ko: '음악분수',
    kind: 'fountain',
    months: Object.freeze([3, 4, 5, 6, 7, 8, 9, 10]),
  }),
  fountain_floor: Object.freeze({
    key: 'fountain_floor',
    name_ko: '바닥분수',
    kind: 'floor_fountain',
    months: Object.freeze([7, 8]),
  }),
  yeonyuk_night_walk: Object.freeze({
    key: 'yeonyuk_night_walk',
    name_ko: '연육교·방파제 산책',
    kind: 'open_area',
  }),
});

function getFacility(code) {
  return Object.prototype.hasOwnProperty.call(FACILITIES, code) ? FACILITIES[code] : null;
}

function getExperience(key) {
  return Object.prototype.hasOwnProperty.call(EXPERIENCES, key) ? EXPERIENCES[key] : null;
}

module.exports = { FACILITIES, EXPERIENCES, getFacility, getExperience };
