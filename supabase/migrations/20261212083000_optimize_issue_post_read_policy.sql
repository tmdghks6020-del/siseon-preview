-- Keep issue-post visibility rules unchanged while evaluating auth.uid once
-- per statement instead of once for every candidate row.
alter policy issue_post_read_after_vote on public.issue_posts
  using (
    public.is_siseon_admin()
    or (
      status = 'published'
      and not public.is_topic_hidden(topic_id)
      and (
        exists (
          select 1
          from public.topic_votes v
          where v.topic_id = issue_posts.topic_id
            and v.user_id = (select auth.uid())
        )
        or public.is_topic_archived(topic_id)
      )
    )
  );
