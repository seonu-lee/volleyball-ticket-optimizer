-- DL-044: 좌석 미리 확보. 어떤 요청 몫으로 잡아 둔 좌석인지 기록한다 (status = 'HELD'일 때)
alter table tickets add column if not exists held_for uuid references match_requests(id) on delete set null;
