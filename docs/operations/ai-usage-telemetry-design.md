# AI 사용량 계측 설계안

작성일: 2026-12-11
상태: 로컬 구현 완료 · 운영 DB 적용 및 함수 배포 전 승인 대기

## 목적

관리자가 기능·공급자·모델별 실제 호출 수, 성공·실패, 응답시간, 토큰 사용량과 추정 비용을 확인할 수 있게 한다. 키가 저장돼 있거나 연결 시험이 성공했다는 정보와 실제 AI 사용을 구분한다.

## 현행 구조에서 확인한 문제

- 실제 텍스트 경로는 `content-admin`의 `runAi()` → `_shared/ai-router.ts`이며, 공급자 시도마다 `integration_connections`를 갱신한다.
- 기존 upsert는 운영 생성 호출에서도 `last_tested_at`과 모델 라벨을 갱신해, 연결 시험 시각과 런타임 생성 시도를 구분하지 못했다.
- 응답 토큰 사용량·요청 지연·기능별 성공/실패를 보관하는 공통 테이블은 확인되지 않았다. 이미지 역할 시험과 SNS 플랫폼별 생성은 텍스트 라우터와 다른 직접 API 경로를 사용한다.
- 따라서 현재 화면은 공급자 사용량, 실제 비용 또는 기능별 품질을 입증하지 못한다.

## 제안 범위

1. `ai_usage_events` 테이블에 공급자 시도별 비식별 기술 메타데이터를 저장한다. 프롬프트, 생성 결과, 원본 공급자 오류 본문, API 키, 회원 ID는 절대 저장하지 않는다.
2. 서버 함수에서 텍스트 라우터, 이미지 생성·검수, 역할 시험 등 직접 호출을 같은 이벤트 형식으로 기록한다. 공급자가 토큰 사용량을 제공하지 않으면 `NULL`로 둔다.
3. 관리자 전용 요약 API와 AI 설정 아래의 “AI 사용량” 화면을 추가한다. 기간, 기능, 공급자, 모델별 호출 수, 성공률, p50/p95 응답시간, 입력·출력 토큰 합계, 추정 비용을 표시한다.
4. 각 비용은 사용량 데이터와 날짜가 붙은 가격표로 계산한 추정치로 표시한다. 가격 또는 토큰 수가 확인되지 않으면 금액을 임의 산정하지 않고 “산정 불가”로 표시한다. 계정별 무료 한도 잔량은 공급자 API에서 안전하게 제공하지 않으면 표시하지 않는다.
5. `integration_connections` 연결 시험 시각/모델과 실제 사용 상태를 화면에서 구분한다. 자동 생성 호출이 `last_tested_at`을 시험 시각처럼 바꾸는 현재 동작은 수정안에 포함한다.

## 이벤트 필드 초안

| 필드 | 목적 | 저장 규칙 |
|---|---|---|
| `id`, `created_at` | 이벤트 식별·집계 구간 | DB 생성값 |
| `provider`, `model` | 실제 호출 경로 | 허용 공급자, 150자 이내 모델 ID |
| `task` | 기능별 집계 | 서버 상수 allowlist만 기록 |
| `outcome`, `error_kind` | 성공/실패와 원인 분류 | 고정 enum만 허용, 원문 오류 미저장 |
| `latency_ms` | 응답시간 | 0 이상, timeout 포함 |
| `input_tokens`, `output_tokens` | 제공자가 반환한 사용량 | 정수 또는 NULL |
| `estimated_cost_usd` | 계산 가능한 경우 비용 추정 | numeric 또는 NULL, 계산 가격 버전 별도 기록 |
| `pricing_version` | 가격 산정 재현 | 적용한 날짜/표 버전 또는 NULL |
| `is_fallback` | 기본 경로 뒤 대체 호출 여부 | boolean |

요청 본문·응답 전문, URL query, 사용자의 IP·UA, 계정·회원 ID는 넣지 않는다. 요청별 correlation ID도 외부 공개 화면이나 회원 계정과 연결하지 않는다.

## 권한·보존 설계

- 테이블 RLS를 켠다. 브라우저는 `authenticated` 사용자 중 `is_siseon_admin()`만 읽을 수 있고, 쓰기는 Edge Function의 service role 경로에만 허용한다. `anon`은 접근할 수 없다.
- 관리자 요약은 서버에서 집계하고 raw 이벤트 전체를 브라우저에 내려주지 않는다. 화면은 최대 90일 범위로 조회한다.
- 원시 이벤트 보존기간은 사용자가 승인한 90일이다. migration은 매일 `cron` 정리 job을 등록해 90일이 지난 행을 삭제한다. job과 테이블은 운영 DB 적용 전 승인 및 검증을 기다린다.
- 정리 job은 `siseon-ai-usage-cleanup` 이름으로 기존 동일 이름 job을 교체 등록한다. 현재 다른 Supabase migrations도 `cron.schedule`을 사용하지만 실제 운영의 pg_cron 상태·권한은 확인하지 않았다.

## 단계와 승인 경계

1. 설계 승인 후 로컬 migration 초안, Edge Function 계측, 관리자 집계 API/UI, 회귀 테스트를 구현한다.
2. 로컬 검사와 모의 테스트를 수행하고 실제 외부 AI 호출 없이 확인한다.
3. Supabase 운영 migration 적용 전에 변경 SQL, 행·권한 영향, 데이터 보존/삭제, 롤백 절차를 설명하고 별도 승인을 받는다.
4. 운영 적용 승인 후 migration과 Edge Function을 배포하고, 관리자 화면은 실제 키·회원 데이터 없이 집계 endpoint 및 권한 거부를 검증한다.

## 운영 적용 영향·롤백 초안

- `202612110001_ai_usage_events.sql`은 RLS 테이블과 관리자 요약 RPC를 만들고, service role만 이벤트를 넣는다. 익명·인증 비관리자는 행을 읽거나 쓰지 못한다.
- 같은 migration은 `siseon-ai-usage-cleanup`이라는 이름으로 매일 `cron` 정리 job을 등록한다. 동일 job 이름이 이미 있으면 migration 안에서 교체한다. 90일 초과 metadata 행은 영구 삭제되므로 적용 전에 기존 테이블 여부와 삭제 대상 행 수를 확인한다.
- 권장 순서는 Supabase staging에서 migration/RLS/cron을 확인하고, 백업·기존 schema/job 상태를 점검한 뒤 운영 DB 승인, Edge Function 배포, 정적 웹 push, 실제 관리자 읽기 전용 확인이다. 현재 GitHub DNS와 Edge Function CLI/DB access가 해결되지 않아 수행하지 않았다.
- 문제가 생기면 우선 코드에서 사용량 패널/API를 비활성화하고 해당 named cron job을 중지한다. 이벤트 기록을 보존하기 위해 테이블 DROP은 기본 롤백으로 쓰지 않는다. 삭제된 90일 초과 행은 migration 전 backup/PITR 없이는 복구할 수 없다. 기존 schema/grants/policies와 cron job 상태를 먼저 보관해야 안전한 rollback을 만들 수 있다.
- 위 절차는 초안이다. Production DDL 및 retention job 실행 전에 별도 승인과 사전 읽기 점검이 필요하다.

## 로컬 구현 결과와 검증 한계 (2026-12-11)

- 현재 로컬 변경은 공통 텍스트 라우터, 콘텐츠 관리자 직접 공급자 경로(이미지 생성·검수, 역할 시험, 안건 재작성, 연결 테스트), 베타 봇에 메타데이터 이벤트를 기록한다. 프로덕션 텍스트 라우트와 역할 시험은 별도 task로 집계한다.
- 관리자 화면에는 7/30/90일 기간, 작업·공급자·모델별 시도 수·성공률·p50/p95·공급자 토큰·추정 비용을 준비했다. 인증은 기존 `requireAdmin()` 이후 요약 RPC를 호출한다. 연결 테스트 기록과 실제 사용 요약을 별도로 표시한다.
- 생성 이미지 요금은 요청별 크기·품질 가격표를 별도 반영하지 않았으므로 이미지 모델의 비용을 `NULL`/“산정 불가”로 둔다. 고정 날짜의 공개 텍스트 가격표가 있는 유료 모델은 제공된 토큰 수가 둘 다 있을 때만 계산한다. 고정 `:free` 모델은 현재 모델 ID의 공개 토큰 단가가 0인 경우에만 0으로 추정한다. 요금표/무료 상태가 바뀌면 코드 버전을 갱신해야 하며, 화면 수치는 실제 청구액이 아니다.
- 공급자 오류 응답 본문에 프롬프트/민감 문구가 섞일 수 있어 DB에는 고정 오류 범주만 저장한다. 함수 console 로그는 DB 저장 실패 시 공급자/task만 기록한다. `integration_connections` 기존 오류 저장 경로는 이 작업에서 전체 재설계하지 않았으므로 이미 존재하던 오류 기록 정책 점검은 별도 운영 검토에 남는다.
- 요약 API는 90일 조회를 제한하며 migration 초안은 매일 `pg_cron`으로 90일 초과 원시 이벤트를 삭제하도록 한다. 이 migration은 아직 적용되지 않았으므로 실제 운영 보존 동작은 검증되지 않았다.
- 적용 시 첫 정리 실행에서 90일을 넘긴 계측 행은 영구 삭제된다. 적용 전에는 기존에 같은 이름으로 등록된 cron job과 telemetry table이 있는지 확인하고, 예상 삭제 행 수를 읽기 전용 쿼리로 검토해야 한다.
- Node 회귀 테스트 및 JavaScript 구문 점검으로 코드 계약을 확인할 수 있지만 이 환경에 Deno/PostgreSQL 실행기가 없어 Edge Function 타입 검사와 SQL 컴파일·RLS 런타임 확인은 하지 않았다. 운영 migration은 미적용이고 Supabase 함수도 미배포 상태다.
- 실제 공급자 호출, API 키/회원 데이터를 이용한 테스트, 운영 DB 변경은 실행하지 않았다. GitHub 배포는 원격 DNS 확인 및 필요한 변경 배포 승인/절차 완료 전이다.

## 완료 조건

- 테스트/운영 호출이 서로 다른 `task` 값으로 집계된다.
- 모든 이벤트는 prompt/output/개인정보를 포함하지 않는다.
- 공급자가 제공하지 않는 토큰·비용은 NULL/산정 불가로 보인다.
- 비관리자·익명 호출은 요약 API에서 거부된다.
- 관리자 화면의 수치가 mock 이벤트 집계와 일치하고 90일 외 데이터는 기본 조회에 포함되지 않는다.

## 요금표 재확인 (2026-12-11)

- OpenAI GPT-6 Luna 표준 가격은 입력 `$0.10/M`, 출력 `$0.50/M`; GPT-6.2 Astra는 입력 `$8/M`, 출력 `$40/M`으로 확인해 계측표를 갱신했다. 일반 Chat Completions 표준 요금 기준이다. [GPT-6 Luna 모델 요금](https://developers.openai.com/api/docs/models/gpt-6-luna), [OpenAI 가격표](https://developers.openai.com/api/docs/pricing).
- 공식 Groq GPT-OSS 120B 페이지를 다시 확인해 가격을 입력 `$0.33/M`, 출력 `$0.71/M`로 갱신했다. 이에 따라 fixture 1,000 입력 + 500 출력 토큰 추정치는 `$0.000685`다. 브라우징으로 확인한 공식 페이지: [Groq GPT-OSS 120B](https://console.groq.com/docs/model/openai/gpt-oss-120b).
- Cloudflare Llama 3.3 70B는 입력 `$0.293/M`, 출력 `$2.253/M`이며, Gemini 3.5 Flash-Lite는 무료 tier가 제한적이고 유료 입력 `$0.30/M`, 출력 `$2.50/M`으로 안내된다. 무료 Gemini tier는 입력 콘텐츠를 제품 개선에 사용할 수 있다고 현재 가격 안내가 명시하므로 공개 전용/비식별 입력 외에는 사용하지 않는 편이 안전하다. [Cloudflare 가격·모델](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/), [Gemini 가격·데이터 조건](https://ai.google.dev/gemini-api/docs/pricing).
- OpenRouter `:free` 모델은 현재도 20 req/min, 기본 50 req/day이며 실패도 일일 한도에 포함된다. 계정에 $10 구매 이력이 있으면 1,000 req/day 제한으로 올라간다고 안내한다. 현재 Nemotron 3 Ultra 무료 endpoint는 개인정보·기밀정보를 보내지 말라는 데이터 처리 고지도 표시한다. 따라서 공개 기사·비식별 자료로만 제한해야 한다. [OpenRouter 무료 모델과 한도](https://openrouter.ai/collections/free-models/), [Nemotron 3 Ultra 무료 endpoint](https://openrouter.ai/nvidia/nemotron-3-ultra-550b-a55b:free).
- 공개 가격과 무료 제공 여부는 변동할 수 있다. 계측 비용은 이 날짜 버전의 추정치일 뿐 청구 금액이 아니며 실제 billing export 대조가 아직 없다.
