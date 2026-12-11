# `content_audit` migration review

작성일: 2026-12-11
상태: 로컬 초안 · 운영 적용 승인 대기

## 저장소에서 확인된 점

- `content_audit`의 테이블 생성 migration은 현재 checkout에서 찾지 못했다. 기존 migration과 Edge Function들은 `action`, `content_id`, `actor`, `details`, `created_at` 열을 사용해 기록을 남긴다.
- 관리자 운영 기록 화면에서 이 테이블을 읽는 새 코드가 추가됐다. 저장소 migration이 없어 신규 환경에서는 테이블·권한·RLS가 보장되지 않는다. 운영 프로젝트에 테이블이 이미 수동/외부 경로로 존재하는지는 이 환경에서 확인할 수 없다.
- 초안은 `supabase/migrations/202612110002_content_audit.sql`이다. 적용하지 않았다.

## 초안이 바꾸는 것

- 테이블이 없으면 범용 감사 metadata 테이블을 생성한다. 참조 대상이 여러 테이블이므로 `content_id`에는 외래 키를 두지 않는다. `details`는 JSON object metadata, `actor`는 선택적 UUID이며 DB가 `created_at`을 기록한다.
- 생성 시각과 content ID에 인덱스를 더한다. 기존 데이터 행을 갱신·삭제하거나 보존기간을 변경하지 않는다.
- 익명/일반 인증 사용자의 테이블 권한을 거두고 인증 사용자는 읽기만 받는다. 읽기는 `is_siseon_admin()` 정책 gate를 거친다. service role에는 삽입·읽기 권한을 준다.
- 추가 restrictive RLS 정책은 기존의 넓은 permissive select 정책이 있어도 비관리자 읽기를 차단한다. 사용자 정의 기존 정책은 삭제하지 않는다. 명명된 초안 정책 두 개만 재적용을 위해 교체한다.
- 새 테이블이 생길 때만 identity ID, 열 제약, 인덱스 정의가 적용된다. 이미 존재하는 운영 테이블에는 `CREATE TABLE IF NOT EXISTS`가 열 타입/제약을 맞추지 않으므로, 적용 전 catalog로 실제 schema, identity, grants와 policy를 반드시 대조해야 한다.

## 운영 적용 전 확인 항목

1. 운영 DB에서 `information_schema.columns`, `pg_policies`, table grants, identity sequence를 읽어 현재 구조를 확인하고 기존 감사 데이터가 있는지와 열 형식이 맞는지 검토한다.
2. 대상 프로젝트/브랜치가 production인지 확인하고 백업/PITR 가능성을 확인한다.
3. `is_siseon_admin()`이 `authenticated` 관리자만 식별하는지 함수 정의와 역할 테이블/RLS를 대조한다.
4. Supabase migration dry run 또는 staging에서 적용해 PostgreSQL 구문, RLS, service-role 삽입, 관리자 읽기, 일반 회원·anon 거부를 검증한다.
5. 기능 함수를 배포하기 전후에 운영 감사 로그의 삽입 실패가 업무 처리에 미치는 영향을 확인한다. 기존 코드 일부는 audit insert 오류 시 이미 쓴 작업 뒤 오류를 반환할 수 있다.

## 롤백

- 적용 즉시 데이터가 지워지거나 보존기간이 바뀌지 않는다. 이상이 있으면 우선 새 관리자 UI의 `content_audit` 조회만 되돌리고, 기록 생성 경로의 기존 기능 의존성을 확인한다.
- 수집된 감사 행을 잃지 않도록 테이블 DROP을 자동 롤백으로 사용하지 않는다. 접근정책 변경을 되돌려야 할 때는 기존 ACL/policy snapshot을 근거로 별도 승인된 SQL을 준비한다. 현재 운영 policy/ACL을 알지 못하므로 이 문서는 이전 권한을 복원하는 임의 SQL을 제시하지 않는다.

## 검증 경계

- Node 정적 회귀 테스트는 초안의 열, 인덱스/RLS grant 및 관리 전용 restrictive gate를 검사한다.
- 이 환경에서는 PostgreSQL/Supabase CLI 연결이나 운영 DB 읽기가 되지 않아 SQL parser, migration history, 기존 table/policy, 실제 anon/member/admin 권한을 검증하지 않았다.
- 운영 migration 적용은 별도 승인 필요. `ai_usage_events` telemetry migration과 Edge Function 배포도 승인 없이 적용하지 않는다.
- `ai_usage_events` migration은 사용자가 승인한 90일 원시 이벤트 보존을 위해 매일 실행되는 `siseon-ai-usage-cleanup` cron job을 포함한다. 적용 전 `cron.job`에 동일 이름 job이 있는지, 첫 정리에서 삭제될 오래된 telemetry 행 수와 pg_cron 권한을 읽기 전용으로 확인한다. 90일 초과 telemetry 행은 삭제 후 복구되지 않는다.
- Dashboard SQL Editor용 읽기 전용 점검 쿼리는 [`supabase-readonly-preflight-2026-12-11.sql`](supabase-readonly-preflight-2026-12-11.sql)에 준비했다. 쿼리는 table metadata, grants/policies, migration tracking identifiers, cron job metadata와 90일 초과 telemetry 건수만 조회하며 적용 DML은 포함하지 않는다. 실제 운영 실행은 Supabase 로그인 세션이 확인된 뒤 수행한다.

## 운영 DB 읽기 전용 점검 결과 (2026-12-11)

- Supabase `siseon` / `main PRODUCTION`에 로그인한 대시보드에서 프로젝트 상태는 healthy, GitHub repository integration은 미연결로 확인했다.
- `public.content_audit`는 이미 존재한다. production 열과 identity/default, action 제약은 초안과 일치한다. RLS는 켜져 있고 policy는 없다. anon/authenticated ACL은 없으며 service_role에는 SELECT 외에 INSERT, UPDATE, DELETE, TRUNCATE 등 넓은 기존 권한이 있다.
- migration은 service_role의 기존 table ACL을 먼저 모두 회수하고 INSERT와 SELECT만 복원하도록 보강했다. 실제 적용 시 sequence 및 column ACL도 점검해야 한다.
- `public.ai_usage_events`는 없고 두 초안 version `202612110001`, `202612110002`와 content_audit 이름 migration 기록도 없다. 따라서 기존 telemetry 90일 초과 삭제 대상은 0행이다.
- pg_cron은 설치되어 있다. 기존 예약 작업 8개가 모두 활성화되어 있고, topic lifecycle, scheduled content, member suggestions 및 beta bot 작업이 포함된다. `siseon-ai-usage-cleanup`은 아직 없다. job command 내용은 조회하지 않았다.
- 대시보드에는 예약 백업이 설정되지 않은 것으로 표시됐다. DB 변경 전 복구 가능성 확인이 필요하다.
- 본 점검은 metadata만 조회했다. 감사 로그 내용은 읽지 않았고 데이터 변경은 하지 않았다.

## 운영 점검 후 남은 검증

- 완료: production 대상, schema, RLS, ACL, migration 이력, cron job 메타데이터를 읽기 전용 확인했다.
- 함수 정의와 `is_siseon_admin()` 실제 관리자/일반회원/비로그인 접근 시험, migration SQL parser/dry run은 아직 하지 않았다.
- 실제 DB migration 적용과 Edge Function 배포는 별도 승인 대기다. 이 프로젝트는 Supabase GitHub 연동도 되지 않아 Pages 자동 배포와 함수 배포는 별도 경로다.
