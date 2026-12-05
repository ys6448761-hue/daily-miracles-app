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
