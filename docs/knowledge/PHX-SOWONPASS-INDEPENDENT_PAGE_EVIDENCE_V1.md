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

## 검수 2차 (2026-12-05): 모바일 375px · 케니호텔 회귀

검수 방법: 운영 구조 재현 서버(기본 base, `/dreamtown` 마운트, SPA catch-all) + 모의 혜택 데이터(로컬 가짜 응답, DB 아님). 비교 대상은 **추출 전 `origin/main` 74f7181 빌드**와 **현재 HEAD** 빌드. 측정 페이지는 임시 dist 복사본에만 두었고 저장소에는 넣지 않았다. 백엔드·운영 DB 접속 없음, 환경변수 값 출력 없음.

### A. 모바일 375px (현재 HEAD `/sowon-pass`)
- iframe 뷰포트 375 CSS px 기준 측정 (실제 렌더 너비 측정, 창 크기 무관):
  - `documentClientWidth` 375 / `documentScrollWidth` 375 / `bodyScrollWidth` 375
  - 수평 스크롤: **없음** (`horizontalOverflow: false`)
  - 뷰포트 우측을 넘는 요소: **0개**
  - 브랜드 헤더·패널 렌더: 예 / 예
- 결론: 앞서 보였던 오른쪽 잘림은 헤드리스 창 최소 폭에 따른 캡처 착시였다. 레이아웃 오류가 확인되지 않아 **코드 수정하지 않음**.
- 캡처: `sowonpass-375-clean.png` (임시 경로, 375px iframe, 헤더·패널 전체 표시).
- 참고(기준선 비교): 추출 전 빌드는 `/sowon-pass` 경로가 없으므로 헤더가 없다. 측정값 자체는 동일한 375 폭 무overflow.

### B. 데스크톱 1280px (현재 HEAD `/sowon-pass`)
- 본문이 약 448px 폭으로 가운데 정렬된다. 이는 기존 앱 셸(`max-w-md mx-auto`)과 같은 구조로, 이번 변경에서 바뀐 것이 아니다. 데스크톱 전용 폭이 필요한지는 **디자인 결정 사항**으로 남긴다.
- 캡처: `sowonpass-1280-clean.png` (임시 경로).

### C. `/kenny` 회귀 (추출 전 74f7181 vs 현재 HEAD)
- 측정 방법: `/kenny?lang=ko`에서 메뉴 카드를 클릭해 각 단계의 `body.innerText`를 저장하고 두 빌드를 글자 단위로 비교.
- 단계별 결과 (전부 **문구 동일**):

| 단계 | 결과 |
|---|---|
| 초기 상태 | 동일 (457자) |
| 별빛항로 1박 2일 코스 펼침 | 동일 (714자). "QR 가이드" 문구 표시 |
| 별빛항로 접기 | 동일. QR 문구 사라짐 |
| 여수 여행 가이드 펼침·접기 | 동일 |
| 소원패스 펼침 | 동일 (579자). 확정 카페 + 미확정 식당 카드 |
| 소원패스 접기 | 동일 (457자) |
| 호텔 주변 맛집·쿠폰 펼침·접기 | 동일 (501자). 쿠폰 메뉴 DemoCard 동일 |

- 펼친 소원패스 화면 스크린샷(1280×900): 두 빌드의 **SHA-256 동일**
  `65f0291af78a73c76044b6ee2f7a10e1e4b7c416e12bfc778a8d5c73c6b0a5f3` → 배치·스타일 동일.
- 접기·펼치기 동작: 두 빌드 모두 클릭마다 패널이 열리고 닫힘. 동일.
- QR 안내: 별빛항로 메뉴 안의 QR 가이드 문구가 두 빌드에서 동일하게 표시·숨김.
- 쿠폰 기능: 케니 쿠폰 메뉴는 기존대로 DemoCard만 표시(발급 기능 없음, 변경 없음). 쿠폰 API·PIN·관리자 호출 0건.
- 요청 로그: 케니 검수 세션 전체에서 `GET /api/dt/benefits/starlight?city_code=yeosu` 외 `api`·`admin`·`coupon`·`issue`·`redeem` 요청 **0건**.

### D. 케니 패널의 미확정 혜택 노출 (기존 동작, 변경 없음)
- `/kenny`의 소원패스 패널은 추출 전과 동일하게 **미확정 업체의 혜택 문구(`UNCONFIRMED-COPY-XYZ`)를 그대로 표시**한다 (모의 데이터 기준).
- 독립 페이지 `/sowon-pass`에서는 같은 업체가 "제휴 혜택은 준비 중이에요."로 표시된다 (`hideUnconfirmedBenefits`).
- 두 화면의 규칙이 다르다. 정책 문서(확정 업체만 표시)와 케니 현재 동작은 불일치 상태다. **Founder 결정 필요**: 케니도 숨길지, 현행 유지할지.

### E. 테스트
- `npx jest tests/unit/sowonPassIndependentPage.test.js` → **15/15 통과** (재확인).
- 빌드: 현재 HEAD `vite build` 성공 (이전 확인), 기준선 74f7181 빌드 성공.

### F. 변경 파일 (이번 검수 2차에서 코드 변경 없음)
- 누적 브랜치 `feat/phx-sowon-pass-independent` 변경 (origin/main 기준):
  - `dreamtown-frontend/src/App.jsx` — `/sowon-pass` 라우트 1줄
  - `dreamtown-frontend/src/pages/SowonPassPage.jsx` (신규)
  - `dreamtown-frontend/src/components/SowonPassPanel.jsx` (신규, 패널 추출 + `hideUnconfirmedBenefits`)
  - `dreamtown-frontend/src/pages/KennyHotelPage.jsx` — 패널 본문 제거, 문구 spread
  - `dreamtown-frontend/src/components/JourneySceneEngine.jsx` — 제외 목록에 `/sowon-pass` 1곳
  - `tests/unit/sowonPassIndependentPage.test.js` (신규)
  - `docs/knowledge/PHX-SOWONPASS-INDEPENDENT_PAGE_EVIDENCE_V1.md`
- 커밋: `945f15b`, `446ccc1` (+ 이 문서 커밋). 쿠폰 API·DB·PIN·관리자 인증·발급 허용 목록·서버 파일: 변경 없음.

### G. 미해결·미확인
- 실기기 375px (iOS·Android 실제 브라우저) 확인 — 미확인. 측정은 Chromium 기반 헤드리스.
- 운영 HTTP 응답 실측 — 미확인 (서버 기동 금지).
- 운영 DB의 확정·미확정 업체 행 — 미확인 (운영 DB 접속 금지).
- 케니 패널 실제 백엔드 데이터 — 미확인 (모의 데이터만 사용).
- 데스크톱 폭(448px 셸) 디자인 적정성 — 결정 필요.
- 케니 미확정 혜택 노출 정책 — 결정 필요 (D 참조).

## 정책 정리 (2026-12-05): 미확정 혜택 표시 · 케니 변경 영향 보고 (미구현)

### 1. 정책 방향
- 제휴가 확정되지 않은 혜택은 독립 `/sowon-pass`와 `/kenny` 모두에서 고객에게 구체적인 제공 약속으로 표시하지 않는다. 표시는 "제휴 혜택은 준비 중이에요."로 한다.
- 확정 제휴처(`affiliation_status=confirmed`)의 기존 쿠폰 이용 흐름은 그대로 유지한다.
- 공개 GET API가 미확정 문구를 반환하는 문제는 **화면 표시 문제와 분리해 별도 위험**으로 기록한다 (§4).

### 2. 케니 표시 변경 — 영향 파일과 최소 수정안 (보고만, 미구현)
- 현재: `dreamtown-frontend/src/pages/KennyHotelPage.jsx:593` `{id === 'benefit' && <SowonPassPanel t={t} lang={lang} />}` — 미확정 옵션 미사용 (기존 동작).
- 최소 수정: 같은 줄에 `hideUnconfirmedBenefits` 한 속성만 추가 → `<SowonPassPanel t={t} lang={lang} hideUnconfirmedBenefits />`.
- 영향 범위:
  - 변경 파일 1개 (`KennyHotelPage.jsx`, 1줄). 패널 컴포넌트·API·쿠폰 파일은 변경 없음.
  - 테스트 1곳: `tests/unit/sowonPassIndependentPage.test.js`의 "케니 기본 호출은 미확정 숨김을 켜지 않는다" 검사를 "케니는 미확정 숨김을 켠다"로 반전.
  - 확정 업체 혜택 표시, 쿠폰 메뉴, QR 안내, 접기·펼치기: 영향 없음 (숨김 조건은 `has_coupon=false`일 때만 작동).
- 검증 계획 (구현 승인 후): 모의 데이터로 `/kenny` 소원패스 펼침 시 `UNCONFIRMED-COPY-XYZ` 0건, "제휴 혜택은 준비 중이에요." 표시, `CONFIRMED-COPY-OK` 유지. 나머지 단계(별빛항로·가이드·쿠폰 메뉴)는 기준선(74f7181)과 문구 동일 확인.
- 커밋 필요: 구현 승인 후 기능 커밋 1개 (로컬). 이번에는 실행하지 않는다.

### 3. 확인 필요 질문 (구현 전 결정)
- 미확정 업체의 **소개 카드**(업체명, "소개" 배지)는 유지할지. 현재 정책 문구는 혜택 문구만 숨긴다. 업체 소개 자체는 `info_status=verified` 기준으로 허용되어 있다. 이 소개 노출도 막을지 결정 필요.

### 4. 별도 위험 (화면 표시와 분리)
- 공개 GET `/api/dt/benefits/starlight`는 `info_status=verified` 업체의 활성 혜택 문구를 `affiliation_status`와 무관하게 반환한다 (`routes/dtBenefitPublicRoutes.js`). 정책 문서(`KENNY-003-EVIDENCE` §미확정 업체 보호)와 불일치.
- 화면에서 숨겨도 응답 본문에는 미확정 문구가 남는다. 누구나 API를 직접 호출하면 볼 수 있다.
- 근본 수정은 서버 쿼리 변경(미확정 업체 혜택 제외)이다. **서버 변경이므로 별도 승인 필요**. 이번 검수 범위 밖.
- 운영 DB에 미확정 활성 혜택 행이 실제로 있는지는 미확인 (운영 DB 접속 금지).

### 5. Project State 기록 (로컬 Evidence 기준, 전역 MEMORY.md 미변경)
- **검수 통과 (검증됨)**
  - 독립 페이지 `/sowon-pass` 라우트 및 직접 접속·새로고침 경로 호환 (코드 근거 + 운영 구조 재현 서버)
  - 375px 가로 잘림 없음, 수평 스크롤 없음 (실제 렌더 측정)
  - `/kenny` 추출 전후 문구·접기·펼치기·QR·쿠폰 메뉴 동일 (단계별 비교, 펼친 화면 SHA-256 동일)
  - 페이지 진입 시 발급·사용·관리자 호출 0건 (공개 GET 1건)
  - 미확정 혜택 "준비 중" 표시 (모의 데이터, 독립 페이지)
  - 테스트 15/15 통과
  - `JourneySceneEngine` 제외 목록에 `/sowon-pass` 추가 (오버레이 미노출 확인)
- **미해결 정책 위험**
  - `/kenny`는 여전히 미확정 혜택 문구를 표시 (정책 변경 승인 대기)
  - 공개 API가 미확정 혜택 문구를 반환 (서버 변경 승인 대기)
  - 미확정 업체 소개 카드 노출 여부 (결정 대기)
- **미확인 (환경 제약)**
  - 실기기 375px, 운영 HTTP 응답, 운영 DB 행 상태, 케니 실제 백엔드 데이터, 데스크톱 448px 셸 디자인 적정성
- **Current Next Action (하나)**: Founder가 §3 질문(케니 소원패스 패널의 미확정 혜택 숨김 적용 여부, 미확정 업체 소개 카드 노출 여부)에 답하면 최소 수정안을 구현하고 로컬 검증 후 PR 여부를 판단한다.

## 제휴 표시 정책 적용 (2026-12-05, 로컬 미커밋)

### 정책
1. 제휴 미확정 혜택의 구체적 제공 문구는 `/kenny`와 `/sowon-pass` 모두에서 표시하지 않는다.
2. 제휴처 영역에는 `affiliation_status=confirmed` 업체만 표시한다. `info_status=verified`는 정보 확인일 뿐 제휴 확정이 아니므로 기준으로 쓰지 않는다. 미확정 업체는 소개 카드까지 숨긴다.
3. 확정 제휴처가 없으면 개별 카드 대신 "제휴 혜택을 준비하고 있어요." 한 문구만 표시한다 (ko/en).
4. 확정 제휴처의 기존 쿠폰 흐름은 유지한다. 패널은 발급 버튼·"이용 가능" 표시를 두지 않는다 (기존과 동일).
5. 공개 API가 미확정 문구를 반환하는 문제는 화면 정책과 별개의 **출시 전 위험**이다 (§위험 참조). 프런트 숨김으로 API 노출이 해결되었다고 보지 않는다.

### 변경 (로컬, 커밋 안 함)
- `dreamtown-frontend/src/components/SowonPassPanel.jsx`
  - `visiblePartners(list)` 추가: `affiliation_status === 'confirmed'`만 통과. 패널 목록은 이 함수로만 만든다.
  - 옵션 `hideUnconfirmedBenefits`와 "준비 중" 분기, 키 `sowonpassPending` 제거 (정책이 기본 동작이 되어 옵션 불필요).
  - `sowonpassEmpty` 문구를 정책 문구로 교체 (ko: "제휴 혜택을 준비하고 있어요.", en: "We are preparing partner benefits."). 케니 빈 상태에도 같은 문구가 반영된다.
- `dreamtown-frontend/src/pages/SowonPassPage.jsx`: 옵션 전달 제거 (`<SowonPassPanel t={t} lang="ko" />`).
- `dreamtown-frontend/src/pages/KennyHotelPage.jsx`: **변경 없음.** 호출부는 그대로이고 정책은 패널에서 적용된다.
- `tests/unit/sowonPassIndependentPage.test.js`: 정책 검사 갱신 (확정 필터, 옵션·준비 중 분기 제거, 빈 상태 문구 ko/en, 이용 가능·발급 문구 부재, 케니 옵션 없이 공통 호출). **18/18 통과.**

### 모의 데이터 검증 (운영 구조 재현 서버, 로컬 가짜 응답, DB 아님)
| 시나리오 | 페이지 | 확정 업체·혜택 | 미확정 업체·혜택 | 정책 문구 |
|---|---|---|---|---|
| 확정+미확정 혼합 | /sowon-pass | 이름·혜택 각 1 표시 | 0 | 0 |
| 미확정만 | /sowon-pass | 0 | 0 | 1 |
| 업체 없음 | /sowon-pass | 0 | 0 | 1 |
| 확정+미확정 혼합 | /kenny (소원패스 펼침) | 이름·혜택 각 1 | 0 | 0 |
| 미확정만 | /kenny (소원패스 펼침) | 0 | 0 | 1 |
| 업체 없음 | /kenny (소원패스 펼침) | 0 | 0 | 1 |

- 이전 문구 "제휴 혜택은 준비 중이에요." / "별빛혜택 준비 중이에요" 잔존: 0건.
- 발급·이용 가능 문구: 0건.

### 케니 회귀 (기준선 74f7181 vs 현재)
- 별빛항로(QR 안내 포함)·가이드·소원패스 접기 상태: 문구 동일.
- 소원패스 펼침 상태만 다름 (정책상 의도된 변경).
- 쿠폰 메뉴(호텔 주변 맛집·쿠폰): 이번 실행에서는 재확인하지 않았다. 패널 외 파일을 바꾸지 않았고 이전 검수에서 동일함을 확인했다.
- 요청: 공개 GET `/api/dt/benefits/starlight` 외 발급·사용·관리자 호출 없음 (이전 검수 기준, 이번 변경은 호출 로직 무변경).

### 테스트
- `npx jest tests/unit/sowonPassIndependentPage.test.js` → 18/18 통과.
- 프런트엔드 `vite build` 성공 (현재 소스).

### 위험 (출시 전 필수 확인)
1. **공개 API 노출 (미해결, 서버 변경 필요)**: `routes/dtBenefitPublicRoutes.js`는 `info_status=verified` 업체의 활성 혜택 문구를 `affiliation_status`와 무관하게 반환한다. 프런트 숨김은 화면만 바꾼다. 응답을 직접 호출하면 미확정 문구를 볼 수 있다. 근본 수정은 서버 쿼리 변경이며 **별도 승인 필요**.
2. **운영 데이터 미확인**: 운영 DB에서 미확정 업체가 실제 활성 혜택을 가지는지 확인하지 않았다 (운영 DB 접속 금지).
3. **확정 업체의 "이용 가능" 근거**: 확정 업체 혜택은 정보로 표시되며, 실제 이용 가능 여부는 발급 허용 조건(`COUPON_VENUE_ALLOWLIST`, 발급 API)이 결정한다. 패널은 이용 가능을 주장하지 않는다. 운영 허용 목록 상태는 확인하지 않았다.
4. 실기기 375px, 운영 HTTP 응답, 케니 실백엔드 데이터: 미확인 (이전 보고 유지).

### Project State 구분
- **검증됨 (이번 단계)**: 확정 필터, 미확정 소개·혜택 비노출, 빈 상태 정책 문구, 케니 동일 적용, 테스트 18/18.
- **미해결 위험**: 공개 API 미확정 문구 반환(서버), 운영 데이터 상태, 허용 목록 상태.
- 전역 `memory/MEMORY.md`는 변경하지 않았다.

### Current Next Action (하나)
Founder가 위 변경(미커밋)을 검토해 로컬 커밋 승인 여부를 결정하고, 공개 API 미확정 문구 반환을 서버에서 막을지 별도 승인한다.

## 공개 혜택 API 미확정 노출 최소 수정 (2026-12-05, 로컬 커밋)

### 1. 확인한 사실
- 공개 엔드포인트 `GET /api/dt/benefits/starlight` (`routes/dtBenefitPublicRoutes.js`, `server.js:2417` 마운트).
- 호출처: 프런트 `SowonPassPanel` 1곳 (`/kenny`, `/sowon-pass`). 서버 내부 호출은 없음.
- 기존 쿼리 조건: `info_status='verified'`만 확인. 제휴 상태 조건이 없어 `affiliation_status`가 `negotiating`/`none`인 업체의 활성 혜택 문구가 그대로 응답에 포함되었다 (**결함 확인**).

### 2. 변경 (로컬)
- `routes/dtBenefitPublicRoutes.js` (15행 추가, 6행 제거)
  - SQL에 `AND p.affiliation_status = 'confirmed'` 추가 (1차 조건).
  - 응답 직전 `filterConfirmedPartners()`로 `affiliation_status === 'confirmed'`이고 `info_status !== 'unverified'`인 행만 남김 (2차 가드, 기본 거부).
  - `info_status=verified`만으로는 확정으로 보지 않는다. 주석과 정책을 갱신했다.
  - 응답 형태(`{hotel_vicinity, yeosu_city}`), 필드, 쿠폰·발급·PIN·관리자·COUPON_VENUE_ALLOWLIST·DB 스키마: **변경 없음**.
- `tests/unit/dtBenefitPublicConfirmedOnly.test.js` (신규, 7건)
  - SQL에 확정 조건 포함 확인.
  - 확정만 / 미확정만 / 혼합 / 업체 없음 / verified만 있음 / 상태 필드 누락 케이스 검사. 모의 DB 사용, 운영 DB 접속 없음.

### 3. 테스트 결과
- 신규 라우트 테스트 **7/7 통과**. 원본(HEAD) 라우트로 실행하면 **4건 실패**(결함이 테스트로 잡힘을 확인).
- `sowonPassIndependentPage.test.js` 18건과 합산 **25/25 통과**.

### 4. 실제 라우트 + 프런트 연결 검증 (로컬, 모의 DB)
실제 라우트 코드를 모의 DB와 함께 띄우고 프런트 빌드(현재 HEAD)를 프록시로 연결했다. 모의 DB는 SQL의 확정 조건을 적용한다.

| 시나리오 | API 응답 | `/sowon-pass` | `/kenny`(소원패스 펼침) |
|---|---|---|---|
| 혼합 | 확정 업체 1곳만 | 확정 이름·혜택 표시, 미확정 0 | 동일 |
| 미확정만 | `{hotel_vicinity:[],yeosu_city:[]}` | "제휴 혜택을 준비하고 있어요." 1회 | 동일 |
| 업체 없음 | 빈 결과(200) | 정책 문구 1회 | 동일 |

- 미확정 업체 이름·혜택 문구(`UNCONFIRMED-COPY-XYZ`) 노출: 세 시나리오 모두 **0건**.
- 브랜드 헤더·케니 소원패스 헤더 정상 표시.

### 5. 호환성·영향
- 다른 호출처 없음 (프런트 패널 1곳, 결과 형태 동일).
- 쿠폰 발급·사용·검증 API(`routes/starlightCouponRoutes.js`), 관리자 쿠폰 라우트, PIN, 중복 사용 방지, `COUPON_VENUE_ALLOWLIST`, 10자리 이용번호: **변경 없음** (diff 대상 아님).
- 확정 업체의 공개 응답 형태는 유지된다.

### 6. 잔여 위험 (출시 전 해결 필요)
1. **다른 고객 노출 경로 (미수정, 별도 승인 필요)**
   - `services/travelGuideService.js` `_getBenefitsForCafes()` (약 1090행): `affiliation_status` 조건 없이 카페 혜택 `display_copy`를 조회한다. CourseDisplay 등 고객 응답에 쓰일 수 있다.
   - `services/travelGuideService.js` `_getBenefits()` (약 1112~1137행): SQL에 제휴 조건이 없고, 후처리는 업체명 "모이핀"+무료 혜택 1건만 제외한다. 제휴 상태 기준이 아니므로 미확정 업체 혜택이 그대로 남는다.
   - `routes/dtProductRoutes.js` (약 74·136행): `dt_product_benefits` → `dt_benefits` 조인에 제휴 조건이 없어 상품 응답에 미확정 혜택 문구가 포함될 수 있다.
   - 이들은 이번 승인 범위(공개 혜택 API) 밖이므로 수정하지 않았다. 출시 전 각각 영향 확인과 수정 승인이 필요하다.
2. 운영 DB에 미확정 업체의 활성 혜택 행이 실제로 있는지 미확인 (운영 DB 접속 금지).
3. 실서버 HTTP 응답 실측은 하지 않았다 (서버 기동 금지). 검증은 모의 DB 기반 로컬 라우트 실행이다.
4. 확정 업체의 "이용 가능" 근거는 여전히 발급 허용 조건(`COUPON_VENUE_ALLOWLIST`)이 결정한다. 이번 변경은 허용 목록을 건드리지 않았다.

### 7. Project State 구분
- **검증됨**: 공개 API 확정 업체만 반환(SQL + JS 가드), 미확정 문구 응답 0, 프런트 세 시나리오 정상, 테스트 25/25.
- **미해결**: 다른 고객 노출 경로 2곳(`travelGuideService`, `dtProductRoutes`), 운영 데이터 상태, 실서버 응답.
- 로컬 미커밋 상태. 전역 `memory/MEMORY.md` 미변경.

### Current Next Action (하나)
Founder가 `travelGuideService`와 `dtProductRoutes`의 미확정 혜택 노출 경로 2곳을 같은 기준으로 수정할지 결정하고, 현재 공개 API 변경(미커밋)의 로컬 커밋을 승인한다.
