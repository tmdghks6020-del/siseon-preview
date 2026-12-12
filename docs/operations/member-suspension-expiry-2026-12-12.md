# 회원 7일 정지 만료 처리

상태: migrations 004/005는 별도 승인 후 production 적용 완료. catalog와 cron 등록을 확인했고 관리자 웹 코드도 Pages에 배포됐다. 실제 회원 조치는 실행하지 않았다.

## 발견한 문제와 현재 준비 내용

- 회원 관리 화면에서 `7일 정지`를 선택해도 DB에는 `status='suspended'`만 저장되어 만료되지 않았다.
- 회원 조치는 `admin_moderate_member` RPC로 서버에서 처리하며, 경고·정지·해제·신뢰 등급 변경과 감사 로그가 한 트랜잭션으로 저장된다. 7일 종료 시각은 DB가 정하고 관리자 화면은 만료 예정·만료·기한 미설정 상태를 구분한다.
- 경고 전환은 제재 상태를 해제하며, 정지 해제는 종료 시각을 지운다. 운영 DB에 컬럼이 없으면 회원 목록은 이전 schema로 읽고 새 정지 동작은 막는다.
- migration `20261212020625_member_suspension_expiry.sql`은 새 정지 종료 시각, self-write 보호, 투표·제안 반응·제안 자격의 만료 기준 통일, 15분 자동 해제 작업과 감사 기록을 production에 적용했다.
- 같은 migration은 별도 `set_post_reaction` RPC 경로도 보강해 정지 중 토론 반응 추가·삭제를 막고, 만료된 정지는 다른 참여 권한과 같은 기준으로 처리한다.
- migration `20261212020637_admin_moderate_member.sql`은 회원 조치와 사유 기록의 원자 RPC를 production에 적용했다. 004의 `suspended_until` 컬럼을 사용한다.
- 기존 정지 행은 시작 시각을 알 수 없으므로 종료 시각을 추정하지 않는다. 신규 컬럼이 NULL인 과거 정지는 계속 수동 검토가 필요하다.

## 적용 결과와 다음 배포 단계

1. 읽기 전용 preflight에서 필수 테이블과 관리자 RLS를 확인했다. 실제 회원 2명은 모두 active, 정지 0명이며 신고 데이터는 `issue_post` 1건이 dismissed 상태였다. 게시물·회원 개인정보와 신고 사유는 조회하지 않았다.
2. Supabase migration history에 `20261212020102`, `20261212020625`, `20261212020637`가 각각 기록됐다. API 도구가 할당한 버전에 맞춰 로컬 migration 파일명을 정리했다.
3. `suspended_until timestamptz` 컬럼과 활성 `siseon-expire-member-suspensions` (`*/15 * * * *`, 실행자 `postgres`)을 확인했다. 첫 cron 실행(12/12 02:15 UTC)은 `succeeded`; 실행 메시지는 열지 않았다. 해당 시점 정지 회원 집계가 0명이었다. AI telemetry 90일 정리 job은 그대로 active였고 현재 보이는 run history에서 성공 1회를 확인했다.
4. `admin_moderate_post`와 `admin_moderate_member`는 `SECURITY INVOKER`, 빈 `search_path`, authenticated 실행 허용 및 anon/service_role 실행 거부로 확인했다. `private.expire_member_suspensions`는 postgres 소유이며 postgres만 실행할 수 있다.
5. 로컬 `app.js` 변경을 포함한 Pages 배포는 완료됐다. 실제 회원 조치·신고 처리는 실행하지 않고 로그인 상태의 읽기 전용 화면 및 권한 확인을 이어간다.

## 현재 검증 증거와 제한

- 당시 migration 경로 변경 직후 테스트는 60/60 통과했다. 최신 전체 회귀 테스트는 65/65 통과했다.
- `node --check app.js`, `node --check admin-operations.js`, `node --check content-automation.js`, `git diff --check`: 통과.
- `node --check app.js`, `node --check admin-operations.js`, `node --check content-automation.js`, `git diff --check`: 통과.
- migration과 catalog/cron 설정은 production에서 확인했다. 함수의 실제 정상/거부 경로는 운영 회원이나 게시글 대상으로 호출하지 않았고 별도 fixture 검증도 아직 없다.

## Pages 배포 상태 — 2026-12-12

- 관리자 UI 포함 commit `dfb75cca2e75f585885f16d2e94fa7ef01ee3403`이 GitHub Pages Actions run `48927927068`에서 성공 배포됐다. 공개 홈페이지 두 주소는 HTTPS 200이고 주요 asset이 commit과 일치한다.
- 실제 회원 제재를 실행하지 않았으며 관리자 CRUD/RLS 브라우저 동작과 비운영 fixture 테스트는 미완료다.
- 로컬 `main`은 GitHub `origin/main`보다 4개 커밋 앞서 있다. GitHub Primary connector의 granted scopes는 비어 있고 `git ls-remote`는 현재 DNS 오류로 실패해 push/Actions 접근이 막혀 있다.
- Supabase CLI, `psql`, Deno, GitHub CLI는 현재 실행 환경에서 발견되지 않았다. GitHub 읽기 전용 `git ls-remote`는 별도 허용 요청 후 성공해 remote `main=0852700`임을 확인했다. push는 실행하지 않았다.

## 아직 필요한 운영 검증

- 비운영 fixture에서 권한 거부, 정상 admin 조치, 만료 전/후 상태, 자동 해제 감사 원자성을 검증한다.
- 실제 정지 만료 대상이 생긴 경우 자동 해제/감사 결과를 개인정보 없는 집계로 다시 확인한다.
- 관리자 브라우저의 읽기 전용 메뉴 점검. Pages 배포와 GitHub Actions 결과는 위 배포 상태 절에 기록했다.

비운영 fixture 검증을 위해 별도 Supabase test project를 연결하거나 생성해야 하면, 데이터 복제 및 추가 비용 여부를 확인한 뒤 별도 진행 승인을 받는다. GitHub connector scope는 비어 있지만 이 Pages 배포는 로컬 Git 인증 경로로 완료됐다.
