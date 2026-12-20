-- ============================================================
-- 春节寄语 · 共享房间（Supabase / PostgreSQL 14+）
-- 做什么：一个房间链接，多人认领日期、写多条祝福，跨设备同步，到期回看。
--
-- 安全模型（默认拒绝）：
--   * 所有表放在私有 schema `room`，anon / authenticated 没有任何表权限，
--     RLS 开启且不写 policy → 直接 SELECT/INSERT 一律被拒。
--   * 只暴露 public.room_* 的 SECURITY DEFINER 函数（search_path = ''）。
--   * room key / owner key 都是 128-bit 以上的随机值，数据库只存 sha256 哈希。
--   * 到期 gate 在 SQL 里按 Asia/Shanghai 零点判断；封存日期的正文
--     永远不会出现在 API 响应里（不是前端隐藏）。
--   * 内容在传输层由 HTTPS 保护；房间 key 在 URL # 片段里，不会发给服务器。
--
-- 怎么用：Supabase SQL Editor 里整段执行一次（可重复执行）。
-- ============================================================

create schema if not exists room;

revoke all on schema room from public;

-- anon / authenticated 连 room schema 都不给（Supabase 上才有这两个角色）
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema room from anon, authenticated';
  end if;
end $$;

-- ---------- 表 ----------

create table if not exists room.rooms (
  id         uuid primary key default gen_random_uuid(),
  key_hash   text not null unique,          -- sha256(room key)
  owner_hash text not null,                 -- sha256(owner key)
  title      text not null,
  days       date[] not null,               -- 已排序、去重，1–9 天
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '400 days'
);

create table if not exists room.wishes (
  id         bigint generated always as identity primary key,
  room_id    uuid not null references room.rooms(id) on delete cascade,
  day        date not null,
  nickname   text not null,
  body       text not null,
  created_at timestamptz not null default now()
);
create index if not exists wishes_room_day_idx on room.wishes (room_id, day);

create table if not exists room.claims (
  room_id    uuid not null references room.rooms(id) on delete cascade,
  day        date not null,
  nickname   text not null,
  client_key uuid not null,                -- 认领者本机生成的 key，用于“别人不能覆盖”
  claimed_at timestamptz not null default now(),
  primary key (room_id, day)
);

-- 限流窗口：只存哈希后的 IP 前缀，随窗口过期清理
create table if not exists room.rate (
  bucket       text primary key,
  window_start timestamptz not null,
  hits         int not null
);

alter table room.rooms  enable row level security;
alter table room.wishes enable row level security;
alter table room.claims enable row level security;
alter table room.rate   enable row level security;
-- 故意不写任何 policy：非 owner 角色一律被拒。

revoke all on all tables in schema room from public;
revoke all on all functions in schema room from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all functions in schema room from anon, authenticated';
    execute 'alter default privileges in schema room revoke all on functions from anon, authenticated';
    execute 'alter default privileges in schema room revoke all on tables from anon, authenticated';
    execute 'alter default privileges in schema room revoke all on sequences from anon, authenticated';
  end if;
end $$;

-- ---------- 内部工具（room schema，不对外暴露） ----------

create or replace function room.key_hash(p_key text) returns text
language sql immutable
set search_path = ''
as $$
  select encode(pg_catalog.sha256(pg_catalog.convert_to(p_key, 'UTF8')), 'hex')
$$;

-- 限流用的客户端标识：PostgREST 注入的请求头；没有头（本地 SQL 测试）时为 noip。
create or replace function room.ip_tag() returns text
language plpgsql stable
set search_path = ''
as $$
declare
  h jsonb;
  ip text;
begin
  begin
    h := pg_catalog.current_setting('request.headers', true)::jsonb;
  exception when others then
    h := null;
  end;
  ip := coalesce(pg_catalog.split_part(h ->> 'x-forwarded-for', ',', 1), h ->> 'x-real-ip', '');
  ip := pg_catalog.btrim(ip);
  if ip = '' then
    return 'noip';
  end if;
  -- ponytail: 静态盐 + 16 位截断哈希，仅用于限流去重；一天后随 rate 行删除。
  -- 这不是匿名化保证，只是避免把原始 IP 落库。
  return pg_catalog.substr(
    encode(pg_catalog.sha256(pg_catalog.convert_to('spring-wishes|' || ip, 'UTF8')), 'hex'), 1, 16);
end $$;

-- 滑动窗口限流：同一 bucket 在 p_seconds 内最多 p_limit 次，超限抛 rate_limited。
create or replace function room.check_rate(p_bucket text, p_limit int, p_seconds int) returns void
language plpgsql
set search_path = ''
as $$
declare
  n int;
begin
  insert into room.rate as r (bucket, window_start, hits)
  values (p_bucket, now(), 1)
  on conflict (bucket) do update
    set hits = case
          when r.window_start < now() - pg_catalog.make_interval(secs => p_seconds) then 1
          else r.hits + 1
        end,
        window_start = case
          when r.window_start < now() - pg_catalog.make_interval(secs => p_seconds) then now()
          else r.window_start
        end
  returning r.hits into n;

  -- ponytail: 机会式清理过期限流行，避免单独建定时任务
  if n = 1 and random() < 0.02 then
    delete from room.rate where window_start < now() - interval '1 day';
  end if;

  if n > p_limit then
    raise exception 'rate_limited';
  end if;
end $$;

-- 校验并清洗文本：去首尾空白、去控制字符（保留换行/制表），长度按字符数。
create or replace function room.require_text(p_value text, p_field text, p_max int) returns text
language plpgsql immutable
set search_path = ''
as $$
declare
  v text;
begin
  v := pg_catalog.btrim(coalesce(p_value, ''));
  v := pg_catalog.regexp_replace(v, '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g');
  if v = '' then
    raise exception 'missing_%', p_field;
  end if;
  if pg_catalog.char_length(v) > p_max then
    raise exception '%_too_long', p_field;
  end if;
  return v;
end $$;

-- 房间 key 格式固定为 32 位小写十六进制（128-bit）。
create or replace function room.check_key(p_key text) returns void
language plpgsql immutable
set search_path = ''
as $$
begin
  if p_key is null or p_key !~ '^[0-9a-f]{32}$' then
    raise exception 'invalid_key';
  end if;
end $$;

-- 按 room key 找房间；不存在 / 过期 / 格式错误都统一报同一个错，避免枚举提示。
create or replace function room.find(p_key text) returns room.rooms
language plpgsql stable
set search_path = ''
as $$
declare
  r room.rooms;
begin
  begin
    perform room.check_key(p_key);
  exception when others then
    raise exception 'room_not_found';
  end;
  select * into r from room.rooms
   where key_hash = room.key_hash(p_key) and expires_at > now();
  if not found then
    raise exception 'room_not_found';
  end if;
  return r;
end $$;

-- 春节窗口内的日期校验：1–9 天、去重排序、跨度不超过 31 天、在可写时间范围内。
create or replace function room.clean_days(p_days date[]) returns date[]
language plpgsql immutable
set search_path = ''
as $$
declare
  v date[];
begin
  if p_days is null or pg_catalog.array_length(p_days, 1) is null then
    raise exception 'invalid_days';
  end if;
  select pg_catalog.array_agg(distinct d order by d) into v
    from pg_catalog.unnest(p_days) d
   where d is not null;
  if v is null or pg_catalog.array_length(v, 1) > 9 then
    raise exception 'invalid_days';
  end if;
  if v[1] < current_date - 1 or v[pg_catalog.array_length(v, 1)] > current_date + 400 then
    raise exception 'day_out_of_range';
  end if;
  if v[pg_catalog.array_length(v, 1)] - v[1] > 31 then
    raise exception 'days_span_too_wide';
  end if;
  return v;
end $$;

-- 上海时区的今天；写入只能落在今天及以后。
create or replace function room.today() returns date
language sql stable
set search_path = ''
as $$ select (now() at time zone 'Asia/Shanghai')::date $$;

-- ---------- 过期房间清理 ----------
-- Supabase 免费层可以开 pg_cron（Database → Extensions）每小时清一次过期房间：
--   select cron.schedule('room-cleanup', '17 * * * *',
--     $$delete from room.rooms where expires_at < now() - interval '30 days'$$);
-- 不装 pg_cron 也不影响使用：过期房间只是保留数据，API 已拒绝访问（find 检查 expires_at）。

-- ---------- 对外 RPC ----------

-- 创建房间：返回一次性的 room key 与 owner key（owner key 之后无法找回）。
create or replace function public.room_create(p_title text, p_days date[]) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_title text;
  v_days date[];
  v_room text;
  v_owner text;
begin
  perform room.check_rate('create|' || room.ip_tag(), 5, 3600);
  v_title := room.require_text(p_title, 'title', 30);
  v_days := room.clean_days(p_days);

  v_room := pg_catalog.substr(
    pg_catalog.replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 1, 32);
  v_owner := pg_catalog.substr(
    pg_catalog.replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 1, 32);

  insert into room.rooms (key_hash, owner_hash, title, days)
  values (room.key_hash(v_room), room.key_hash(v_owner), v_title, v_days);

  return jsonb_build_object(
    'room_key', v_room,
    'owner_key', v_owner,
    'title', v_title,
    'days', to_jsonb(v_days)
  );
end $$;

-- 读取房间：封存日期只返回占用状态与条数，正文绝不返回。
-- 带 owner key 时可预览全部内容（preview = true）。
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
  if p_owner_key is not null and room.key_hash(p_owner_key) = r.owner_hash then
    v_preview := true;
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
                        'nickname', w.nickname, 'text', w.body, 'at', w.created_at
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

-- 认领一天：占住就不许别人覆盖；同一 client_key 可以改昵称。
create or replace function public.room_claim(
  p_room_key text, p_day date, p_nickname text, p_client_key uuid
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  r room.rooms;
  v_name text;
  v_taken text;
begin
  r := room.find(p_room_key);
  if p_client_key is null then
    raise exception 'missing_client_key';
  end if;
  if p_day is null or not (p_day = any (r.days)) then
    raise exception 'day_not_in_room';
  end if;
  if p_day < room.today() then
    raise exception 'day_passed';
  end if;
  v_name := room.require_text(p_nickname, 'nickname', 20);
  perform room.check_rate('write|' || r.id || '|' || room.ip_tag(), 20, 60);

  insert into room.claims as c (room_id, day, nickname, client_key)
  values (r.id, p_day, v_name, p_client_key)
  on conflict (room_id, day) do update
    set nickname = excluded.nickname, claimed_at = now()
    where c.client_key = excluded.client_key
  returning c.nickname into v_taken;

  if v_taken is null then
    select c.nickname into v_taken from room.claims c where c.room_id = r.id and c.day = p_day;
    return jsonb_build_object('claimed_by', v_taken, 'mine', false);
  end if;
  return jsonb_build_object('claimed_by', v_taken, 'mine', true);
end $$;

-- 写一条祝福：一天可多条，不要求先认领。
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

  -- 串行化同一房间的计数检查，避免并发绕过上限
  perform pg_advisory_xact_lock(hashtext(r.id::text));

  if (select count(*) from room.wishes w where w.room_id = r.id) >= 120 then
    raise exception 'room_full';
  end if;
  if (select count(*) from room.wishes w where w.room_id = r.id and w.day = p_day) >= 15 then
    raise exception 'day_full';
  end if;

  insert into room.wishes (room_id, day, nickname, body)
  values (r.id, p_day, v_name, v_text)
  returning id, created_at into v_id, v_at;

  return jsonb_build_object('id', v_id, 'at', v_at);
end $$;

-- 房主：改标题 / 调整日期（已有祝福的日期不能删）。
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
  if p_owner_key is null or room.key_hash(p_owner_key) <> r.owner_hash then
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

-- 房主：删除整个房间（连祝福一起删）。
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
  if p_owner_key is null or room.key_hash(p_owner_key) <> r.owner_hash then
    raise exception 'owner_denied';
  end if;
  delete from room.rooms where id = r.id;
  return true;
end $$;

-- ---------- 权限：只给这五个 RPC 执行权 ----------

revoke all on function public.room_create(text, date[]) from public;
revoke all on function public.room_read(text, text) from public;
revoke all on function public.room_claim(text, date, text, uuid) from public;
revoke all on function public.room_add_wish(text, date, text, text) from public;
revoke all on function public.room_owner_update(text, text, text, date[]) from public;
revoke all on function public.room_owner_delete(text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function public.room_create(text, date[]) to anon, authenticated';
    execute 'grant execute on function public.room_read(text, text) to anon, authenticated';
    execute 'grant execute on function public.room_claim(text, date, text, uuid) to anon, authenticated';
    execute 'grant execute on function public.room_add_wish(text, date, text, text) to anon, authenticated';
    execute 'grant execute on function public.room_owner_update(text, text, text, date[]) to anon, authenticated';
    execute 'grant execute on function public.room_owner_delete(text, text) to anon, authenticated';
  end if;
end $$;

comment on schema room is '春节寄语共享房间：仅通过 public.room_* RPC 访问';
