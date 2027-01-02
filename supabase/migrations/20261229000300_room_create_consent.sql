-- ============================================================
-- 祝福储藏阁 · 创建时写入境外存放单独同意版本（兜底兼容版）
-- 做什么：不依赖 20261229000200 的列与函数，创建房间时自动确保
--   room.rooms.disclosure_version / disclosure_at 列存在，并写入当前
--   告知版本与同意时间；先 revoke 旧两参数签名，再授权三参数签名。
-- 怎么用：在 Supabase SQL Editor 整段执行一次（可重复执行）。
-- ============================================================

alter table room.rooms add column if not exists disclosure_version text;
alter table room.rooms add column if not exists disclosure_at timestamptz;

create or replace function public.room_create(
  p_title text, p_days date[], p_consent_version text
) returns jsonb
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
  if p_consent_version is null or p_consent_version !~ '^[0-9]{8}-v[0-9]+$' then
    raise exception 'consent_required';
  end if;
  perform room.check_rate('create|' || room.ip_tag(), 5, 3600);
  v_title := room.require_text(p_title, 'title', 30);
  v_days := room.clean_days(p_days);

  v_room := pg_catalog.substr(
    pg_catalog.replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 1, 32);
  v_owner := pg_catalog.replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_recovery := room.new_recovery();

  insert into room.rooms (key_hash, owner_hash, owner_recovery_hash, find_code, title, days, disclosure_version, disclosure_at)
  values (room.key_hash(v_room), room.key_hash(v_owner), room.key_hash(v_recovery), v_recovery, v_title, v_days, p_consent_version, now());

  return jsonb_build_object(
    'room_key', v_room,
    'owner_key', v_owner,
    'recovery_phrase', v_recovery,
    'title', v_title,
    'days', to_jsonb(v_days)
  );
end $$;

revoke all on function public.room_create(text, date[]) from public;
revoke all on function public.room_create(text, date[], text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function public.room_create(text, date[], text) to anon, authenticated';
  end if;
end $$;
