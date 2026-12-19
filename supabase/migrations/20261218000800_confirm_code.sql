-- ============================================================
-- 红包储藏阁 · 6 位易读确认码：阁主批准 / 拒绝
-- 做什么：在 20261218000700_write_policy.sql 之上追加：
--   1. 服务端生成 6 位易读码（字母表去掉 0/O/1/I/L），明文只在 room_add_wish 的响应里返回一次；
--      数据库只存 sha256。写帖人把它保存在本机 localStorage，转给阁主。
--   2. room_review_wish(room_key, owner_key, code, approve)：阁主凭 owner key/恢复码输入码，
--      批准或拒绝。一次性状态转移（只有 pending 能被处理），响应只有 {status}，绝不返回正文。
--   3. 码只是审核回执：不是阁主凭据，不能登录、不能改储藏阁、不能预览正文。错误码统一为
--      invalid_code（不告诉调用者码是否存在过），并做每 IP / 每储藏阁限速。
--
-- 怎么用：在已有 migration 之后，于 Supabase SQL Editor 整段执行一次（可重复执行）。
-- ============================================================

-- ---------- 列 ----------
alter table room.wishes add column if not exists confirm_hash text;
create index if not exists wishes_confirm_idx on room.wishes (room_id, confirm_hash);

-- ---------- 确认码：归一化、生成 ----------

-- 归一化：去掉分隔符、转大写（用户抄码时常带空格或横线）。
create or replace function room.confirm_norm(p_code text) returns text
language sql immutable
set search_path = ''
as $$
  select pg_catalog.upper(
           pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_code, '')), '[^0-9A-Za-z]', '', 'g'))
$$;

-- 6 位易读码：字母表去掉 0/O/1/I/L，用 UUID 的十六进制字节取值。
-- ponytail: 256 % 31 有轻微取模偏差；码只是短时审核回执（一次性 + 限速），不需要均匀随机。
create or replace function room.new_confirm_code() returns text
language plpgsql volatile
set search_path = ''
as $$
declare
  alphabet text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  h text := pg_catalog.replace(gen_random_uuid()::text, '-', '');
  v text := '';
  n int;
begin
  for i in 1..6 loop
    n := ('x' || pg_catalog.substr(h, i * 2 - 1, 2))::bit(8)::int;
    v := v || pg_catalog.substr(alphabet, 1 + (n % pg_catalog.length(alphabet)), 1);
  end loop;
  return v;
end $$;

-- ---------- 写红包：approval 模式下返回一次性确认码 ----------
drop function if exists public.room_add_wish(text, date, text, text, boolean, boolean);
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
  v_text := room.require_text(p_text, 'text', 1500);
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

-- ---------- 阁主：按确认码批准/拒绝（一次性；响应只有状态，没有正文） ----------
create or replace function public.room_review_wish(
  p_room_key text, p_owner_key text, p_code text, p_approve boolean
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  r room.rooms;
  v_code text;
  v_status text;
begin
  r := room.find(p_room_key);
  if not room.owner_ok(r, p_owner_key) then
    raise exception 'owner_denied';
  end if;
  perform room.check_rate('review|' || r.id || '|' || room.ip_tag(), 20, 60);
  perform room.check_rate('reviewroom|' || r.id, 60, 60);
  v_code := room.confirm_norm(p_code);
  -- 与生成用的字母表一致：6 位，且不含 0/O/1/I/L。
  if v_code !~ '^[2-9A-HJ-KM-NP-Z]{6}$' then
    raise exception 'invalid_code';
  end if;
  update room.wishes w
     set status = case when coalesce(p_approve, false) then 'approved' else 'rejected' end
   where w.room_id = r.id and w.confirm_hash = room.key_hash(v_code) and w.status = 'pending'
   returning w.status into v_status;
  -- 错误码与已处理统一：不告诉调用者码是否存在过。
  if v_status is null then
    raise exception 'invalid_code';
  end if;
  return jsonb_build_object('status', v_status);
end $$;

-- ---------- 权限：仍是 SECURITY DEFINER + anon grant ----------
revoke all on function public.room_add_wish(text, date, text, text, boolean, boolean) from public;
revoke all on function public.room_review_wish(text, text, text, boolean) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function public.room_add_wish(text, date, text, text, boolean, boolean) to anon, authenticated';
    execute 'grant execute on function public.room_review_wish(text, text, text, boolean) to anon, authenticated';
  end if;
end $$;
