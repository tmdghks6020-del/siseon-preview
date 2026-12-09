-- Public proposal readers can inspect the rationale and balanced positions.
-- Keep author_id, source_url, review_note, qualified_at, and candidate_id
-- restricted to authenticated/admin workflows.
grant select (rationale, for_text, against_text)
on table public.topic_suggestions to anon;
