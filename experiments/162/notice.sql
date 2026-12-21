-- An informational answer has no evidence snapshot and never enters the search queue.
create or replace view lab54.notices as
select id from lab54.lookup_notices
union all
select t.id from lab160.checked t
where t.state='applied' and t.reply_snapshot is null
  and t.reply='반영 여부 미확인 — 중복 변경을 막기 위해 재시도하지 않았습니다. 같은 스레드에서 봇을 멘션해 결과를 요청하세요.'
  and not exists(select from lab50.question q where q.event_id=t.id);
