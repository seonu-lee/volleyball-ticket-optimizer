-- DL-048: 명단 외 추가 요청을 별도 줄 대신 같은 요청 줄에 따로 기록
alter table match_requests add column if not exists extra_cheer int not null default 0 check (extra_cheer >= 0);
alter table match_requests add column if not exists extra_family int not null default 0 check (extra_family >= 0);
alter table match_requests add column if not exists extra_groups int[] not null default '{}';
