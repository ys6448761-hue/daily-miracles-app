'use strict';
/**
 * §108 — 관광지 전용 방문시간 판단 (순수 함수, DB·네트워크·현재 시각 접근 없음).
 *
 * 결과 (verdict):
 *   CONDITION_POSSIBLE      — 검증된 정규 운영조건상 가능. 현장 실제 운영 보장이 아니다.
 *   CONDITION_NOT_POSSIBLE  — 검증된 정규 운영조건상 불가.
 *   NEEDS_CONFIRMATION      — 조건이 없거나 충돌하거나 검증되지 않아 확인 필요.
 *
 * 원칙:
 *  - 날짜·시각은 호출자가 명시적으로 넣는다. 이 모듈은 현재 시각을 읽지 않는다.
 *  - 데이터에 없는 조건을 생성하지 않는다. 미확인 조건은 NEEDS_CONFIRMATION 으로 처리한다.
 *  - 식당 라스트오더 −30분 버퍼, 점심·저녁 규칙, 식당 체류 규칙은 쓰지 않는다.
 *  - 이동시간은 계산하지 않는다. 체류시간은 판단에 합산하지 않고 참고값으로만 그대로 돌려준다.
 *  - 기준 시간대는 Asia/Seoul. 현재 시각이 필요하면 asiaSeoulAt(now) 로 명시 변환한다.
 */

const VERDICT = Object.freeze({
  POSSIBLE: 'CONDITION_POSSIBLE',
  NOT_POSSIBLE: 'CONDITION_NOT_POSSIBLE',
  NEEDS: 'NEEDS_CONFIRMATION',
});

const LABEL_KO = Object.freeze({
  CONDITION_POSSIBLE: '조건상 가능',
  CONDITION_NOT_POSSIBLE: '조건상 불가',
  NEEDS_CONFIRMATION: '확인 필요',
});

const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const KO_DAY = { mon: '월', tue: '화', wed: '수', thu: '목', fri: '금', sat: '토', sun: '일' };

// ── 입력 파싱 ──────────────────────────────────────────────────────────────
function parseDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return { y, m, d, iso: s, weekday: WEEKDAY_KEYS[dt.getUTCDay()] };
}

function toMin(hhmm) {
  if (typeof hhmm !== 'string' || !/^\d{1,2}:\d{2}$/.test(hhmm)) return null;
  const [h, mi] = hhmm.split(':').map(Number);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}

/** Asia/Seoul 기준 날짜·시각을 명시적으로 만든다 (호출자가 now 를 넘길 때만 사용). */
function asiaSeoulAt(now) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

function monthOf(p) { return p.m; }

// ── 공통 결과 ──────────────────────────────────────────────────────────────
function result(verdict, reasons, notes, extra = {}) {
  return { verdict, label: LABEL_KO[verdict], reasons, notes, ...extra };
}

function missingInput(at) {
  const need = [];
  if (!at || !at.date) need.push('DATE_REQUIRED');
  if (!at || !at.time) need.push('TIME_REQUIRED');
  return need;
}

// ── 시설(장소) 판단 ────────────────────────────────────────────────────────
/**
 * @param {object} rec  장소 검증 레코드
 *   - opening_hours_json: { mon:{open,close,last_entry?,closed?}, ... } (없으면 null)
 *   - closed_day: 정기 휴관 요일 한 글자 ('월' 등) 또는 ''
 *   - holidays: { verified: boolean, closed_dates: ['YYYY-MM-DD'] }  (검증된 규칙만 verified:true)
 *   - seasons: [{ months:[...] }]  시설 자체의 계절 운영기간 (선택)
 *   - opening_conflict: boolean    출처 간 개방 시각 충돌 시 true
 *   - open_area: boolean           개방형 장소 (입장 마감 개념 없음) → 접근 조건 검증 전까지 확인 필요
 *   - access_verified: boolean     개방형 장소의 접근 조건 검증 여부
 *   - plan_stay_minutes: { minutes, source }  계획용 참고값 (판단에 합산하지 않음)
 * @param {{date:string,time:string}} at  명시적 방문 날짜·시각
 */
function evaluateFacility(rec, at) {
  const need = missingInput(at);
  if (need.length) return result(VERDICT.NEEDS, need, ['필요한 날짜·시각이 없어 판단하지 않았어요.']);
  const d = parseDate(at.date);
  const t = toMin(at.time);
  if (!d || t === null) return result(VERDICT.NEEDS, ['INVALID_INPUT'], ['날짜 또는 시각 형식이 올바르지 않아요.']);
  if (!rec || typeof rec !== 'object') return result(VERDICT.NEEDS, ['RECORD_MISSING'], ['장소 정보가 없어요.']);

  const notes = [];
  const extra = {};
  if (rec.plan_stay_minutes && typeof rec.plan_stay_minutes.minutes === 'number') {
    extra.plan_stay = { minutes: rec.plan_stay_minutes.minutes, source: rec.plan_stay_minutes.source || null, note: '계획용 참고값 (입장 가능 판단에 포함하지 않음)' };
  }

  // 개방형 장소: 입장 마감이 없으므로 접근 조건이 검증되지 않으면 확정하지 않는다.
  if (rec.open_area) {
    if (rec.access_verified !== true) return result(VERDICT.NEEDS, ['ACCESS_UNVERIFIED'], ['개방형 장소의 접근 조건이 검증되지 않아 확정하지 않아요.'], extra);
    notes.push('접근 조건은 검증된 값 기준입니다.');
  }

  // 시설 계절 운영기간
  if (Array.isArray(rec.seasons) && rec.seasons.length) {
    const inSeason = rec.seasons.some((s) => Array.isArray(s.months) && s.months.includes(monthOf(d)));
    if (!inSeason) return result(VERDICT.NOT_POSSIBLE, ['OUT_OF_SEASON'], ['정규 운영기간 밖입니다.'], extra);
  }

  // 정기 휴관
  if (rec.closed_day && KO_DAY[d.weekday] === rec.closed_day) {
    return result(VERDICT.NOT_POSSIBLE, ['CLOSED_DAY'], ['정기 휴관일입니다.'], extra);
  }
  // 검증된 공휴일 휴관
  const holidays = rec.holidays || {};
  if (holidays.verified === true && Array.isArray(holidays.closed_dates) && holidays.closed_dates.includes(d.iso)) {
    return result(VERDICT.NOT_POSSIBLE, ['HOLIDAY_CLOSED'], ['검증된 휴관 공지에 해당하는 날입니다.'], extra);
  }
  if (!(holidays.verified === true)) notes.push('공휴일 휴관 규칙이 검증되지 않아 공휴일은 확인이 필요할 수 있어요.');

  // 출처 충돌
  // §109: 검증된 상시 개방 공간 (예: 오동도 섬, 여수시 공식 '상시 개방'). 접근 조건 검증은 위에서 끝났다.
  if (rec.always_open === true) return result(VERDICT.POSSIBLE, [], notes, extra);

  if (rec.opening_conflict === true) return result(VERDICT.NEEDS, ['OPENING_TIME_CONFLICT'], ['출처마다 운영 시각이 달라 확정하지 않아요. 방문일 공식 확인이 필요해요.'], extra);

  // 요일별 운영시간
  const sched = rec.opening_hours_json && typeof rec.opening_hours_json === 'object' ? rec.opening_hours_json[d.weekday] : null;
  if (!sched) return result(VERDICT.NEEDS, ['HOURS_UNKNOWN'], ['요일별 운영시간이 확인되지 않았어요.'], extra);
  if (sched.closed === true) return result(VERDICT.NOT_POSSIBLE, ['CLOSED_DAY'], [`${KO_DAY[d.weekday]}요일은 휴관으로 기록되어 있어요.`], extra);
  const open = toMin(sched.open);
  const close = toMin(sched.close);
  if (open === null || close === null) return result(VERDICT.NEEDS, ['HOURS_UNKNOWN'], ['운영 시각이 불완전해요.'], extra);

  if (t < open) return result(VERDICT.NOT_POSSIBLE, ['BEFORE_OPEN'], ['개장 전입니다.'], extra);
  if (t >= close) return result(VERDICT.NOT_POSSIBLE, ['AFTER_CLOSE'], ['운영 종료 시각 이후입니다.'], extra);

  // 마지막 입장 (식당 라스트오더 −30분 버퍼는 적용하지 않는다)
  if (sched.last_entry === undefined || sched.last_entry === null) {
    return result(VERDICT.NEEDS, ['LAST_ENTRY_UNKNOWN'], ['마지막 입장 시각이 확인되지 않았어요.'], extra);
  }
  const lastEntry = toMin(sched.last_entry);
  if (lastEntry === null) return result(VERDICT.NEEDS, ['LAST_ENTRY_UNKNOWN'], ['마지막 입장 시각이 불완전해요.'], extra);
  if (t > lastEntry) return result(VERDICT.NOT_POSSIBLE, ['AFTER_LAST_ENTRY'], ['마지막 입장 시각이 지났어요.'], extra);

  return result(VERDICT.POSSIBLE, [], notes, extra);
}

// ── 경험(이용 항목) 판단 ───────────────────────────────────────────────────
/**
 * 오동도처럼 같은 장소 안의 경험을 따로 판단한다.
 *  kind 'train'          동백열차: months 별 first/last 출발시각, 점심 미운행
 *  kind 'fountain'       음악분수: 정규 months (공연 종료 시각은 확정하지 않음)
 *  kind 'floor_fountain' 바닥분수: 정규 months
 *  kind 'open_area'      연육교·방파제 등 개방형 산책: 접근·야간 조건 검증 전까지 확인 필요
 * @param {object} exp
 * @param {{date:string,time:string}} at
 * @param {{weather?: 'clear'|'rain'|'strong_wind'|'unknown', direction?: 'in'|'out'}} ctx
 */
function fountainResult(exp, d, weather) {
  if (!Array.isArray(exp.months) || !exp.months.includes(d.m)) {
    return result(VERDICT.NOT_POSSIBLE, ['OUT_OF_SEASON'], ['정규 운영기간 밖이라 공연을 보장하지 않아요.']);
  }
  if (weather === 'rain' || weather === 'strong_wind') {
    return result(VERDICT.NOT_POSSIBLE, ['WEATHER_SUSPENDED'], ['우천·강풍 시에는 운영하지 않아요.']);
  }
  const reasons = ['SHOW_TIME_UNCONFIRMED'];
  if (weather === 'unknown') reasons.push('WEATHER_UNCONFIRMED');
  return result(VERDICT.NEEDS, reasons, ['정규 운영기간 안이지만 그날 공연 여부와 종료 시각은 확정하지 않아요.']);
}

function evaluateExperience(exp, at, ctx = {}) {
  // §109: 음악분수·바닥분수는 날짜(계절·우천)만으로 판단한다. 시각은 종료 시각 미확정이라 쓰지 않는다.
  if (exp && (exp.kind === 'fountain' || exp.kind === 'floor_fountain') && at && at.date && !at.time) {
    const dd = parseDate(at.date);
    if (!dd) return result(VERDICT.NEEDS, ['INVALID_INPUT'], ['날짜 형식이 올바르지 않아요.']);
    return fountainResult(exp, dd, ctx.weather || 'unknown');
  }
  const need = missingInput(at);
  if (need.length) return result(VERDICT.NEEDS, need, ['필요한 날짜·시각이 없어 판단하지 않았어요.']);
  const d = parseDate(at.date);
  const t = toMin(at.time);
  if (!d || t === null) return result(VERDICT.NEEDS, ['INVALID_INPUT'], ['날짜 또는 시각 형식이 올바르지 않아요.']);
  if (!exp || typeof exp !== 'object') return result(VERDICT.NEEDS, ['EXPERIENCE_MISSING'], ['경험 정보가 없어요.']);

  const weather = ctx.weather || 'unknown';
  const notes = [];

  if (exp.kind === 'open_area') {
    return result(VERDICT.NEEDS, ['NIGHT_WALK_UNVERIFIED'], ['야간 산책 가능 여부는 공식 근거가 없어 확정하지 않아요. 출입·조명·현장 통제는 방문 전 확인해 주세요.']);
  }

  if (exp.kind === 'train') {
    const season = (exp.seasons || []).find((s) => s.months.includes(d.m));
    if (!season) return result(VERDICT.NEEDS, ['SEASON_UNKNOWN'], ['계절별 막차 기준을 찾지 못했어요.']);
    const dir = ctx.direction === 'out' ? 'out' : 'in';
    const first = dir === 'out' ? season.first_out : season.first_in;
    const last = dir === 'out' ? season.last_out : season.last_in;
    const firstMin = toMin(first), lastMin = toMin(last);
    if (firstMin === null || lastMin === null) return result(VERDICT.NEEDS, ['TRAIN_TIME_UNKNOWN'], ['열차 출발 시각이 불완전해요.']);
    const lunch = exp.lunch_break ? [toMin(exp.lunch_break.from), toMin(exp.lunch_break.to)] : null;
    if (lunch && t >= lunch[0] && t < lunch[1]) return result(VERDICT.NOT_POSSIBLE, ['LUNCH_BREAK'], ['점심시간에는 열차가 운행하지 않아요.']);
    if (t < firstMin) return result(VERDICT.NOT_POSSIBLE, ['BEFORE_FIRST_TRAIN'], ['첫차 시각 이전입니다.']);
    if (t > lastMin) return result(VERDICT.NOT_POSSIBLE, ['LAST_TRAIN_PASSED'], ['막차 시각이 지났어요.']);
    notes.push(`${season.months[0]}~${season.months[season.months.length - 1]}월 ${dir === 'out' ? '나오는' : '들어가는'} 막차 ${last} 기준입니다.`);
    return result(VERDICT.POSSIBLE, [], notes);
  }

  if (exp.kind === 'fountain' || exp.kind === 'floor_fountain') {
    return fountainResult(exp, d, weather);
  }

  return result(VERDICT.NEEDS, ['EXPERIENCE_KIND_UNKNOWN'], ['알 수 없는 경험 유형이에요.']);
}

module.exports = {
  VERDICT,
  LABEL_KO,
  evaluateFacility,
  evaluateExperience,
  asiaSeoulAt,
  parseDate,
  toMin,
};
