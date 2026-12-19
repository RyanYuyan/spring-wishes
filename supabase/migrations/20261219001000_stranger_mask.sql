-- ============================================================
-- 红包储藏阁 · 陌生访客称谓半匿名
-- 做什么：在 20261218000900_writer_public.sql 之上，只改 room_read 的输出：
--   * 陌生人 = 不是阁主、也不是这条红包的写帖人；
--   * 陌生人看到双方都公开的红包时，正文完整，称谓半匿名：
--     保留最后一个「的」及之前的前缀，姓名换成 xx（无「的」则整个换成 xx）。
-- 存储的原始称谓不变；阁主与写帖人本人仍看完整称谓。
--
-- 怎么用：在已有 migration 之后，于 Supabase SQL Editor 整段执行一次（可重复执行）。
-- ============================================================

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
    'pending', case when v_owner then (
      select count(*) from room.wishes w where w.room_id = r.id and w.status = 'pending'
    ) else null end,
    'wishes', v_wishes,
    'sealed', v_sealed,
    'receipts', v_receipts,
    'days', to_jsonb(r.days)
  );
end $$;

revoke all on function public.room_read(text, text, text[]) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function public.room_read(text, text, text[]) to anon, authenticated';
  end if;
end $$;
