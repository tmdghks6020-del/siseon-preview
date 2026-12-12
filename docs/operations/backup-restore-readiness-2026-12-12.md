# 시선 Supabase 백업·복구 준비도 — 2026-12-12

## 확인된 상태

- Supabase organization `tmdghks6020-del's Org`는 현재 `Free` 플랜이고 프로젝트 `siseon`은 `ACTIVE_HEALTHY`, PostgreSQL 17이다. 이번 점검에서는 계정 비밀번호·연결 문자열·키를 열거나 출력하지 않았다.
- Supabase 공식 문서 기준 Free 플랜에는 자동 일일 백업과 PITR이 없다. Supabase는 Free 프로젝트에 CLI export와 off-site backup을 권한다. [Database Backups](https://supabase.com/docs/guides/platform/backups), [Free plan backups FAQ](https://supabase.com/kb/faqs/platform/free-plan-backups)
- CLI의 기본 `supabase db dump`는 스키마만 내보내며 데이터와 custom roles는 포함하지 않는다. `--data-only`, `--role-only`는 각각 별도 실행해야 한다. managed `auth`/`storage` 및 extension schemas는 기본 dump에서 제외된다. Storage 파일 본문은 DB 백업에 없고, Storage API 또는 S3-compatible 경로로 별도 복사해야 한다. [CLI db dump](https://supabase.com/docs/reference/cli/supabase-db-dump), [Storage download](https://supabase.com/docs/guides/storage/management/download-objects)
- production migration history에는 현재 checkout에서 찾지 못하는 오래된 버전이 존재한다. 따라서 migration을 새 프로젝트에 순서대로 적용하는 것만으로 production 전체 스키마를 복원한다고 가정하면 안 된다. Auth/Storage schema customization, database configuration, Edge Function secrets, OAuth/Meta 설정, Vault secrets와 Storage objects도 별도 inventory/복구 대상이다. [Backup and Restore using the CLI](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)
- Storage metadata의 aggregate만 조회한 결과 현재 bucket 1개, object 138개, 파일 크기 합계 26,301,158 bytes(약 25.1 MiB)다. bucket 이름, 경로, 파일 내용은 읽지 않았다. Storage object backup은 실제로 필요한 데이터다.
- 이번 턴에는 운영 dump, Storage 다운로드, 새 project 생성, restore, PITR/plan 변경을 실행하지 않았다. 백업 목적지와 암호화·보존 선택이 정해지지 않았고, dump에는 회원·운영 데이터가 들어갈 수 있다.

## 선택지와 권장안

| 선택 | 보호 범위 | 운영 부담·비용 | 판단 |
|---|---|---|---|
| A. 현재 Free 유지 + 수동 logical export | DB의 선택한 schema/data/roles를 파일로 보관. Auth managed schema와 Storage 파일은 별도 절차가 필요 | 실행·암호화·오프사이트 복사·복구시험을 직접 관리. RPO는 실행 주기만큼 길 수 있음 | 추가 구독료 없이 시작 가능하나, 단독으로 완전 백업이 되지 않음 |
| B. Pro 자동 일일 DB 백업 + Storage 별도 복사 | DB는 매일 백업, 현재 Pro 문서 기준 7일 보존. Storage object 파일은 별도 복사 | Pro 구독료 및 Storage 백업 목적지 비용. 매일 백업이어도 최근 24시간 변경은 잃을 수 있음 | **운영 중 커뮤니티에 권장하는 최소안** |
| C. Pro + PITR 추가 | 초 단위 복구 시점을 제공할 수 있고 선택한 retention에 따른 추가 요금 | 현재 가격 문서의 7일 PITR은 약 US$100/월이며 Pro 기본 구독료와 별도 | 빠른 복구 요구가 확인될 때만 검토. 지금 활성화하지 않음 |

가격·기능은 2026-12-12에 확인한 Supabase 공식 문서 기준이다. [Pricing](https://supabase.com/pricing), [PITR pricing](https://supabase.com/docs/guides/platform/manage-your-usage/point-in-time-recovery)

### 사용자 선택

2026-12-12 사용자는 **A · Free 유지, 수동 백업 절차 준비**를 선택했다. Pro/PITR 업그레이드는 진행하지 않는다. 실제 DB dump와 Storage 파일 복사에는 개인정보·운영 데이터가 포함될 수 있으므로, 사용자가 암호화된 보관 위치·접근 담당자·보존 기간을 정하고 실행을 별도로 승인하기 전에는 생성하지 않는다.

## Free 플랜을 유지할 때의 수동 DB export 예시

명령은 사용자가 Supabase CLI와 Docker를 설치하고, 본인 컴퓨터에서 인증한 뒤 직접 실행한다. 데이터 dump 파일은 production 데이터가 포함될 수 있으므로 저장소에 추가하거나 일반 GitHub artifact에 올리지 않는다. 암호화된 외부 목적지와 접근 권한·보존 기간을 먼저 정한다.

```powershell
supabase login
supabase db dump --remote=wzcjftejiqtmennivtkn -f roles.sql --role-only
supabase db dump --remote=wzcjftejiqtmennivtkn -f schema.sql
supabase db dump --remote=wzcjftejiqtmennivtkn -f data.sql --use-copy --data-only -x "storage.buckets_vectors" -x "storage.vector_indexes"
```

위 세 파일도 Auth managed schema, Storage object bytes, extension schema 데이터와 Edge Function secrets를 완전 복구하지 않는다. CLI의 대화형 인증/DB password 요구사항은 사용자 로컬에서만 처리하고, 비밀번호를 명령줄 인자·채팅·저장소에 넣지 않는다. Supabase CLI가 이 실행 환경에 설치되지 않아 명령을 실행하지 않았다. 실제 사용 전 설치된 버전에서 `supabase db dump --help`의 `--remote`와 password 요구사항, 선택된 project ref를 확인해야 한다.

## 복구 리허설 기준

1. production이 아닌 별도 project/격리 환경에 복원한다. 복구 대상 생성은 요금이나 project quota를 사용할 수 있으므로 별도 확인한다.
2. DB schema/data/roles 외에 Auth 설정, 필요한 auth/storage RLS와 trigger, Storage bucket/object, Edge Function 코드·secrets 참조명, Vault 값의 재설정 절차, cron jobs, Realtime publications와 외부 연동을 체크한다. 비밀값 자체는 dump·GitHub·보고서에 저장하지 않는다.
3. 현재 production/local migration drift를 비교하고, 새 환경의 default grants가 기존 anon/authenticated 권한을 넓히지 않는지 확인한다. 복구용 migration을 production에 직접 실행하지 않는다.
4. 로그인 흐름, 주요 읽기, 관리자 접근 차단, 투표/게시 저장은 비운영 fixture에서 검증하고, Storage object 참조가 실제 파일을 가리키는지 확인한다.
5. RPO/RTO, 복구 담당자, 암호화 키 접근/회전과 실제 restore 시간·누락 항목을 기록한 뒤 주기적으로 다시 연습한다.

## 운영 적용 전에 결정할 항목

- 백업 파일을 보관할 암호화된 외부 위치와 접근 책임자
- A를 택할 경우 export 주기·보존 기간·자동화 담당자
- B/C로 바꾸기 위한 Supabase 구독 및 PITR 추가 비용 승인
- 목표 RPO/RTO와 복구 리허설 주기
- Auth 계정·Storage 객체·외부 API 설정을 포함한 전체 재해복구 범위

현재 상태는 `준비도 미완료`다. 이 문서는 절차 초안이며 운영 백업이 만들어졌거나 복구시험이 성공했다는 뜻이 아니다.
