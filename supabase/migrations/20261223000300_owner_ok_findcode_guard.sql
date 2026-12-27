-- ============================================================
-- 祝福储藏阁 · 阁主校验拒绝好友找寻码（防线）
-- 做什么：在 20261223000200_find_by_code.sql 之上，重写 room.owner_ok：
--   * 保持 20261223000100 的语义：只认 owner_hash，失败才计入限速；
--   * 开头显式拒绝好友找寻码形态的输入（归一化后 adjective-noun-number），
--     直接返回 false，不消耗限速额度。
--   这样即使某个库漏跑了 20261223000100（旧 owner_ok 会认 owner_recovery_hash），
--   找寻码也不可能升级成阁主凭证。
-- 怎么用：在已有 migration 之后，于 Supabase SQL Editor 整段执行一次（可重复执行）。
-- ============================================================

create or replace function room.owner_ok(r room.rooms, p_key text) returns boolean
language plpgsql volatile
set search_path = ''
as $$
begin
  if p_key is null or p_key = '' then
    return false;
  end if;
  -- ponytail: 这是防线，不是主机制。主机制是 owner_hash 只由阁主 key 持有；
  -- 此处只是让漏跑旧迁移的库也不会把好友找寻码当成阁主凭证。
  -- 正常归一化后不消耗限速额度（格式不对的输入本来也猜不中哈希）。
  if room.recovery_norm(p_key) ~ '^[a-z]{2,14}(-[a-z]{2,14})+-[0-9]{2,3}$' then
    return false;
  end if;
  if room.key_hash(p_key) = r.owner_hash then
    return true;
  end if;
  -- 失败计数：每 IP 10 次/10 分钟，每房间 30 次/小时（换 IP 也绕不过房间桶）。
  perform room.check_rate('owner|' || r.id || '|' || room.ip_tag(), 10, 600);
  perform room.check_rate('ownerroom|' || r.id, 30, 3600);
  return false;
end $$;
