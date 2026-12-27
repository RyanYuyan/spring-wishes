-- ============================================================
-- 春节寄语 · 红包储藏阁：平铺列表 + 未揭晓整条过滤 + 日期 A/B 暴露
-- 做什么：在 20261218000400_public_visibility.sql 之上追加：
--   1. 日期属于每个红包：写红包不再要求日期在 rooms.days 白名单里（该列降级为历史兼容）。
--   2. room_read 返回平铺的「已揭晓红包列表」；未揭晓的红包整条不返回，而不是正文置 null。
--   3. 未揭晓日期的暴露由写红包的人决定（date_public，默认 false）：
--        - false：阁主和其他访客在揭晓前都不知道这条存在；
--        - true ：阁主揭晓前只看到封存条目、日期、发送意图，看不到正文；其他访客始终看不到。
--      揭晓后：写帖人（凭私密 token）与阁主看正文；其他访客需 writer_public AND owner_public。
--   4. 确认码不是 owner 凭据，也不返回任何未揭晓正文（本 migration 不引入确认码接口）。
--
-- 怎么用：在已有 migration 之后，于 Supabase SQL Editor 整段执行一次（可重复执行）。
-- ============================================================

-- ---------- 列：日期是否对阁主暴露（写红包的人决定） ----------
alter table room.wishes add column if not exists date_public boolean not null default false;

-- ---------- 读取：平铺列表；未揭晓整条过滤 ----------
drop function if exists public.room_read(text, text, text[]);
create or replace function public.room_read(
  p_room_key text, p_owner_key text default null, p_view_tokens text[] default null
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  r room.rooms;
  v_owner boolean := false;
  v_hashes text[];
  v_now timestamptz := now();
  v_wishes jsonb;
  v_sealed jsonb;
begin
  r := room.find(p_room_key);
  if p_owner_key is not null then
    v_owner := room.owner_ok(r, p_owner_key);
  end if;
  select coalesce(array_agg(room.key_hash(t)), '{}') into v_hashes
    from pg_catalog.unnest(coalesce(p_view_tokens, '{}'::text[])) t
   where t ~ '^[0-9a-f]{32}$';

  -- 已揭晓：日期到点，且按身份可见。
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', w.id, 'day', w.day, 'nickname', w.nickname, 'text', w.body, 'at', w.created_at,
           'mine', w.delete_hash = any(v_hashes),
           'writer_public', w.writer_public
         ) order by w.day, w.created_at), '[]'::jsonb)
    into v_wishes
    from room.wishes w
   where w.room_id = r.id
     and ((w.day + time '00:00') at time zone 'Asia/Shanghai') <= v_now
     -- 阁主全部；写帖人自己的；其他访客必须双方都公开（AND）。
     and (v_owner
          or w.delete_hash = any(v_hashes)
          or (r.owner_public and w.writer_public));

  -- 未揭晓：整条只对「阁主 + 写帖人暴露了日期」或写帖人本人返回，且只有日期/时间，没有正文。
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', w.id, 'day', w.day, 'at', w.created_at, 'mine', w.delete_hash = any(v_hashes)
         ) order by w.day, w.created_at), '[]'::jsonb)
    into v_sealed
    from room.wishes w
   where w.room_id = r.id
     and ((w.day + time '00:00') at time zone 'Asia/Shanghai') > v_now
     and ((v_owner and w.date_public) or w.delete_hash = any(v_hashes));

  return jsonb_build_object(
    'title', r.title,
    'now', v_now,
    'owner', v_owner,
    'owner_public', r.owner_public,
    'wishes', v_wishes,
    'sealed', v_sealed,
    'days', to_jsonb(r.days)
  );
end $$;

-- ---------- 写红包：日期独立，不再查房间日期白名单 ----------
drop function if exists public.room_add_wish(text, date, text, text, boolean);
create or replace function public.room_add_wish(
  p_room_key text, p_day date, p_nickname text, p_text text,
  p_public boolean default false, p_date_public boolean default false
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

  insert into room.wishes (room_id, day, nickname, body, delete_hash, writer_public, date_public)
  values (r.id, p_day, v_name, v_text, room.key_hash(v_token), coalesce(p_public, false), coalesce(p_date_public, false))
  returning id, created_at into v_id, v_at;

  return jsonb_build_object('id', v_id, 'at', v_at, 'token', v_token);
end $$;

-- ---------- 写帖人：改自己这条的公开设置（正文公开 / 日期暴露） ----------
drop function if exists public.room_writer_set_public(text, bigint, text, boolean);
create or replace function public.room_writer_set_public(
  p_room_key text, p_wish_id bigint, p_token text,
  p_public boolean default null, p_date_public boolean default null
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  r room.rooms;
begin
  r := room.find(p_room_key);
  if p_token is null or p_token !~ '^[0-9a-f]{32}$' then
    raise exception 'invalid_token';
  end if;
  perform room.check_rate('del|' || r.id || '|' || room.ip_tag(), 20, 60);
  update room.wishes w
     set writer_public = coalesce(p_public, w.writer_public),
         date_public = coalesce(p_date_public, w.date_public)
   where w.id = p_wish_id and w.room_id = r.id and w.delete_hash = room.key_hash(p_token);
  if not found then
    raise exception 'delete_denied';
  end if;
  return true;
end $$;

-- ---------- 权限：仍是 SECURITY DEFINER + anon grant ----------
revoke all on function public.room_read(text, text, text[]) from public;
revoke all on function public.room_add_wish(text, date, text, text, boolean, boolean) from public;
revoke all on function public.room_writer_set_public(text, bigint, text, boolean, boolean) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function public.room_read(text, text, text[]) to anon, authenticated';
    execute 'grant execute on function public.room_add_wish(text, date, text, text, boolean, boolean) to anon, authenticated';
    execute 'grant execute on function public.room_writer_set_public(text, bigint, text, boolean, boolean) to anon, authenticated';
  end if;
end $$;
