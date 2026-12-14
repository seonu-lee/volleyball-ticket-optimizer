-- Free 플랜은 일주일 동안 DB 사용이 적으면 프로젝트가 일시정지된다.
-- GitHub Actions(keepalive.yml)가 사흘마다 이 함수를 불러 테이블을 한 번 읽는다.
-- 로그인 없이(anon) 부를 수 있지만 데이터는 돌려주지 않고 항상 1만 반환한다.
create or replace function keepalive()
returns int language sql security definer set search_path = public as $$
  select (count(*) >= 0)::int from matches;
$$;
revoke execute on function keepalive() from public;
grant execute on function keepalive() to anon, authenticated;
