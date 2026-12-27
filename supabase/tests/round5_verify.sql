-- 本轮补齐迁移验证：线上缺 20261223000300/20261225000100 的场景 + 完整迁移场景
-- 覆盖：新阁 find_code 明文只由 RPC 返回；旧阁 needs_rotate / 重新生成；
--       轮换后旧阁主 key 失效、新 key 生效、好友找寻码仍可定位。
\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = warning;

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

-- 限速表清空：同一个测试库可以反复跑
delete from room.rate;

-- 模拟线上旧阁（有 owner_recovery_hash，find_code 为空）
select public.room_create('线上旧阁', array[current_date]::date[]) as legacy \gset
select (:'legacy'::jsonb ->> 'room_key') as lkey,
       (:'legacy'::jsonb ->> 'owner_key') as lowner,
       (:'legacy'::jsonb ->> 'recovery_phrase') as lcode \gset
update room.rooms set find_code = null where key_hash = room.key_hash(:'lkey');

-- 旧阁：get_find_code 提示 needs_rotate，anon 不能直接读表
set role anon;
select pg_temp.ok((public.room_owner_get_find_code(:'lkey', :'lowner') ->> 'needs_rotate')::boolean, 'legacy room needs rotate');
select pg_temp.ok(public.room_owner_get_find_code(:'lkey', :'lowner') ->> 'find_code' is null, 'legacy room has no plaintext');
select pg_temp.throws(format('select public.room_owner_get_find_code(%L, %L)', :'lkey', :'lcode'), 'owner_denied', 'find code cannot get find code');
reset role;
select pg_temp.ok(has_schema_privilege('anon', 'room', 'USAGE') = false, 'anon has no room schema access');
select pg_temp.ok(has_table_privilege('anon', 'room.rooms', 'SELECT') = false, 'anon cannot read find_code column');
set role anon;

-- 旧阁重新生成：旧码失效、新码生效
select public.room_owner_regenerate_find_code(:'lkey', :'lowner') as lregen \gset
select (:'lregen'::jsonb ->> 'find_code') as lnewcode \gset
select pg_temp.ok(:'lnewcode' ~ '^[a-z]+-[a-z]+-[0-9]{3}$', 'regenerated code shape');
select pg_temp.ok((public.room_owner_get_find_code(:'lkey', :'lowner') ->> 'find_code') = :'lnewcode', 'get returns regenerated code');
select pg_temp.ok((public.room_find_by_code(:'lnewcode') ->> 'room_key') = :'lnewcode', 'new code locates room');
select pg_temp.throws(format('select public.room_find_by_code(%L)', :'lcode'), 'room_not_found', 'old find code invalid');

-- 新阁：建阁即存明文，可重复取回；轮换链接后旧 key 失效、新 key 生效、找寻码仍可定位
select public.room_create('新阁', array[current_date]::date[]) as nrec \gset
select (:'nrec'::jsonb ->> 'room_key') as nkey,
       (:'nrec'::jsonb ->> 'owner_key') as nowner,
       (:'nrec'::jsonb ->> 'recovery_phrase') as ncode \gset
select pg_temp.ok((public.room_owner_get_find_code(:'nkey', :'nowner') ->> 'find_code') = :'ncode', 'new room find code retrievable');
select pg_temp.ok(not (public.room_owner_get_find_code(:'nkey', :'nowner') ->> 'needs_rotate')::boolean, 'new room needs no rotate');
select public.room_owner_rotate(:'nkey', :'nowner') as nrot \gset
select (:'nrot'::jsonb ->> 'owner_key') as nnewowner \gset
select pg_temp.ok(:'nnewowner' ~ '^[0-9a-f]{64}$' and :'nnewowner' <> :'nowner', 'rotated owner key 64 hex and differs');
select pg_temp.throws(format('select public.room_owner_recover(%L, %L)', :'nkey', :'nowner'), 'owner_denied', 'old owner link denied');
select pg_temp.ok((public.room_owner_recover(:'nkey', :'nnewowner') ->> 'owner')::boolean, 'new owner link works');
select pg_temp.ok((public.room_read(:'nkey', :'nowner') ->> 'owner')::boolean = false, 'old owner key not owner in room_read');
select pg_temp.ok((public.room_read(:'nkey', :'nnewowner') ->> 'owner')::boolean = true, 'new owner key is owner in room_read');
select pg_temp.ok((public.room_owner_get_find_code(:'nkey', :'nnewowner') ->> 'find_code') = :'ncode', 'find code survives owner rotation');
select pg_temp.ok((public.room_find_by_code(:'ncode') ->> 'room_key') = :'ncode', 'friend can still locate after rotation');
select pg_temp.throws(format('select public.room_owner_get_find_code(%L, %L)', :'nkey', :'nowner'), 'owner_denied', 'old owner cannot get find code');

-- 清理
reset role;
delete from room.rooms;
delete from room.rate;
\echo ROUND5 MIGRATION CHECKS PASSED
