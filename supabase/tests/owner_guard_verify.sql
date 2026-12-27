-- 阁主校验拒绝好友找寻码：数据库层验证（跑在本地一次性测试库）
-- 覆盖：找寻码不能经 room_owner_recover / room_owner_rotate 升级为阁主凭证；
--       正确阁主 key 正常可用；旧式 recovery 短语（owner_recovery_hash 数据）不被当成阁主；
--       找寻码被拒时不消耗 owner 限速额度；32 位 room key 读阁不受影响。
\set ON_ERROR_STOP 1
do $$
declare
  v_res jsonb;
  v_room text;
  v_owner text;
  v_recovery text;
  v_new text;
  v_title text := '阁主防线验证阁';
  v_read jsonb;
  v_n int;
  v_rec_hash text;
begin
  -- 限速表清空：同一个测试库可以反复跑
  delete from room.rate;

  v_res := public.room_create(v_title, array['2027-03-01']::date[]);
  v_room := v_res->>'room_key';
  v_owner := v_res->>'owner_key';
  v_recovery := v_res->>'recovery_phrase';
  assert v_recovery ~ '^[a-z]+-[a-z]+-[0-9]{3}$', 'recovery phrase shape, got ' || v_recovery;

  -- 1) 找寻码不能当阁主凭证
  begin
    perform public.room_owner_recover(v_room, v_recovery);
    assert false, 'find code must NOT pass room_owner_recover';
  exception when others then
    assert sqlerrm = 'owner_denied', 'recover with find code -> owner_denied, got ' || sqlerrm;
  end;
  begin
    perform public.room_owner_rotate(v_room, v_recovery);
    assert false, 'find code must NOT rotate owner key';
  exception when others then
    assert sqlerrm = 'owner_denied', 'rotate with find code -> owner_denied, got ' || sqlerrm;
  end;

  -- 被拒的找寻码不消耗 owner 限速额度（防线在限速之前返回）
  select count(*) into v_n from room.rate
   where bucket like 'owner|%' or bucket like 'ownerroom|%';
  assert v_n = 0, 'find code rejection must not consume owner rate, buckets=' || v_n;

  -- 2) 正确阁主 key 可用
  assert public.room_owner_recover(v_room, v_owner)->>'owner' = 'true', 'owner key verifies';
  v_new := public.room_owner_rotate(v_room, v_owner)->>'owner_key';
  assert v_new ~ '^[0-9a-f]{64}$', 'rotated key 64 hex, got ' || v_new;
  assert public.room_owner_recover(v_room, v_new)->>'owner' = 'true', 'new owner key verifies';
  begin
    perform public.room_owner_recover(v_room, v_owner);
    assert false, 'old owner key must be invalid after rotation';
  exception when others then
    assert sqlerrm = 'owner_denied';
  end;

  -- 3) 旧式 recovery 短语（owner_recovery_hash 有值）也不被当成阁主
  --    模拟旧数据：把一个非找寻码形态的短语哈希塞进 owner_recovery_hash。
  update room.rooms set owner_recovery_hash = room.key_hash('legacy phrase')
   where key_hash = room.key_hash(v_room)
  returning owner_recovery_hash into v_rec_hash;
  begin
    perform public.room_owner_recover(v_room, 'legacy phrase');
    assert false, 'legacy recovery phrase must NOT be owner';
  exception when others then
    assert sqlerrm = 'owner_denied', 'legacy phrase -> owner_denied, got ' || sqlerrm;
  end;
  -- 还原，后续断言仍按真实找寻码定位
  update room.rooms set owner_recovery_hash = room.key_hash(v_recovery) where key_hash = room.key_hash(v_room);

  -- 4) 32 位 room key 正常读阁；找寻码仍能定位（只是没有阁主权限）
  v_read := public.room_read(v_room);
  assert v_read->>'title' = v_title, 'room_read by room key';
  assert (v_read->>'owner')::boolean = false, 'plain read is not owner view';
  assert public.room_find_by_code(v_recovery)->>'title' = v_title, 'find code still locates room';

  raise notice 'DB checks passed: room=% find=%', v_room, v_recovery;
end $$;
