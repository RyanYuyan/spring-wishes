-- ============================================================
-- 祝福储藏阁 · 轮换与好友找寻码：线上可重复执行的补齐迁移
-- 做什么：在未知是否跑过 20261223000300_owner_ok_findcode_guard.sql / 20261225000100_owner_find_code.sql 的线上库上，
--   把「启用新链接」与「好友找寻码可复现获取」补到当前终态（可重复执行、不改旧迁移）：
--     1. room.owner_ok：只认 owner_hash，显式拒绝好友找寻码形态，不消耗限速额度
--        （若漏跑 20261223000100/23000300，此处一并修正）。
--     2. public.room_owner_recover / room_owner_rotate / room_create：
--        统一为 64 位十六进制阁主 key，room_create 同时保存好友找寻码明文 find_code。
--     3. public.room_owner_get_find_code / room_owner_regenerate_find_code：
--        仅阁主可调用；旧阁没有明文时提示重新生成，旧码立刻失效。
--     4. public.room_owner_rotate / regenerate_find_code 同步维护 find_code 与
--        owner_recovery_hash，避免出现「轮换后好友找不到储藏阁」。
-- 怎么用：在 Supabase SQL Editor 整段执行一次（可重复执行）。
-- ============================================================

alter table room.rooms add column if not exists find_code text;

-- ---------- 阁主校验：只认 64 位 owner key，好友找寻码一律拒绝 ----------
create or replace function room.owner_ok(r room.rooms, p_key text) returns boolean
language plpgsql volatile
set search_path = ''
as $$
begin
  if p_key is null or p_key = '' then
    return false;
  end if;
  -- 好友找寻码只用于定位储藏阁，绝不能当阁主凭证；拒绝时不消耗限速额度。
  if room.recovery_norm(p_key) ~ '^[a-z]{2,14}(-[a-z]{2,14})+-[0-9]{2,3}$' then
    return false;
  end if;
  if room.key_hash(p_key) = r.owner_hash then
    return true;
  end if;
  perform room.check_rate('owner|' || r.id || '|' || room.ip_tag(), 10, 600);
  perform room.check_rate('ownerroom|' || r.id, 30, 3600);
  return false;
end $$;

-- ---------- 核实阁主链接里的凭证 ----------
create or replace function public.room_owner_recover(p_room_key text, p_recovery text) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  r room.rooms;
begin
  r := room.find(p_room_key);
  if not room.owner_ok(r, p_recovery) then
    raise exception 'owner_denied';
  end if;
  return jsonb_build_object('title', r.title, 'owner', true);
end $$;

-- ---------- 新建储藏阁：保存 find_code 明文（仅 SECURITY DEFINER 可见） ----------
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
  v_owner := pg_catalog.replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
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

-- ---------- 启用新链接：生成新的 64 位阁主 key，旧链接立刻失效 ----------
create or replace function public.room_owner_rotate(p_room_key text, p_owner_key text) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  r room.rooms;
  v_new text;
begin
  r := room.find(p_room_key);
  if not room.owner_ok(r, p_owner_key) then
    raise exception 'owner_denied';
  end if;
  v_new := pg_catalog.replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  update room.rooms set owner_hash = room.key_hash(v_new) where id = r.id;
  return jsonb_build_object('owner_key', v_new);
end $$;

-- ---------- 阁主取回当前好友找寻码；旧阁（只有哈希）提示重新生成 ----------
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

-- ---------- 阁主重新生成好友找寻码：旧码立刻失效，新码生效 ----------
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

-- ---------- 权限：anon 只能调 RPC，room 表严格不可读 ----------
revoke all on function public.room_owner_recover(text, text) from public;
revoke all on function public.room_owner_rotate(text, text) from public;
revoke all on function public.room_create(text, date[]) from public;
revoke all on function public.room_owner_get_find_code(text, text) from public;
revoke all on function public.room_owner_regenerate_find_code(text, text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function public.room_owner_recover(text, text) to anon, authenticated';
    execute 'grant execute on function public.room_owner_rotate(text, text) to anon, authenticated';
    execute 'grant execute on function public.room_create(text, date[]) to anon, authenticated';
    execute 'grant execute on function public.room_owner_get_find_code(text, text) to anon, authenticated';
    execute 'grant execute on function public.room_owner_regenerate_find_code(text, text) to anon, authenticated';
  end if;
end $$;
