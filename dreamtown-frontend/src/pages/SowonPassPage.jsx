/**
 * DreamTown 소원패스 독립 페이지 — Route: /sowon-pass
 *
 * 범위: 프런트엔드 표시만. 발급·사용·PIN·관리자 호출 없음.
 * 혜택 목록은 공통 SowonPassPanel 이 공개 조회 API(GET /api/dt/benefits/starlight)로 읽는다.
 * 제휴 미확정 업체의 혜택 문구는 hideUnconfirmedBenefits 로 숨기고 '준비 중'으로 표시한다.
 * 문구: Founder 승인 문구 (상표 기호 미사용).
 */
import React from 'react';
import { useSoulTheme } from '../contexts/SoulThemeContext.jsx';
import SowonPassPanel, { SOWON_PASS_STRINGS } from '../components/SowonPassPanel.jsx';

const BRAND = {
  name:     'DreamTown 소원패스',
  headline: '여수의 따뜻한 환대를 만나보세요',
  sub:      '한 곳의 환대가 다음 환대로 이어집니다.',
};

export default function SowonPassPage() {
  const { resolvedTheme } = useSoulTheme();
  const t = SOWON_PASS_STRINGS.ko;

  return (
    <div
      className="soul-scope min-h-screen pb-24"
      data-soul-theme={resolvedTheme}
      style={{ overflowX: 'hidden', background: 'var(--soul-bg)', color: 'var(--soul-text)' }}
    >
      <header style={{ padding: '36px 20px 20px', textAlign: 'center' }}>
        <p style={{ fontSize: '0.75rem', color: '#FFD67A', fontWeight: 700, letterSpacing: '0.12em', margin: '0 0 8px' }}>
          {BRAND.name}
        </p>
        <h1 style={{ fontSize: '1.375rem', fontWeight: 700, color: 'var(--soul-text)', margin: '0 0 8px', wordBreak: 'keep-all', lineHeight: 1.35 }}>
          {BRAND.headline}
        </h1>
        <p style={{ fontSize: '0.875rem', color: 'var(--soul-text-muted)', margin: 0, wordBreak: 'keep-all', lineHeight: 1.6 }}>
          {BRAND.sub}
        </p>
      </header>

      <main style={{ maxWidth: '560px', margin: '0 auto', padding: '0 16px' }}>
        <SowonPassPanel t={t} lang="ko" hideUnconfirmedBenefits />
      </main>
    </div>
  );
}
