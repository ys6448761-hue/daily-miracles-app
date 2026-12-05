import React from 'react';

// 소원패스 별빛혜택 패널 — /kenny 와 /sowon-pass 가 함께 쓴다.
// 공개 조회 API(GET /api/dt/benefits/starlight)만 사용. 발급·사용·관리자 호출 없음.

export const SOWON_PASS_STRINGS = {
  ko: {
    sowonpassTitle:    '소원패스 (SOWON PASS)',
    sowonpassEp:       'EP01 별빛혜택',
    sowonpassTabHotel: '호텔 케니 주변',
    sowonpassTabCity:  '여수 시내',
    sowonpassTabAll:        '전체',
    sowonpassTabRestaurant: '음식점',
    sowonpassTabCafe:       '카페',
    sowonpassTabCoupon:     '제휴 혜택',
    sowonpassNight:      '야간',
    sowonpassCoupon:     '제휴 혜택',
    sowonpassIntro:      '소개',
    sowonpassEmpty:      '별빛혜택 준비 중이에요. 곧 여수의 멋진 혜택들을 소개할게요.',
    sowonpassCatEmpty:   '이 카테고리에 등록된 업체가 없어요.',
    sowonpassLoading:    '혜택 정보를 불러오는 중…',
    sowonpassError:      '혜택 정보를 불러오지 못했어요.',
    sowonpassMapLink:    '지도 보기',
    sowonpassPending:    '제휴 혜택은 준비 중이에요.',
  },
  en: {
    sowonpassTitle:    'Sowon Pass',
    sowonpassEp:       'EP01 Starlight Benefits',
    sowonpassTabHotel: 'Near Kenny Hotel',
    sowonpassTabCity:  'Downtown Yeosu',
    sowonpassTabAll:        'All',
    sowonpassTabRestaurant: 'Restaurant',
    sowonpassTabCafe:       'Café',
    sowonpassTabCoupon:     'Partner Benefit',
    sowonpassNight:      'Night',
    sowonpassCoupon:     'Partner Benefit',
    sowonpassIntro:      'Info',
    sowonpassEmpty:      'Starlight benefits coming soon. We\'ll share great Yeosu perks shortly.',
    sowonpassCatEmpty:   'No places in this category yet.',
    sowonpassLoading:    'Loading benefits…',
    sowonpassError:      'Could not load benefits.',
    sowonpassMapLink:    'Map',
    sowonpassPending:    'Partner benefit coming soon.',
  },
};

// ── 소원패스 별빛혜택 패널 ─────────────────────────────────────────────────────
// hideUnconfirmedBenefits: 독립 페이지 전용. 제휴 미확정(has_coupon=false) 업체의 혜택 문구를 숨기고 '준비 중'으로 표시.
// 기본값 false 는 기존 /kenny 패널 동작을 그대로 유지한다.
export default function SowonPassPanel({ t, lang, hideUnconfirmedBenefits = false }) {
  const [activeTab, setActiveTab] = React.useState('hotel_vicinity');
  const [activeCategory, setActiveCategory] = React.useState('all');
  const [data, setData] = React.useState({ hotel_vicinity: [], yeosu_city: [] });
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState(false);

  React.useEffect(() => {
    setLoading(true);
    setError(false);
    fetch('/api/dt/benefits/starlight?city_code=yeosu')
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(d => { setData(d); setLoading(false); })
      .catch(() => { setError(true); setLoading(false); });
  }, []);

  function handleAreaTab(tab) {
    setActiveTab(tab);
    setActiveCategory('all');
  }

  const rawList = data[activeTab] ?? [];
  const list = rawList.filter(p => {
    if (activeCategory === 'all')        return true;
    if (activeCategory === 'coupon')     return p.has_coupon;
    if (activeCategory === 'restaurant') return p.category === 'restaurant';
    if (activeCategory === 'cafe')       return p.category === 'cafe';
    return true;
  });

  const CATEGORY_ICON = {
    cafe:          '☕',
    restaurant:    '🍽',
    night:         '🌙',
    activity:      '✦',
    transport:     '🚢',
    accommodation: '🏨',
    etc:           '📍',
  };

  const CAT_TABS = [
    { key: 'all',        label: t.sowonpassTabAll },
    { key: 'restaurant', label: t.sowonpassTabRestaurant },
    { key: 'cafe',       label: t.sowonpassTabCafe },
    { key: 'coupon',     label: t.sowonpassTabCoupon },
  ];

  const tabBtn = (active) => ({
    padding:      '5px 12px',
    borderRadius: '20px',
    border:       active ? '1.5px solid #FFD67A' : '1px solid var(--soul-chip-border)',
    background:   active ? 'rgba(255,214,122,0.12)' : 'var(--soul-chip-bg)',
    color:        active ? '#FFD67A' : 'var(--soul-text-muted)',
    fontSize:     '0.8125rem',
    fontWeight:   active ? 600 : 400,
    cursor:       'pointer',
  });

  return (
    <div
      style={{
        borderRadius: '14px',
        border:       '1px solid rgba(255,214,122,0.25)',
        background:   'rgba(255,214,122,0.03)',
        padding:      '16px',
      }}
    >
      {/* 헤더 */}
      <div style={{ marginBottom: '12px' }}>
        <p style={{ fontSize: '0.75rem', color: '#FFD67A', fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', margin: '0 0 2px' }}>
          SOWON PASS
        </p>
        <p style={{ fontSize: '0.6875rem', color: 'rgba(255,214,122,0.7)', fontWeight: 500, margin: 0 }}>
          {t.sowonpassEp}
        </p>
      </div>

      {/* 지역 탭 */}
      <div style={{ display: 'flex', gap: '6px', marginBottom: '8px' }}>
        {(['hotel_vicinity', 'yeosu_city']).map(tab => (
          <button
            key={tab}
            onClick={() => handleAreaTab(tab)}
            style={tabBtn(activeTab === tab)}
          >
            {tab === 'hotel_vicinity' ? t.sowonpassTabHotel : t.sowonpassTabCity}
          </button>
        ))}
      </div>

      {/* 카테고리 탭 */}
      <div style={{ display: 'flex', gap: '6px', marginBottom: '14px', flexWrap: 'wrap' }}>
        {CAT_TABS.map(({ key, label }) => (
          <button
            key={key}
            onClick={() => setActiveCategory(key)}
            style={{
              ...tabBtn(activeCategory === key),
              fontSize: '0.75rem',
              padding:  '4px 10px',
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 콘텐츠 */}
      {loading ? (
        <p style={{ fontSize: '0.8125rem', color: 'var(--soul-text-muted)', textAlign: 'center', padding: '20px 0' }}>
          {t.sowonpassLoading}
        </p>
      ) : error ? (
        <p style={{ fontSize: '0.8125rem', color: 'var(--soul-text-muted)', textAlign: 'center', padding: '20px 0' }}>
          {t.sowonpassError}
        </p>
      ) : rawList.length === 0 ? (
        <p style={{ fontSize: '0.8125rem', color: 'var(--soul-text-muted)', textAlign: 'center', padding: '20px 0', lineHeight: 1.6, wordBreak: 'keep-all' }}>
          {t.sowonpassEmpty}
        </p>
      ) : list.length === 0 ? (
        <p style={{ fontSize: '0.8125rem', color: 'var(--soul-text-muted)', textAlign: 'center', padding: '20px 0', lineHeight: 1.6, wordBreak: 'keep-all' }}>
          {t.sowonpassCatEmpty}
        </p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {list.map(partner => (
            <div
              key={partner.id}
              style={{
                borderRadius: '12px',
                border:       '1px solid var(--soul-chip-border)',
                background:   'var(--soul-card-bg)',
                padding:      '12px 14px',
              }}
            >
              {/* 업체 헤더 */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '6px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ fontSize: '1rem' }}>{CATEGORY_ICON[partner.category] ?? '📍'}</span>
                  <span style={{ fontSize: '0.9375rem', fontWeight: 600, color: 'var(--soul-text)', wordBreak: 'keep-all' }}>
                    {partner.name}
                  </span>
                  {partner.is_night && (
                    <span style={{
                      fontSize: '0.625rem', fontWeight: 600, padding: '2px 7px', borderRadius: '12px',
                      background: 'rgba(100,120,255,0.12)', color: '#8899ff',
                      border: '1px solid rgba(100,120,255,0.25)',
                    }}>
                      {t.sowonpassNight}
                    </span>
                  )}
                  <span style={{
                    fontSize: '0.625rem', fontWeight: 600, padding: '2px 7px', borderRadius: '12px',
                    background: partner.has_coupon ? 'rgba(255,214,122,0.15)' : 'rgba(150,150,150,0.10)',
                    color:      partner.has_coupon ? '#FFD67A' : 'var(--soul-text-subtle)',
                    border:     `1px solid ${partner.has_coupon ? 'rgba(255,214,122,0.30)' : 'rgba(150,150,150,0.20)'}`,
                  }}>
                    {partner.has_coupon ? t.sowonpassCoupon : t.sowonpassIntro}
                  </span>
                </div>
                {partner.naver_map_url && (
                  <a
                    href={partner.naver_map_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ fontSize: '0.6875rem', color: '#FFD67A', textDecoration: 'none', whiteSpace: 'nowrap' }}
                  >
                    {t.sowonpassMapLink} →
                  </a>
                )}
              </div>

              {/* 혜택 목록 */}
              {hideUnconfirmedBenefits && !partner.has_coupon && (partner.benefits ?? []).length > 0 ? (
                <p style={{ fontSize: '0.8125rem', color: 'var(--soul-text-subtle)', margin: '6px 0 0', lineHeight: 1.45, wordBreak: 'keep-all' }}>
                  {t.sowonpassPending}
                </p>
              ) : (partner.benefits ?? []).map(b => (
                <div
                  key={b.id}
                  style={{
                    marginTop:    '6px',
                    padding:      '8px 10px',
                    borderRadius: '8px',
                    background:   'rgba(255,214,122,0.05)',
                    border:       '1px solid rgba(255,214,122,0.15)',
                  }}
                >
                  <p style={{ fontSize: '0.8125rem', color: 'var(--soul-text)', lineHeight: 1.45, wordBreak: 'keep-all', margin: 0 }}>
                    {b.display_copy}
                  </p>
                  {b.location_hint && (
                    <p style={{ fontSize: '0.6875rem', color: 'var(--soul-text-subtle)', marginTop: '3px', margin: '3px 0 0' }}>
                      {b.location_hint}
                    </p>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
