'use strict';
/**
 * AI 업셀 구매 버튼 임시 중단 (긴급 보안 조치, 2026-12-05).
 * - 구매 기능 상수 true, 클릭 핸들러가 구매 API 호출 전에 반환
 * - 버튼은 항상 비활성, 문구는 "구매 기능을 준비 중입니다"
 * - 그 밖의 업셀 화면 구성(선택, 닫기 등)은 유지
 * 소스 검사 (렌더링 없음). 실제 화면 확인은 빌드 산출물로 별도 수행.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../..');
const MODAL = fs.readFileSync(
  path.join(ROOT, 'dreamtown-frontend/src/components/AiUpsellModal.jsx'), 'utf8'
).replace(/\r\n/g, '\n');

describe('구매 기능 임시 중단', () => {
  test('모듈 상수 PURCHASE_DISABLED 가 true 이다', () => {
    expect(MODAL).toContain('const PURCHASE_DISABLED = true;');
  });

  test('클릭 핸들러는 구매 API 호출 전에 반환한다', () => {
    const guardIdx = MODAL.indexOf('if (PURCHASE_DISABLED) return;');
    const callIdx = MODAL.indexOf('purchaseAiProduct({');
    expect(guardIdx).toBeGreaterThan(-1);
    expect(callIdx).toBeGreaterThan(-1);
    expect(guardIdx).toBeLessThan(callIdx);
  });

  test('구매 API 호출은 핸들러 안 한 곳뿐이다', () => {
    const calls = MODAL.match(/purchaseAiProduct\(/g) || [];
    expect(calls.length).toBe(1);
  });

  test('버튼은 항상 비활성이다 (로딩 여부와 무관)', () => {
    expect(MODAL).toContain('disabled={PURCHASE_DISABLED || loading}');
  });

  test('버튼 문구는 준비 중 안내이다', () => {
    expect(MODAL).toContain("{PURCHASE_DISABLED ? '구매 기능을 준비 중입니다' : (loading ? '처리 중...' : upsell.cta)}");
  });

  test('구매 API 경로 문자열을 모달이 직접 쓰지 않는다 (래퍼 경유 호출도 가드 뒤)', () => {
    expect(MODAL).not.toMatch(/\/api\/dt\/ai-unlock\/purchase/);
  });
});

describe('기존 업셀 화면 유지', () => {
  test('나중에 버튼(닫기)과 상품 선택 로직이 남아 있다', () => {
    expect(MODAL).toContain('나중에');
    expect(MODAL).toContain('onClick={handleClose}');
    expect(MODAL).toContain('setSelected(p.product_type)');
  });

  test('업셀 이벤트 로깅 함수 import 는 유지된다', () => {
    expect(MODAL).toContain("import { logAiUpsellEvent, purchaseAiProduct } from '../api/dreamtown.js';");
  });
});
