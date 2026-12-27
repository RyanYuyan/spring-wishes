-- ============================================================
-- 祝福储藏阁 · 好友找寻码可定位（补完这条链路）
-- 做什么：
--   1. room.find 增加第二凭证：32 位十六进制按储藏阁 key 查；
--      adjective-noun-number 形态的好友找寻码按 owner_recovery_hash 查。
--      （旧版 room_find_by_code 直接 room.find(找寻码)，而 room.find 只比对 key_hash，
--       两者不在同一哈希空间，所以那条链路永远报 room_not_found。）
--   2. 按找寻码查找时统一限速（每 IP 20 次 / 10 分钟），放在 room.find 里，
--      所有入口（room_read / room_find_by_code / …）一起受保护，防止穷举。
--   3. room_find_by_code 返回归一化后的找寻码本身 + 标题，前端拿它当 #r= 用。
--      找寻码只等价于「好友视图」：阁主操作仍然要过 room.owner_ok，不授予管理权。
-- 怎么用：在 20261223000100_owner_key_rotate.sql 之后，于 Supabase SQL Editor 整段执行一次（可重复执行）。
-- ============================================================

-- ---------- 房间定位：储藏阁 key 或 好友找寻码 ----------
-- ponytail: 找寻码约 21-bit 熵，靠上面的每 IP 限速兜底；
-- 想更强就换更长的词组（room.new_recovery），而不是加设备指纹。
create or replace function room.find(p_key text) returns room.rooms
language plpgsql volatile
set search_path = ''
as $$
declare
  r room.rooms;
  v text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_key, '')));
begin
  if v ~ '^[0-9a-f]{32}$' then
    select * into r from room.rooms
     where key_hash = room.key_hash(v) and expires_at > now();
  elsif v ~ '^[a-z]{2,14}(-[a-z]{2,14})+-[0-9]{2,3}$' then
    perform room.check_rate('find|' || room.ip_tag(), 20, 600);
    -- ponytail: 找寻码只有 ~21-bit 熵，理论上会撞码；撞了取最新的阁，结果确定而非随机。
    select * into r from room.rooms
     where owner_recovery_hash = room.key_hash(room.recovery_norm(v)) and expires_at > now()
     order by created_at desc limit 1;
  end if;
  -- 不存在 / 过期 / 格式错误都同一个错，避免枚举提示。
  if r.id is null then
    raise exception 'room_not_found';
  end if;
  return r;
end $$;

-- ---------- 对外 RPC：好友找寻码 → 可用的 #r= 值 ----------
create or replace function public.room_find_by_code(p_find_code text) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  r room.rooms;
  v_code text := room.recovery_norm(p_find_code);
begin
  if v_code = '' then
    raise exception 'invalid_code';
  end if;
  r := room.find(v_code);
  -- room_key 字段沿用旧名，值是找寻码本身：前端放进 #r=，后续 RPC 由 room.find 解析。
  return jsonb_build_object('room_key', v_code, 'title', r.title);
end $$;

revoke all on function public.room_find_by_code(text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function public.room_find_by_code(text) to anon, authenticated';
  end if;
end $$;
