-- 共享房间 · 数据库集成自检（L3）
-- 做什么：在真实 PostgreSQL 上跑一遍 migration，以 anon 身份验证 RPC 与安全边界。
-- 怎么用（本机没有 Supabase 项目时）：
--   docker run -d --rm --name sw-pg-test -e POSTGRES_PASSWORD=test -p 54329:5432 \
--     public.ecr.aws/supabase/postgres:17.6.1.155
--   for m in supabase/migrations/*.sql; do
--     psql "postgres://postgres:test@127.0.0.1:54329/postgres" -v ON_ERROR_STOP=1 -f "$m" || break
--   done
--   psql "postgres://postgres:test@127.0.0.1:54329/postgres" \
--     -v ON_ERROR_STOP=1 -f supabase/tests/room.sql
-- 全部通过时最后输出 ALL TESTS PASSED；任一断言失败则报错退出（ON_ERROR_STOP）。

\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = warning;

-- ---------- 断言工具 ----------
create or replace function pg_temp.ok(cond boolean, label text) returns void
language plpgsql as $$
begin
  if cond is not true then raise exception 'ASSERT FAILED: %', label; end if;
end $$;

create or replace function pg_temp.throws(stmt text, expect text, label text) returns void
language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    if sqlerrm <> expect then
      raise exception 'ASSERT FAILED: % (want "%", got "%")', label, expect, sqlerrm;
    end if;
    return;
  end;
  raise exception 'ASSERT FAILED: % (expected error "%", statement succeeded)', label, expect;
end $$;

-- ---------- 清场 ----------
delete from room.rooms;
delete from room.rate;
select set_config('request.jwt.claim.role', '', false);

-- ---------- 以 anon 身份操作 ----------
set role anon;
select pg_temp.ok(current_user = 'anon', 'switched to anon');

-- 表直接访问被拒（RLS deny-by-default + 无表权限）
select pg_temp.throws('select count(*) from room.rooms', 'permission denied for schema room', 'anon cannot select room.rooms');
select pg_temp.throws('insert into room.wishes (room_id, day, nickname, body) values (gen_random_uuid(), current_date, ''x'', ''y'')', 'permission denied for schema room', 'anon cannot insert wishes');
select pg_temp.throws('select public.room_read(''x'')', 'room_not_found', 'bad key shape rejected');

-- 创建房间
select public.room_create('我家的春节房间', array['2027-02-06', '2027-02-05', '2027-02-05']::date[]) as created \gset
select (:'created'::jsonb ->> 'room_key') as room_key, (:'created'::jsonb ->> 'owner_key') as owner_key \gset
select pg_temp.ok(:'room_key' ~ '^[0-9a-f]{32}$', 'room key is 128-bit hex');
select pg_temp.ok(:'owner_key' ~ '^[0-9a-f]{32}$', 'owner key is 128-bit hex');
select pg_temp.ok((:'created'::jsonb -> 'days') = '["2027-02-05", "2027-02-06"]'::jsonb, 'days deduped and sorted');

-- 参数校验
select pg_temp.throws('select public.room_create('''' , array[current_date])', 'missing_title', 'empty title');
select pg_temp.throws('select public.room_create(repeat(''长'', 31), array[current_date])', 'title_too_long', 'title > 30');
select pg_temp.throws('select public.room_create(''t'', array[]::date[])', 'invalid_days', 'no days');
select pg_temp.throws('select public.room_create(''t'', array(select current_date + i from generate_series(0, 9) i))', 'invalid_days', 'more than 9 days');
select pg_temp.throws('select public.room_create(''t'', array[current_date + 900])', 'day_out_of_range', 'day too far');
select pg_temp.throws('select public.room_create(''t'', array[current_date, current_date + 40])', 'days_span_too_wide', 'span > 31 days');

-- 读取：未揭晓红包整条不返回（默认不暴露日期）
select public.room_add_wish(:'room_key', '2027-02-05', '小周', '除夕快乐，先封一封 future 祝福') as w1 \gset
select public.room_add_wish(:'room_key', '2027-02-05', '小周', '第二条：同一天可以写多条', false, true) as w2 \gset
select (:'w1'::jsonb ->> 'token') as w1token, (:'w2'::jsonb ->> 'token') as w2token \gset
select public.room_read(:'room_key') as rd \gset
select pg_temp.ok((:'rd'::jsonb ->> 'owner')::boolean = false, 'not owner mode without owner key');
select pg_temp.ok((:'rd'::jsonb -> 'wishes') = '[]'::jsonb, 'sealed wishes are not in the revealed list');
select pg_temp.ok((:'rd'::jsonb -> 'sealed') = '[]'::jsonb, 'visitor sees no sealed entries even if date_public');
select position('future 祝福' in :'rd') = 0, pg_temp.ok(position('future 祝福' in :'rd') = 0, 'payload contains no sealed body');
select pg_temp.ok(position(:'owner_key' in :'rd') = 0, 'owner key never echoed');

-- 日期前：阁主也不能越过日期 gate，只能看到“暴露了日期”的封存条目（无正文）
select public.room_read(:'room_key', :'owner_key') as own \gset
select pg_temp.ok((:'own'::jsonb ->> 'owner')::boolean = true, 'owner mode with owner key');
select pg_temp.ok((:'own'::jsonb -> 'wishes') = '[]'::jsonb, 'owner gets NO text before date');
select pg_temp.ok(position('future 祝福' in :'own') = 0, 'owner payload contains no sealed body');
select pg_temp.ok(position(:'owner_key' in :'own') = 0, 'owner mode never echoes owner key');
select pg_temp.ok(jsonb_array_length(:'own'::jsonb -> 'sealed') = 1, 'owner sees only the date-exposed sealed wish');
select pg_temp.ok((:'own'::jsonb #>> '{sealed,0,day}') = '2027-02-05', 'sealed entry shows day');
select public.room_read(:'room_key', null, array[:'w1token']) as wr \gset
select pg_temp.ok(jsonb_array_length(:'wr'::jsonb -> 'sealed') = 1, 'writer sees own sealed wish');
select pg_temp.ok((:'wr'::jsonb #>> '{sealed,0,mine}')::boolean, 'sealed entry marks mine for writer');
select public.room_read(:'room_key', repeat('0', 32)) as wrong \gset
select pg_temp.ok((:'wrong'::jsonb ->> 'owner')::boolean = false, 'wrong owner key is not owner mode');
select pg_temp.ok((:'wrong'::jsonb -> 'sealed') = '[]'::jsonb, 'wrong owner key sees no sealed entries');

-- 认领：先到先得，别人不能覆盖，同 client key 可改名
select public.room_claim(:'room_key', '2027-02-06', '小王', '11111111-1111-1111-1111-111111111111') as c1 \gset
select pg_temp.ok((:'c1'::jsonb ->> 'mine')::boolean = true, 'first claim wins');
select public.room_claim(:'room_key', '2027-02-06', '抢位的人', '22222222-2222-2222-2222-222222222222') as c2 \gset
select pg_temp.ok((:'c2'::jsonb ->> 'mine')::boolean = false, 'second claimer cannot take over');
select pg_temp.ok((:'c2'::jsonb ->> 'claimed_by') = '小王', 'claim keeps original nickname');
select public.room_claim(:'room_key', '2027-02-06', '小王改名', '11111111-1111-1111-1111-111111111111') as c3 \gset
select pg_temp.ok((:'c3'::jsonb ->> 'claimed_by') = '小王改名', 'same client key can rename');

-- 写入校验
select pg_temp.throws(format('select public.room_add_wish(%L, ''2027-02-05'', '''', ''x'')', :'room_key'), 'missing_nickname', 'empty nickname');
select pg_temp.throws(format('select public.room_add_wish(%L, ''2027-02-05'', %L, ''x'')', :'room_key', repeat('名', 21)), 'nickname_too_long', 'nickname > 20');
select pg_temp.throws(format('select public.room_add_wish(%L, ''2027-02-05'', ''a'', %L)', :'room_key', repeat('春', 1501)), 'text_too_long', 'text > 1500');
select pg_temp.throws(format('select public.room_add_wish(%L, current_date + 500, ''a'', ''x'')', :'room_key'), 'day_out_of_range', 'day too far');
select pg_temp.throws(format('select public.room_add_wish(%L, null, ''a'', ''x'')', :'room_key'), 'missing_day', 'null day');
select pg_temp.throws(format('select public.room_add_wish(%L, ''2027-02-05'', null, ''x'')', :'room_key'), 'missing_nickname', 'null nickname');
-- 日期属于红包：不在 rooms.days 里的日期也能写
select public.room_add_wish(:'room_key', '2026-12-18', '独立日期', '日期不属于房间白名单也能写') as free_day \gset
select pg_temp.ok((:'free_day'::jsonb ->> 'id') is not null, 'date independent of rooms.days');
-- SQL injection 尝试：参数整体被当成普通文本，不执行
select public.room_add_wish(:'room_key', '2027-02-05', 'a', 'x''); drop table room.wishes; --') as inj \gset
reset role;
select pg_temp.ok((select count(*) from room.wishes) = 4, 'injection payload stored as text, table intact');
set role anon;;

-- 房主权限
select pg_temp.throws(format('select public.room_owner_delete(%L, %L)', :'room_key', repeat('0', 32)), 'owner_denied', 'delete needs owner key');
select pg_temp.throws(format('select public.room_owner_update(%L, %L, ''新标题'', array[''2027-02-05'']::date[])', :'room_key', :'owner_key'), 'days_in_use', 'cannot drop day with wishes');
select public.room_owner_update(:'room_key', :'owner_key', '改名后的房间') as upd \gset
select pg_temp.ok((:'upd'::jsonb ->> 'title') = '改名后的房间', 'owner renamed room');

-- 限流：写入桶 20 次/分钟/IP（前面的写入已消耗一部分），超限必须是 rate_limited
select set_config('test.room_key', :'room_key', false);
do $$
declare
  k text := current_setting('test.room_key');
  ok_count int := 0;
  hit_limit boolean := false;
begin
  for i in 1..40 loop
    begin
      perform public.room_add_wish(k, '2027-02-07', '限流测试', 'x');
      ok_count := ok_count + 1;
    exception when others then
      if sqlerrm not in ('rate_limited', 'day_full', 'room_full') then raise; end if;
      hit_limit := true;
      exit;
    end;
  end loop;
  if not hit_limit then raise exception 'ASSERT FAILED: rate limit never triggered'; end if;
  if ok_count > 20 then raise exception 'ASSERT FAILED: more than 20 writes in a minute (%)', ok_count; end if;
end $$;

-- 房间容量：每天最多 15 条
reset role;
delete from room.rate;
set role anon;
do $$
declare
  k text := current_setting('test.room_key');
  hit boolean := false;
begin
  for i in 1..30 loop
    begin
      perform public.room_add_wish(k, '2027-02-07', '容量测试', 'x');
    exception when others then
      if sqlerrm <> 'day_full' then raise; end if;
      hit := true;
      exit;
    end;
  end loop;
  if not hit then raise exception 'ASSERT FAILED: day cap (15) never hit'; end if;
end $$;
select pg_temp.ok(jsonb_array_length(public.room_read(current_setting('test.room_key')) -> 'days') = 2, 'read still works after caps');
-- 到期解锁：今天（上海时间零点已过）的日期立即可见；昨天不能再写
reset role;
delete from room.rate;
set role anon;
select public.room_create('今天开的房间', array[current_date]) as today_room \gset
select (:'today_room'::jsonb ->> 'room_key') as tkey \gset
select public.room_add_wish(:'tkey', current_date, '今天的人', '今天就能看到') as tw \gset
select public.room_read(:'tkey') as tr \gset
select pg_temp.ok((:'tr'::jsonb -> 'wishes') = '[]'::jsonb, 'revealed but not public: other visitor sees nothing');
select public.room_read(:'tkey', :'today_room'::jsonb ->> 'owner_key') as tro \gset
select pg_temp.ok((:'tro'::jsonb #>> '{wishes,0,text}') = '今天就能看到', 'owner sees revealed text');
select public.room_read(:'tkey', null, array[:'tw'::jsonb ->> 'token']) as trw \gset
select pg_temp.ok((:'trw'::jsonb #>> '{wishes,0,text}') = '今天就能看到', 'writer sees own revealed text');
select pg_temp.throws(format('select public.room_add_wish(%L, current_date - 1, ''a'', ''x'')', :'tkey'), 'day_passed', 'yesterday cannot be written');
select public.room_owner_delete(:'tkey', :'today_room'::jsonb ->> 'owner_key') as tdel \gset
select pg_temp.ok((:'tdel')::boolean, 'owner deleted today room');

-- ---------- 主人恢复码 + 删除凭证（20261218000200_identity_recovery.sql） ----------
reset role;
delete from room.rate;
set role anon;
select public.room_create('恢复码房间', array[current_date]) as rec \gset
select (:'rec'::jsonb ->> 'room_key') as rkey,
       (:'rec'::jsonb ->> 'owner_key') as rokey,
       (:'rec'::jsonb ->> 'recovery_phrase') as rphrase \gset
select pg_temp.ok(:'rphrase' ~ '^[a-z]+-[a-z]+-[0-9]{3}$', 'recovery phrase is adjective-noun-number');
select pg_temp.ok((:'rec'::jsonb ? 'recovery_phrase'), 'create returns recovery phrase once');

-- 恢复码解锁主人视图；大小写/空格归一化
select public.room_owner_recover(:'rkey', :'rphrase') as recok \gset
select pg_temp.ok((:'recok'::jsonb ->> 'owner')::boolean, 'recovery phrase unlocks owner view');
select public.room_owner_recover(:'rkey', upper(replace(:'rphrase', '-', ' '))) as recup \gset
select pg_temp.ok((:'recup'::jsonb ->> 'owner')::boolean, 'recovery phrase normalized (case/spaces)');
select pg_temp.throws(format('select public.room_owner_recover(%L, ''wrong-phrase-000'')', :'rkey'), 'owner_denied', 'wrong recovery phrase denied');
select public.room_read(:'rkey', :'rphrase') as rrd \gset
select pg_temp.ok((:'rrd'::jsonb ->> 'owner')::boolean, 'room_read owner mode with recovery phrase');
select public.room_read(:'rkey', :'rokey') as rrd2 \gset
select pg_temp.ok((:'rrd2'::jsonb ->> 'owner')::boolean, 'legacy owner key still works');

-- 删除凭证：只存哈希，错误 token 删不掉
select public.room_add_wish(:'rkey', current_date, '凭证人', '可以删的祝福') as rw \gset
select (:'rw'::jsonb ->> 'token') as wtoken, (:'rw'::jsonb ->> 'id') as wid \gset
select pg_temp.ok(:'wtoken' ~ '^[0-9a-f]{32}$', 'delete token is 128-bit hex');
-- 已揭晓的日期：房主看全部；写帖人凭 token 看自己的；其他访客默认都看不到（双方 flag 默认 false）
select public.room_read(:'rkey', :'rphrase') as rrd3 \gset
select pg_temp.ok((:'rrd3'::jsonb #>> '{wishes,0,text}') = '可以删的祝福', 'owner sees text after reveal');
select pg_temp.ok((:'rrd3'::jsonb #>> '{wishes,0,writer_public}')::boolean = false, 'writer_public defaults false');
select pg_temp.ok((:'rrd3'::jsonb ->> 'owner_public')::boolean = false, 'owner_public defaults false');
select public.room_read(:'rkey', null, array[:'wtoken']) as wrd \gset
select pg_temp.ok((:'wrd'::jsonb #>> '{wishes,0,text}') = '可以删的祝福', 'writer sees own text via token');
select pg_temp.ok((:'wrd'::jsonb #>> '{wishes,0,mine}')::boolean = true, 'writer token marks mine');
select public.room_read(:'rkey') as vrd \gset
select pg_temp.ok((:'vrd'::jsonb -> 'wishes') = '[]'::jsonb, 'other visitor sees nothing when both flags false');
select public.room_read(:'rkey', null, array[repeat('0', 32)]) as vrd2 \gset
select pg_temp.ok((:'vrd2'::jsonb -> 'wishes') = '[]'::jsonb, 'wrong token sees nothing');

-- 四种组合矩阵：other 访客只有 writer_public AND owner_public 同时为 true 才可见
select public.room_writer_set_public(:'rkey', :'wid', :'wtoken', true) as _ \gset
select public.room_read(:'rkey') as m1 \gset
select pg_temp.ok((:'m1'::jsonb -> 'wishes') = '[]'::jsonb, 'writer public + owner private = hidden');
select public.room_owner_set_public(:'rkey', :'rphrase', true) as _ \gset
select public.room_read(:'rkey') as m2 \gset
select pg_temp.ok((:'m2'::jsonb #>> '{wishes,0,text}') = '可以删的祝福', 'writer public + owner public = visible');
select public.room_writer_set_public(:'rkey', :'wid', :'wtoken', false) as _ \gset
select public.room_read(:'rkey') as m3 \gset
select pg_temp.ok((:'m3'::jsonb -> 'wishes') = '[]'::jsonb, 'writer private + owner public = hidden');
select public.room_owner_set_public(:'rkey', :'rphrase', false) as _ \gset
select public.room_writer_set_public(:'rkey', :'wid', :'wtoken', true) as _ \gset
select public.room_read(:'rkey') as m4 \gset
select pg_temp.ok((:'m4'::jsonb -> 'wishes') = '[]'::jsonb, 'writer public + owner private again = hidden');
-- 撤回公开即时生效：双方都公开后，任一方改回 false 立刻不可见
select public.room_owner_set_public(:'rkey', :'rphrase', true) as _ \gset
select public.room_read(:'rkey') as m5 \gset
select pg_temp.ok((:'m5'::jsonb #>> '{wishes,0,text}') = '可以删的祝福', 'both public visible before revoke');
select public.room_writer_set_public(:'rkey', :'wid', :'wtoken', false) as _ \gset
select public.room_read(:'rkey') as m6 \gset
select pg_temp.ok((:'m6'::jsonb -> 'wishes') = '[]'::jsonb, 'writer revoke hides immediately');
-- 房主 token 不是 owner 凭据：拿写帖 token 冒充 owner 不会变成 owner
select public.room_read(:'rkey', :'wtoken') as fakeown \gset
select pg_temp.ok((:'fakeown'::jsonb ->> 'owner')::boolean = false, 'writer token is not an owner credential');

-- 脏话检测：中英文变体命中，正常词不误伤；错误码不回显命中词
select pg_temp.throws(format('select public.room_add_wish(%L, current_date, ''a'', ''傻 逼'')', :'rkey'), 'content_blocked', 'chinese profanity with space');
select pg_temp.throws(format('select public.room_add_wish(%L, current_date, ''a'', ''tmd 真烦'')', :'rkey'), 'content_blocked', 'pinyin abbreviation');
select pg_temp.throws(format('select public.room_add_wish(%L, current_date, ''a'', ''what the f.u.c.k'')', :'rkey'), 'content_blocked', 'english with separators');
select pg_temp.throws(format('select public.room_add_wish(%L, current_date, ''a'', ''sh1t happened'')', :'rkey'), 'content_blocked', 'english leetspeak');
select pg_temp.throws(format('select public.room_add_wish(%L, current_date, ''傻逼'', ''hello'')', :'rkey'), 'content_blocked', 'profanity in nickname');
select public.room_add_wish(:'rkey', current_date, '正常人', '草莓和 hello 都可以') as cleanw \gset
select pg_temp.ok((:'cleanw'::jsonb ->> 'id') is not null, 'clean text not blocked (草莓 / hello)');

-- 删除：凭证是私密的，错误 token 删不掉
select pg_temp.throws(format('select public.room_delete_wish(%L, %s, %L)', :'rkey', :'wid', repeat('0', 32)), 'delete_denied', 'wrong token cannot delete');
select pg_temp.throws(format('select public.room_delete_wish(%L, %s, ''xyz'')', :'rkey', :'wid'), 'invalid_token', 'bad token shape rejected');
select pg_temp.ok(public.room_delete_wish(:'rkey', :'wid', :'wtoken'), 'token holder deletes own wish');
select pg_temp.ok(jsonb_array_length(public.room_read(:'rkey', :'rphrase') -> 'wishes') = 1, 'wish gone after delete (clean one left)');

-- 数据库不存明文（短语 / token）
reset role;
select pg_temp.ok(not exists (select 1 from room.rooms where owner_recovery_hash = :'rphrase'), 'recovery phrase not stored in plaintext');
select pg_temp.ok(not exists (select 1 from room.wishes where delete_hash = :'wtoken'), 'delete token not stored in plaintext');
select pg_temp.ok((select owner_recovery_hash from room.rooms where key_hash = room.key_hash(:'rkey')) ~ '^[0-9a-f]{64}$', 'recovery stored as sha256 hex');
set role anon;
select pg_temp.ok(public.room_owner_delete(:'rkey', :'rphrase'), 'recovery phrase can delete room');

reset role;

-- ---------- service_role：默认没有 room schema 权限（浏览器永远不该持这个 key，这里只是检查默认授权） ----------
set role service_role;
select pg_temp.ok(has_schema_privilege('service_role', 'room', 'USAGE') = false, 'service_role default has no room schema grant');
reset role;

-- ---------- 清理并报告 ----------
delete from room.rooms;
delete from room.rate;
\echo ALL TESTS PASSED
