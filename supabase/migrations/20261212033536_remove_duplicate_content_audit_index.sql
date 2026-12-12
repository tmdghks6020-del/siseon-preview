-- Keep the canonical created_at index and remove the duplicate equivalent index.
-- Both indexes were verified to use the exact same btree(created_at DESC) definition.
drop index if exists public.content_audit_recent_idx;
