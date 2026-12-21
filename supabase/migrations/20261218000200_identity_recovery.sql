-- ============================================================
-- 春节寄语 · 共享房间：好友找码 + 寄语删除凭证
-- 做什么：在 20261218000100_shared_room.sql 之上追加：
--   1. 好友找码（adjective-noun-number，如 snowy-bell-42）：创建时生成、只显示一次，
--      数据库只存 sha256；只能定位房间，不能授予阁主权限。
--   2. 每条祝福的删除凭证：128-bit 随机 token，创建时返回一次，数据库只存 sha256；
--      参与者凭 token 删除自己的祝福，不依赖设备指纹。
--   3. 恢复码/主人凭证校验统一走限速（每 IP + 每房间双桶），防暴力猜短语。
--
-- 怎么用：在 20261218000100_shared_room.sql 之后，于 Supabase SQL Editor 整段执行一次（可重复执行）。
-- ============================================================

-- ---------- 列（旧数据为 null，行为保持兼容） ----------
alter table room.rooms  add column if not exists owner_recovery_hash text;
alter table room.wishes add column if not exists delete_hash text;

-- ---------- 好友找码（旧恢复短语，现仅用于定位房间） ----------

-- 归一化：小写、去首尾空白、空格/下划线/连续横线都当一个横线。
create or replace function room.recovery_norm(p_phrase text) returns text
language sql immutable
set search_path = ''
as $$
  select pg_catalog.regexp_replace(
           pg_catalog.lower(pg_catalog.btrim(coalesce(p_phrase, ''))), '[\s_-]+', '-', 'g')
$$;

-- 生成可读短语 adjective-noun-number。ponytail: 约 21-bit 熵，靠下面的限速兜底；
-- 要提高强度就换更长的词组，而不是加设备指纹。
create or replace function room.new_recovery() returns text
language plpgsql volatile
set search_path = ''
as $$
declare
  a text[] := array[
    'amber','breezy','brave','bright','calm','candid','clever','cozy','crisp','dainty','eager','earnest',
    'frosty','gentle','glad','golden','happy','hardy','hearty','humble','jaunty','jolly','keen','kind',
    'lively','lucky','mellow','merry','mild','nimble','noble','peachy','plucky','proud','quiet','rapid',
    'rosy','rustic','sunny','swift','tidy','vivid','warm','wise','witty','zesty','bold','brisk'];
  n text[] := array[
    'acorn','bamboo','bell','blossom','breeze','bridge','candle','cherry','cloud','comet','crane','dawn',
    'drum','ember','fan','feather','garden','harbor','lantern','leaf','lotus','maple','meadow','moon',
    'orchid','panda','peach','pearl','pine','plum','pond','rabbit','river','roof','sail','sparrow',
    'star','stone','swallow','tea','tiger','tulip','turtle','willow','wind','wish','kite','jade'];
begin
  return a[1 + floor(random() * pg_catalog.array_length(a, 1))::int] || '-' ||
         n[1 + floor(random() * pg_catalog.array_length(n, 1))::int] || '-' ||
         (100 + floor(random() * 900))::int;
end $$;

-- 主人凭证校验：旧 owner key 或恢复短语的哈希都认。失败才消耗限速额度。
create or replace function room.owner_ok(r room.rooms, p_key text) returns boolean
language plpgsql volatile
set search_path = ''
as $$
declare
  h text;
begin
  if p_key is null or p_key = '' then
    return false;
  end if;
  h := room.key_hash(p_key);
  if h = r.owner_hash then
    return true;
  end if;
  if r.owner_recovery_hash is not null and h = r.owner_recovery_hash then
    return true;
  end if;
  -- 失败计数：每 IP 10 次/10 分钟，每房间 30 次/小时（换 IP 也绕不过房间桶）。
  perform room.check_rate('owner|' || r.id || '|' || room.ip_tag(), 10, 600);
  perform room.check_rate('ownerroom|' || r.id, 30, 3600);
  return false;
end $$;

-- ---------- 对外 RPC：用恢复码解锁主人视图 ----------
create or replace function public.room_owner_recover(p_room_key text, p_recovery text) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  r room.rooms;
begin
  r := room.find(p_room_key);
  if not room.owner_ok(r, room.recovery_norm(p_recovery)) then
    raise exception 'owner_denied';
  end if;
  return jsonb_build_object('title', r.title, 'owner', true);
end $$;

-- ---------- 创建房间：额外返回一次性的恢复短语 ----------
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

-- ---------- 好友找寻码：只用公开码定位房间，不授予阁主权限 ----------
create or replace function public.room_find_by_code(p_find_code text) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  r room.rooms;
begin
  r := room.find(room.recovery_norm(p_find_code));
  return jsonb_build_object('room_key', room.recovery_norm(p_find_code), 'title', r.title);
end $$;

-- ---------- 读取房间：主人凭证可预览；祝福带 id 供删除凭证匹配 ----------
create or replace function public.room_read(p_room_key text, p_owner_key text default null) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  r room.rooms;
  v_preview boolean := false;
  v_days jsonb;
  v_now timestamptz := now();
begin
  r := room.find(p_room_key);
  if p_owner_key is not null then
    v_preview := room.owner_ok(r, p_owner_key);
  end if;

  select jsonb_agg(jsonb_build_object(
           'day', x.d,
           'opens_at', x.opens_at,
           'unlocked', x.opens_at <= v_now,
           'wish_count', (select count(*) from room.wishes w where w.room_id = r.id and w.day = x.d),
           'claimed_by', (select c.nickname from room.claims c where c.room_id = r.id and c.day = x.d),
           'wishes', case
             when x.opens_at <= v_now or v_preview then (
               select coalesce(jsonb_agg(jsonb_build_object(
                        'id', w.id, 'nickname', w.nickname, 'text', w.body, 'at', w.created_at
                      ) order by w.created_at), '[]'::jsonb)
                 from room.wishes w where w.room_id = r.id and w.day = x.d
             )
             else null
           end
         ) order by x.d)
    into v_days
    from (
      select d,
             ((d + time '00:00') at time zone 'Asia/Shanghai') as opens_at
        from pg_catalog.unnest(r.days) d
    ) x;

  return jsonb_build_object(
    'title', r.title,
    'days', coalesce(v_days, '[]'::jsonb),
    'now', v_now,
    'preview', v_preview
  );
end $$;

-- ---------- 写祝福：返回一次性的删除凭证 token ----------
create or replace function public.room_add_wish(
  p_room_key text, p_day date, p_nickname text, p_text text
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
  if p_day is null or not (p_day = any (r.days)) then
    raise exception 'day_not_in_room';
  end if;
  if p_day < room.today() then
    raise exception 'day_passed';
  end if;
  v_name := room.require_text(p_nickname, 'nickname', 20);
  v_text := room.require_text(p_text, 'text', 1500);
  perform room.check_rate('write|' || r.id || '|' || room.ip_tag(), 20, 60);
  perform room.check_rate('room|' || r.id, 60, 60);

  perform pg_advisory_xact_lock(hashtext(r.id::text));

  if (select count(*) from room.wishes w where w.room_id = r.id) >= 120 then
    raise exception 'room_full';
  end if;
  if (select count(*) from room.wishes w where w.room_id = r.id and w.day = p_day) >= 15 then
    raise exception 'day_full';
  end if;

  -- 128-bit 随机删除凭证：从两次 UUID 的 sha256 里取前 32 个十六进制字符。
  v_token := pg_catalog.substr(
    encode(pg_catalog.sha256(pg_catalog.convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex'),
    1, 32);

  insert into room.wishes (room_id, day, nickname, body, delete_hash)
  values (r.id, p_day, v_name, v_text, room.key_hash(v_token))
  returning id, created_at into v_id, v_at;

  return jsonb_build_object('id', v_id, 'at', v_at, 'token', v_token);
end $$;

-- ---------- 参与者：凭删除凭证删除自己的祝福 ----------
create or replace function public.room_delete_wish(
  p_room_key text, p_wish_id bigint, p_token text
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

  delete from room.wishes w
   where w.id = p_wish_id and w.room_id = r.id and w.delete_hash = room.key_hash(p_token);
  if not found then
    raise exception 'delete_denied';
  end if;
  return true;
end $$;

-- ---------- 房主 RPC：改用统一的 owner_ok（兼容旧 owner key 与恢复短语） ----------
create or replace function public.room_owner_update(
  p_room_key text, p_owner_key text, p_title text, p_days date[] default null
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  r room.rooms;
  v_title text;
  v_days date[];
begin
  r := room.find(p_room_key);
  if not room.owner_ok(r, p_owner_key) then
    raise exception 'owner_denied';
  end if;
  v_title := room.require_text(p_title, 'title', 30);

  if p_days is not null then
    v_days := room.clean_days(p_days);
    if exists (select 1 from room.wishes w where w.room_id = r.id and not (w.day = any (v_days)))
       or exists (select 1 from room.claims c where c.room_id = r.id and not (c.day = any (v_days))) then
      raise exception 'days_in_use';
    end if;
    update room.rooms set days = v_days where id = r.id;
  end if;
  update room.rooms set title = v_title where id = r.id;

  return jsonb_build_object('title', v_title);
end $$;

create or replace function public.room_owner_delete(
  p_room_key text, p_owner_key text
) returns boolean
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
  delete from room.rooms where id = r.id;
  return true;
end $$;

-- ---------- 权限：新增三个 RPC ----------
revoke all on function public.room_owner_recover(text, text) from public;
revoke all on function public.room_delete_wish(text, bigint, text) from public;
revoke all on function public.room_find_by_code(text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function public.room_owner_recover(text, text) to anon, authenticated';
    execute 'grant execute on function public.room_delete_wish(text, bigint, text) to anon, authenticated';
    execute 'grant execute on function public.room_find_by_code(text) to anon, authenticated';
  end if;
end $$;
