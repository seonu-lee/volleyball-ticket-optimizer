-- Volleyball Ticket Optimizer / Supabase(PostgreSQL) 스키마
-- SQL Editor에 전체를 붙여넣고 Run. 여러 번 실행해도 안전하게 작성함.

create extension if not exists pgcrypto;

-- 경기
create table if not exists matches (
  id uuid primary key default gen_random_uuid(),
  match_date date not null,
  opponent text not null,
  status text not null default 'READY' check (status in ('READY','LIVE','CLOSED')),
  created_at timestamptz not null default now()
);

-- 추가발권 (tickets보다 먼저 만든다)
create table if not exists extra_issues (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references matches(id) on delete cascade,
  requested_qty int not null check (requested_qty > 0),
  requested_blocks text not null default '',
  reason text not null check (reason in ('DEMAND','FRAGMENTATION')),
  received_qty int not null default 0,
  requested_at timestamptz not null default now(),
  received_at timestamptz
);

-- 경기별 보유 티켓 (= 공용 재고)
create table if not exists tickets (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references matches(id) on delete cascade,
  section text not null,
  row_no int not null check (row_no > 0),
  seat_no int not null check (seat_no > 0),
  source text not null default 'INITIAL' check (source in ('INITIAL','EXTRA')),
  extra_issue_id uuid references extra_issues(id),
  status text not null default 'AVAILABLE' check (status in ('AVAILABLE','HELD','ALLOCATED','BLOCKED','RETURNED')),
  unique (match_id, section, row_no, seat_no)          -- 같은 좌석 중복 등록 방지
);
-- 좌석 미리 확보 (DL-044). match_requests가 뒤에 만들어지므로 여기서 컬럼을 추가한다


-- 관계자 (경기 간 공통)
create table if not exists personnel (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role text not null default '',
  unique (name, role)
);
-- 선수단 고정 명단: 순번과 현재 소속 여부 (경기마다 다시 입력하지 않기 위해)
alter table personnel add column if not exists seq int not null default 999;
alter table personnel add column if not exists active boolean not null default true;

-- 경기별 요청
create table if not exists match_requests (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references matches(id) on delete cascade,
  personnel_id uuid not null references personnel(id),
  cheer_requested int not null default 0,
  family_requested int not null default 0,
  note text not null default '',
  source text not null default 'ROSTER' check (source in ('ROSTER','ONSITE')),
  condition text not null default 'A' check (condition in ('A','B','C','D')), -- D: 일행끼리 따로 (DL-039)
  front_requested boolean not null default false,
  expected_groups int[] not null default '{}',
  actual_groups int[],
  status text not null default 'EXPECTED' check (status in ('EXPECTED','ARRIVED','ALLOCATED','NO_SHOW','CANCELLED')),
  arrived_at timestamptz
);

-- 배부 시점의 일행 단위
create table if not exists request_groups (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references match_requests(id) on delete cascade,
  size int not null check (size > 0),
  seq int not null default 0
);

-- 좌석 배부
create table if not exists allocations (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references matches(id) on delete cascade,
  group_id uuid not null references request_groups(id) on delete cascade,
  ticket_id uuid not null references tickets(id),
  allocated_at timestamptz not null default now(),
  cancelled_at timestamptz
);
-- 한 티켓에 유효한 배부는 하나만 (중복 배부 방지)
create unique index if not exists allocations_one_active_per_ticket on allocations(ticket_id) where cancelled_at is null;

create table if not exists family_entries (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references match_requests(id) on delete cascade,
  entered_count int not null check (entered_count >= 0),
  entered_at timestamptz not null default now()
);

create table if not exists inventory_counts (
  match_id uuid primary key references matches(id) on delete cascade,
  physical_remaining int not null,
  system_remaining int not null,
  counted_at timestamptz not null default now()
);

create table if not exists recommendation_logs (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references matches(id) on delete cascade,
  request_id uuid references match_requests(id) on delete cascade,
  status text not null,
  candidates jsonb,
  chosen_rank int,
  created_at timestamptz not null default now()
);

create table if not exists audit_logs (
  id uuid primary key default gen_random_uuid(),
  match_id uuid,
  entity text not null,
  entity_id text not null,
  action text not null,
  detail jsonb,
  at timestamptz not null default now()
);

-- ---------------------------------------------------------------
-- 배부 확정: 한 트랜잭션. 좌석 하나라도 AVAILABLE이 아니면 전체 취소.
-- p_groups 예: [{"size":4,"seq":0,"ticket_ids":["...","..."]}, ...]
-- ---------------------------------------------------------------
create or replace function allocate_seats(p_match uuid, p_request uuid, p_groups jsonb)
returns void language plpgsql security invoker as $$
declare
  g jsonb;
  gid uuid;
  ids uuid[];
  n_locked int;
  got int;
  want int;
begin
  select array_agg(x::uuid) into ids
  from jsonb_array_elements(p_groups) e, jsonb_array_elements_text(e->'ticket_ids') x;

  if ids is null or array_length(ids,1) <> (select count(distinct v) from unnest(ids) v) then
    raise exception '같은 좌석이 중복 선택되었습니다';
  end if;

  -- 좌석 잠금 후 상태 확인
  select count(*) into n_locked from (
    select 1 from tickets where id = any(ids) and match_id = p_match and status = 'AVAILABLE' for update
  ) t;
  if n_locked <> array_length(ids,1) then
    raise exception '좌석 상태가 변경되었습니다. 다시 추천받으세요';
  end if;

  for g in select * from jsonb_array_elements(p_groups) loop
    insert into request_groups(request_id, size, seq)
      values (p_request, (g->>'size')::int, coalesce((g->>'seq')::int,0)) returning id into gid;
    insert into allocations(match_id, group_id, ticket_id)
      select p_match, gid, x::uuid from jsonb_array_elements_text(g->'ticket_ids') x;
  end loop;

  update tickets set status = 'ALLOCATED' where id = any(ids);

  select count(*) into got from allocations a join request_groups rg on rg.id = a.group_id
    where rg.request_id = p_request and a.cancelled_at is null;
  select coalesce((select sum(v) from unnest(coalesce(actual_groups, expected_groups)) v),0) into want
    from match_requests where id = p_request;

  update match_requests
    set status = case when got >= want then 'ALLOCATED' else 'ARRIVED' end,
        arrived_at = coalesce(arrived_at, now())
    where id = p_request;

  insert into audit_logs(match_id, entity, entity_id, action, detail)
    values (p_match, 'allocation', p_request::text, 'allocate', p_groups);
end $$;

-- 배부 취소: 좌석 복구
create or replace function cancel_allocation(p_match uuid, p_request uuid)
returns void language plpgsql security invoker as $$
begin
  update tickets set status = 'AVAILABLE'
    where id in (
      select a.ticket_id from allocations a join request_groups rg on rg.id = a.group_id
      where rg.request_id = p_request and a.cancelled_at is null);
  update allocations set cancelled_at = now()
    where cancelled_at is null and group_id in (select id from request_groups where request_id = p_request);
  update match_requests set status = 'ARRIVED' where id = p_request;
  insert into audit_logs(match_id, entity, entity_id, action) values (p_match, 'allocation', p_request::text, 'cancel');
end $$;

-- 경기 마감 (2세트 종료 회수)
create or replace function close_match(p_match uuid, p_physical int)
returns void language plpgsql security invoker as $$
declare left_cnt int;
begin
  select count(*) into left_cnt from tickets where match_id = p_match and status in ('AVAILABLE','HELD');
  update tickets set status = 'RETURNED' where match_id = p_match and status in ('AVAILABLE','HELD');
  update match_requests set status = 'NO_SHOW' where match_id = p_match and status = 'EXPECTED';
  insert into inventory_counts(match_id, physical_remaining, system_remaining)
    values (p_match, p_physical, left_cnt)
    on conflict (match_id) do update set physical_remaining = excluded.physical_remaining,
      system_remaining = excluded.system_remaining, counted_at = now();
  update matches set status = 'CLOSED' where id = p_match;
  insert into audit_logs(match_id, entity, entity_id, action, detail)
    values (p_match, 'match', p_match::text, 'close', jsonb_build_object('physical', p_physical, 'system', left_cnt));
end $$;

-- ---------------------------------------------------------------
-- 보안: 로그인한 사용자만 읽고 쓸 수 있음 (회원가입은 대시보드에서 꺼둘 것)
-- ---------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['matches','extra_issues','tickets','personnel','match_requests','request_groups',
                           'allocations','family_entries','inventory_counts','recommendation_logs','audit_logs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "auth all" on %I', t);
    execute format('create policy "auth all" on %I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- API 접근 권한: 로그인한 사용자(authenticated)에게만 준다. 비로그인(anon)은 아무 테이블도 못 봄.
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on all tables in schema public from anon;

revoke execute on function allocate_seats(uuid,uuid,jsonb) from anon, public;
revoke execute on function cancel_allocation(uuid,uuid) from anon, public;
revoke execute on function close_match(uuid,int) from anon, public;
grant execute on function allocate_seats(uuid,uuid,jsonb) to authenticated;
grant execute on function cancel_allocation(uuid,uuid) to authenticated;
grant execute on function close_match(uuid,int) to authenticated;

-- ---------------------------------------------------------------
-- 명단 외 추가 요청 (DL-048)
-- ---------------------------------------------------------------
alter table match_requests add column if not exists extra_cheer int not null default 0 check (extra_cheer >= 0);
alter table match_requests add column if not exists extra_family int not null default 0 check (extra_family >= 0);
alter table match_requests add column if not exists extra_groups int[] not null default '{}';

-- ---------------------------------------------------------------
-- 좌석 미리 확보: 어떤 요청 몫인지 (DL-044)
-- ---------------------------------------------------------------
alter table tickets add column if not exists held_for uuid references match_requests(id) on delete set null;

-- ---------------------------------------------------------------
-- 일시정지 방지: GitHub Actions가 매일 호출해 한 줄을 갱신 (데이터는 반환하지 않음)
-- ---------------------------------------------------------------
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
