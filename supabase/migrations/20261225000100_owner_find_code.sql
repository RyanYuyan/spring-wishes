-- ============================================================
-- 祝福储藏阁 · 好友找寻码可由阁主随时取回 / 重新生成
-- 做什么：
--   1. room.rooms 增加 find_code 明文列，仅 SECURITY DEFINER 的阁主入口读取；
--      anon / authenticated 没有任何表权限，只在 RPC 返回。
--   2. 新创建的储藏阁同时保存 find_code 明文与哈希，room_create 仍只把明文返回一次。
--   3. public.room_owner_get_find_code(p_room_key, p_owner_key)：仅阁主可调用，
--      返回当前好友找寻码；旧阁若没有明文，返回 find_code: null + needs_rotate: true，
--      由前端提示「重新生成找寻码」。
--   4. public.room_owner_regenerate_find_code(p_room_key, p_owner_key)：仅阁主可调用，
--      生成新的好友找寻码，旧码立刻失效，返回新明文。
-- 怎么用：在已有全部迁移之后，于 Supabase SQL Editor 整段执行一次（可重复执行）。
-- ============================================================

alter table room.rooms add column if not exists find_code text;

-- 兼容旧库：把原本的 owner_recovery_hash 当作唯一已知找寻码的校验基准；
-- 新库直接由 room_create 写入 find_code。
create or replace function public.room_create(p_title text, p_days date[]) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_title text;
  v_days date[];
  v_room text;
  v_owner text;
  v_recovery text;
begin
  perform room.check_rate('create|' || room.ip_tag(), 5, 3600);
  v_title := room.require_text(p_title, 'title', 30);
  v_days := room.clean_days(p_days);

  v_room := pg_catalog.substr(
    pg_catalog.replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 1, 32);
  v_owner := pg_catalog.substr(
    pg_catalog.replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 1, 32);
  v_recovery := room.new_recovery();

  insert into room.rooms (key_hash, owner_hash, owner_recovery_hash, find_code, title, days)
  values (room.key_hash(v_room), room.key_hash(v_owner), room.key_hash(v_recovery), v_recovery, v_title, v_days);

  return jsonb_build_object(
    'room_key', v_room,
    'owner_key', v_owner,
    'recovery_phrase', v_recovery,
    'title', v_title,
    'days', to_jsonb(v_days)
  );
end $$;

-- 仅阁主可取回当前好友找寻码；旧阁（只有哈希）返回 needs_rotate = true。
create or replace function public.room_owner_get_find_code(p_room_key text, p_owner_key text) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  r room.rooms;
begin
  r := room.find(p_room_key);
  if not room.owner_ok(r, p_owner_key) then
    raise exception 'owner_denied';
  end if;
  return jsonb_build_object(
    'find_code', r.find_code,
    'needs_rotate', r.find_code is null
  );
end $$;

-- 仅阁主可重新生成好友找寻码：旧码立刻失效，新码返回一次并保存。
create or replace function public.room_owner_regenerate_find_code(p_room_key text, p_owner_key text) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  r room.rooms;
  v_code text;
begin
  r := room.find(p_room_key);
  if not room.owner_ok(r, p_owner_key) then
    raise exception 'owner_denied';
  end if;
  v_code := room.new_recovery();
  update room.rooms
     set find_code = v_code,
         owner_recovery_hash = room.key_hash(room.recovery_norm(v_code))
   where id = r.id;
  return jsonb_build_object('find_code', v_code);
end $$;

revoke all on function public.room_owner_get_find_code(text, text) from public;
revoke all on function public.room_owner_regenerate_find_code(text, text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function public.room_owner_get_find_code(text, text) to anon, authenticated';
    execute 'grant execute on function public.room_owner_regenerate_find_code(text, text) to anon, authenticated';
  end if;
end $$;
