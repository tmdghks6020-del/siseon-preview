# AI Usage Telemetry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a privacy-minimized, admin-only AI usage view with model-level calls, outcomes, latency, provider-reported tokens, and clearly labeled estimated cost.

**Architecture:** Edge Functions emit one normalized event per provider attempt into a new RLS-protected table. A service-role-only SQL summary RPC aggregates events after `content-admin` has verified the caller is an administrator. The existing API settings area shows the summaries; prompts, generated text, raw provider errors, and member identifiers are never stored.

**Tech Stack:** Supabase Edge Functions (Deno/TypeScript), PostgreSQL migration/RPC, existing vanilla JS admin UI, Node built-in test runner.

**Spec:** `docs/operations/ai-usage-telemetry-design.md`

## Global Constraints

- Never persist prompts, generated outputs, raw provider response bodies, API keys, member IDs, IP addresses, or user agents.
- Only server-side service-role writes create usage events; anonymous clients cannot read or write them.
- Show missing provider token data and unpriced models as unknown, never as zero.
- Keep the dashboard date range within the 90-day proposed window.
- Do not apply migrations, change production data, call external AI providers, or deploy Edge Functions before the required separate approval.

## Review Focus

- Provider failure text may contain submitted content or secrets: persist only a fixed error category; test with a secret-like string and prompt text.
- Providers omit or rename usage fields: nullable token values and cost must remain unknown; test absent, malformed, and partial usage.
- Fallback routes create multiple provider attempts for one task: count attempts per model and expose fallback status; test OpenRouter failure followed by Groq success.
- Anonymous/non-admin requests must not retrieve summaries; verify auth gate and SQL execute grants.
- Date filters can be malformed or exceed the supported period: reject invalid ranges and cap at 90 days.

---

### Task 1: Normalize provider usage metadata

**Files:**
- Modify: `supabase/functions/_shared/ai-router.ts`
- Test: `tests/admin-ai-settings.test.cjs`

**Interfaces:**
- `requestAi()` returns `usage: { inputTokens: number | null; outputTokens: number | null }` extracted from provider response metadata only.
- `routeAi()` invokes `record(provider, error, model, telemetry)` once per provider attempt. `telemetry` contains task, outcome, normalized `errorKind`, `latencyMs`, nullable tokens, and `isFallback`; it contains no prompt or response text.

- [x] Write a failing test asserting that mocked OpenRouter failure and Groq success each produce one metadata-only event, with no prompt or raw error field.
- [x] Run the focused test and confirm it failed because attempt metadata was absent.
- [x] Implement safe usage extraction and per-attempt timing/error classification in `_shared/ai-router.ts`.
- [x] Run focused tests and the full suite: `node --test tests/*.test.cjs` passed 18/18.

### Task 2: Add the admin-only event table and summary RPC

**Files:**
- Create: `supabase/migrations/202612110001_ai_usage_events.sql`
- Test: `tests/admin-ai-settings.test.cjs`

**Interfaces:**
- Table `public.ai_usage_events`: provider, model, allowlisted task, outcome, fixed error kind, latency, nullable token counts, nullable estimated USD cost, pricing version, fallback flag, timestamp.
- RPC `public.admin_ai_usage_summary(p_since timestamptz, p_until timestamptz)`: grouped aggregates including attempts, successes/failures, p50/p95 latency, token sums, and estimated cost; executable by `service_role` only.

- [x] Write a failing static migration test for RLS, admin-only read policy, no authenticated insert grant, service-role-only summary RPC, 90-day range limit, and absence of content/identity columns.
- [x] Run the focused Node test and confirm it failed because the migration did not exist.
- [x] Implement the table, grants/policies, indexes, and bounded aggregate RPC as described in the design.
- [x] Run the focused migration test and full suite: 18/18 passed. SQL received static review; local PostgreSQL/Deno tooling is unavailable, so no live migration compile was run.

### Task 3: Record all AI call paths without content

**Files:**
- Modify: `supabase/functions/content-admin/index.ts`
- Modify: `supabase/functions/beta-bot-runner/index.ts`
- Modify: `supabase/functions/_shared/ai-router.ts`
- Test: `tests/admin-ai-settings.test.cjs`

**Interfaces:**
- `content-admin` assigns fixed task identifiers to production generation/review, integration tests, and each `api-role-test` role.
- `beta-bot-runner` records its AI generation attempts as `beta_bot_content`.
- All write failures are reported without exposing prompt, output, or API secret data; telemetry write failure must not cause a second provider call or falsely report AI generation failure.

- [x] Write regression tests proving routed/direct AI entry points are instrumented and only allowlisted task IDs are stored.
- [x] Run focused tests; fixed failures for cache version, missing test scope, and call-site matching.
- [x] Implement event persistence for routed text, direct Gemini/OpenAI/image provider calls, connection tests, and role tests; capture usage only when returned by the provider.
- [x] Run focused and full Node tests, JavaScript syntax checks, and `git diff --check` (29/29 Node tests passed).

### Task 4: Add the admin usage summary panel

**Files:**
- Modify: `supabase/functions/content-admin/index.ts`
- Modify: `content-automation.js`
- Modify: `index.html`
- Test: `tests/admin-ai-settings.test.cjs`

**Interfaces:**
- Authenticated action `ai-usage-summary` requires `requireAdmin()` and returns only grouped aggregates for 7, 30, or 90 days.
- The API settings view shows calls, success rate, p50/p95 latency, provider-reported tokens, and estimated cost per task/provider/model; unknown costs are shown as `산정 불가`.
- Connection test timestamps and actual runtime usage are labeled separately.

- [x] Write regression tests for admin auth guard, allowed period choices, table rendering, unknown token/cost rendering, distinct connection-test/runtime-use labels, and cache version.
- [x] Run focused tests; discovered and corrected stale browser cache key.
- [x] Implement bounded summary action, UI panel, loading/empty/error states, and cache version change.
- [x] Run focused and full Node tests, JavaScript syntax checks, and `git diff --check` (29/29 passed).

### Follow-up: admin audit source integrity

- [x] Remove the stale `admin_site_state` query after editorial queues became server-owned; keep only view preference IDs in local storage.
- [x] Merge the latest 200 `admin_audit_log` and `content_audit` rows, sort newest first, and cap the combined view at 400.
- [x] Keep audit-source read errors distinct from an empty result and disable CSV export on partial failure.
- [x] Record that the repository has no `content_audit` table/RLS creation migration; production schema and live access remain unverified.
- [x] Add regression coverage and rerun the full suite (32/32), JS syntax checks, and whitespace checks.
- [x] Recheck provider prices against current public documentation; update Groq GPT-OSS 120B estimated input/output rates and the static expected cost, with dated references in the audit/design docs.
- [x] Reproduce a live homepage preview truncation on decimal percentages, fix sentence splitting and abbreviation behavior in the shared poll-summary helper, bump its browser cache key, and verify with a regression test (33/33 full suite).
- [x] Implement the approved 90-day telemetry retention in the local migration as a daily named pg_cron cleanup and document irreversible deletion impact and rollout/rollback checks.
- [x] Recheck OpenAI standard GPT-6 Luna/Astra prices, correct telemetry rates, and update the bounded model comparison estimate; paid calls remain approval-gated.

### Task 5: Record rollout and approval boundary

**Files:**
- Modify: `docs/operations/ai-usage-telemetry-design.md`
- Modify: `docs/operations/admin-ai-audit-2026-12-10.md`

- [x] Document local implementation, SQL/Deno review limits, pending production migration/function deployment, the 90-day cleanup policy and its separate application approval gate.
- [x] Independent final review of route guards, allowlisted fields, SQL privileges, image usage classification, and diff; existing unrelated `LAUNCH-REVIEW.md` and `supabase/.temp/` retained untouched.
- [ ] Commit only after any requested integration/rollout step; current branch is already 3 commits ahead with separate uncommitted local work. Do not push/deploy until GitHub DNS is available and production DB/function rollout approval is satisfied.

### Follow-up after user approvals — 2026-12-11

- [x] Run the approved one-call-per-provider synthetic topic-selection comparison and record results in `docs/operations/ai-model-comparison-2026-12-11.md`; no member or unpublished operations data was sent.
- [x] Correct the live test page's OpenRouter model label to match the exact role-test model configured in the Edge Function.
- [x] Disable automatic approval of pending AI topic candidates while preserving generation and scheduled publication for administrator-approved topics; regression test confirms no pending candidate is approved by the scheduler.
- [x] Prepare a read-only Supabase SQL preflight for schema, ACL/RLS, migration tracking, pg_cron and retention impact in `docs/operations/supabase-readonly-preflight-2026-12-11.sql`.
- [x] Re-run all Node tests (36/36), three JavaScript syntax checks, and `git diff --check`.
- [ ] Run the prepared production preflight after the user signs into the Supabase dashboard. This is read-only; migrations remain separately gated and unapplied.
- [ ] Deploy GitHub Pages and the approved Edge Function change when GitHub DNS/network access is available; verify both deployed revisions and the live scheduler behavior.
- [ ] Apply neither migration until production preflight findings are presented and the user separately approves the exact database changes, including deletion of telemetry older than 90 days.
