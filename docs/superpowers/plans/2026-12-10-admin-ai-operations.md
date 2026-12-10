# 시선 관리자·AI 운영 개선 실행 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 관리자 저장 동작과 AI 설정의 표시를 실제 운영 코드와 일치시키고, 코드 근거가 있는 AI·관리자 전수 점검을 완료한다.

**Architecture:** 기존 GitHub Pages 앱과 Supabase Edge Function을 유지한다. 테스트 가능한 저장 성공/실패 경계를 작은 순수 헬퍼로 분리하고, 안전한 클라이언트 수정만 배포한다. DB 원자성·실제 API·운영 데이터 쓰기는 별도 승인 전까지 보류한다.

**Tech Stack:** Browser JavaScript, Supabase JS client, Deno TypeScript Edge Functions, Node.js built-in test runner.

**Spec:** `docs/superpowers/specs/2026-12-10-admin-ai-operations-design.md`

## Global Constraints

- API 키, 비밀값, 회원 개인정보와 운영 데이터를 로그·문서·화면에 노출하지 않는다.
- 실제 회원 데이터 변경, 투표 제출, 게시물 게시·삭제, 신고 처리, 이메일 발송, 유료 API 호출은 사전 승인 없이 실행하지 않는다.
- 공개 문서 조사, 코드 검토, 모의 테스트, 비용이 발생하지 않는 검증은 진행한다.
- 권한·인증·RLS 및 기존 데이터 보존 규칙을 약화하지 않는다.
- DB 변경, 모델 교체, 자동 게시 변경에는 별도 승인을 받는다.

## Review Focus

- 저장 요청이 실패하거나 RLS가 거부할 때 화면과 운영 로그가 성공처럼 바뀌지 않는지 — 실패 주입 테스트.
- 같은 버튼을 연속 클릭하거나 지연 응답이 도착할 때 중복·역전 업데이트가 발생하지 않는지 — pending 상태/순서 테스트와 UI 코드 검토.
- 잘못된 관리자 세션이나 권한 오류 때 운영 데이터가 표시되지 않는지 — auth/RLS 코드 및 읽기 전용 경로 검토.
- API 연결 시험 화면이 실제 요청·비용을 유발하는지 — 요청 payload/엔드포인트 정적 검증, 외부 호출 없이 검사.
- 저장소 설명이 오래되었거나 상한 제한에 잘린 통계를 정확한 수치처럼 보이지 않는지 — 보고서 근거 검토.

---

### Task 1: 관리자 쓰기 성공/실패 경계

**Files:**
- Create: `admin-operations.js`
- Modify: `index.html`, `app.js`
- Test: `tests/admin-operations.test.cjs`

**Interfaces:**
- Produces: `window.SISEON_ADMIN_OPERATIONS.persistBeforeCommit({persist, commit, audit})`, 실패를 호출자에 전달하고 서버 저장 확인 후 commit/audit를 실행.

- [x] 실패 경로 회귀 테스트를 먼저 작성하고 실패 확인.
- [x] 저장 거부 시 `commit`과 `audit`이 호출되지 않는지 검사.
- [x] 성공 시 `persist` 완료 후 `commit`, `audit` 순서를 검사.
- [x] 문의·제휴·제안 업데이트를 저장 우선으로 변경하고 오류 토스트를 표시.
- [x] discussion management 실패 시 보고서/로컬 상태를 건드리지 않음을 코드 경로 테스트로 확인.
- [x] 회원 상태·역할 업데이트에서 서버 반환 행을 확인하고 대시보드 회원 총계를 exact count로 바꿈.
- [x] node built-in tests와 JS syntax 검사 실행: 현재 8/8 테스트 통과.

### Task 2: AI와 관리자 점검 결과 문서화

**Files:**
- Create: `docs/operations/admin-ai-audit-2026-12-10.md`

- [x] 모든 관리자 메뉴·핵심 동작·Supabase 테이블/RPC·권한 근거를 상태와 심각도로 정리.
- [x] AI 요청 경로별 공급자/모델/실행 조건/비용·무료 위험/외부 전송/대체 동작을 정리.
- [x] 공개 공급자 사양 출처와 확인 날짜를 기록하고, 성능 결론과 사양상 추론을 분리.
- [x] 오프라인 고정 사례용 채점 기준을 제시하고 실모델 API 호출은 승인 대기로 표시.
- [x] GitHub/Supabase 런타임 미확인 범위와 운영 절차·정책 결정 대상을 명시.

### Task 3: 배포 전후 안전 검증

**Files:**
- Modify only if needed: findings from Tasks 1–2.

- [x] 변경 파일, 코드 경로 테스트와 정적 검증을 재확인.
- [x] Pages 변경이 라이브 사이트에 반영된 것을 공개 JS 캐시 버전으로 확인; GitHub Actions run 상세는 CLI 미설치로 미확인.
- [x] 이번 회차 client changes를 `632864d`로 push하고 라이브 관리자 화면에서 세 스크립트 cache URL과 배너를 확인; Supabase migration/function deploy는 실행하지 않음.
- [x] 실제 운영 데이터 쓰기·실제 AI 호출 없이 배포 화면과 읽기 전용 대시보드 렌더링을 확인.
- [x] 원자 DB 변경/모델 벤치마크/자동 공개 정책을 승인 대기 목록으로 보고.
