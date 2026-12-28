-- DL-045: 읽기만 하는 keepalive로는 Free 플랜 일시정지를 막지 못했다(12/22~12/25 사이 정지).
-- 매일 실제 쓰기(한 줄 갱신)를 하도록 바꾼다. 데이터는 노출하지 않고 항상 1만 반환한다.
create table if not exists keepalive_log (id int primary key, pinged_at timestamptz not null, n bigint not null default 0);
alter table keepalive_log enable row level security;
revoke all on keepalive_log from anon, authenticated;

create or replace function keepalive()
returns int language plpgsql security definer set search_path = public as $$
begin
  insert into keepalive_log (id, pinged_at, n) values (1, now(), 1)
  on conflict (id) do update set pinged_at = now(), n = keepalive_log.n + 1;
  perform count(*) from matches;
  return 1;
end;
$$;
revoke execute on function keepalive() from public;
grant execute on function keepalive() to anon, authenticated;
