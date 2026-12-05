'use strict';
/**
 * DreamTown 소원패스 독립 페이지 /sowon-pass (2026-12, 방안 B) — 소스 검사 (렌더링·외부 호출 없음).
 * - 라우트 등록, 승인 문구, ™ 미사용
 * - 발급·사용·PIN·관리자 호출 없음 (페이지·공통 패널 모두)
 * - 독립 페이지에서만 미확정 제휴 혜택 문구 숨김 (/kenny 기본 동작 유지)
 * - 패널 추출 후 /kenny 는 같은 문구·같은 패널을 쓴다
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const APP = read('dreamtown-frontend/src/App.jsx');
const PAGE = read('dreamtown-frontend/src/pages/SowonPassPage.jsx');
const PANEL = read('dreamtown-frontend/src/components/SowonPassPanel.jsx');
const KENNY = read('dreamtown-frontend/src/pages/KennyHotelPage.jsx');

const FORBIDDEN_CALL = /starlight-coupon|\/issue\b|\/redeem\b|adminStarlight|\/api\/admin|x-admin-key|ADMIN_API_KEY|[?&]key=|method:\s*['"]POST['"]|method:\s*['"](PUT|PATCH|DELETE)['"]/;
const FORBIDDEN_ENV = /import\.meta\.env|process\.env|VITE_|NEXT_PUBLIC_/;

describe('라우트 등록', () => {
  test('/sowon-pass 는 SowonPassPage 로 연결된다', () => {
    expect(APP).toContain("import SowonPassPage from './pages/SowonPassPage.jsx';");
    expect(APP).toContain('<Route path="/sowon-pass" element={<SowonPassPage />} />');
  });

  test('기존 /kenny 라우트는 그대로 유지된다', () => {
    expect(APP).toContain('<Route path="/kenny" element={<KennyHotelPage />} />');
  });
});

describe('독립 페이지 — 승인 문구와 표시 규칙', () => {
  test('승인 문구 3종이 정확히 들어간다', () => {
    expect(PAGE).toContain("name:     'DreamTown 소원패스'");
    expect(PAGE).toContain("headline: '여수의 따뜻한 환대를 만나보세요'");
    expect(PAGE).toContain("sub:      '한 곳의 환대가 다음 환대로 이어집니다.'");
  });

  test('상표 기호 ™ 는 새 파일 어디에도 없다', () => {
    expect(PAGE).not.toContain('™');
    expect(PANEL).not.toContain('™');
  });

  test('페이지는 공통 패널을 옵션 없이 쓴다 (정책은 패널 한 곳에서 적용)', () => {
    expect(PAGE).toContain('<SowonPassPanel t={t} lang="ko" />');
    expect(PAGE).not.toMatch(/hideUnconfirmedBenefits/);
  });

  test('패널: 확정 제휴(affiliation_status=confirmed) 업체만 목록에 쓴다', () => {
    expect(PANEL).toContain("return (list ?? []).filter(p => p.affiliation_status === 'confirmed');");
    expect(PANEL).toContain('const rawList = visiblePartners(data[activeTab]);');
  });

  test('패널: 미확정 업체 카드·혜택 문구를 그리는 경로가 없다 (옵션·준비 중 분기 제거)', () => {
    expect(PANEL).not.toMatch(/hideUnconfirmedBenefits|sowonpassPending/);
    expect(PANEL).toContain('(partner.benefits ?? []).map(b => (');
  });

  test('패널: 확정 제휴처가 없으면 정책 문구만 표시 (ko/en)', () => {
    expect(PANEL).toContain("sowonpassEmpty:      '제휴 혜택을 준비하고 있어요.',");
    expect(PANEL).toContain("sowonpassEmpty:      'We are preparing partner benefits.',");
    expect(PANEL).toContain(') : rawList.length === 0 ? (');
  });

  test('패널: 이용 가능 표시·발급 버튼 문구가 없다', () => {
    expect(PANEL).not.toMatch(/이용 가능|쿠폰 받기|발급받기|Available/);
  });
});

describe('발급·사용·관리자 호출 없음', () => {
  test('페이지 파일에 발급·사용·관리자·키 관련 호출이 없다', () => {
    expect(PAGE).not.toMatch(FORBIDDEN_CALL);
    expect(PAGE).not.toMatch(FORBIDDEN_ENV);
    expect(PAGE).not.toMatch(/fetch\(/);
  });

  test('공통 패널은 공개 조회 GET 1개만 쓴다', () => {
    const fetches = PANEL.match(/fetch\([^)]*\)/g) || [];
    expect(fetches).toEqual(["fetch('/api/dt/benefits/starlight?city_code=yeosu')"]);
    expect(PANEL).not.toMatch(FORBIDDEN_CALL);
    expect(PANEL).not.toMatch(FORBIDDEN_ENV);
  });
});

describe('/kenny 패널 추출 — 동작·문구 보존', () => {
  test('케니 페이지는 공통 패널을 import 하고 자체 정의를 가지지 않는다', () => {
    expect(KENNY).toContain("import SowonPassPanel, { SOWON_PASS_STRINGS } from '../components/SowonPassPanel.jsx';");
    expect(KENNY).not.toMatch(/function SowonPassPanel\(/);
    expect(KENNY).toContain("{id === 'benefit' && <SowonPassPanel t={t} lang={lang} />}");
  });

  test('케니도 같은 패널을 옵션 없이 쓴다 (제휴 정책 공통 적용)', () => {
    expect(KENNY).toContain("{id === 'benefit' && <SowonPassPanel t={t} lang={lang} />}");
    expect(KENNY).not.toMatch(/hideUnconfirmedBenefits/);
  });

  test('케니 ko/en 문구는 공통 사전에서 가져온다 (중복 정의 없음)', () => {
    expect(KENNY).toContain('...SOWON_PASS_STRINGS.ko,');
    expect(KENNY).toContain('...SOWON_PASS_STRINGS.en,');
    expect(KENNY).not.toMatch(/sowonpassTabHotel:\s*'/);
  });

  test('ko/en 문구 키 집합이 같다', () => {
    const block = (lang) => {
      const start = PANEL.indexOf(`  ${lang}: {`);
      const end = PANEL.indexOf('\n  },', start);
      return [...PANEL.slice(start, end).matchAll(/(sowonpass\w+):/g)].map((m) => m[1]);
    };
    expect(block('ko').length).toBeGreaterThan(0);
    expect(block('ko')).toEqual(block('en'));
  });
});

describe('여정 오버레이 제외 — 소원패스 페이지에 케이블카 제안·쿠폰 카드 미노출', () => {
  const JSE = read('dreamtown-frontend/src/components/JourneySceneEngine.jsx');

  test('SOUL_PATH_PREFIXES 에 /sowon-pass 가 있고 기존 /kenny 제외는 유지된다', () => {
    expect(JSE).toContain("const SOUL_PATH_PREFIXES = ['/muyojeong', '/soul/', '/kenny', '/sowon-pass'];");
  });

  test('오버레이 비활성 가드(isSoulPath → return null)가 그대로 있다', () => {
    expect(JSE).toMatch(/if \(isSoulPath\(\)\) return null;/);
  });
});

describe('발급·사용 버튼 없음 (페이지 진입 기준)', () => {
  test('페이지·패널에 button onClick 중 탭 전환 외 핸들러가 없다', () => {
    const handlers = [...(PAGE + PANEL).matchAll(/onClick=\{([^}]*)\}/g)].map((m) => m[1]);
    for (const h of handlers) {
      expect(h).toMatch(/handleAreaTab|setActiveCategory/);
    }
  });
});
