-- ============================================================
-- 祝福储藏阁 · 日期上限 9 → 16
-- 做什么：春节十六天（腊月二十三到正月初七 + 元宵）需要一次建 16 个日期。
--   只替换 room.clean_days 的数量上限，其余校验完全不变：
--   * 去空、去重、排序；1–16 天；
--   * 不能早于昨天，最远 400 天；
--   * 跨度仍不超过 31 天（十六天跨 21 天，合法）。
--   room_create / room_owner_update 都调用这个函数，不需要改 RPC。
--
-- 怎么用：在已有 migration 之后，于 Supabase SQL Editor 整段执行一次（可重复执行）。
-- ============================================================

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
  if v is null or pg_catalog.array_length(v, 1) > 16 then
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
