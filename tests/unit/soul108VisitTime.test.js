'use strict';
/**
 * §108 — 관광지 전용 방문시간 판단 순수 함수 경계 테스트 (격리 Fixture).
 * 현재 시각을 읽지 않는다. 모든 날짜·시각은 명시적으로 넣는다. 고객 라우팅 연결 없음.
 */
const fs = require('fs');
const path = require('path');
const V = require('../../services/tourismVisitTime');
const gate = require('../../services/touristPublicGate');

const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/visit108/visit-fixtures.json'), 'utf8'));
const F = FIX.facilities;
const X = FIX.experiences_odongdo;
const at = (date, time) => ({ date, time });
const { POSSIBLE: POS, NOT_POSSIBLE: NOT, NEEDS: NEEDS } = V.VERDICT;
const MUSEUM = F.national_meteorology_museum_candidate;
const ARTE = F.arte_museum_yeosu_candidate;

describe('§108 시설 운영시간 경계 (국립여수해양기상과학관 화요일 10:00~17:30, 마지막 입장 17:00)', () => {
  test('개장 1분 전 → 조건상 불가', () => {
    const r = V.evaluateFacility(MUSEUM, at('2026-11-24', '09:59'));
    expect(r.verdict).toBe(NOT);
    expect(r.reasons).toContain('BEFORE_OPEN');
  });

  test('개장 정각 → 조건상 가능', () => {
    expect(V.evaluateFacility(MUSEUM, at('2026-11-24', '10:00')).verdict).toBe(POS);
  });

  test('마지막 입장 1분 전 (16:59) → 조건상 가능', () => {
    expect(V.evaluateFacility(MUSEUM, at('2026-11-24', '16:59')).verdict).toBe(POS);
  });

  test('마지막 입장 정각 (17:00) → 조건상 가능', () => {
    expect(V.evaluateFacility(MUSEUM, at('2026-11-24', '17:00')).verdict).toBe(POS);
  });

  test('마지막 입장 1분 후 (17:01) → 조건상 불가 (마지막 입장 지남)', () => {
    const r = V.evaluateFacility(MUSEUM, at('2026-11-24', '17:01'));
    expect(r.verdict).toBe(NOT);
    expect(r.reasons).toContain('AFTER_LAST_ENTRY');
  });

  test('정확한 마감 시각 (17:30) → 조건상 불가 (운영 종료)', () => {
    const r = V.evaluateFacility(MUSEUM, at('2026-11-24', '17:30'));
    expect(r.verdict).toBe(NOT);
    expect(r.reasons).toContain('AFTER_CLOSE');
  });

  test('식당 라스트오더 30분 버퍼 미적용: 16:45 는 입장 가능 (마감 17:00)', () => {
    expect(V.evaluateFacility(MUSEUM, at('2026-11-24', '16:45')).verdict).toBe(POS);
  });

  test('아르떼뮤지엄 월요일 16:50 → 조건상 가능 (식당 버퍼 미적용)', () => {
    expect(V.evaluateFacility(ARTE, at('2026-11-23', '16:50')).verdict).toBe(POS);
  });
});

describe('§108 정기 휴관 · 공휴일 규칙', () => {
  test('정기 휴관일 (월요일) → 조건상 불가', () => {
    const r = V.evaluateFacility(MUSEUM, at('2026-11-23', '11:00'));
    expect(r.verdict).toBe(NOT);
    expect(r.reasons).toContain('CLOSED_DAY');
  });

  test('검증된 공휴일 휴관 규칙 (verified:true) 에 해당 → 조건상 불가', () => {
    const rec = { ...MUSEUM, holidays: { verified: true, closed_dates: ['2026-01-01'] } };
    const r = V.evaluateFacility(rec, at('2026-01-01', '11:00'));
    expect(r.verdict).toBe(NOT);
    expect(r.reasons).toContain('HOLIDAY_CLOSED');
  });

  test('공휴일 규칙 미검증이면 휴관으로 단정하지 않고 주의 문구를 남긴다', () => {
    const r = V.evaluateFacility(MUSEUM, at('2026-01-01', '11:00'));
    expect(r.verdict).toBe(POS);
    expect(r.notes.join(' ')).toContain('공휴일 휴관 규칙이 검증되지 않아');
  });
});

describe('§108 운영정보 누락·충돌·개방형 접근', () => {
  test('운영시간 누락 (케이블카 UNVERIFIED) → 확인 필요', () => {
    const r = V.evaluateFacility(F.cablecar_unverified, at('2026-11-24', '12:00'));
    expect(r.verdict).toBe(NEEDS);
    expect(r.reasons).toContain('HOURS_UNKNOWN');
  });

  test('아쿠아플라넷 출처 충돌 → 확인 필요 (당일 공식 확인)', () => {
    const r = V.evaluateFacility(F.aquaplanet_yeosu, at('2026-11-21', '17:00'));
    expect(r.verdict).toBe(NEEDS);
    expect(r.reasons).toContain('OPENING_TIME_CONFLICT');
  });

  test('향일암 개방 시작 충돌 (04:00/05:00) → 새벽 방문도 확정하지 않는다', () => {
    const r = V.evaluateFacility(F.hyangiram_opening_conflict, at('2026-11-21', '04:30'));
    expect(r.verdict).toBe(NEEDS);
    expect(r.reasons).toContain('OPENING_TIME_CONFLICT');
  });

  test('마지막 입장 정보가 없으면 확인 필요 (조건 생성 금지)', () => {
    const rec = { ...MUSEUM, opening_hours_json: { tue: { open: '10:00', close: '17:30' } } };
    const r = V.evaluateFacility(rec, at('2026-11-24', '12:00'));
    expect(r.verdict).toBe(NEEDS);
    expect(r.reasons).toContain('LAST_ENTRY_UNKNOWN');
  });

  test('개방형 장소의 접근 조건 미확인 → 확인 필요 (조건상 가능으로 단정 금지)', () => {
    const rec = { name_ko: '연육교 산책', open_area: true, access_verified: false, opening_hours_json: null };
    const r = V.evaluateFacility(rec, at('2026-11-21', '21:00'));
    expect(r.verdict).toBe(NEEDS);
    expect(r.reasons).toContain('ACCESS_UNVERIFIED');
  });

  test('계획용 체류시간은 입장 가능 판단에 합산되지 않는다 (참고값만 전달)', () => {
    const r = V.evaluateFacility({ ...ARTE, plan_stay_minutes: { minutes: 120, source: 'ref' } }, at('2026-11-23', '16:50'));
    expect(r.verdict).toBe(POS);
    expect(r.plan_stay).toEqual({ minutes: 120, source: 'ref', note: expect.any(String) });
  });
});

describe('§108 입력 명시성 (현재 시각 무단 적용 금지)', () => {
  test('날짜만 있고 시각이 없으면 시각 부족을 명시한다', () => {
    const r = V.evaluateFacility(MUSEUM, { date: '2026-11-24' });
    expect(r.verdict).toBe(NEEDS);
    expect(r.reasons).toEqual(['TIME_REQUIRED']);
  });

  test('시각만 있고 날짜가 없으면 날짜 부족을 명시한다', () => {
    const r = V.evaluateFacility(MUSEUM, { time: '11:00' });
    expect(r.reasons).toEqual(['DATE_REQUIRED']);
  });

  test('존재하지 않는 날짜 (2026-02-30) 는 입력 오류', () => {
    const r = V.evaluateFacility(MUSEUM, at('2026-02-30', '11:00'));
    expect(r.verdict).toBe(NEEDS);
    expect(r.reasons).toEqual(['INVALID_INPUT']);
  });

  test('Asia/Seoul 변환: 2026-11-21T10:30Z → 2026-11-21 19:30', () => {
    expect(V.asiaSeoulAt(new Date('2026-11-21T10:30:00Z'))).toEqual({ date: '2026-11-21', time: '19:30' });
  });

  test('Asia/Seoul 날짜 넘김: 2026-11-21T15:30Z → 2026-11-22 00:30', () => {
    expect(V.asiaSeoulAt(new Date('2026-11-21T15:30:00Z'))).toEqual({ date: '2026-11-22', time: '00:30' });
  });

  test('잘못된 Date 객체는 null', () => {
    expect(V.asiaSeoulAt(new Date('not a date'))).toBeNull();
  });
});

describe('§108 동백열차 계절별 막차·점심·첫차', () => {
  test('11월 들어가는 막차 17:00 정각 → 조건상 가능', () => {
    expect(V.evaluateExperience(X.train, at('2026-11-21', '17:00'), { direction: 'in' }).verdict).toBe(POS);
  });

  test('11월 들어가는 막차 1분 후 (17:01) → 조건상 불가', () => {
    const r = V.evaluateExperience(X.train, at('2026-11-21', '17:01'), { direction: 'in' });
    expect(r.verdict).toBe(NOT);
    expect(r.reasons).toContain('LAST_TRAIN_PASSED');
  });

  test('여름(7월) 들어가는 막차 17:50 정각 → 조건상 가능, 17:51 → 불가', () => {
    expect(V.evaluateExperience(X.train, at('2026-07-15', '17:50'), { direction: 'in' }).verdict).toBe(POS);
    expect(V.evaluateExperience(X.train, at('2026-07-15', '17:51'), { direction: 'in' }).verdict).toBe(NOT);
  });

  test('여름 나오는 막차 17:40 → 가능, 17:41 → 불가 (방향별 구분)', () => {
    expect(V.evaluateExperience(X.train, at('2026-07-15', '17:40'), { direction: 'out' }).verdict).toBe(POS);
    expect(V.evaluateExperience(X.train, at('2026-07-15', '17:41'), { direction: 'out' }).verdict).toBe(NOT);
  });

  test('계절 전환 경계: 10월 31일은 여름표 (17:50), 11월 1일은 겨울표 (17:00)', () => {
    expect(V.evaluateExperience(X.train, at('2026-10-31', '17:30'), { direction: 'in' }).verdict).toBe(POS);
    const r = V.evaluateExperience(X.train, at('2026-11-01', '17:30'), { direction: 'in' });
    expect(r.verdict).toBe(NOT);
    expect(r.reasons).toContain('LAST_TRAIN_PASSED');
  });

  test('점심 12:00~13:00 미운행 → 조건상 불가', () => {
    const r = V.evaluateExperience(X.train, at('2026-11-21', '12:30'), { direction: 'in' });
    expect(r.verdict).toBe(NOT);
    expect(r.reasons).toContain('LUNCH_BREAK');
  });

  test('첫차 이전 (나오는 첫차 09:15 전 09:10) → 불가, 09:15 → 가능', () => {
    expect(V.evaluateExperience(X.train, at('2026-11-21', '09:10'), { direction: 'out' }).reasons).toContain('BEFORE_FIRST_TRAIN');
    expect(V.evaluateExperience(X.train, at('2026-11-21', '09:15'), { direction: 'out' }).verdict).toBe(POS);
  });
});

describe('§108 음악분수·바닥분수 (종료 시각 미확정)', () => {
  test('11월 음악분수 시즌 외 → 조건상 불가 (공연 보장 없음)', () => {
    const r = V.evaluateExperience(X.fountain_music, at('2026-11-21', '19:30'));
    expect(r.verdict).toBe(NOT);
    expect(r.reasons).toEqual(['OUT_OF_SEASON']);
  });

  test('여름 음악분수 시즌 안 → 확인 필요 (종료 시각 확정 금지)', () => {
    const r = V.evaluateExperience(X.fountain_music, at('2026-07-15', '19:00'), { weather: 'clear' });
    expect(r.verdict).toBe(NEEDS);
    expect(r.reasons).toContain('SHOW_TIME_UNCONFIRMED');
    const text = r.notes.join(' ');
    expect(text).not.toMatch(/19:00|20:00|20:15|22:00|22:15/);
  });

  test('우천·강풍이면 음악분수 조건상 불가', () => {
    expect(V.evaluateExperience(X.fountain_music, at('2026-07-15', '19:00'), { weather: 'rain' }).reasons).toContain('WEATHER_SUSPENDED');
    expect(V.evaluateExperience(X.fountain_music, at('2026-07-15', '19:00'), { weather: 'strong_wind' }).verdict).toBe(NOT);
  });

  test('현장 날씨 미확인이면 확인 필요 사유에 포함', () => {
    const r = V.evaluateExperience(X.fountain_music, at('2026-07-15', '19:00'));
    expect(r.verdict).toBe(NEEDS);
    expect(r.reasons).toContain('WEATHER_UNCONFIRMED');
  });

  test('바닥분수는 7~8월만 — 11월 시즌 외', () => {
    expect(V.evaluateExperience(X.fountain_floor, at('2026-11-21', '19:30')).verdict).toBe(NOT);
  });

  test('바닥분수 7~8월 안 → 확인 필요 (가능으로 확정하지 않음)', () => {
    expect(V.evaluateExperience(X.fountain_floor, at('2026-08-10', '18:00'), { weather: 'clear' }).verdict).toBe(NEEDS);
  });
});

describe('§108 개방형 산책 (연육교·방파제)', () => {
  test('야간 산책은 공식 근거 없이 조건상 가능으로 확정하지 않는다', () => {
    for (const time of ['19:00', '21:00', '23:30']) {
      const r = V.evaluateExperience(X.yeonyuk_night_walk, at('2026-07-15', time));
      expect(r.verdict).toBe(NEEDS);
      expect(r.reasons).toContain('NIGHT_WALK_UNVERIFIED');
    }
  });

  test('산책 확인 메시지는 출입·조명·현장 통제 확인을 안내한다', () => {
    const r = V.evaluateExperience(X.yeonyuk_night_walk, at('2026-07-15', '21:00'));
    expect(r.notes.join(' ')).toContain('출입·조명·현장 통제');
  });
});

describe('§108 격리 · 불변 확인', () => {
  test('입력 누락 경험은 판단하지 않는다', () => {
    const r = V.evaluateExperience(X.train, { date: '2026-11-21' });
    expect(r.verdict).toBe(NEEDS);
    expect(r.reasons).toEqual(['TIME_REQUIRED']);
  });

  test('라벨은 고객 문구에 맞춰 세 가지 중 하나다', () => {
    expect(Object.values(V.LABEL_KO).sort()).toEqual(['조건상 가능', '조건상 불가', '확인 필요'].sort());
  });

  test('기존 관광지 공개 Gate 불변 (목록 13개, 미승인 장소 비공개)', () => {
    expect(gate.LEGACY_APPROVED_BASELINE.length).toBe(13);
    expect(gate.isCustomerPublicPlace({ code: 'aquaplanet' })).toBe(false);
    expect(gate.isCustomerPublicPlace({ code: 'odongdo' })).toBe(true);
  });

  test('고객 라우팅에 연결되지 않았다 (추천·응답 경로에서 이 모듈을 불러오지 않음)', () => {
    const files = ['services/soyeowoolService.js', 'services/travelGuideService.js', 'services/fallbackService.js'];
    for (const f of files) {
      const src = fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');
      expect(src).not.toMatch(/tourismVisitTime/);
    }
  });
});
