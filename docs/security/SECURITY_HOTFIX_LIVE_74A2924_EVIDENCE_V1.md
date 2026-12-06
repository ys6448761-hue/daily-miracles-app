# 긴급 보안 핫픽스 Evidence V1 — 운영 SHA 74a2924 기준

- 작성: 2026-12-05
- 기준 커밋: `74a2924` (Render 운영 SHA, Founder 대시보드 확인)
- 핫픽스 브랜치: `hotfix/live-security-74a2924` (원격 push 없음)
- 범위 밖: PR #159 (`feat/phx-sowon-pass-independent`, 커밋 `17d7081`), main의 미배포 변경
- Founder 결정: AI 업셀 구매 임시 중단 수용, 실제 결제 검증 전까지 구매 완료·이용 한도 증가 API 재개 금지, Daily 무인증 조회·변경 차단 유지, Metrics 무인증 쓰기 차단 유지, PR #159 HOLD

## 1. 커밋

| 커밋 | 내용 | 파일 |
|---|---|---|
| `8e931a3` | 인증 없는 구매 완료·일일 체크 조회/쓰기·메트릭 쓰기 차단 | `routes/dtAiUnlockRoutes.js`, `routes/dailyCheckRoutes.js`, `routes/agentMetricsRoutes.js`, `tests/unit/securityHotfixLive.test.js` |
| (후속 커밋) | AI 업셀 구매 버튼 임시 비활성화 (UI) | `dreamtown-frontend/src/components/AiUpsellModal.jsx`, `tests/unit/aiUpsellPurchaseDisabled.test.js` |
| (후속 커밋) | 이 문서 | `docs/security/SECURITY_HOTFIX_LIVE_74A2924_EVIDENCE_V1.md` |

## 2. 차단·조치한 경로 (해결됨으로 표시한 항목)

| 경로 | 이전 상태 (운영 SHA) | 조치 | 검증 |
|---|---|---|---|
| `POST /api/dt/ai-unlock/purchase` | 인증·결제 검증 없이 `completed` 구매 기록, 호출 한도 증가 | 503 `PURCHASE_TEMPORARILY_DISABLED`, DB 호출 없음 | 테스트 통과 |
| `POST /api/dt/ai-unlock/payment-success` | 같은 구매 핸들러 재사용 | 503 | 테스트 통과 |
| `AiUpsellModal` 구매 버튼 | 클릭 시 `/purchase` 호출 | 항상 비활성, 문구 "구매 기능을 준비 중입니다", 핸들러에서 구매 API 호출 전 반환 | 소스 테스트 + 빌드 통과 |
| `GET /api/daily/history` | 인증 없이 `subject_id`로 체크 이력 조회 | 토큰 인증 필수, 요청의 `subject_id` 무시 | 테스트 통과 |
| `GET /api/daily/status` | `subject_id`로 잔액·refCode 조회 | `subject_id` 단독 인증 제거, 토큰만 허용 | 테스트 통과 |
| `POST /api/daily/checkin·action·log` | `subject_id`로 포인트 적립 가능 | `subject_id` 단독 인증 제거, 토큰만 허용 | 테스트 통과 |
| `POST /api/ops/metrics` | 인증 없는 쓰기 | 관리자 헤더 인증 필수 | 테스트 통과 |
| `/api/ops/metrics` 전체 | 쿼리스트링 `admin_key` fallback | fallback 제거 (헤더 전용) | 테스트 통과 |

## 3. 검증

- `tests/unit/securityHotfixLive.test.js` 16/16 통과 (수정본).
- 수정 전 운영 SHA 파일로 같은 테스트 실행 시 14건 실패, 2건 통과 → 취약점 탐지 확인.
- `tests/unit/aiUpsellPurchaseDisabled.test.js` 8건 통과 (두 파일 합계 24/24).
- 프런트엔드 `vite build` 성공.
- 운영 DB, 운영 API, 실제 인증키 사용 없음.

## 4. 정상 기능 영향

- AI 업셀 구매: **중단**. Founder 결정으로 수용. 사용자에게 "구매 기능을 준비 중입니다"로 표시되며 구매 호출이 없습니다.
- AI 업셀 이벤트 로깅: 구매 버튼 클릭 시 `upgrade_clicked` 기록 전에 반환하므로 해당 이벤트가 더 이상 기록되지 않습니다. 분석 수치에 영향이 있을 수 있습니다.
- `/api/daily`: 프런트 호출처 없음 (확인됨). 외부 클라이언트는 UNKNOWN.
- `/api/ops/metrics` POST: 개발자 작업 로그 명령(`.claude/commands/task-start.md`, `task-complete.md`)이 키 없이 호출하므로 401이 됩니다. 로그 API 기록이 실패합니다.
- AI 상태 조회 `GET /api/dt/ai-unlock/status`, 상품 목록 `GET /api/dt/ai-unlock/products`: 영향 없음 (회귀 테스트 확인).

## 5. 미해결 (해결로 표시하지 않음)

1. **`GET /api/dt/ai-unlock/status`** — 인증 없이 `user_id`로 AI 사용량·등급·실험 그룹 조회 가능. 프런트 업셀 화면이 사용하므로 이번 핫픽스에서 차단하지 않음. 미해결.
2. **`POST /api/dt/ai-unlock/event`** — 인증 없이 AI 이벤트·실험 노출 기록 쓰기 가능. 미해결.
3. **`GET /api/admin/dt/ai-unlock/admin/stats`의 `?admin_key=` fallback** — `routes/dtAiUnlockRoutes.js`의 `req.headers['x-admin-key'] ?? req.query.admin_key`. 미해결.
4. **`routes/dtAdminBenefitRoutes.js`의 `?admin_key=` fallback** — 운영 SHA(`74a2924`)에 존재. 수정은 PR #159 브랜치 `17d7081`에만 있고 이 핫픽스 기준에는 없음. 미해결.
5. **`routes/dtAdminBenefitRoutes.js` 외 관리자 호출 경로 확인 미완료** — `dailyCheck`, `agentMetrics`, `dtAiUnlock`의 기존 외부 호출처는 UNKNOWN.
6. **`.claude/commands` 개발 로그 명령** — 키 없이 메트릭 POST를 호출하는 명령 문서 갱신 필요. 미해결 (개발 도구 영향).
7. **접근 로그 점검** — 차단 전 기간의 무인증 호출 여부, 특히 `dt_ai_purchases`의 결제 주문 ID 없는 `completed` 행 존재 여부. 로그·운영 DB 접근 승인 필요. 미실행.
8. **구매 기능 재개 조건** — 서버 측 결제 검증(결제사 서명·금액·주문 대조) 구현 전까지 `PURCHASE_DISABLED`와 503 차단 유지.

## 6. 배포 및 복구

- 배포 대상: `74a2924` + 핫픽스 커밋(들). PR #159 및 main 미배포 변경은 포함하지 않음.
- 배포는 Founder 승인 후 Render 수동 배포. 설정 브랜치 밖 커밋 배포 가능 여부는 UNKNOWN (Render 대시보드 확인 필요).
- 배포 후 확인 (키 없이): `POST /api/dt/ai-unlock/purchase` → 503, `GET /api/daily/history?subject_id=1` → 401, `POST /api/ops/metrics` → 401, `GET /api/dt/ai-unlock/products` → 200, `/kenny` 200.
- 복구: `74a2924`로 되돌리면 1·2·3번 취약점이 다시 열린다. 롤백 시에도 차단 커밋은 유지하고, 문제가 된 개별 변경만 되돌린다.

## 9. AI Unlock 잔여 위험 임시 차단 (2026-12-06, 로컬, 미커밋)

기준: 운영 커밋 `039dacb`. 범위: `GET /api/dt/ai-unlock/status`, `POST /api/dt/ai-unlock/event`만.

### 실제 노출 위험 (코드 근거)
- `GET /status?user_id=…`: 인증 없이 사용자 ID로 AI 사용량·등급·실험 그룹 조회 가능. 사용자 ID는 클라이언트 `localStorage`(`dt_user_id`)에서 만들어지므로 본인 증명이 되지 않는다.
- `POST /event`: 인증 없이 AI 이벤트·실험 노출 기록 쓰기 가능 → 분석 데이터 오염 위험.

### 호출처 확인 (정정 포함)
- 마운트된 프런트 호출처 없음. `useAiUpsell`과 `AiUpsellModal`은 어떤 화면에서도 import되지 않는다.
- 개발용 스크립트 `scripts/test-ai-unlock.js`가 두 경로를 호출한다.
- **정정**: 앞선 보고의 "AI 업셀 구매 중단의 고객 영향"은 과장이었다. 현재 빌드에서는 업셀 UI가 노출되지 않으므로 고객 화면 영향은 없었다. 구매 API 차단 자체는 유지한다.

### 조치
- `GET /status`: 503 `AI_UNLOCK_TEMPORARILY_DISABLED`, `aiGateway`·`experimentService` 호출 전 반환.
- `POST /event`: 503 `AI_UNLOCK_TEMPORARILY_DISABLED`, 이벤트·노출 기록 호출 전 반환.
- `GET /products` 등 나머지 경로: 변경 없음.

### 대안 검토 (재개 조건)
- 게스트 토큰(`POST /api/dt/identity/bootstrap`, Bearer)으로 본인을 확인하고 `user_id`를 토큰 subject로 강제하는 방식이 가능하다.
- 다만 식별자 체계가 `dt_user_id`(localStorage)에서 `sowon_id`로 바뀌므로, 기존 사용량 데이터 연속성과 호출처 전체 갱신을 함께 설계해야 한다. 현재 호출처가 없으므로 이번에는 임시 비활성화를 택했다.
- 재개 전에는 업셀 UI 재마운트 금지, 구매·이벤트·상태 경로 모두 차단 유지.

### 테스트
- 신규 `tests/unit/aiUnlockStatusEventDisabled.test.js` 5건 통과 (status 2, event 1, products 회귀 1, 소스 검사 1).
- 기존 `securityHotfixLive.test.js` 16건 통과. 합계 21/21.
- 수정 전 운영 커밋 파일에서 신규 테스트 4건 실패, 1건(products 회귀) 통과 → 취약점 탐지 확인.

### 남은 위험 (OPEN, 이번 작업에서 해결로 표시하지 않음)
1. 관리자 통계 URL 키 fallback: `/api/admin/dt/ai-unlock/admin/stats`의 `req.query.admin_key`.
2. 관리자 혜택 URL 키 fallback: `routes/dtAdminBenefitRoutes.js` (운영 커밋 `039dacb`에 잔존; 수정은 PR #159 브랜치에만 있음).
3. Render 시작 로그의 일부 기능 초기화 실패 (별도 확인 필요, 이번 작업 범위 밖).
4. Wix 내부 Vercel 임베드 사용 여부 (별도 확인 필요, 이번 작업 범위 밖).
5. 개발용 스크립트 `scripts/test-ai-unlock.js`는 차단된 두 경로를 호출하므로 실패한다 (개발 도구 영향).
6. 구매 API 재개 불가: 서버 측 결제 검증 전까지 유지.

## 10. 2차 배포 (AI Unlock 잔여 차단) Production 확인 (2026-12-06, 읽기 전용)

- 배포: Render `daily-miracles-app`, SHA `7bae71a308358c91a3a3f0cead4605d8d7978dc0`, Live (2026-12-06 15:04 KST, Founder 화면 기준). 서버 시작·PostgreSQL 연결 성공.
- 기존 초기화 오류는 여전히 존재하며 별도 OPEN.

### 운영에서 직접 확인 (GET 1건, 가짜 식별자만)
| 요청 | 결과 | 판정 |
|---|---|---|
| `GET /api/dt/ai-unlock/status?user_id=fake-user-check-0001` | HTTP 503, 본문 `{error, errorCode:"AI_UNLOCK_TEMPORARILY_DISABLED"}` | **PASS** (무인증 상태 조회 차단 확인) |
| 민감정보 노출 | 응답에 사용자·사용량·등급·실험 그룹 필드 없음 | 확인 |
| 대조: `GET /api/dt/ai-unlock/products` | 200 | 정상 공개 경로 유지 |

### 운영에서 직접 검증하지 않음 (로컬 테스트 근거만)
- `POST /api/dt/ai-unlock/event` 503 차단: 운영 데이터를 바꿀 수 있어 POST 금지. **운영 미검증, 로컬 테스트 근거(`aiUnlockStatusEventDisabled.test.js`)로만 확인.**
- `POST /api/dt/ai-unlock/purchase`, `/payment-success` 차단: 이전 핫픽스에서 동일 사유로 운영 미검증 유지.

### OPEN 유지
- 관리자 통계·혜택 URL 키 fallback
- `generate-manifest.js`의 `created_at` 재생성 덮어쓰기 (문서 이력 정확도)
- 기존 Render 시작 시 초기화 오류
- Wix 내부 Vercel 임베드 사용 여부
