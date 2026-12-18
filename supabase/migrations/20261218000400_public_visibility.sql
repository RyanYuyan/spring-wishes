-- ============================================================
-- 春节寄语 · 共享房间：日期 gate + 双方公开 AND 可见性 + 内容校验
-- 做什么：在 20261218000200_identity_recovery.sql 之上追加：
--   1. 日期前（Asia/Shanghai 零点前）任何请求者（访客、写帖人、房主）都拿不到正文。
--   2. 日期后：房主凭 owner key/恢复码看全部；写帖人凭自己的 token 看自己的；
--      其他访客只能看 writer_public AND owner_public 同时为 true 的。
--      两个 flag 默认 false，随时可改回 true/false。
--   3. 中英文脏话的基础检测：服务端权威校验（通用错误码 content_blocked，不回显命中词）。
--      前端同规则即时提示，只做辅助（可能漏判/误判）。
--   4. 主人确认码不是预览正文的凭证：本 migration 不引入任何返回正文的确认码接口。
--
-- 怎么用：在已有 migration 之后，于 Supabase SQL Editor 整段执行一次（可重复执行）。
-- ============================================================

-- ---------- 列：双方公开标志（默认不公开） ----------
alter table room.rooms  add column if not exists owner_public  boolean not null default false;
alter table room.wishes add column if not exists writer_public boolean not null default false;

-- ---------- 脏话检测（服务端权威，基础词表，不承诺 100%） ----------
-- 归一化：小写 → leetspeak 还原 → 去掉所有非字母数字（空格、点、下划线、零宽字符等）。
-- ponytail: 词表匹配是启发式，注定漏判/误判；词表是唯一扩展点，改这里即可。
-- 与 js/room-common.js 的 hasProfanity 保持同一套归一化和词表。
create or replace function room.profanity_hit(p_text text) returns boolean
language sql immutable
set search_path = ''
as $$
  select pg_catalog.regexp_replace(
           pg_catalog.translate(pg_catalog.lower(coalesce(p_text, '')), '013457@$!', 'oieastasi'),
           '[^[:alnum:]]', '', 'g')
         ~ '(fuck|shit|bitch|cunt|pussy|asshole|bastard|slut|whore|nigger|faggot|retard|tmd|nmsl|cnm|nmb|傻逼|煞笔|沙比|操你妈|草泥马|你妈的|妈的|卧槽|尼玛|贱人|婊子|鸡巴)';
$$;

-- ---------- 读取房间：按身份分支，正文只在日期后按规则返回 ----------
-- 参数：p_owner_key 接受 owner key 或恢复码；p_view_tokens 是写帖时返回的私密凭证列表
--（同时是删除凭证：泄漏后别人也能删这条）。
-- 返回：房间元信息 + 每天计数/状态 + 过滤后的 wishes。绝不回显任何 key/token。
drop function if exists public.room_read(text, text);
drop function if exists public.room_read(text, text, text);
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
  v_days jsonb;
  v_now timestamptz := now();
begin
  r := room.find(p_room_key);
  if p_owner_key is not null then
    v_owner := room.owner_ok(r, p_owner_key);
  end if;
  select coalesce(array_agg(room.key_hash(t)), '{}') into v_hashes
    from pg_catalog.unnest(coalesce(p_view_tokens, '{}'::text[])) t
   where t ~ '^[0-9a-f]{32}$';

  select jsonb_agg(jsonb_build_object(
           'day', x.d,
           'opens_at', x.opens_at,
           'unlocked', x.opens_at <= v_now,
           'wish_count', (select count(*) from room.wishes w where w.room_id = r.id and w.day = x.d),
           'claimed_by', (select c.nickname from room.claims c where c.room_id = r.id and c.day = x.d),
           'wishes', case
             -- 日期前：任何人都没有正文（房主也不能越过 gate）。
             when x.opens_at > v_now then null
             else (
               select coalesce(jsonb_agg(jsonb_build_object(
                        'id', w.id,
                        'nickname', w.nickname,
                        'text', w.body,
                        'at', w.created_at,
                        'mine', w.delete_hash = any(v_hashes),
                        'writer_public', w.writer_public
                      ) order by w.created_at), '[]'::jsonb)
                 from room.wishes w
                where w.room_id = r.id and w.day = x.d
                  -- 房主全部；写帖人自己的；其他访客必须双方都公开（AND）。
                  and (v_owner
                       or w.delete_hash = any(v_hashes)
                       or (r.owner_public and w.writer_public))
             )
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
    'owner', v_owner,
    'owner_public', r.owner_public
  );
end $$;

-- ---------- 写祝福：增加“对其他人公开”选项 + 内容校验 ----------
drop function if exists public.room_add_wish(text, date, text, text);
create or replace function public.room_add_wish(
  p_room_key text, p_day date, p_nickname text, p_text text, p_public boolean default false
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
  -- 通用错误码：不告诉调用者命中了哪个词。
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

  insert into room.wishes (room_id, day, nickname, body, delete_hash, writer_public)
  values (r.id, p_day, v_name, v_text, room.key_hash(v_token), coalesce(p_public, false))
  returning id, created_at into v_id, v_at;

  return jsonb_build_object('id', v_id, 'at', v_at, 'token', v_token);
end $$;

-- ---------- 写帖人：用私密凭证改自己这条的公开设置 ----------
create or replace function public.room_writer_set_public(
  p_room_key text, p_wish_id bigint, p_token text, p_public boolean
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
     set writer_public = coalesce(p_public, false)
   where w.id = p_wish_id and w.room_id = r.id and w.delete_hash = room.key_hash(p_token);
  if not found then
    raise exception 'delete_denied';
  end if;
  return true;
end $$;

-- ---------- 房主：自己的房间是否允许公开祝福被其他访客看到 ----------
create or replace function public.room_owner_set_public(
  p_room_key text, p_owner_key text, p_public boolean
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
  update room.rooms set owner_public = coalesce(p_public, false) where id = r.id;
  return true;
end $$;

-- ---------- 权限：仍然只暴露 RPC，SECURITY DEFINER + anon grant ----------
revoke all on function public.room_read(text, text, text[]) from public;
revoke all on function public.room_add_wish(text, date, text, text, boolean) from public;
revoke all on function public.room_writer_set_public(text, bigint, text, boolean) from public;
revoke all on function public.room_owner_set_public(text, text, boolean) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function public.room_read(text, text, text[]) to anon, authenticated';
    execute 'grant execute on function public.room_add_wish(text, date, text, text, boolean) to anon, authenticated';
    execute 'grant execute on function public.room_writer_set_public(text, bigint, text, boolean) to anon, authenticated';
    execute 'grant execute on function public.room_owner_set_public(text, text, boolean) to anon, authenticated';
  end if;
end $$;
