# 운영 AI 계측·감사 migration 적용 및 검증

점검일: 2026-12-11
대상: Supabase production project `wzcjftejiqtmennivtkn` (`siseon`)
상태: 승인된 두 migration을 production에 적용하고 migration history 기록 및 사후 검증 완료 (2026-12-11).

## 확인된 현재 상태

| 항목 | production 사후 확인 결과 | 적용 migration |
|---|---|---|
| `public.ai_usage_events` | 적용 후 존재, RLS enabled, 관리자 전용 조회 policy 확인 | `202612110001_ai_usage_events.sql` 적용 완료: 테이블, 인덱스, RLS, 집계 RPC, 90일 정리 cron |
| `public.content_audit` | 적용 후 존재, RLS enabled, permissive SELECT와 restrictive 관리자 읽기 gate 확인 | `202612110002_content_audit.sql` 적용 완료: 관리자 전용 읽기 정책과 service_role INSERT/SELECT 권한 |
| `content_audit.id` | `bigint`, identity ALWAYS, primary key | 기존 key 생성 형식 확인. migration의 `CREATE TABLE IF NOT EXISTS`가 기존 identity 설정을 바꾸지 않음 |
| `content_audit` service_role grants | 적용 후 INSERT, SELECT만 확인 | DELETE/UPDATE 및 기타 광범위 권한 회수 완료 |
| cron | `siseon-ai-usage-cleanup`, `27 4 * * *`, active 확인 | `created_at < now() - interval '90 days'` 행을 매일 정리 |

저장소 지침이 가리키는 `docs/시선 운영 기본원칙.md` 파일은 이 체크아웃에서 찾지 못했다. 대신 추적 중인 `supabase/migrations/202611280001_siseon_operating_principles.sql`의 투표·토론 기간, 안건 검토, 이용자 제안 원칙을 확인했다.

AI 사용량 UI는 적용 후 다시 열어 확인했다. 기간 선택기와 집계 표가 정상 렌더링되고 아직 계측 행이 없는 상태를 안내한다. 운영 기록은 두 source를 병합해 표시하고 내려받기 버튼이 활성화됐다. 관리자 세션을 새로 진입해 실제 운영 기록 행이 표시되는 것도 읽기 전용 확인했다.

## migration history 범위와 결과

`supabase migration list --linked`에서 production과 로컬 간 불일치가 확인됐다. 원격에는 로컬 파일이 없는 migration version 14개가 있고, 일부 로컬 migration은 원격 이력이 없다. `supabase db push --remote --dry-run`도 원격 버전 소스가 로컬에 없다는 `DbPushMissingLocalError`로 멈췄다.

그래서 전체 `supabase db push` 대신 승인된 두 SQL을 각각 적용한 뒤 아래의 두 version만 `applied`로 기록했다. CLI 목록에서 과거 migration 불일치는 그대로 두었다.

## 실행 및 사후 확인 기록

- SQL Editor에서 `202612110001_ai_usage_events.sql`, 이어서 `202612110002_content_audit.sql`을 각각 실행했고 성공 응답을 확인했다.
- `supabase migration repair --status applied 202612110001 202612110002 --remote=wzcjftejiqtmennivtkn --yes`를 실행했다. `supabase migration list --remote`에서 이 두 버전만 local/remote 모두 적용으로 표시되는 것을 확인했다.
- 전체 `db push`는 실행하지 않았다. 역사적으로 원격에만 있는 14개 migration source가 로컬에 없어 dry-run이 `DbPushMissingLocalError`로 끝났기 때문이다. 이 기존 불일치는 별도 검토 대상이다.
- catalog/RLS/grant/cron을 읽기 전용 재확인했다. 관리자 역할 모의 세션으로 `content_audit` 읽기 접근과 `is_siseon_admin()`을 검증하고 트랜잭션은 ROLLBACK했다.
- 라이브 관리자에서 AI 사용 현황의 정상 빈 상태, 운영 기록 표시와 다운로드 활성화를 확인했다. 일부 목록 상한 안내는 표시되며, 읽기 오류는 재현되지 않았다. 실제 AI 공급자 호출 및 운영 콘텐츠 조치는 하지 않았다.

## 영향 및 복구 경계

- 외부 AI 공급자 요청, 결제, 회원/게시물/투표/신고 변경은 발생하지 않는다.
- `ai_usage_events`에는 실제 호출 시점부터 provider/model/task/outcome/latency/token count/estimated cost만 저장된다. prompt와 생성 본문은 저장하지 않는다. 사용량 표시는 공급자 실제 invoice가 아니라 코드상의 공개 단가를 적용한 추정값이다.
- telemetry 행은 90일 보존 정책에 따라 매일 삭제된다. 이 기간과 정책은 기존 사용자 승인을 받은 설계다.
- `content_audit`은 운영 이벤트 기록을 유지한다. migration은 기존 기록을 삭제하지 않으며, service_role의 수정·삭제 권한을 없앤다. 권한 회수는 보안을 강화하지만, 운영에 예외적으로 UPDATE/DELETE를 기대하는 비발견 호출이 있으면 해당 호출은 실패할 수 있다. 현재 저장소에서는 insert/select 경로만 확인했다.
- 적용 직후 오류가 생기면 삭제/초기화로 되돌리지 않는다. telemetry 작성/표시 문제는 function/UI를 먼저 보정하고, audit 접근·쓰기 오류는 RLS/grant를 조사해 새 forward migration으로 복구한다. 기존 행을 없애는 rollback은 하지 않는다.
- Supabase 대시보드에서 자동 백업 구성이 보이지 않았고 project는 Free로 표시됐다. 두 migration은 기존 커뮤니티 데이터를 삭제하지 않았다. 백업/export 가능 여부는 별도 운영 확인 대상으로 남는다.

## 남은 별도 의사결정

남은 작업은 과거 migration history 불일치의 별도 조사다. 이를 정리하려면 각 버전의 실제 schema 영향과 이력을 대조해야 하므로 전체 `db push`나 일괄 repair를 실행하지 않았다. 두 migration 적용은 완료됐으며 다른 pending migration, secret, 사용자 콘텐츠는 변경하지 않았다.

## 추가 사후 검증 — 2026-12-11

마이그레이션 이후 승인된 합성 모델 비교를 한 차례 실행해 `ai_usage_events`에 provider별 5행이 생성되는 것을 확인했다. AI 사용량 관리 화면의 집계 호출·행 표시가 연결되고, SQL 집계와 provider/outcome/latency/tokens/cost 값이 일치했다. 다섯 행 모두 prompt/response body 없이 메타데이터만 저장됐다. 비용 추정 성공 합계는 $0.00163659로 사전 승인 상한 내였으며 공급자 invoice는 확인하지 않았다. benchmark 결과·품질 한계는 [admin-ai-audit-2026-12-10.md](admin-ai-audit-2026-12-10.md)의 추가 요약을 참조한다.

권한을 낮춘 SQL 모의 세션(`authenticated`, `is_siseon_admin() = false`)에서는 신고, 문의, 제휴 문의, `admin_audit_log`, `content_audit`, `ai_usage_events`의 읽기가 모두 0행으로 제한됐다. 트랜잭션은 ROLLBACK했다. 실제 비관리자 계정 로그인 검증은 아니다.

관리자 쓰기 및 실제 감사 insert는 실행하지 않았다. UI의 일부 변경 경로는 변경과 감사 로그 insert를 별도 요청으로 수행하며 로그 insert 실패를 기다리지 않고 console warning으로만 기록한다. 이 원자성/실패 표시 방향은 별도 선택 대기 중이다.
