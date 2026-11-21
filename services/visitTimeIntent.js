'use strict';
/**
 * §109 — 고객 질문에서 방문시간 판단에 필요한 요소만 결정적으로 뽑는다.
 * LLM 미사용. 현재 시각을 직접 읽지 않는다 (호출자가 asiaSeoulAt 결과를 넘긴다).
 *
 * 반환: null  → 방문시간 답변 대상이 아님 (기존 경로가 처리)
 *       {type:'general_now'}                         지금 둘러볼 곳 질문
 *       {type:'facility', code, name, at}            특정 장소 방문 가능 여부
 *       {type:'experience', key, place, name, at, direction}  특정 경험 이용 가능 여부
 *   at = { date: 'YYYY-MM-DD'|null, time: 'HH:MM'|null, month: number|null }
 *
 * 범위 밖 (null): 식당 질문, 우천 신호 질문, 날짜·시각·지금·오늘 표현이 없는 질문,
 *   이용 가능 여부를 묻지 않는 질문 (예: 요금, 막차 시각 문의).
 */
const { detectRainyIntent } = require('./travelWeatherIntent');
const { isMunmeokjiFoodQuestion } = require('./munmeokjiIntent');

// 이용 가능 여부를 묻는 표현 (없으면 방문시간 답변을 하지 않는다)
const AVAIL_RE = /(가능|갈\s*수|볼\s*수|탈\s*수|걸을\s*수|할\s*수|이용|운영|운행|열어|되나|되는지|돼요|돼\?|가도)/;
// 지금 둘러볼 곳을 묻는 표현
const GENERAL_NOW_RE = /(둘러|볼\s*곳|갈\s*곳|가볼|어디)/;
// 실시간 운행·운영 상태 질문 ("지금 운행하고 있어?"). 실시간 정보가 없다는 기존 안내 경로(LIVE_UNAVAILABLE)를 그대로 쓴다.
const LIVE_STATUS_RE = /실시간|운행\s*(하고|중|돼|되고)|운영\s*중|영업\s*중|현재\s*(운행|운영|열)/;

const FACILITY_TERMS = Object.freeze([
  { re: /오동도/, code: 'odongdo', name: '오동도' },
  { re: /향일암/, code: 'hyangiram', name: '향일암' },
  { re: /케이블카/, code: 'cablecar', name: '케이블카' },
  { re: /아쿠아플라넷/, code: 'aquaplanet_yeosu', name: '아쿠아플라넷' },
]);

// 경험 용어. 음악분수·바닥분수·동백열차는 오동도 경험으로 본다 (검증 Registry 에 오동도 항목만 있다).
const EXPERIENCE_TERMS = Object.freeze([
  { re: /동백열차/, key: 'train', place: 'odongdo', name: '동백열차' },
  { re: /음악분수/, key: 'fountain_music', place: 'odongdo', name: '음악분수' },
  { re: /바닥분수/, key: 'fountain_floor', place: 'odongdo', name: '바닥분수' },
  { re: /연육교|방파제|산책/, key: 'yeonyuk_night_walk', place: null, name: '야간 산책' },
]);

// 시각: "오후 5시", "새벽 4시", "밤 9시 30분", "오후 3시" (1시간 제외)
const TIME_RE = /(새벽|아침|오전|오후|저녁|밤)?\s*(\d{1,2})시(?!간)(?:\s*(\d{1,2})분)?/;

function _pad(n) { return String(n).padStart(2, '0'); }

function _parseTime(m) {
  const r = TIME_RE.exec(m);
  if (!r) return null;
  let h = Number(r[2]);
  const min = r[3] !== undefined ? Number(r[3]) : 0;
  const pre = r[1] || '';
  if ((pre === '오후' || pre === '저녁') && h < 12) h += 12;
  if (pre === '밤' && h >= 6 && h < 12) h += 12;
  if (h > 23 || min > 59) return null;
  return `${_pad(h)}:${_pad(min)}`;
}

function _parseDateTime(m, nowAt) {
  const out = { date: null, time: null, month: null };
  let r = /(\d{4})-(\d{2})-(\d{2})/.exec(m);
  if (r) {
    out.date = `${r[1]}-${r[2]}-${r[3]}`;
  } else if ((r = /(\d{1,2})월\s*(\d{1,2})일/.exec(m))) {
    out.date = `${nowAt.date.slice(0, 4)}-${_pad(Number(r[1]))}-${_pad(Number(r[2]))}`;
  } else if (/오늘|지금/.test(m)) {
    out.date = nowAt.date;
  } else if ((r = /(\d{1,2})월/.exec(m))) {
    out.month = Number(r[1]);
  }
  out.time = _parseTime(m);
  if (out.time === null && /지금/.test(m)) out.time = nowAt.time;
  return out;
}

/**
 * @param {string} message 고객 메시지
 * @param {{date:string,time:string}} nowAt asiaSeoulAt(now) 결과 (Asia/Seoul)
 */
function parseVisitQuestion(message, nowAt) {
  const m = String(message || '').trim();
  if (!m || !nowAt || !nowAt.date || !nowAt.time) return null;
  // 식당 질문과 우천 질문은 기존 경로를 그대로 쓴다.
  if (isMunmeokjiFoodQuestion(m) || detectRainyIntent(m)) return null;
  if (LIVE_STATUS_RE.test(m)) return null;

  const expHit = EXPERIENCE_TERMS.find((t) => t.re.test(m)) || null;
  const facHit = expHit ? null : (FACILITY_TERMS.find((t) => t.re.test(m)) || null);

  if (!expHit && !facHit) {
    // "지금 한 시간 정도 둘러볼 곳" 같은 질문: 장소 없이 지금만 있는 경우
    if (/지금/.test(m) && GENERAL_NOW_RE.test(m)) return { type: 'general_now' };
    return null;
  }

  if (!AVAIL_RE.test(m)) return null;
  const at = _parseDateTime(m, nowAt);
  // 날짜·시각·월 중 하나도 없으면 방문시간 답변 대상이 아니다 (예: "오동도 갈 수 있어?").
  if (!at.date && !at.time && at.month === null) return null;

  if (expHit) {
    const direction = /나오는|나갈|나가는|나올/.test(m) ? 'out' : 'in';
    return { type: 'experience', key: expHit.key, place: expHit.place, name: expHit.name, at, direction };
  }
  return { type: 'facility', code: facHit.code, name: facHit.name, at };
}

module.exports = { parseVisitQuestion, _parseTime, _parseDateTime };
