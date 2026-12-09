# 시선 홈페이지 모바일 우선 재구성 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 처음 제공한 시안 A의 정보 배치를 살려 모바일 홈페이지에서 대표 이슈, 이슈 목록, 투표, 커뮤니티를 자연스럽게 이어준다.

**Architecture:** 기존 정적 홈페이지와 현재 동적 안건 렌더링을 재사용한다. `index.html`의 홈 마크업과 관련 인라인 레이아웃 규칙만 필요한 범위에서 조정하고, `app.js`의 데이터·투표 동작과 Supabase는 건드리지 않는다.

**Tech Stack:** HTML, CSS, 기존 브라우저 JavaScript, GitHub Pages.

**Spec:** `docs/superpowers/specs/2026-12-09-siseon-homepage-design.md`

## Global Constraints

- 모바일 화면에서 시안 A의 정보 구조와 시선의 현재 숲색·테라코타 브랜드를 적용한다.
- 실제 광고 슬롯 설정은 후속 사용자 제공 정보가 있을 때 별도 작업한다.
- 공개 이슈 데이터, 링크, 표시는 기존 Supabase 연결과 현재 렌더링 코드를 재사용한다. 백엔드·데이터 변경은 하지 않는다.
- 실제 투표를 제출하거나 운영 데이터를 바꾸지 않는다.
- 변경은 GitHub `main`에 push되어 Pages 자동 배포 후 실서비스에서 확인된다.

## Review Focus

- 320px 폭에서 긴 이슈 제목과 헤더/하단 메뉴가 겹치거나 가로로 넘치지 않는지 — 모바일 좁은 폭 확인에서 검사한다.
- 390px 폭에서 대표 CTA와 이슈 목록 행을 읽고 누를 수 있는지 — 모바일 흐름 확인에서 검사한다.
- 761~1040px에서 이슈 목록과 투표 영역이 한 칼럼으로 쌓이고 전체 화면 폭 안에 머무는지 — 태블릿 폭 확인에서 검사한다.
- 1180px 이상에서 데스크톱 메뉴와 이슈·투표 2단 구성이 유지되는지 — 데스크톱 폭 확인에서 검사한다.
- 대표 이슈 데이터가 바뀌거나 로딩 중일 때 현재 데이터 상태 문구와 링크가 유지되는지 — 데이터 로딩 상태 확인에서 검사한다.

---

### Task 1: 시안 A에 맞춘 홈 정보 흐름과 반응형 간격 정리

**Files:**
- Modify: `index.html` — 홈 소개, 참여 단계, 숨겨 둔 광고 예정 영역, `home-issue-desk` 마크업과 stylesheet 캐시 버전
- Modify: `styles.css` — 홈 히어로·모바일 내비게이션·홈 섹션의 반응형 표현
- Preserve: `app.js` — 기존 안건 데이터·상세 링크·투표 상호작용
- Read only: `app.js` — 대표 안건 CTA와 홈 이슈 목록의 기존 링크 동작 확인

**Interfaces:**
- Consumes: `#homeView`, `#homeFeatureCta`, `#homeIssueLinks`, `#polls`, `#communityBoards`, `#homeAdReservation`, `.home-mobile-nav`
- Produces: 기존 IDs, 데이터 선택, 라우팅, 투표 이벤트를 바꾸지 않는 시안 A형 홈 화면

- [ ] **Step 1: 현재 화면 구조와 선택된 이슈 링크를 기준선으로 확인**

`index.html`에서 홈 섹션 순서와 `#homeAdReservation`의 `hidden` 상태를 확인하고, `app.js`에서 대표 안건 CTA 및 `#homeIssueLinks`가 현재 안건 상세 URL을 생성하는 부분을 확인한다. 투표를 제출하지 않는다.

- [ ] **Step 2: 시안 A의 모바일 홈 계층을 반영**

`index.html`에서 기존 홈 섹션의 순서를 대표 이슈 히어로 → 세 단계 안내 → 숨겨진 광고 예정 위치 → 이슈 탐색과 진행 중 투표 → 커뮤니티로 유지한다. 필요한 경우 이 순서를 읽기 쉽게 만드는 마크업만 조정하며 기존 ID와 데이터 연결을 보존한다.

- [ ] **Step 3: 모바일 레이아웃을 정리하고 자산 캐시 버전을 갱신**

`styles.css`에서 홈 히어로의 제목/요약/주 CTA, 참여 안내 행, 이슈 목록/투표 영역 간격을 320~760px에서 맞춘다. 현재 하단 모바일 내비게이션을 유지한다. 761~1040px의 단일 열 규칙과 1041px 이상의 데스크톱 2단 레이아웃을 보존한다. `index.html`의 stylesheet URL 캐시 버전을 올린다.

- [ ] **Step 4: 정적 검사 실행**

Run: `node --check app.js`

Expected: 종료 코드 `0`.

Run: `git diff --check`

Expected: 공백 오류 없이 종료 코드 `0`.

- [ ] **Step 5: 브라우저에서 모바일·태블릿·데스크톱 확인**

320×720, 390×844, 768×900, 900×900, 1024×900, 1180×900 뷰포트에서 화면 폭, 내비게이션, 홈 섹션 순서, 대표 CTA를 확인한다. 대표 CTA를 눌러 올바른 상세와 양쪽 이유가 열리는지 확인하고 투표는 제출하지 않는다.

Expected: 320~1024px에서 가로 넘침이 없고, 1180px에서 데스크톱 구성이 유지되며, 이슈 상세로 이동한다.

- [ ] **Step 6: 변경 범위를 검토하고 GitHub Pages에 배포**

`git diff`와 `git status`에서 승인된 홈 코드(`index.html`, `styles.css`)와 Superpowers 설계/계획 문서 두 개만 커밋 대상에 넣는다. 기존 `LAUNCH-REVIEW.md`, `supabase/.temp/` 등 작업 전부터 있던 미추적 파일은 그대로 둔다. 승인된 파일만 stage/commit하고 `main`에 push한다.

- [ ] **Step 7: 실서비스 배포본 확인**

`https://siseontalk.com/`에서 최신 캐시 버전, 390px 모바일과 1180px 데스크톱 레이아웃, 대표 이슈 상세 이동을 다시 확인한다. 배포 커밋과 브라우저 확인 결과를 보고한다.
