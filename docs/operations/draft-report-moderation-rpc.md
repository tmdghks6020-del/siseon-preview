# 신고·게시글 원자 처리 RPC 초안

상태: 검토용 초안. 운영 DB에 적용하지 않았으며, 현 관리자 UI에서도 호출하지 않는다.

## 해결할 문제

관리자 신고 화면은 게시글 상태를 먼저 저장하고, 다음 요청에서 신고 상태를 저장한다. 두 번째 요청이 실패하면 게시글만 숨김/삭제/복구되고 신고는 미검토로 남는다. 아래 RPC는 두 변경을 한 PostgreSQL 트랜잭션에서 처리한다. `dismiss-report`는 게시글을 바꾸지 않고 신고만 닫는다.

## 배포 전 필수 확인

1. 코드 기준 target type은 `open_talk_post` / `issue_post`이며 `target_id`는 대상 게시글 UUID다. 단, 운영 DB에 check constraint가 없으므로 적용 전 production 카탈로그의 제약과 과거 값을 읽기 전용으로 확인하고 예상하지 못한 값이 있으면 중단한다.
2. 현재 브라우저 클라이언트는 관리자 상태 변경 후 `user_reports`의 상태를 `resolved`로 저장한다. RLS 정책이 admin update를 허용하는 현 구조에서는 함수를 `security invoker`로 둘 경우 테이블 UPDATE 권한/RLS 설계에 의존한다. 서비스 role을 함수 안에서 사용하지 않는다.
3. 롤백은 애플리케이션 호출 제거/이전 클라이언트로 복귀하는 방식이다. 함수 자체를 삭제하기 전에 의존 호출이 없는지 검색한다. 적용 전 백업 및 migration 복구 절차를 확인한다.
4. 적용 후 별도 테스트 계정과 비공개 테스트 글/신고에서 권한 거부, 정상 조치, 잘못된 ID, 중복 요청, 예외 후 원자 롤백을 검증한다. 실제 회원 신고나 게시물로 시험하지 않는다.

## SQL 후보

이 코드는 기존 스키마를 근거로 한 검토 출발점이며, 아직 검증·적용되지 않았다.

```sql
create or replace function public.admin_moderate_report(
  p_report_id uuid,
  p_action text,
  p_reason text
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  r public.user_reports%rowtype;
  post_table text;
  next_post_status text;
  next_report_status text;
  changed_rows integer;
begin
  if auth.uid() is null or not public.is_siseon_admin() then
    raise exception 'admin_required' using errcode = '42501';
  end if;
  if p_action not in ('hide-post','delete-post','restore-post','dismiss-report') then
    raise exception 'invalid_moderation_action' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_reason,''))) not between 1 and 1000 then
    raise exception 'moderation_reason_required' using errcode = '22023';
  end if;

  select * into r from public.user_reports where id = p_report_id for update;
  if not found then raise exception 'report_not_found' using errcode = 'P0002'; end if;
  if r.status not in ('pending','reviewing') then
    raise exception 'report_already_reviewed' using errcode = '55000';
  end if;

  if p_action = 'dismiss-report' then
    next_report_status := 'dismissed';
  else
    if r.target_type = 'open_talk_post' then post_table := 'open_talk_posts';
    elsif r.target_type = 'issue_post' then post_table := 'issue_posts';
    else raise exception 'unsupported_report_target' using errcode = '22023'; end if;

    next_post_status := case p_action
      when 'hide-post' then 'hidden'
      when 'delete-post' then 'removed'
      when 'restore-post' then 'published'
    end;
    if post_table = 'open_talk_posts' then
      update public.open_talk_posts set status = next_post_status, updated_at = now()
       where id = r.target_id;
      get diagnostics changed_rows = row_count;
    else
      update public.issue_posts set status = next_post_status, updated_at = now()
       where id = r.target_id;
      get diagnostics changed_rows = row_count;
    end if;
    if changed_rows <> 1 then raise exception 'reported_post_not_found' using errcode = 'P0002'; end if;
    next_report_status := 'resolved';
  end if;

  update public.user_reports
     set status = next_report_status, reviewed_at = now(), reviewed_by = auth.uid()
   where id = r.id and status in ('pending','reviewing');
  get diagnostics changed_rows = row_count;
  if changed_rows <> 1 then raise exception 'report_changed_concurrently' using errcode = '40001'; end if;

  insert into public.admin_audit_log(actor_id, action, target, reason)
  values(auth.uid(), p_action, r.target_type || ':' || coalesce(r.target_id::text, r.id::text), btrim(p_reason));

  return jsonb_build_object('report_id', r.id, 'report_status', next_report_status,
    'target_type', r.target_type, 'target_id', r.target_id, 'post_status', next_post_status);
end;
$$;

revoke all on function public.admin_moderate_report(uuid,text,text) from public, anon;
grant execute on function public.admin_moderate_report(uuid,text,text) to authenticated;
```

## 검토상 위험

- RLS가 `security invoker` 호출의 각 테이블 update/insert를 허용하는지 운영 migration과 함께 확인해야 한다. 함수 안의 역할 검사는 RLS를 대체하지 않는다.
- 스키마에는 `target_type` 제약이 없으므로 예상 값 외 대상은 안전하게 거부한다. production 테이블 제약과 값 점검 전 적용 불가다.
- 관리자 기록에 신고자나 신고 상세를 복제하지 않으며, 사유와 대상 ID만 남긴다. 실제 개인정보 최소화 정책에 맞춰 대상 식별 방식도 검토해야 한다.
- 복수 신고가 같은 글을 가리킬 수 있다. 각 신고는 독립적으로 resolve되며, 글을 복구해도 다른 관련 신고 상태를 자동 변경하지 않는다.
- 이 초안은 신고-게시글 원자성만 해결한다. 신고 화면이 선택한 조치 이유를 실제 운영 로그와 연결하는 정책, 동시 관리자 충돌, 알림, 이의제기는 별도 검토 대상이다.

## 검증 및 롤백 초안

스테이징에만 적용한 뒤, 트랜잭션 내 예외를 의도적으로 발생시켜 게시글·신고·로그 세 테이블 모두 변경되지 않는지 확인한다. 정상 동작은 폐기 가능한 비공개 fixture로 각 action별 검증한다. 운영 적용 승인이 나더라도 스테이징 검증과 백업 복구 확인이 끝나기 전에는 production에 적용하지 않는다.

롤백은 앱 호출부를 이전 두 단계 UI로 되돌려 재배포하고, 함수는 호출이 없음을 확인한 뒤 별도 migration에서 제거한다. 이미 커밋된 운영 조치를 역으로 되돌리는 것은 자동 롤백하지 않는다. 각 사건의 원래 상태와 승인 근거를 검토한 뒤 별도 조치한다.
