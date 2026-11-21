'use strict';
/**
 * §109 — 방문시간 판단 (§108 순수 함수) 을 고객 답변 문장으로 바꾼다.
 *
 * 진입점: buildVisitTimeAnswer(message) → null | { text, verdict, kind }
 *   - null 이면 기존 고객 답변 경로가 그대로 처리한다.
 * 원칙:
 *  - 고객에게 내부 판단 상태명·개발 코드 값을 노출하지 않는다. 문장은 아래 세 템플릿과 사유 문구만 쓴다.
 *  - 날짜만 있으면 시각을 가정하지 않는다. 시각만 있으면 날짜를 묻는다.
 *  - 공개 허용 목록 (touristPublicGate) 에 없는 장소는 장소 상세 판단을 하지 않고 일반 확인 필요 문구만 쓴다.
 *  - "지금" 은 Asia/Seoul 기준. 현재 시각은 setVisitClock 으로 주입할 수 있다 (테스트용).
 *  - 실시간 운영 상태를 확인했다고 말하지 않는다.
 */
const { VERDICT, asiaSeoulAt, evaluateFacility, evaluateExperience } = require('./tourismVisitTime');
const { parseVisitQuestion } = require('./visitTimeIntent');
const { getFacility, getExperience } = require('./visitTimeRegistry');
const { isCustomerPublicPlace } = require('./touristPublicGate');

const SENTENCE = Object.freeze({
  [VERDICT.POSSIBLE]: '확인된 정규 운영조건으로는 이용 가능한 시간대예요. 당일 운영은 별도로 확인해 주세요.',
  [VERDICT.NOT_POSSIBLE]: '확인된 정규 운영조건상 해당 시간에는 이용하기 어려워요.',
  [VERDICT.NEEDS]: '운영시간이나 이용조건이 충분히 확인되지 않아 가능 여부를 단정하기 어려워요.',
});

// 사유별 고객 문구 (내부 코드 값 대신 설명 문장)
const REASON_KO = Object.freeze({
  OUT_OF_SEASON: '정규 운영기간이 아니에요.',
  CLOSED_DAY: '정기 휴관일이에요.',
  HOLIDAY_CLOSED: '휴관 공지에 해당하는 날이에요.',
  BEFORE_OPEN: '개장 전 시간이에요.',
  AFTER_CLOSE: '운영 종료 시간이 지났어요.',
  AFTER_LAST_ENTRY: '마지막 입장 시간이 지났어요.',
  BEFORE_FIRST_TRAIN: '첫차 출발 전 시간이에요.',
  LAST_TRAIN_PASSED: '막차 시간이 지났어요.',
  LUNCH_BREAK: '점심시간에는 운행하지 않아요.',
  WEATHER_SUSPENDED: '우천이나 강풍 시에는 운영하지 않아요.',
  SHOW_TIME_UNCONFIRMED: '공연 여부와 종료 시각은 확정되지 않았어요.',
  WEATHER_UNCONFIRMED: '당일 날씨에 따라 운영이 달라질 수 있어요.',
  OPENING_TIME_CONFLICT: '출처마다 개방 시각이 달라 확정하지 않았어요.',
  HOURS_UNKNOWN: '운영시간이 확인되지 않았어요.',
  LAST_ENTRY_UNKNOWN: '마지막 입장 시각이 확인되지 않았어요.',
  NIGHT_WALK_UNVERIFIED: '야간 산책 가능 여부는 공식 근거가 확인되지 않았어요.',
  ACCESS_UNVERIFIED: '접근 조건이 확인되지 않았어요.',
  DATE_REQUIRED: '방문 날짜를 알려주시면 다시 확인해 드릴게요.',
  TIME_REQUIRED: '방문 시각을 알려주시면 다시 확인해 드릴게요.',
});
const REASON_FALLBACK = '확인된 정보가 부족해요.';

// §110: "지금 둘러볼 곳" 은 방문시간 답변으로 바꾸지 않고 기존 추천 경로에 맡긴다. 이 문구만 추천 응답 뒤에 붙는다.
const GENERAL_NOW_NOTICE = '방문 가능 여부는 장소별 운영 조건이 확인된 경우에만 안내할 수 있어요. 지금 열려 있는지는 확인하지 않았고, 이동시간이나 한 시간 안의 관람 완료도 보장하지 않아요. 방문 전에 현장 운영을 직접 확인해 주세요.';

let _clock = () => new Date();

/** 테스트용 현재 시각 주입. 이전 함수를 돌려준다. */
function setVisitClock(fn) {
  const prev = _clock;
  _clock = typeof fn === 'function' ? fn : () => new Date();
  return prev;
}

function _monthRangeText(months) {
  const s = [...months].sort((a, b) => a - b);
  return `${s[0]}~${s[s.length - 1]}월`;
}

function _reasonLines(res, ctx) {
  const lines = [];
  for (const r of res.reasons || []) {
    if (r === 'OUT_OF_SEASON' && ctx.seasonText) {
      const monthText = ctx.month ? `${ctx.month}월은 ` : '';
      lines.push(`${monthText}${ctx.name} 정규 운영기간(${ctx.seasonText}) 밖이라 공연을 보장하지 않아요.`);
    } else if (ctx.overrides && ctx.overrides[r]) {
      lines.push(ctx.overrides[r]);
    } else {
      lines.push(REASON_KO[r] || REASON_FALLBACK);
    }
  }
  return [...new Set(lines)];
}

// §128 B3: 날짜만 주어진 분수 질문의 정규 운영기간 밖 문구 (시각 표현 없음, 공연 보장 없음).
const DATE_ONLY_FOUNTAIN_NOT = '확인된 정규 운영기간 기준으로는 그 날짜의 공연을 보장하기 어려워요.';

/**
 * §113 F2: 음악분수·바닥분수 날짜 답변에 §97 검증 설명을 되돌린다.
 * 문구 원본은 soyeowoolService 의 검증 Knowledge (verifiedKnowledgeText) 를 단일 출처로 쓴다.
 * 종료 시각은 확정하지 않고, 연육교·산책은 분수와 별도 조건이라고만 말한다.
 * (지연 require: soyeowoolService 가 이 모듈을 불러오므로 모듈 로드 시점에는 require 하지 않는다.)
 */
function _fountainFactLines() {
  const k = JSON.parse(require('./soyeowoolService').verifiedKnowledgeText).odongdo || {};
  return [
    k.fountain_regular_season_ko,
    k.floor_fountain_season_ko,
    k.fountain_weather_ko,
    '공연 종료 시각은 공식 안내 간 차이가 있어 확정하지 않아요. 방문 전 여수시 공식 안내를 확인해 주세요.',
    k.night_walk_ko,
    '그날 공연 여부는 실시간으로 확인하지 않았어요.',
  ].filter(Boolean);
}

function _compose(res, ctx) {
  const lines = [ctx.sentenceOverride || SENTENCE[res.verdict]];
  if (res.verdict === VERDICT.POSSIBLE) {
    if (ctx.possibleLine) lines.push(ctx.possibleLine);
  } else {
    if (ctx.extraLines) lines.push(...ctx.extraLines);
    lines.push(..._reasonLines(res, ctx));
    if (ctx.tailLines) lines.push(...ctx.tailLines);
  }
  return { text: lines.join('\n'), verdict: res.verdict };
}

function _generic() {
  return { text: SENTENCE[VERDICT.NEEDS], verdict: VERDICT.NEEDS };
}

/** 날짜·시각 중 빠진 항목을 확인 필요 사유로 만든다. */
function _missingResult(at, extraReasons = []) {
  const reasons = [];
  if (!at.date) reasons.push('DATE_REQUIRED');
  if (!at.time) reasons.push('TIME_REQUIRED');
  return { verdict: VERDICT.NEEDS, reasons: [...reasons, ...extraReasons] };
}

function _answerFacility(q) {
  if (!isCustomerPublicPlace({ code: q.code })) return _generic();
  const rec = getFacility(q.code);
  if (!rec) return _generic();
  const at = q.at;
  let res;
  const ctx = {
    name: q.name,
    possibleLine: null,
    overrides: rec.conflict_note_ko ? { OPENING_TIME_CONFLICT: rec.conflict_note_ko } : null,
    extraLines: null,
  };
  if (!at.date || !at.time) {
    res = _missingResult(at, rec.opening_conflict ? ['OPENING_TIME_CONFLICT'] : []);
    if (rec.missing_note_ko) ctx.extraLines = [rec.missing_note_ko];
  } else {
    res = evaluateFacility(rec, { date: at.date, time: at.time });
  }
  return _compose(res, ctx);
}

function _seasonFor(exp, month) {
  if (!Array.isArray(exp.seasons)) return null;
  return exp.seasons.find((s) => s.months.includes(month)) || null;
}

function _answerExperience(q, nowAt) {
  if (q.place && !isCustomerPublicPlace({ code: q.place })) return _generic();
  const exp = getExperience(q.key);
  if (!exp) return _generic();
  const at = q.at;
  const year = Number(nowAt.date.slice(0, 4));

  let res;
  let ctx = { name: q.name, possibleLine: null, seasonText: null };

  if (exp.kind === 'fountain' || exp.kind === 'floor_fountain') {
    ctx.seasonText = _monthRangeText(exp.months);
    ctx.month = at.date ? Number(at.date.slice(5, 7)) : at.month;
    ctx.tailLines = _fountainFactLines();
    let input = null;
    if (at.date) {
      input = { date: at.date, time: at.time };
    } else if (at.month !== null) {
      // 음악분수·바닥분수의 운영 여부는 월(계절)만으로 정해진다. 날짜 중 하루를 고른 것이 아니다.
      input = { date: `${year}-${_pad2(at.month)}-01`, time: null };
    }
    res = input ? evaluateExperience(exp, input, {}) : _missingResult(at);
    // §128 B3: 시각 없이 날짜만 물은 경우에는 "해당 시간에는" 대신 날짜·계절 문구를 쓴다.
    if (res.verdict === VERDICT.NOT_POSSIBLE && !at.time) ctx.sentenceOverride = DATE_ONLY_FOUNTAIN_NOT;
  } else if (!at.date || !at.time) {
    const extra = exp.kind === 'open_area' ? ['NIGHT_WALK_UNVERIFIED'] : [];
    res = _missingResult(at, extra);
  } else {
    res = evaluateExperience(exp, { date: at.date, time: at.time }, { direction: q.direction });
    if (exp.kind === 'train' && res.verdict === VERDICT.POSSIBLE) {
      const month = Number(at.date.slice(5, 7));
      const season = _seasonFor(exp, month);
      if (season) {
        const last = q.direction === 'out' ? season.last_out : season.last_in;
        const dirText = q.direction === 'out' ? '나오는' : '들어가는';
        ctx.possibleLine = `${dirText} 막차는 ${last}이에요.`;
      }
    }
  }
  return _compose(res, ctx);
}

function _pad2(n) { return String(n).padStart(2, '0'); }

/** §110: 장소 없이 "지금 둘러볼 곳" 을 묻는 질문인지 (추천 경로 + 안내 문구 대상). */
function isGeneralNowQuestion(message) {
  const nowAt = asiaSeoulAt(_clock());
  const q = parseVisitQuestion(message, nowAt);
  return !!q && q.type === 'general_now';
}

/**
 * 방문시간 질문이면 고객 답변 문장을, 아니면 null 을 돌려준다.
 * @param {string} message
 * @returns {{text:string, verdict:string, kind:string}|null}
 */
function buildVisitTimeAnswer(message) {
  const nowAt = asiaSeoulAt(_clock());
  const q = parseVisitQuestion(message, nowAt);
  if (!q) return null;
  let out;
  if (q.type === 'general_now') return null; // §110: 추천 경로에 맡긴다
  if (q.type === 'facility') out = _answerFacility(q);
  else out = _answerExperience(q, nowAt);
  return { text: out.text, verdict: out.verdict, kind: q.type };
}

/**
 * §128 B1: "지금 둘러볼 곳" 추천 응답에 포함된 장소 중 개방 시각 출처 충돌이 있는 장소만 짧게 알린다.
 * 검증 상태가 없는 장소에는 문구를 덧붙이지 않는다.
 */
function generalNowPlaceNotes(places) {
  const out = [];
  for (const p of Array.isArray(places) ? places : []) {
    const rec = getFacility(p && p.place_code);
    if (!rec || !rec.conflict_note_ko) continue;
    const line = `${rec.name_ko}: ${rec.conflict_note_ko}`;
    if (!out.includes(line)) out.push(line);
  }
  return out;
}

module.exports = { buildVisitTimeAnswer, isGeneralNowQuestion, generalNowPlaceNotes, setVisitClock, SENTENCE, REASON_KO, GENERAL_NOW_NOTICE, DATE_ONLY_FOUNTAIN_NOT };
