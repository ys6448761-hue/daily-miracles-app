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
- 미완료: **화면 캡처(375px·1280px)** — 로컬 headless Edge에서 SPA가 어떤 경로(`/`, `/kenny` 포함)에서도 `#root`를 채우지 않아 확인하지 못함. 외부 스크립트(카카오 SDK, GA)·환경 변수 미주입 등 실행 환경 원인으로 보이나 **원인 미확정**. 로컬 `npm run dev` 등 브라우저 직접 확인이 필요함.
- 미완료: **네트워크 0건 확인 (런타임)** — 소스 검사로 페이지·패널이 `fetch` 1개(GET `/api/dt/benefits/starlight`)만 쓰는 것만 확인. 런타임 측정은 하지 않음. (index.html의 카카오·GA 스크립트는 기존 앱 공통 동작)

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
