-- ============================================================
-- 红包储藏阁 · 阁主确认写策略（write_policy = open | approval）
-- 做什么：在 20261218000600_prd_alignment.sql 之上追加：
--   1. 储藏阁级 write_policy，默认 open；阁主可切换。
--   2. approval 模式下，访客送出的红包进入 pending：不算已揭晓，也不出现在任何人的墙和计数里。
--   3. room_read 增加 write_policy、阁主可见的 pending 计数、写帖人本机回执状态
--      （id/日期/状态，没有正文；被拒的正文也不返回）。
--   4. room_add_wish 在 approval 模式下只返回 pending 状态；确认码在下一支 migration。
--
-- 怎么用：在已有 migration 之后，于 Supabase SQL Editor 整段执行一次（可重复执行）。
-- ============================================================

-- ---------- 列 ----------
alter table room.rooms  add column if not exists write_policy text not null default 'open';
alter table room.wishes add column if not exists status text not null default 'approved';

-- ---------- 读取：已批准才算数；回执只给状态 ----------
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
  v_receipts jsonb;
begin
  r := room.find(p_room_key);
  if p_owner_key is not null then
    v_owner := room.owner_ok(r, p_owner_key);
  end if;
  select coalesce(array_agg(room.key_hash(t)), '{}') into v_hashes
    from pg_catalog.unnest(coalesce(p_view_tokens, '{}'::text[])) t
   where t ~ '^[0-9a-f]{32}$';

  -- 本机回执：只返回 id/日期/状态，正文永远不在这里（被拒的也不行）。
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', w.id, 'day', w.day, 'status', w.status, 'at', w.created_at
         ) order by w.created_at), '[]'::jsonb)
    into v_receipts
    from room.wishes w
   where w.room_id = r.id and w.delete_hash = any(v_hashes);

  -- 已揭晓：日期到点、已批准，且按身份可见。
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', w.id, 'day', w.day, 'nickname', w.nickname, 'text', w.body, 'at', w.created_at,
           'mine', w.delete_hash = any(v_hashes),
           'writer_public', w.writer_public
         ) order by w.day, w.created_at), '[]'::jsonb)
    into v_wishes
    from room.wishes w
   where w.room_id = r.id
     and w.status = 'approved'
     and ((w.day + time '00:00') at time zone 'Asia/Shanghai') <= v_now
     -- 阁主全部；写帖人自己的；其他访客必须双方都公开（AND）。
     and (v_owner
          or w.delete_hash = any(v_hashes)
          or (r.owner_public and w.writer_public));

  -- 未揭晓：正文整条不下发。阁主只收到总数或按日期数量；其他访客没有 sealed。
  select case
           when v_owner and not exists (
             select 1 from room.wishes w where w.room_id = r.id
               and w.status = 'approved'
               and ((w.day + time '00:00') at time zone 'Asia/Shanghai') > v_now and w.date_public
           ) then jsonb_build_object('count', (
             select count(*) from room.wishes w where w.room_id = r.id
               and w.status = 'approved'
               and ((w.day + time '00:00') at time zone 'Asia/Shanghai') > v_now
           ))
           when v_owner then jsonb_build_object('by_day', (
             select coalesce(jsonb_object_agg(w.day::text, c), '{}'::jsonb) from (
               select w.day, count(*) c from room.wishes w where w.room_id = r.id
                 and w.status = 'approved'
                 and ((w.day + time '00:00') at time zone 'Asia/Shanghai') > v_now and w.date_public
               group by w.day
             ) w
           ))
           else null end
    into v_sealed;

  return jsonb_build_object(
    'title', r.title,
    'now', v_now,
    'owner', v_owner,
    'owner_public', r.owner_public,
    'write_policy', r.write_policy,
    'pending', case when v_owner then (
      select count(*) from room.wishes w where w.room_id = r.id and w.status = 'pending'
    ) else null end,
    'wishes', v_wishes,
    'sealed', v_sealed,
    'receipts', v_receipts,
    'days', to_jsonb(r.days)
  );
end $$;

-- ---------- 写红包：approval 模式下进入 pending ----------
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
  v_status := case when r.write_policy = 'approval' then 'pending' else 'approved' end;

  insert into room.wishes (room_id, day, nickname, body, delete_hash, writer_public, date_public, status)
  values (r.id, p_day, v_name, v_text, room.key_hash(v_token), coalesce(p_public, false),
          coalesce(p_date_public, true), v_status)
  returning id, created_at into v_id, v_at;

  return jsonb_build_object('id', v_id, 'at', v_at, 'token', v_token, 'status', v_status);
end $$;

-- ---------- 阁主：切换写策略 ----------
create or replace function public.room_owner_set_policy(
  p_room_key text, p_owner_key text, p_policy text
) returns jsonb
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
  if p_policy is null or p_policy not in ('open', 'approval') then
    raise exception 'invalid_policy';
  end if;
  update room.rooms set write_policy = p_policy where id = r.id;
  return jsonb_build_object('write_policy', p_policy);
end $$;

-- ---------- 权限：仍是 SECURITY DEFINER + anon grant ----------
revoke all on function public.room_read(text, text, text[]) from public;
revoke all on function public.room_add_wish(text, date, text, text, boolean, boolean) from public;
revoke all on function public.room_owner_set_policy(text, text, text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function public.room_read(text, text, text[]) to anon, authenticated';
    execute 'grant execute on function public.room_add_wish(text, date, text, text, boolean, boolean) to anon, authenticated';
    execute 'grant execute on function public.room_owner_set_policy(text, text, text) to anon, authenticated';
  end if;
end $$;
