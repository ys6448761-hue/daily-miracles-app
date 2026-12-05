# PHX-SOWONPASS 독립 페이지 /sowon-pass — Evidence V1

- 방안: B (`/sowon-pass` 프런트엔드 전용 독립 라우트)
- 기준: `origin/main` `74f7181`
- 작업 위치: `C:\DEV\_worktrees\phx-sowon-pass-independent` / 브랜치 `feat/phx-sowon-pass-independent` (로컬 커밋만, push·PR 없음)
- 승인 범위: 로컬 코드 수정·테스트 승인. PR 생성·병합, DB·스키마, DNS, Production 배포 **미승인**.

## Guardian Preflight Report

```
### Guardian Preflight Report

Requested Change: 소원패스 독립 페이지(/sowon-pass) — 공통 패널 추출 + 승인 문구 페이지
Existing Assets Found:
  - SowonPassPanel (daily-miracles-mvp dreamtown-frontend/src/pages/KennyHotelPage.jsx, PHX-BENEFIT-002, main 반영)
  - 공개 조회 API GET /api/dt/benefits/starlight (routes/dtBenefitPublicRoutes.js)
  - 쿠폰 API·PIN·발급 로직 (routes/starlightCouponRoutes.js) — 이번 변경 대상 아님
Repositories Inspected: daily-miracles-mvp (origin/main 74f7181), sowon-dreamtown (정책 CAND-BRAND-003, 변경 없음)
Relevant Files: App.jsx, KennyHotelPage.jsx, SowonPassPanel(신규 분리), SowonPassPage(신규), routes/dtBenefitPublicRoutes.js
Relevant Databases: dt_partners(info_status, affiliation_status), dt_benefits — 조회 경로만 확인, 운영 DB 접속 없음
Change Classification: EXTEND (기존 패널 보존 + 신규 라우트 추가). 쿠폰·발급은 REUSE 없음(호출 안 함)
Connection Opportunity: 기존 SowonPassPanel을 /kenny와 /sowon-pass가 공유
Duplication Risk: 낮음 — 패널 1개만 존재, 케니 페이지는 import로 전환
Data Risk: 낮음 — 읽기 전용 GET 1개. 발급·사용·쓰기 없음.
  확인된 불일치: 정책 문서는 "affiliation_status=confirmed만 고객 표시"라 적었으나,
  API 쿼리는 info_status=verified 업체의 활성 혜택을 제휴 상태와 무관하게 반환한다.
  → 독립 페이지에서는 hideUnconfirmedBenefits 로 미확정 혜택 문구를 숨김 (/kenny 기본 동작은 유지)
Recommended Approach: 패널 추출(동작 보존) + 독립 페이지 + 소스 검사 테스트
Questions Requiring Decision:
  1. /kenny 패널도 미확정 혜택 문구를 숨길지 (현재 동작 유지, 정책 문서와 불일치 상태)
  2. 운영 DB의 dt_benefits.is_active=true 행 중 미확정 업체 행 존재 여부 (Founder 읽기 전용 확인 필요)
Implementation Status: READY (Founder 로컬 구현·테스트 승인 — 2026-12-05 세션)
```

## 변경 파일

| 파일 | 변경 |
|---|---|
| `dreamtown-frontend/src/components/SowonPassPanel.jsx` | 신규. 기존 패널을 verbatim 추출 + `SOWON_PASS_STRINGS`(ko/en 16+1키) + `hideUnconfirmedBenefits` 옵션(기본 false) |
| `dreamtown-frontend/src/pages/SowonPassPage.jsx` | 신규. 브랜드 헤더 + 패널 (`hideUnconfirmedBenefits` 켬) |
| `dreamtown-frontend/src/pages/KennyHotelPage.jsx` | 패널 본문 제거 → import. T.ko/T.en 소원패스 문구는 공통 사전 spread |
| `dreamtown-frontend/src/App.jsx` | `/sowon-pass` 라우트 1줄 + import 1줄 |
| `tests/unit/sowonPassIndependentPage.test.js` | 신규. 소스 검사 12건 |

변경하지 않은 것: 쿠폰 API, 발급·사용·중복 방지, PIN, DB·스키마·마이그레이션, 서버 라우트, `.env`, DNS.

## 문구 (Founder 승인)

- 브랜드: `DreamTown 소원패스` (상표 기호 ™ 미사용)
- 메인: `여수의 따뜻한 환대를 만나보세요`
- 서브: `한 곳의 환대가 다음 환대로 이어집니다.`
- 미확정 혜택: `제휴 혜택은 준비 중이에요.`

## 검증 결과

- 소스 검사: `npx jest tests/unit/sowonPassIndependentPage.test.js` → **12/12 통과**
- 프런트엔드 빌드: `npx vite build` (dreamtown-frontend) → **성공** (기존 청크 크기 경고만 출력)
- 케니 패널 동등성: 문구 키 집합 ko/en 동일 (테스트), 케니 호출부 `<SowonPassPanel t={t} lang={lang} />` 무변경 (테스트)
- 화면 캡처: 운영 구조 재현 서버 + 모의 데이터로 375px·1280px 캡처 완료 (보완 §4). 375px은 헤드리스 창 폭 영향이 있을 수 있어 **실기기 확인 필요**.
- 요청 기록: 진입 시 GET `/api/dt/benefits/starlight` 1건만 (보완 §3).

## 남은 위험

1. **정책 불일치 (실 데이터 미확인)**: API가 미확정 업체의 혜택 문구를 반환한다. 독립 페이지는 숨기지만, `/kenny`는 기존대로 노출한다. 운영 DB의 실제 행 상태는 확인하지 않았다.
2. **"이용 가능 0건" 주장의 근거**: 새 페이지는 `has_coupon`(affiliation_status=confirmed) 업체 혜택만 혜택 문구를 보여준다. 확정 업체가 DB에 있으면 0건이 아니다. 이번 변경은 DB를 건드리지 않았다.
3. **지역 탭 라벨**: 패널의 "호텔 케니 주변" 탭은 API 키(`hotel_vicinity`)에 묶여 있다. 독립 페이지도 같은 라벨을 쓴다. 화면 구조를 케니 전용으로 고정하지 않도록 키 변경은 하지 않았다.
4. **화면 미검증**: 위 미완료 항목 참조.
5. **브랜치 미푸시**: 로컬 커밋 상태다. PR·배포 전 Founder 승인 필요.

## 롤백

- 로컬: 커밋 revert 또는 브랜치 폐기. 데이터 복구 불필요 (DB 무변경).
- 배포 후 롤백(승인 필요): 이전 Live SHA로 Render 수동 배포.

## 제안 Current Next Action (정확히 1개, 정본 반영은 Founder 확인 후)

**Founder가 로컬 브라우저에서 `/sowon-pass`(375px·1280px)와 `/kenny` 패널을 확인하고, 운영 DB 읽기 전용으로 미확정 업체의 `dt_benefits.is_active=true` 행 존재 여부를 알려 주면 PR 생성 여부를 결정한다.**

- 상태: BLOCKED (화면 확인 및 데이터 확인 대기)
- 전역 Project State(`memory/MEMORY.md`)는 이번 세션에서 덮어쓰지 않았다.

## 보완 (2026-12-05): 운영 경로 호환성 · 여정 오버레이 · 발급 노출 확인

### 1. 운영 구조 (코드 근거)
- Vite base: `dreamtown-frontend/vite.config.js:6` `base: '/dreamtown/'`. Render buildCommand(`render.yaml:5`)가 기본 설정으로 빌드하므로 운영 산출물의 자산 경로는 `/dreamtown/assets/...`다 (dist 산출물 확인).
- React Router: `BrowserRouter`, basename 없음 (src 전체 검색 0건). 라우트는 실제 URL pathname `/sowon-pass` 기준으로 매칭된다.
- 서버 (`server.js`): `/dreamtown` 마운트 + 루트 정적 서빙 (3679~3692행). `DT_SPA_ROUTES` 화이트리스트(3700~3750행)에는 `/kenny`가 있고 `/sowon-pass`는 없다.
- 그러나 화이트리스트 뒤 SPA catch-all (4065~4075행): `/^(?!\/api\/).*$/` GET → index.html. 따라서 `/sowon-pass` 직접 접속과 새로고침은 서버 설정 변경 없이 index.html을 받는다.
- **판정**: `app.dailymiracles.kr/sowon-pass` 직접 접속·새로고침 경로 호환 — 코드 기준 가능. 운영 HTTP 응답은 서버 기동 금지 지시로 **실측하지 않음**. 화이트리스트 추가는 필요하지 않다 (이번 변경에는 포함하지 않음).
- 임시 루트 base 빌드와 앞선 미리보기 404는 운영과 다른 조건 때문이었다: (a) `vite preview`에는 서버의 catch-all이 없고, (b) 미리보기는 `/dreamtown/sowon-pass`로 열었다. 운영 구조(기본 base, `/dreamtown` 마운트, catch-all)를 재현한 서버로 다시 검증했다 (아래 §3~§4).

### 2. 발견·수정: 여정 오버레이가 소원패스 페이지에 뜸
- `JourneySceneEngine`은 `App.jsx`에서 전역 마운트된다. 제외 목록(`SOUL_PATH_PREFIXES`)에 없는 경로에서는 시간 후 케이블카 여행 제안 카드("케이블카에서 천천히 내려다보는 시간", CTA "이 순간 이어가기")가 뜬다. CTA는 API를 호출하지 않고 `conversion_action` 이벤트만 기록한다.
- 조치: `components/JourneySceneEngine.jsx` 제외 목록에 `'/sowon-pass'` 추가 (`/kenny`와 같은 방식). **계획 밖 변경이므로 Founder 인지 필요.**

### 3. 런타임 확인 (운영 구조 재현 서버, 백엔드·DB 없음)
- `/sowon-pass`: 브랜드 헤더 렌더 ✅, 케이블카 제안 0건 ✅, 여정 오버레이 0건 ✅. 패널은 API 404 때문에 "혜택 정보를 불러오지 못했어요." 표시 (백엔드 부재로 인한 예상 결과).
- `/kenny`: 여정 오버레이 0건 (기존 제외 유지) ✅.
- 요청 기록 (페이지 진입): `GET /api/dt/benefits/starlight?city_code=yeosu` 1건 + 정적 자산. 쿠폰 발급·사용·관리자·PIN 관련 요청 0건 ✅.

### 4. 모의 데이터 확인 (로컬 가짜 응답, 운영 DB 아님)
- 확정 업체(has_coupon=true) 혜택 문구 노출 ✅
- 미확정 업체(has_coupon=false) 혜택 문구 노출 0건 ✅, "제휴 혜택은 준비 중이에요." 표시 ✅
- 발급·받기·이용하기 문구 0건 ✅, 요청은 공개 GET 1건 ✅
- 캡처(로컬 임시 경로, 저장소 미포함): 375px·1280px. 1280px은 정상 배치. 375px은 오른쪽 잘림이 보여 헤드리스 창 폭 영향인지 확인되지 않음 → 실기기 확인 필요.

### 5. 여전히 미확인
- 운영 DB의 실제 확정·미확정 행 (운영 DB 접속 안 함).
- 운영 HTTP 응답 (서버 기동 금지).
- `/kenny` 패널의 런타임 혜택 표시 (패널 클릭 필요, 소스 동등성만 확인). 케니는 미확정 혜택을 기존대로 노출한다 (정책 결정 대기).
- 375px 실기기 레이아웃.
