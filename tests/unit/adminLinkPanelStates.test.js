'use strict';
/**
 * 관리자 상품 연결 패널 — 조회·변경 실패 구분 (2026-12-05).
 * 정상 '미연결'과 인증 실패(401)·서버 설정(503)·기타 실패를 구분하고, 실패 상태에서는 연결 목록과 변경 요청을 만들지 않는다.
 * 브라우저 실행 검증(모의 서버, 6개 상태)은 Evidence 에 기록. 이 테스트는 소스 구조를 검사한다.
 */
const fs = require('fs');
const path = require('path');

const PAGE = fs.readFileSync(
  path.join(__dirname, '../../dreamtown-frontend/src/pages/AdminBenefitPage.jsx'), 'utf8'
).replace(/\r\n/g, '\n');

const panelStart = PAGE.indexOf('function ProductLinkPanel(');
const panelEnd = PAGE.indexOf('// 메인 — AdminBenefitPage');
const PANEL = PAGE.slice(panelStart, panelEnd);

describe('안내 문구 (요청 승인 문구)', () => {
  test('인증 실패 / 관리자 기능 불가 / 조회 실패 문구가 정의되어 있다', () => {
    expect(PAGE).toContain("AUTH: '인증이 필요합니다. 상단에서 로그아웃한 뒤 관리자 키를 다시 입력해 주세요.'");
    expect(PAGE).toContain("DISABLED: '관리자 기능을 사용할 수 없습니다. (서버 관리자 키 설정 확인 필요)'");
    expect(PAGE).toContain("LOAD: '연결 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'");
  });
});

describe('조회 결과 구분', () => {
  test('HTTP 상태를 확인한다 (401, 503, 그 밖의 실패)', () => {
    expect(PANEL).toMatch(/if \(res\.status === 401\) return raise\('AUTH'\);/);
    expect(PANEL).toMatch(/if \(res\.status === 503\) return raise\('DISABLED'\);/);
    expect(PANEL).toMatch(/if \(!res\.ok\) return raise\('LOAD'\);/);
  });

  test('실패를 빈 결과로 바꾸는 .catch(() => ({ benefits: [] })) 패턴이 패널에 없다', () => {
    expect(PANEL).not.toMatch(/catch\(\(\) => \(\{ benefits: \[\] \}\)\)/);
  });

  test('정상 조회에서 연결 없음만 null(미연결)로 기록하고, 오류가 있으면 연결 맵을 비운다', () => {
    expect(PANEL).toContain('results[p.id] = match ? match.id : null;');
    expect(PANEL).toContain('setLinkMap(error ? {} : results);');
  });

  test('응답 형태가 맞지 않으면 실패로 처리한다', () => {
    expect(PANEL).toContain("if (!Array.isArray(r.benefits)) return raise('LOAD');");
  });

  test('여러 상품 중 실패가 섞이면 더 심각한 상태(AUTH > DISABLED > LOAD)를 표시한다', () => {
    expect(PAGE).toContain('const LOAD_ERROR_RANK = { AUTH: 3, DISABLED: 2, LOAD: 1 };');
  });
});

describe('표시 상태', () => {
  test('로딩 중에는 확인 중 문구, 오류 상태에서는 체크박스 목록 대신 안내 문구만 그린다', () => {
    expect(PANEL).toContain('연결 상태 확인 중…');
    expect(PANEL).toMatch(/if \(loadError\) \{\s*\n\s*return <div role='alert'[^>]*>\{LINK_LOAD_MESSAGE\[loadError\]\}<\/div>;/);
  });

  test('정상 상태에서는 연결됨/미연결 텍스트를 함께 보여준다', () => {
    expect(PANEL).toContain("{linked ? '연결됨' : '미연결'}");
  });
});

describe('변경 요청 (연결)', () => {
  test('오류 또는 미로딩 상태에서는 변경 요청을 보내지 않는다', () => {
    expect(PANEL).toMatch(/const toggle = async \(product\) => \{\s*\n\s*if \(loadError \|\| !loaded\) return;/);
  });

  test('POST 응답 상태를 확인하고 실패는 오류 안내로 던진다', () => {
    expect(PANEL).toMatch(/if \(!res\.ok\) \{\s*\n\s*const j = await res\.json\(\)\.catch\(\(\) => \(\{\}\)\);\s*\n\s*throw new Error\(linkChangeMessage\(res\.status, j\.error\)\);/);
  });

  test('성공 응답 뒤에만 다시 조회한다 (성공처럼 표시하지 않음)', () => {
    expect(PANEL).toMatch(/\}\);\s*\n\s*if \(!res\.ok\)[\s\S]*?\n\s*load\(\);/);
  });

  test('401 변경 실패 문구는 인증 안내와 같다', () => {
    expect(PAGE).toMatch(/function linkChangeMessage\(status, serverError\) \{\s*\n\s*if \(status === 401\) return LINK_LOAD_MESSAGE\.AUTH;/);
  });
});

describe('기존 인증·흐름 보존', () => {
  test('X-Admin-Key 헤더 방식을 유지하고 쿼리스트링 키를 쓰지 않는다', () => {
    expect(PANEL).toContain("headers: { 'X-Admin-Key': adminKey }");
    expect(PANEL).not.toMatch(/admin_key|[?&]key=/);
  });

  test('로그아웃 흐름과 키 저장 키 이름이 그대로다', () => {
    expect(PAGE).toContain("const logout = () => {\n    localStorage.removeItem(ADMIN_KEY_STORE);");
    expect(PAGE).toContain("const ADMIN_KEY_STORE = 'dt_admin_key';");
  });

  test('연결 해제 분기는 기존 구현 예정 안내를 유지한다 (새 기능 없음)', () => {
    expect(PANEL).toContain("alert('연결 해제는 관리자 API에서 link_id 조회 후 가능합니다. (구현 예정)');");
  });
});
