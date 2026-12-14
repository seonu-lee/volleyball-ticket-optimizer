-- DL-039: 연석 조건 D(일행끼리 따로) 추가
-- schema.sql로 이미 만든 DB에 한 번 실행한다. 새로 만드는 DB는 schema.sql에 반영돼 있어 필요 없다.
alter table match_requests drop constraint if exists match_requests_condition_check;
alter table match_requests add constraint match_requests_condition_check check (condition in ('A','B','C','D'));
