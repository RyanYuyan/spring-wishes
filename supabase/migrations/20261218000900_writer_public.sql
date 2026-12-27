-- ============================================================
-- 红包储藏阁 · 写帖人公开 RPC（严格受限）
-- 做什么：在 20261218000800_confirm_code.sql 之上恢复一个最小写帖人接口：
--   * 仅已揭晓（上海时间零点已过）后可用；
--   * 仅允许设置 writer_public；
--   * 不能改日期、不能删除、不能改 date_public。
-- 凭据仍是写红包时返回的私密 token（128-bit，只存哈希）。
--
-- 怎么用：在已有 migration 之后，于 Supabase SQL Editor 整段执行一次（可重复执行）。
-- ============================================================

-- 旧的 5 参数版本（可改 writer_public + date_public）必须消失。
drop function if exists public.room_writer_set_public(text, bigint, text, boolean, boolean);

create or replace function public.room_writer_set_public(
  p_room_key text, p_wish_id bigint, p_token text, p_public boolean
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  r room.rooms;
  v_day date;
begin
  r := room.find(p_room_key);
  if p_token is null or p_token !~ '^[0-9a-f]{32}$' then
    raise exception 'invalid_token';
  end if;
  perform room.check_rate('del|' || r.id || '|' || room.ip_tag(), 20, 60);
  select w.day into v_day from room.wishes w
   where w.id = p_wish_id and w.room_id = r.id and w.delete_hash = room.key_hash(p_token);
  if v_day is null then
    raise exception 'delete_denied';
  end if;
  if ((v_day + time '00:00') at time zone 'Asia/Shanghai') > now() then
    raise exception 'not_revealed';
  end if;
  update room.wishes w
     set writer_public = coalesce(p_public, false)
   where w.id = p_wish_id and w.room_id = r.id and w.delete_hash = room.key_hash(p_token);
  return true;
end $$;

revoke all on function public.room_writer_set_public(text, bigint, text, boolean) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function public.room_writer_set_public(text, bigint, text, boolean) to anon, authenticated';
  end if;
end $$;
