-- ============================================================
-- 春节寄语 · 个人信息出境单独同意最小留证（20261229）
-- 做什么：
--   * room.rooms 增加 disclosure_version / disclosure_at，留存阁主同意的版本与时间；
--   * room.wishes 增加 consent_version，留存发送方每次同意的版本号；
--   * 重建 public.room_add_wish 增加第 7 参数 p_consent_version（默认 null），
--     要求符合 ^[0-9]{8}-v[0-9]+$，否则 consent_required；写入 wishes.consent_version；
--   * 新增 public.room_owner_accept_disclosure，校验阁主与版本后更新 rooms；
--   * public.room_read 返回 disclosure_version，用于同版本不再重弹、版本升级重弹。
-- 只存版本号与时间，不采集 IP/设备；保留现有权限 grant 与 SECURITY DEFINER 模式。
-- 怎么用：Supabase SQL Editor 整段执行一次（可重复执行）。
-- ============================================================

alter table room.rooms add column if not exists disclosure_version text;
alter table room.rooms add column if not exists disclosure_at timestamptz;
alter table room.wishes add column if not exists consent_version text;

-- ---------- 发送方写祝福：第 7 参数 carrying 同意版本 ----------
create or replace function public.room_add_wish(
  p_room_key text, p_day date, p_nickname text, p_text text,
  p_public boolean default false, p_date_public boolean default true,
  p_consent_version text default null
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
  if p_consent_version is null or p_consent_version !~ '^[0-9]{8}-v[0-9]+$' then
    raise exception 'consent_required';
  end if;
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

  insert into room.wishes (room_id, day, nickname, body, delete_hash, writer_public, date_public, status, confirm_hash, consent_version)
  values (r.id, p_day, v_name, v_text, room.key_hash(v_token), coalesce(p_public, false),
          coalesce(p_date_public, true), v_status,
          case when v_code is null then null else room.key_hash(v_code) end, p_consent_version)
  returning id, created_at into v_id, v_at;

  return jsonb_build_object(
    'id', v_id, 'at', v_at, 'token', v_token, 'status', v_status, 'confirm_code', v_code
  );
end $$;

-- ---------- 阁主同意留证：同版本不重复写，版本升级覆盖 ----------
create or replace function public.room_owner_accept_disclosure(
  p_room_key text, p_owner_key text, p_version text
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  r room.rooms;
begin
  if p_version is null or p_version !~ '^[0-9]{8}-v[0-9]+$' then
    raise exception 'consent_required';
  end if;
  r := room.find(p_room_key);
  if not room.owner_ok(r, p_owner_key) then
    raise exception 'owner_denied';
  end if;
  if r.disclosure_version is distinct from p_version then
    update room.rooms
       set disclosure_version = p_version, disclosure_at = now()
     where id = r.id;
  end if;
  return jsonb_build_object('disclosure_version', p_version);
end $$;

-- ---------- room_read：返回阁主已同意版本 ----------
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

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', w.id, 'day', w.day, 'status', w.status, 'at', w.created_at
         ) order by w.created_at), '[]'::jsonb)
    into v_receipts
    from room.wishes w
     where w.room_id = r.id and w.delete_hash = any(v_hashes);

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', w.id, 'day', w.day,
           'nickname', case when v_owner or w.delete_hash = any(v_hashes) then w.nickname
                            else regexp_replace(w.nickname, '^(.*的)?.*$', '\1') || 'xx' end,
           'text', w.body, 'at', w.created_at,
           'mine', w.delete_hash = any(v_hashes),
           'writer_public', w.writer_public
         ) order by w.day, w.created_at), '[]'::jsonb)
    into v_wishes
    from room.wishes w
   where w.room_id = r.id
     and w.status = 'approved'
     and ((w.day + time '00:00') at time zone 'Asia/Shanghai') <= v_now
     and (v_owner
          or w.delete_hash = any(v_hashes)
          or (r.owner_public and w.writer_public));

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
    'disclosure_version', r.disclosure_version,
    'pending', case when v_owner then (
      select count(*) from room.wishes w where w.room_id = r.id and w.status = 'pending'
    ) else null end,
    'wishes', v_wishes,
    'sealed', v_sealed,
    'receipts', v_receipts,
    'days', to_jsonb(r.days)
  );
end $$;

-- ---------- 权限：保持 SECURITY DEFINER + anon/authenticated execute ----------
revoke all on function public.room_add_wish(text, date, text, text, boolean, boolean, text) from public;
revoke all on function public.room_owner_accept_disclosure(text, text, text) from public;
revoke all on function public.room_read(text, text, text[]) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function public.room_add_wish(text, date, text, text, boolean, boolean, text) to anon, authenticated';
    execute 'grant execute on function public.room_owner_accept_disclosure(text, text, text) to anon, authenticated';
    execute 'grant execute on function public.room_read(text, text, text[]) to anon, authenticated';
  end if;
end $$;
