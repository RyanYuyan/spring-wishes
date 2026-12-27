-- ============================================================
-- 祝福储藏阁 · 阁主 key 轮换（启用新阁主链接）
-- 做什么：在 20261219001000_stranger_mask.sql 之上：
--   1. room.owner_ok 只认阁主 key（owner_hash），不再把好友找寻码/恢复短语当阁主凭证；
--      失败仍计入限速。
--   2. room_owner_recover 用阁主 key 核实身份（阁主链接自带 key，换设备也能进阁主视图）。
--   3. room_owner_rotate：校验当前阁主 key，生成新的 32 字节随机 key，更新 owner_hash，
--      只返回一次新 key；旧阁主链接立刻失效。
--   4. room_create 新建的阁主 key 统一为 32 字节随机十六进制，与房间 key 各自独立生成。
--
-- 怎么用：在已有 migration 之后，于 Supabase SQL Editor 整段执行一次（可重复执行）。
-- ============================================================

-- ---------- 阁主校验：只认 owner key ----------
create or replace function room.owner_ok(r room.rooms, p_key text) returns boolean
language plpgsql volatile
set search_path = ''
as $$
begin
  if p_key is null or p_key = '' then
    return false;
  end if;
  if room.key_hash(p_key) = r.owner_hash then
    return true;
  end if;
  -- 失败计数：每 IP 10 次/10 分钟，每房间 30 次/小时（换 IP 也绕不过房间桶）。
  perform room.check_rate('owner|' || r.id || '|' || room.ip_tag(), 10, 600);
  perform room.check_rate('ownerroom|' || r.id, 30, 3600);
  return false;
end $$;

-- 核实阁主链接里的凭证；成功只表示「是阁主」，不改任何数据。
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

-- ---------- 启用新链接：轮换阁主 key ----------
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
  -- 32 字节随机 key（两次 UUID 拼成 64 位十六进制），与房间 key 各自独立生成。
  v_new := pg_catalog.replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  update room.rooms set owner_hash = room.key_hash(v_new) where id = r.id;
  return jsonb_build_object('owner_key', v_new);
end $$;

-- ---------- 新建储藏阁：阁主 key 也是 32 字节随机值 ----------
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

  insert into room.rooms (key_hash, owner_hash, owner_recovery_hash, title, days)
  values (room.key_hash(v_room), room.key_hash(v_owner), room.key_hash(v_recovery), v_title, v_days);

  return jsonb_build_object(
    'room_key', v_room,
    'owner_key', v_owner,
    'recovery_phrase', v_recovery,
    'title', v_title,
    'days', to_jsonb(v_days)
  );
end $$;

-- ---------- 权限 ----------
revoke all on function public.room_owner_recover(text, text) from public;
revoke all on function public.room_owner_rotate(text, text) from public;
revoke all on function public.room_create(text, date[]) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function public.room_owner_recover(text, text) to anon, authenticated';
    execute 'grant execute on function public.room_owner_rotate(text, text) to anon, authenticated';
    execute 'grant execute on function public.room_create(text, date[]) to anon, authenticated';
  end if;
end $$;
