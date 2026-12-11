# 운영 AI 계측·감사 migration 적용 준비

점검일: 2026-12-11  
대상: Supabase production project `wzcjftejiqtmennivtkn` (`siseon`)  
상태: 초안 검토 및 적용 절차 준비 완료. 운영 DB migration과 migration history 변경은 미실행.

## 확인된 현재 상태

| 항목 | production read-only 결과 | 준비된 migration |
|---|---|---|
| `public.ai_usage_events` | 테이블 없음 | `202612110001_ai_usage_events.sql`이 테이블, 두 인덱스, RLS, 관리자 전용 조회 policy, 집계 RPC, 90일 정리 cron을 생성 |
| `public.content_audit` | 기존 테이블 있음, RLS enabled, policy 0개 | `202612110002_content_audit.sql`이 관리자 전용 읽기 policy를 구성하고 기존 service_role 권한을 insert/select로 축소 |
| `content_audit.id` | `bigint`, identity ALWAYS, primary key | 기존 key 생성 형식 확인. migration의 `CREATE TABLE IF NOT EXISTS`가 기존 identity 설정을 바꾸지 않음 |
| `content_audit` service_role grants | DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE | migration은 이 권한을 회수하고 INSERT/SELECT만 다시 부여 |
| cron | 현재 8개가 모두 active이며 telemetry cleanup job은 없음 | migration의 `27 4 * * *` job이 `created_at < now() - interval '90 days'` event만 매일 정리하도록 예약 |

저장소 지침이 가리키는 `docs/시선 운영 기본원칙.md` 파일은 이 체크아웃에서 찾지 못했다. 대신 추적 중인 `supabase/migrations/202611280001_siseon_operating_principles.sql`의 투표·토론 기간, 안건 검토, 이용자 제안 원칙을 확인했다.

AI 사용량 UI는 최신 `content-admin` 배포 뒤 다시 확인했다. 요청 action은 인식되며, RPC가 없는 상태를 안내하는 HTTP 500을 반환한다. 두 migration을 적용하면 이 화면과 운영 기록의 새 `content_audit` source를 검증할 수 있다.

## migration history 차단 사항

`supabase migration list --linked`에서 production과 로컬 간 불일치가 확인됐다. 원격에는 로컬 파일이 없는 migration version 14개가 있고, 일부 로컬 migration은 원격 이력이 없다. `supabase db push --remote --dry-run`도 원격 버전 소스가 로컬에 없다는 `DbPushMissingLocalError`로 멈췄다.

그래서 `supabase db push`, `--include-all`, 또는 CLI가 출력한 과거 migration을 `reverted`로 바꾸는 repair 명령을 실행하지 않는다. 이 작업은 이번 두 migration 외 다른 schema 변경을 재실행하거나 migration 기록을 실제 schema와 어긋나게 만들 수 있다.

## 권장 적용 순서 — 별도 승인 후

1. 배포 동결 상태에서 두 SQL 파일만 따로 검토하고, Supabase SQL Editor에서 `202612110001_ai_usage_events.sql` 전체 트랜잭션을 한 번 적용한다.
2. 성공 응답과 transaction 완료를 확인한 다음 `202612110002_content_audit.sql`만 별도 실행한다. 이 SQL은 기존 `content_audit` 데이터를 UPDATE/DELETE하지 않는다.
3. 두 SQL이 모두 성공한 뒤에만 `supabase migration repair --status applied 202612110001 202612110002 --remote`로 이 두 버전의 history 행을 맞춘다. 이는 schema를 적용하는 명령이 아니라 migration history를 수정하는 작업이므로 SQL 성공 전에는 실행하지 않는다.
4. `supabase migration list --linked`에서 두 버전이 applied로 보이는지 확인한다. 과거 불일치 버전은 그대로 두고 별도 조사한다.
5. catalog query로 telemetry table/RLS/policy/RPC/cron과 audit grants를 다시 확인한다. 라이브 관리자에서 AI 사용량은 빈 결과 상태를 정상 표시하고, 운영 기록은 새 source를 읽는지 확인한다. 관리자 계정의 기존 읽기 권한을 사용하며 실제 AI 호출이나 콘텐츠 변경은 하지 않는다.

## 영향 및 복구 경계

- 외부 AI 공급자 요청, 결제, 회원/게시물/투표/신고 변경은 발생하지 않는다.
- `ai_usage_events`에는 실제 호출 시점부터 provider/model/task/outcome/latency/token count/estimated cost만 저장된다. prompt와 생성 본문은 저장하지 않는다. 사용량 표시는 공급자 실제 invoice가 아니라 코드상의 공개 단가를 적용한 추정값이다.
- telemetry 행은 90일 보존 정책에 따라 매일 삭제된다. 이 기간과 정책은 기존 사용자 승인을 받은 설계다.
- `content_audit`은 운영 이벤트 기록을 유지한다. migration은 기존 기록을 삭제하지 않으며, service_role의 수정·삭제 권한을 없앤다. 권한 회수는 보안을 강화하지만, 운영에 예외적으로 UPDATE/DELETE를 기대하는 비발견 호출이 있으면 해당 호출은 실패할 수 있다. 현재 저장소에서는 insert/select 경로만 확인했다.
- 적용 직후 오류가 생기면 삭제/초기화로 되돌리지 않는다. telemetry 작성/표시 문제는 function/UI를 먼저 보정하고, audit 접근·쓰기 오류는 RLS/grant를 조사해 새 forward migration으로 복구한다. 기존 행을 없애는 rollback은 하지 않는다.
- Supabase 대시보드에서 자동 백업 구성이 보이지 않았고 project는 Free로 표시됐다. 두 migration은 기존 커뮤니티 데이터를 삭제하지 않지만, 적용 전 운영 담당자는 현재 사용 가능한 백업/export와 복구 가능성을 확인해야 한다.

## 남은 별도 의사결정

DB history 불일치 때문에 제안한 SQL Editor 적용 + migration repair 절차를 실행하기 전에 별도 승인이 필요하다. 승인 시점에는 실제 실행할 migration version, SQL Editor의 두 쿼리 실행, migration history의 두 행 추가, 사후 확인만 대상으로 한다. 다른 pending migrations, secrets, cron 변경, 사용자 데이터는 포함하지 않는다.
