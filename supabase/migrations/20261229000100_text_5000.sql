-- ============================================================
-- 春节寄语 · 祝福正文上限 1500 → 5000 字（20261229）
-- 做什么：把数据库端 room_add_wish 的正文长度上限从 1500 提到 5000。
--   * 唯一运行入口 public.room_add_wish(text, date, text, text, boolean, boolean)
--     的签名不变（仍为 6 参数），只把 room.require_text 的 p_max 改为 5000。
--   * 前端三页 maxlength / MAX_TEXT / 计数器 0/5000 的对应修改另行提交；
--     本 SQL 单独执行即可先放开服务端写入上限，旧数据不受影响。
--
-- 怎么用：Supabase SQL Editor 整段执行一次（可重复执行）。
-- ============================================================

create or replace function public.room_add_wish(
  p_room_key text, p_day date, p_nickname text, p_text text,
  p_public boolean default false, p_date_public boolean default true
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  r room.rooms;
  v_name text;
  v_text text;
  v_id bigint;
  v_at timestamptz;
  v_token text;
  v_code text;
  v_status text;
begin
  r := room.find(p_room_key);
  if p_day is null then
    raise exception 'missing_day';
  end if;
  if p_day < room.today() then
    raise exception 'day_passed';
  end if;
  if p_day > room.today() + 400 then
    raise exception 'day_out_of_range';
  end if;
  v_name := room.require_text(p_nickname, 'nickname', 20);
  -- 5000 字（按字符数，中文/emoji 均计 1 字）
  v_text := room.require_text(p_text, 'text', 5000);
  if room.profanity_hit(v_name) or room.profanity_hit(v_text) then
    raise exception 'content_blocked';
  end if;
  perform room.check_rate('write|' || r.id || '|' || room.ip_tag(), 20, 60);
  perform room.check_rate('room|' || r.id, 60, 60);

  perform pg_advisory_xact_lock(hashtext(r.id::text));

  if (select count(*) from room.wishes w where w.room_id = r.id) >= 120 then
    raise exception 'room_full';
  end if;
  if (select count(*) from room.wishes w where w.room_id = r.id and w.day = p_day) >= 15 then
    raise exception 'day_full';
  end if;

  v_token := pg_catalog.substr(
    encode(pg_catalog.sha256(pg_catalog.convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex'),
    1, 32);
  if r.write_policy = 'approval' then
    v_code := room.new_confirm_code();
    v_status := 'pending';
  else
    v_code := null;
    v_status := 'approved';
  end if;

  insert into room.wishes (room_id, day, nickname, body, delete_hash, writer_public, date_public, status, confirm_hash)
  values (r.id, p_day, v_name, v_text, room.key_hash(v_token), coalesce(p_public, false),
          coalesce(p_date_public, true), v_status,
          case when v_code is null then null else room.key_hash(v_code) end)
  returning id, created_at into v_id, v_at;

  return jsonb_build_object(
    'id', v_id, 'at', v_at, 'token', v_token, 'status', v_status, 'confirm_code', v_code
  );
end $$;

revoke all on function public.room_add_wish(text, date, text, text, boolean, boolean) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function public.room_add_wish(text, date, text, text, boolean, boolean) to anon, authenticated';
  end if;
end $$;
