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

## 제휴 표시 정책 적용 (2026-12-05, 로컬 커밋 (본 커밋))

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
- 로컬 커밋 (본 커밋) 상태. 전역 `memory/MEMORY.md` 미변경.

### Current Next Action (하나)
Founder가 `travelGuideService`와 `dtProductRoutes`의 미확정 혜택 노출 경로 2곳을 같은 기준으로 수정할지 결정하고, 현재 공개 API 변경(미커밋)의 로컬 커밋을 승인한다.

## 세 조회 경로 읽기 전용 영향 점검 (2026-12-05, 코드 수정 없음, 로컬 커밋 (본 커밋))

범위: `travelGuideService._getBenefitsForCafes()`, `travelGuideService._getBenefits()`, `dtProductRoutes`의 혜택 조인. 운영 DB 조회·환경변수 값 출력 없음. 수정 없음.

### 1. 경로별 호출처와 고객 노출
| 경로 | 호출처 (코드) | 고객 노출 | 미확정 문구 반환 (코드 기준) |
|---|---|---|---|
| A. `_getBenefitsForCafes()` → 카페 블록 `benefit.display_copy` | `_buildJourneyBlocks` → `recommend()`의 `course` → `POST /api/dt/travel/recommend` (`routes/travelGuideRoutes.js`); SOUL은 `soyeowoolService.js:1060,2033`이 `tgResult.course`를 응답에 실음 | `CourseDisplay.jsx:88-89`가 카페 블록 부제를 `⭐ {display_copy}`로 표시. 마운트: TravelGuidePage, SoulCableCarPage, MuyojeongHomePage | **예** (제휴 상태 무관하게 `is_active` 혜택을 붙임) |
| B. `_getBenefits()` → `recommend()`의 `benefits` | `POST /api/dt/travel/recommend` | `TravelGuidePage.jsx:238-247`이 `title`, `partner_name`, `description` 표시 | **예** (업체명 기준 "모이핀 무료" 1건만 제외, 제휴 상태 조건 없음) |
| C. `dtProductRoutes` `/:id`, `/route/:route` 혜택 조인 | `/:id`: `JourneyRecommendPage.jsx:73` (고객 상품 상세 "이번 여정에 담긴 작은 선물", `display_copy` 표시) **및** `AdminBenefitPage.jsx:476` (관리자가 같은 공개 엔드포인트로 혜택 연결 확인). `/route/:route`: 프런트 호출처 없음 | 상세 응답에 `display_copy`, `description`, `partner_name`, `partner_category` 포함 | **예** (`pt.is_active`만 확인, 제휴 조건 없음) |

- 세 경로 모두 **쿠폰 발급 API를 호출하지 않는다.** 노출은 문구 표시에 한정된다. 발급 허용 목록과 무관하다.
- 확인된 결함(코드)과 노출 가능성(데이터 의존)을 구분한다. 미확정 업체가 `is_active` 혜택을 가지는지는 **운영 DB에서 확인하지 않았다.** 확인 전까지는 "코드상 노출 가능"으로 본다.

### 2. 일반 업체 소개와 제휴 혜택의 구분
- `_getCafePartners()` (`travelGuideService.js:1062`): 카페 업체 목록(`name`, `phone`, `address`)을 `cafes`로 응답하고 TravelGuidePage 카페 목록에 표시한다. 조건은 `is_active`뿐이며 `info_status`도 보지 않는다. → **일반 업체 소개** 영역으로 분류한다. 정책(소원패스 제휴처만 확정 표시)과 별개의 결정이 필요하다 (§5 질문 1).
- A·B·C는 **제휴 혜택 문구**다. 확정 제휴 조건을 적용하는 대상이다.

### 3. `affiliation_status='confirmed'` 적용 시 영향
- **A**: 미확정 업체의 카페 블록 부제는 "약 N분"으로 돌아간다. 블록 구조와 응답 형태는 그대로다. (CourseDisplay는 `firstCafe.benefit?.display_copy`로 옵셔널 체이닝하므로 안전.)
- **B**: 확정 혜택이 없으면 `benefits`가 `undefined`로 빠진다 (기존 `benefits.length > 0 ? … : undefined` 로직). TravelGuidePage는 `recommendations.benefits &&`로 가드되어 있어 섹션만 숨는다. Moipin 규칙은 중복이 되지만 **제거하지 않는다** (회귀 방지).
- **C**: `JourneyRecommendPage`는 `benefits.length > 0 &&`로 가드되어 "선물" 섹션만 숨는다. 상품 자체와 `benefit_types`는 바뀌지 않는다.
- **관리자 영향 (C의 핵심 제약)**: `AdminBenefitPage.jsx:476-477`은 `/api/dt/products/:id`의 `benefits`로 혜택 연결을 찾는다. `/:id`에 제휴 조건을 공통으로 넣으면 **미확정 혜택의 관리자 연결 확인이 깨진다.** 따라서 `/:id`를 그대로 필터링하면 관리자 화면 영향이 생긴다.

### 4. 최소 수정 위치 (제안, 미구현)
1. `services/travelGuideService.js` `_getBenefitsForCafes()`: SQL `JOIN dt_partners p` 조건에 `AND p.affiliation_status = 'confirmed'` 추가 (1줄). 응답 형태 불변.
2. `services/travelGuideService.js` `_getBenefits()`: 같은 조건 추가 (1줄), Moipin 규칙 유지. 필요 시 응답 직전 JS 가드 추가 (공개 API와 같은 방식).
3. `routes/dtProductRoutes.js`
   - `/route/:route`: 프런트 호출처가 없으므로 조건 추가의 고객 영향은 없다. 공개 API이므로 동일 조건 적용을 권장한다 (1줄).
   - `/:id`: **결정 필요.** (a) 관리자 혜택 연결 확인을 인증된 관리자 경로(`/api/admin/dt/...`)로 옮기고 `/:id`에 고객 조건을 적용 — 프런트·라우트 변경이 필요해 범위가 커진다. (b) 관리자 화면 영향을 수용하고 `/:id`에 조건 적용 — 관리자 연결 확인이 미확정 업체에 대해 "없음"으로 보인다. 응답에 문구를 남기면서 프런트에서만 숨기는 방식은 정책 위반이므로 쓰지 않는다.
- 쿠폰 API, PIN, 허용 목록, DB 스키마, 응답 필드명: 모두 변경 없음.

### 5. 출시 차단 위험
- **확인된 코드 결함 (데이터 의존)**: A·B·C 세 경로가 제휴 미확정 업체의 혜택 문구를 고객 응답에 실을 수 있다. 공개 API 수정만으로는 해결되지 않는다.
- **Open question 1**: 일반 업체 소개(`cafes`, 카페 이름·전화)에 `info_status=verified` 또는 제휴 조건을 요구할지.
- **Open question 2**: `/:id` 관리자 연결 확인의 처리 방식 (§4-3 a/b).
- **Open question 3**: 운영 DB에 미확정 업체의 활성 혜택이 실제로 있는지 (운영 DB 조회 금지로 미확인).
- **별도 관찰 (범위 밖)**: `routes/dtAdminBenefitRoutes.js:30`은 관리자 키를 `req.query.admin_key`로도 받는다. 쿼리스트링 키는 로그와 브라우저 기록에 남을 수 있다. 출시 전 점검 대상으로만 기록한다. 이번 작업은 수정하지 않았다.

### 6. Project State 구분
- **Confirmed (이번 점검으로 코드에서 확인)**
  - A·B·C 경로는 제휴 상태 조건 없이 혜택 문구를 응답·렌더링한다.
  - A·B·C 경로는 쿠폰 발급 API를 호출하지 않는다.
  - C의 `/:id`는 관리자 화면(AdminBenefitPage)이 사용한다.
  - 빈 결과 시 세 프런트 화면 모두 가드되어 있다.
- **Open (확인 안 됨)**
  - 운영 DB의 미확정 활성 혜택 행 존재 여부.
  - 일반 업체 소개(`cafes`) 기준.
  - `/:id` 관리자 연결의 처리 방식.
  - 쿼리스트링 관리자 키의 운영 설정 여부.
- 기존 결정(공개 API 확정 필터, 패널 정책, 빈 상태 문구)은 재조사하지 않았다.
- 로컬 커밋 (본 커밋) (이번 단계는 Evidence만 추가). 전역 `memory/MEMORY.md` 미변경.

### Current Next Action (하나)
Founder가 `dtProductRoutes /:id`의 관리자 연결 처리 방식(§4-3 a/b)과 일반 업체 소개(`cafes`) 기준(§5 질문 1)을 결정하면, 세 경로의 최소 수정을 승인 범위로 제시한다.

## 구현 범위 확정 · 관리자 경로 호환성 점검 (2026-12-05, 읽기 전용, 코드 수정 없음, 로컬 커밋 (본 커밋))

### 결정 (Founder)
1. 상품 상세: 고객 응답에는 확정 혜택만. 관리자 조회는 인증된 관리자 경로로 분리 (A안). 쿼리스트링 키·프런트 노출 금지.
2. 일반 업체 소개: 활성 + 검증된 기본 정보 기준. 소원패스 제휴 혜택은 `affiliation_status=confirmed`일 때만. 발급은 별도 허용 조건.

### 1. 일반 업체 목록을 보존하면서 혜택만 필터링하는 방법
- `_getCafePartners()`(일반 업체 목록)와 `_getBenefitsForCafes()`(혜택)는 분리되어 있다. **혜택 쿼리에만** `AND p.affiliation_status='confirmed'`를 추가하면 목록은 그대로 남는다. 미확정 카페는 목록에 남고 혜택 부제만 사라진다.
- `_getBenefits()`도 같은 방식이다. 혜택 쿼리에만 조건을 추가하고 Moipin 규칙은 유지한다.
- **목록 기준(`info_status='verified'`)은 아직 적용하지 않는다.** 근거: migration 216은 `info_status DEFAULT 'unverified'`만 두고 기존 행을 백필하지 않았다(`database/migrations/216_dt_partners_sowonpass_fields.sql`, 백필 구문 없음). 검증 기준을 바로 요구하면 기존 카페가 전부 사라질 수 있다. 현재 코드(`_getCafePartners`)는 `is_active`만 확인하므로 **미검증 업체도 목록에 나온다**(기존 "완전 비공개" 정책과 불일치, 코드 확인). 이 불일치를 해소하려면 운영 DB의 `info_status` 분포(건수만)를 읽기 전용으로 확인하는 승인이 먼저 필요하다.

### 2. 기존 관리자 API 재사용 가능 여부
- **인증 재사용 가능**: `routes/dtAdminBenefitRoutes.js`의 `adminAuth`(헤더 `X-Admin-Key`, `ADMIN_API_KEY` 미설정 시 503)가 `router.use`로 전체에 걸려 있다. AdminBenefitPage는 이미 `X-Admin-Key` 헤더와 localStorage 키를 쓰고 있다. 마운트: `server.js:2436` `/api/admin/dt`.
- **기존 엔드포인트만으로는 부족**:
  - `GET /api/admin/dt/products`: 상품 목록과 `linked_benefits` **개수**만 반환한다. 혜택 ID가 없다.
  - `GET /api/admin/dt/benefits?partner_id=`: 혜택 목록만 반환한다. 상품 연결 정보가 없다.
  - ProductLinkPanel은 "이 혜택이 이 상품에 연결되어 있는가"를 혜택 ID로 확인해야 하므로 기존 관리자 API로는 대체할 수 없다.
- **새 관리자 GET 1개 필요**: `GET /api/admin/dt/products/:id/benefits` (같은 파일, `adminAuth` 상속). 현재 `/:id`의 혜택 SQL을 복사하되 **제휴 조건을 넣지 않는다**. 서버 마운트 변경은 없다.
- **프런트 변경 1곳**: `AdminBenefitPage.jsx` ProductLinkPanel `load` (약 476행)의 `fetch(`${PAPI}/${p.product_code}`)`를 `fetch(`/api/admin/dt/products/${p.id}/benefits`, {headers:{'X-Admin-Key': adminKey}})`로 바꾼다. `adminKey`를 의존성에 추가한다. `products`는 기존 PAPI 목록에서 오며 `id`를 이미 가지므로 목록 쪽은 바꿀 필요가 없다.
- 중복 연결은 `ON CONFLICT (product_id, benefit_id) DO UPDATE`이므로 잘못된 "미연결" 표시가 나와도 재연결은 display_order만 바꾼다(데이터 중복 없음). 다만 오표시는 피해야 한다.
- 기존 한계(범위 밖, 변경 안 함): "연결 해제"는 `alert('구현 예정')`로 미구현 상태다.

### 3. 상품 상세 고객 응답과 관리자 응답 분리 — 최소 변경 파일
| 파일 | 변경 | 순서 |
|---|---|---|
| `routes/dtAdminBenefitRoutes.js` | `GET /products/:id/benefits` 추가 (제휴 조건 없음, 기존 `adminAuth`) | 1 (먼저) |
| `dreamtown-frontend/src/pages/AdminBenefitPage.jsx` | ProductLinkPanel 조회 경로를 관리자 경로 + 헤더로 전환 | 2 |
| `routes/dtProductRoutes.js` | `/:id`와 `/route/:route` 혜택 조인에 `AND pt.affiliation_status='confirmed'` + JS 가드 | 3 (관리자 경로 검증 후) |
| `services/travelGuideService.js` | `_getBenefitsForCafes()`, `_getBenefits()` SQL 조건 각 1줄 | 독립 (인증 무관) |
| 테스트 (신규) | 관리자 401/200·미확정 포함, 고객 `/:id` 확정만, 여행안내 혜택만 필터, 목록 유지 | 각 단계 |
- 쿠폰 발급·사용·검증 API, PIN, `COUPON_VENUE_ALLOWLIST`, DB 스키마, `server.js` 마운트: 변경 없음.
- `routes/dtProductRoutes.js`의 `/`(목록)은 혜택을 포함하지 않으므로 변경 없음.

### 4. 인증·상품 상세 회귀 위험
- **순서 위험 (핵심)**: 3번(고객 `/:id` 필터)을 2번(관리자 전환) 전에 배포하면 ProductLinkPanel이 미확정 혜택을 "미연결"로 보여준다. 반드시 1→2 후 3 순서로 배포한다. 같은 릴리스에 묶는 것을 권장한다.
- **관리자 인증**: 새 경로는 기존 `adminAuth`를 그대로 쓴다. 쿼리스트링 `admin_key`는 기존 fallback이 살아 있다(`dtAdminBenefitRoutes.js:30`). 새 경로에서는 쓰지 않는다. fallback 제거는 별도 변경 후보로 기록한다.
- **관리자 키 위치**: 키는 브라우저 localStorage에 저장된다(기존 설계). 이번 변경은 새로운 노출을 추가하지 않는다.
- **고객 상품 상세 회귀**: `JourneyRecommendPage`는 `benefits.length > 0 &&`로 가드되어 "선물" 섹션만 숨는다. 상품명·가격·`benefit_types`는 그대로다. `/:id`의 UUID/product_code 조회 분기는 변경하지 않는다.
- **여행안내 회귀**: 혜택이 없으면 `benefits`가 `undefined`로 빠진다(TravelGuidePage `&&` 가드). 카페 블록 부제는 "약 N분"으로 돌아간다. 카페 목록은 그대로다.
- **운영 데이터 의존**: 확정 업체 수와 미확정 활성 혜택 행 수는 운영 DB를 읽어야 알 수 있다. 조회는 승인 전까지 하지 않았다.

### 5. Confirmed / Open
- **Confirmed (코드 확인)**: 관리자 기존 엔드포인트에 혜택 ID 기반 연결 정보가 없다. 관리자 연결 패널은 공개 `/:id`에 의존한다. 혜택 쿼리는 제휴 조건이 없다. migration 216은 백필이 없다. 중복 연결은 upsert다.
- **Open**: 운영 DB의 `info_status`·`affiliation_status` 분포(건수), 미확정 활성 혜택 행 존재 여부, 기존 카페의 검증 상태.

### 6. Project State
- 로컬 커밋 (본 커밋) (이번 단계는 Evidence 추가만). 전역 `memory/MEMORY.md` 미변경. 추가 코드 수정·커밋·Push·PR·병합·배포 없음.

### Current Next Action (하나)
Founder가 (1) 관리자 신규 GET 경로와 ProductLinkPanel 전환을 로컬 구현 범위로 승인하고, (2) 운영 DB의 `info_status`·`affiliation_status` 건수 조회(읽기 전용, 값 미출력)를 별도 승인하면, 1→2→3 순서로 최소 수정을 진행한다.

## 관리자·고객 상품 혜택 조회 분리 구현 (2026-12-05, 로컬 커밋 (본 커밋))

승인: A안 (관리자 경로 분리 → 고객 조회 제휴 확정 필터), 로컬 구현·테스트까지. 커밋·Push·PR·병합·배포 없음. 운영 DB 접속 없음. DB·스키마 변경 없음.

### 변경 (5개 파일 + 신규 테스트 1개, 미커밋)
1. `routes/dtAdminBenefitRoutes.js` — `GET /products/:id/benefits` 추가. 기존 `router.use(adminAuth)` 상속. UUID 검사(아니면 400). 응답 `{ok, benefits}`, `benefits[].id`는 혜택 ID (기존 패널 형태와 동일). 제휴 조건 없음, 활성·유효기간 조건은 기존 고객 조회와 같음.
2. `dreamtown-frontend/src/pages/AdminBenefitPage.jsx` — ProductLinkPanel 연결 확인을 `${API}/products/${p.id}/benefits` + `X-Admin-Key` 헤더로 전환. 의존성에 `adminKey` 추가. 쿼리스트링 키 미사용.
3. `routes/dtProductRoutes.js` — `/route/:route`와 `/:id`의 혜택 조인에 `AND pt.affiliation_status = 'confirmed'` (2곳). 상품 필드·응답 형태 무변경.
4. `services/travelGuideService.js` — `_getBenefitsForCafes()`, `_getBenefits()`에 `AND p.affiliation_status = 'confirmed'` (2곳). 모이핀 규칙 유지. `_getCafePartners()` 무변경.
5. `tests/unit/productBenefitSplit.test.js` (신규, 18건).

### 테스트 결과
- 신규 18/18 통과.
- 원본(HEAD) 고객 라우트·여행안내 서비스로 되돌리면 신규 테스트 **7건 실패** (필터가 실제로 작동함을 확인). 수정본 복원 후 재통과.
- 전체 관련 파일 3개(`productBenefitSplit`, `dtBenefitPublicConfirmedOnly`, `sowonPassIndependentPage`) **43/43 통과**.
- 프런트엔드 `vite build` 성공 (AdminBenefitPage 변경 포함).

### 검증 항목 대응
- 관리자 인증 없이 새 GET 접근 불가: 헤더 없음 401, 잘못된 키 401, DB 미호출 (테스트).
- 관리자 화면에서 미확정 연결 확인 유지: 관리자 GET은 미확정 포함, 응답 형태(`benefits[].id`) 동일. 화면 로직 무변경 (테스트 + 빌드). 브라우저 로그인 흐름은 실행하지 않음.
- 고객 상품 상세·여행안내에 미확정 혜택 미반환: 확정·혼합·미확정만 시나리오 (테스트).
- 상품명·가격·일반 카페 목록 유지: 상품 필드 검사, `_getCafePartners()` 미확정 카페 포함 검사 (테스트).
- 쿠폰·PIN·발급 허용 목록 무관: 해당 파일 diff 없음.

### 인증·회귀 위험
- 쿼리스트링 `admin_key` fallback은 `adminAuth` 공통 로직에 그대로 남아 있다 (별도 보안 항목). 새 호출은 사용하지 않는다.
- ProductLinkPanel은 인증 실패(401) 응답을 "미연결"로 표시한다 (기존 `catch` 패턴). 키가 없거나 틀리면 연결 상태가 전부 "미연결"로 보일 수 있다. 재연결은 upsert라 데이터 손상은 없다. 개선 후보로 기록한다.
- 고객 `/:id`의 `benefits`는 SQL이 선택한 필드만 반환한다. 관리자 필드(`info_status`, `affiliation_status`)는 고객 응답에 추가되지 않는다.
- 배포 순서: 관리자 GET + 프런트 전환을 먼저, 고객 필터를 나중에 (같은 릴리스 권장). 순서가 뒤바뀌면 관리자 연결 패널이 미확정 혜택을 미연결로 표시한다.
- DB 레벨 필터는 모의 실행(SQL 문자열 + 제휴 조건 적용 모의 DB)으로 확인했다. 실제 PostgreSQL 쿼리 실행은 하지 않았다.

### 남은 출시 차단 위험
1. 운영 DB의 미확정 활성 혜택 행 존재 여부 (미확인, 운영 DB 조회 금지).
2. 일반 카페 목록(`_getCafePartners`)의 검증 기준 미정 — 현재 미검증 카페도 목록에 나온다 (정책 불일치, 별도 결정).
3. `admin_key` 쿼리스트링 fallback 제거 (별도 보안 변경).
4. 관리자 키 인증 실패 시 연결 패널의 오표시 (UX 위험, 데이터 위험 없음).
5. 실제 DB 쿼리 실행 검증 및 실서버 응답 실측 미실시.

### Project State 구분
- **Confirmed (검증됨)**: 관리자 신규 경로 인증·응답, 고객 상품·여행안내 확정 필터, 상품 정보 유지, 일반 카페 목록 무변경, 관리자 화면 호출 전환, 테스트 43/43, 프런트 빌드.
- **Open**: 운영 DB 상태, 일반 카페 목록 검증 기준, admin_key fallback, 인증 실패 시 UI 표시, 실 DB 쿼리 검증.
- 전역 `memory/MEMORY.md` 미변경.

### Current Next Action (하나)
Founder가 이 로컬 변경(미커밋)을 검토해 커밋 승인 여부를 정하고, 운영 DB의 `info_status`·`affiliation_status`별 건수(값 미출력, 읽기 전용) 조회를 별도 승인한다.

## 운영 DB 상태별 건수 점검 — 중단 (2026-12-05)

결과: **미실행 (승인된 읽기 전용 접근 경로 없음)**. 운영 DB에 접속하지 않았다. SELECT도 실행하지 않았다.

### 확인한 사실 (값은 출력하지 않음)
- 세션 환경변수: `DATABASE_URL`, `DB_HOST`, `DB_NAME` 모두 미설정. `NODE_ENV` 미설정.
- `database/db.js`는 `DATABASE_URL` 또는 `DB_HOST`/`DB_NAME`/`DB_USER`로 연결한다. 세션에 이 값이 없어 연결 대상을 특정할 수 없다.
- 메인 체크아웃(`C:\DEV\daily-miracles-mvp`)에는 `.env` 파일이 있으나, 이 세션에서 읽거나 로드하지 않았다. 해당 파일은 승인된 접근 경로로 확인되지 않았고, 대상 DB가 운영인지도 확인할 수 없다.

### 중단 사유
- 안전 조건(승인된 읽기 전용 경로, read-only 트랜잭션, 짧은 timeout)을 충족할 경로가 세션에 없다.
- 따라서 상태별 건수, 미확정 활성 혜택 건수, 카페 검증 건수는 **모두 미확인**이다.

### 다음 단계 제안 (Founder 실행 또는 명시 승인 필요)
Founder가 운영 DB 콘솔(또는 승인된 읽기 전용 세션)에서 아래 집계만 실행하고, 숫자만 공유한다.

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SELECT info_status, affiliation_status, count(*) AS partners
FROM dt_partners WHERE is_active = true
GROUP BY 1, 2 ORDER BY 1, 2;
SELECT count(*) AS unconfirmed_active_benefits
FROM dt_benefits b JOIN dt_partners p ON b.partner_id = p.id
WHERE b.is_active = true AND p.affiliation_status IS DISTINCT FROM 'confirmed';
SELECT count(*) AS cafe_partners_unverified
FROM dt_partners
WHERE is_active = true AND category IN ('cafe','beverage','coffee') AND info_status IS DISTINCT FROM 'verified';
COMMIT;
```

### 판정에 필요한 질문
- `info_status = 'verified'`인 활성 카페가 0곳이면, 일반 카페 목록에 검증 기준을 적용하는 순간 목록이 전부 사라진다. 이 경우 기준 적용은 보류한다.
- 미확정 활성 혜택이 0건이면 코드상 노출 경로는 있으나 현재 데이터에서는 노출되지 않는다. 0건이 아니면 공개 API의 노출 위험이 실제이다.

### Project State 구분
- **Confirmed**: 세션에 운영 DB 접근 경로 없음. 점검 미실행.
- **Open**: 상태별 건수, 미확정 활성 혜택 여부, 카페 검증 건수 (모두 미확인).
- 운영 DB 변경 없음. 코드 변경 없음. 커밋 없음.

### Current Next Action (하나)
Founder가 위 집계 SQL을 운영 DB에서 읽기 전용으로 실행해 건수만 공유하거나, 승인된 읽기 전용 접근 경로를 이 세션에 명시해 주세요.

## 관리자 인증 실패 시 '미연결' 오인 — 읽기 전용 영향 점검 · 최소 수정안 (2026-12-05, 코드 수정 없음)

### 운영 DB 집계 상태
- **BLOCKED / UNKNOWN**: 승인된 운영 DB 접근 경로가 세션에 없어 집계를 실행하지 않았다. 접속 문자열과 비밀번호를 요청하지 않았고, 메인 체크아웃 `.env`를 읽지 않았다.
- 집계 SQL은 NULL 누락을 막기 위해 `IS DISTINCT FROM`을 사용한다 (`info_status`, `affiliation_status` 조건 모두 반영). 이전 SQL의 `<>` 비교는 NULL 행을 집계에서 빼므로 수정했다.

### 현재 동작 (코드 확인)
- `AdminBenefitPage.jsx` `ProductLinkPanel.load` (약 472행): `fetch(...).then(x => x.json()).catch(() => ({ benefits: [] }))`. HTTP 상태를 확인하지 않는다.
  - 401 응답 본문 `{ok:false, error:'관리자 인증 필요'}` → `r.benefits` 없음 → `match` 없음 → **"미연결"로 표시**.
  - 네트워크 실패도 같은 경로로 "미연결"이 된다.
- `ProductLinkPanel.toggle` (약 490행): POST `/product-benefit`도 상태를 확인하지 않는다. 401이면 조용히 실패하고 `load()`가 다시 돌아 "미연결"이 유지된다. 사용자에게 인증 실패 안내가 없다.
- 페이지 수준 인증은 시작 시 저장 키로 `/regions`를 한 번 검사한다(`AdminBenefitPage` 약 551행). 세션 중 키가 바뀌거나 서버 키가 회전되면 패널만 401이 된다. `useApi`의 `AUTH_FAIL`은 패널에서 쓰이지 않는다.
- 헤더의 "로그아웃" 버튼(`logout`, 약 563행)이 저장 키를 지우고 인증 화면으로 돌아가는 기존 경로다.

### 최소 수정안 (미구현)
변경 파일은 **프런트 1개**다. 서버, 인증 방식, 쿠폰, DB는 건드리지 않는다.

1. `ProductLinkPanel.load`
   - `fetch` 결과의 `res.status`와 `res.ok`를 확인한다.
   - 401 → `loadError = 'AUTH'`, 503 → `loadError = 'DISABLED'`, 그 밖의 실패·네트워크 오류 → `loadError = 'LOAD'`.
   - 실패한 상품은 `linkMap`에 넣지 않는다(미연결 `null`과 구분). 정상 응답만 `null`/`match.id`로 기록한다.
2. `ProductLinkPanel` 렌더
   - `loadError === 'AUTH'`면 연결 목록 대신 "관리자 인증이 필요합니다. 상단에서 로그아웃한 뒤 관리자 키를 다시 입력해 주세요."를 표시한다.
   - `'LOAD'`면 "연결 상태를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요."를 표시하고 토글 버튼을 비활성화한다.
3. `ProductLinkPanel.toggle`
   - POST 응답의 `res.ok`를 확인한다. 401이면 같은 인증 안내 alert를 띄우고, 실패 시 `load()`로 실제 상태를 다시 읽는다.
4. 기존 유지: 관리자 GET 경로, `X-Admin-Key` 헤더 방식, 상품 연결 정보 형태, 쿼리스트링 키 미사용, 로그아웃 흐름, 쿠폰 기능 전부.

### 검증 계획 (구현 승인 후)
- 소스 테스트: 상태 확인 분기 존재, 401에서 `'미연결'` 경로로 가지 않음, 쿼리스트링 키 미사용.
- 로컬 모의 실행: 관리자 GET을 401/503/정상으로 바꿔 패널 문구 3종과 정상 연결 표시를 확인.
- 빌드 성공 확인.

### 회귀 위험
- 낮음. 변경은 패널 내부 상태 분기 한 곳과 POST 응답 확인이다.
- 주의: 실패 상품을 `linkMap`에서 빼면 기존에 빈 맵을 가정한 코드가 있는지 구현 시 확인해야 한다 (현재 패널 내부에서만 사용).
- 인증 실패의 근본 원인(키 회전, 서버 키 미설정)은 이 수정으로 해결되지 않는다. 안내만 명확해진다.

### 남은 출시 차단 위험 (Project State)
1. 운영 DB 집계 미실행 (BLOCKED/UNKNOWN). 미확정 활성 혜택 존재 여부, 검증 카페 수 모두 미확인.
2. 일반 카페 목록(`_getCafePartners`)의 검증 기준 불일치. 검증 건수 확인 전 기준 적용 보류.
3. 기존 `admin_key` 쿼리스트링 인증 fallback (`dtAdminBenefitRoutes.js`의 `adminAuth`).
4. 실제 PostgreSQL 쿼리 검증 미실시 (모의 실행으로만 확인).
5. 관리자 인증 실패 시 연결 패널 오표시 (본 점검의 최소 수정안 대기).
6. 실서버 HTTP 응답 실측 미실시.

### Project State 기록
- **운영 DB 집계: 접근 권한 부재로 중단 (BLOCKED).** 접속 시도, `.env` 읽기, 자격 증명 요청 없음.
- 위 위험 목록은 검증되지 않은 상태로 유지한다.
- 전역 `memory/MEMORY.md` 미변경. 커밋·Push·PR·배포 없음.

### Current Next Action (하나)
Founder가 관리자 인증 실패 안내 수정(프런트 1개 파일, 최소 범위)을 로컬 구현 범위로 승인할지 결정해 주세요.

## 관리자 상품 연결 패널 — 인증·조회 실패 구분 구현 (2026-12-05, 로컬 커밋 (본 커밋))

범위: `AdminBenefitPage.jsx` 한 파일 (ProductLinkPanel). 서버, DB, 인증 방식, 쿠폰 기능 변경 없음. 운영 DB 접속 없음. 커밋·Push·PR·병합·배포 없음.

### 변경
- 조회: 응답 상태를 확인한다. 401 → 인증 필요, 503 → 관리자 기능 사용 불가, 그 밖의 실패·네트워크 오류·형식 오류 → 조회 실패. 실패 시 연결 맵을 비우고 목록 대신 안내 문구만 표시한다 (빈 결과로 보이지 않음). 여러 상품 중 실패가 섞이면 AUTH > DISABLED > LOAD 순으로 표시한다.
- 정상 상태: 연결됨/미연결 텍스트를 함께 표시한다. 정상 조회에서 연결이 없을 때만 "미연결"이다.
- 변경(연결): 오류 또는 미로딩 상태에서는 요청하지 않는다. POST 응답을 확인하고, 실패하면 안내 alert만 띄우며 성공처럼 표시하지 않는다. 성공 시에만 다시 조회한다.
- 연결 해제 분기: 기존 "구현 예정" 안내 유지. 이전에 있던 결과 없는 조회(`adminData`)는 제거했다 (사용되지 않던 호출).
- 유지: X-Admin-Key 헤더, 쿼리스트링 키 미사용, 로그아웃 흐름, 키 저장 이름.

### 브라우저 검증 (가짜 데이터 모의 서버, 운영 DB 아님, 현재 소스 빌드)
| 시나리오 | 조회 결과 표시 | 변경 시도 결과 |
|---|---|---|
| 정상, 연결 없음 | 두 상품 모두 "미연결" | POST 성공 → 한 상품 "연결됨", 알림 없음 |
| 정상, 연결 있음 | "연결됨 1 / 미연결 1" | 연결된 상품 클릭 → 기존 "구현 예정" 알림 (요청 없음) |
| 401 (인증 실패) | "인증이 필요합니다…" 안내, 목록·체크박스 없음 | 변경 불가 (컨트롤 없음) |
| 503 (관리자 기능 불가) | "관리자 기능을 사용할 수 없습니다…" | 변경 불가 |
| 네트워크 실패 | "연결 정보를 불러오지 못했습니다…" | 변경 불가 |
| 조회 정상 + POST 401 | 미연결 유지 (잘못된 연결 표시 없음) | 인증 안내 alert, 상태 불변 |

- 401·503·네트워크 상태에서 "미연결"이 한 번도 표시되지 않았다.
- 검증 중 모의 서버 실행 실수 두 건(모드 인자 오류, 저장 미구현)을 바로잡고 다시 실행했다. 결과 표는 바로잡은 실행의 것이다.

### 테스트
- 신규 `tests/unit/adminLinkPanelStates.test.js` (소스 구조 검사 17건 내외, 안내 문구·상태 확인·변경 가드·기존 인증 보존).
- 관련 4개 파일 합계 **58/58 통과**: `adminLinkPanelStates`, `productBenefitSplit`, `dtBenefitPublicConfirmedOnly`, `sowonPassIndependentPage`.
- 프런트 `vite build` 성공 (현재 소스).

### 남은 위험
- 인증 실패의 근본 원인(키 회전, 서버 키 미설정)은 해결되지 않는다. 안내만 명확해진다.
- 연결 해제는 여전히 미구현이다 (기존 상태 유지).
- 브라우저 검증은 Chromium 헤드리스 모의 서버 기준이다. 실서버 관리자 인증 흐름은 확인하지 않았다.
- 기존 `admin_key` 쿼리스트링 인증 fallback은 그대로 있다 (별도 보안 항목).
- 운영 DB 집계 미실행 (BLOCKED / UNKNOWN). 미확정 활성 혜택 여부, 검증 카페 수 모두 미확인.
- 일반 카페 목록의 검증 기준 불일치는 집계 전까지 보류.

### Project State 구분
- **검증됨**: 패널의 6개 상태 표시와 변경 가드, 기존 연결 표시·변경 성공 경로, 테스트 58/58, 빌드.
- **미검증 / 미해결**: 실서버 인증 흐름, 실 DB 쿼리, 운영 DB 상태 집계, 쿼리스트링 키 fallback, 일반 카페 검증 기준.
- 전역 `memory/MEMORY.md` 미변경.

### Current Next Action (하나)
Founder가 이 로컬 변경(미커밋)을 검토해 커밋 승인 여부를 결정하고, 운영 DB 집계 접근 경로를 승인할지 함께 판단해 주세요.
