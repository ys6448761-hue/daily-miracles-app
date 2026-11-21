'use strict';
/**
 * §113 F2 — 음악분수 날짜 답변에 §97 검증 설명 복원.
 * 문구 원본: soyeowoolService 의 검증 Knowledge (verifiedKnowledgeText). 운영 DB 와 무관.
 */
const A = require('../../services/visitTimeAnswer');
const { verifiedKnowledgeText } = require('../../services/soyeowoolService');

const K = JSON.parse(verifiedKnowledgeText).odongdo;
const at = (iso) => () => new Date(iso);
beforeEach(() => { A.setVisitClock(at('2026-11-21T10:00:00+09:00')); });

describe('§113 F2 — 음악분수 날짜 답변 정보 복원', () => {
  const QS = ['오늘 음악분수 볼 수 있어?', '11월에 오동도 음악분수 볼 수 있어?', '6월에 바닥분수 볼 수 있어?'];

  test.each(QS)('템플릿 첫 줄 + 사유 + §97 검증 설명을 함께 준다: %s', (q) => {
    const r = A.buildVisitTimeAnswer(q);
    expect(r).not.toBeNull();
    const lines = r.text.split('\n');
    expect(['확인된 정규 운영조건으로는 이용 가능한 시간대예요. 당일 운영은 별도로 확인해 주세요.',
      '확인된 정규 운영조건상 해당 시간에는 이용하기 어려워요.',
      '확인된 정규 운영기간 기준으로는 그 날짜의 공연을 보장하기 어려워요.',
      '운영시간이나 이용조건이 충분히 확인되지 않아 가능 여부를 단정하기 어려워요.']).toContain(lines[0]);
    expect(r.text).toContain(K.fountain_regular_season_ko);
    expect(r.text).toContain(K.floor_fountain_season_ko);
    expect(r.text).toContain(K.fountain_weather_ko);
    expect(r.text).toContain(K.night_walk_ko);
  });

  test('연육교·산책은 분수 운영과 별도 조건이라고 말한다', () => {
    const r = A.buildVisitTimeAnswer('오늘 음악분수 볼 수 있어?');
    expect(r.text).toContain('연육교·방파제 야간 산책은 동백열차나 음악분수 운영과 별도 경험이에요');
  });

  test('19:00/20:00 공연 종료 시각을 확정하지 않는다', () => {
    for (const q of QS) {
      const r = A.buildVisitTimeAnswer(q);
      expect(r.text).not.toMatch(/19:00|20:00|19시|20시/);
      expect(r.text).toContain('공연 종료 시각은 공식 안내 간 차이가 있어 확정하지 않아요');
    }
  });

  test('당일 공연 여부를 실시간 확인한 것처럼 말하지 않는다', () => {
    for (const q of QS) {
      const r = A.buildVisitTimeAnswer(q);
      expect(r.text).toContain('그날 공연 여부는 실시간으로 확인하지 않았어요.');
      expect(r.text).not.toMatch(/오늘은 운영|지금 공연 중|현재 운영|공연 중이에요/);
    }
  });

  test('연육교 야간 접근 가능 여부를 확정하지 않는다', () => {
    const r = A.buildVisitTimeAnswer('오늘 음악분수 볼 수 있어?');
    expect(r.text).not.toMatch(/야간 (산책|접근)[^\n]*(가능해요|할 수 있어요)/);
  });

  test('§97 검증 설명 원문은 Knowledge 값과 같다 (복원 근거)', () => {
    expect(K.fountain_regular_season_ko).toBe('음악분수 정규 운영기간은 3~10월이에요.');
    expect(K.floor_fountain_season_ko).toBe('바닥분수는 7~8월에 운영해요.');
    expect(K.fountain_weather_ko).toBe('음악분수와 바닥분수는 우천·강풍 시 운영하지 않아요.');
  });

  test('분수가 아닌 방문시간 답변 (동백열차) 에는 분수 설명을 붙이지 않는다', () => {
    const r = A.buildVisitTimeAnswer('오늘 오후 3시 오동도 동백열차 탈 수 있어?');
    expect(r.text).not.toContain('음악분수 정규 운영기간');
  });
});
