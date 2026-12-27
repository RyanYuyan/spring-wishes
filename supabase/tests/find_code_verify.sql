-- 好友找寻码定位：数据库层验证（跑在本地一次性测试库）
-- 覆盖：找寻码经 room_find_by_code 定位同一阁并返回标题；返回的 room_key 可直接给 room_read；
--       大小写/空格/下划线变体；找寻码不是阁主凭证；不存在/乱写码统一 room_not_found；
--       32 位 room key 路径不受影响。
\set ON_ERROR_STOP 1
do $$
declare
  v_res jsonb;
  v_room text;
  v_owner text;
  v_recovery text;
  v_title text := '找寻码验证阁';
  v_found jsonb;
  v_variant text;
  v_read jsonb;
begin
  -- 限速表清空：同一个测试库可以反复跑
  delete from room.rate;

  v_res := public.room_create(v_title, array['2027-02-05','2027-02-06']::date[]);
  v_room := v_res->>'room_key';
  v_owner := v_res->>'owner_key';
  v_recovery := v_res->>'recovery_phrase';
  assert v_recovery ~ '^[a-z]+-[a-z]+-[0-9]{3}$', 'recovery phrase shape, got ' || v_recovery;

  -- 1) 找寻码能定位同一个阁，标题正确
  v_found := public.room_find_by_code(v_recovery);
  assert v_found->>'room_key' = v_recovery, 'find returns normalized code, got ' || (v_found->>'room_key');
  assert v_found->>'title' = v_title, 'find returns title, got ' || (v_found->>'title');

  -- 返回的 room_key 可直接作为 p_room_key 给 room_read
  v_read := public.room_read(v_found->>'room_key');
  assert v_read->>'title' = v_title, 'room_read by find code title';

  -- 2) 大小写 / 空格 / 下划线变体也命中
  v_variant := '  ' || pg_catalog.initcap(pg_catalog.replace(v_recovery, '-', '_')) || '  ';
  v_found := public.room_find_by_code(v_variant);
  assert v_found->>'room_key' = v_recovery, 'variant normalized to same code, got ' || (v_found->>'room_key')
    || ' from ' || v_variant;
  assert v_found->>'title' = v_title, 'variant returns same title';

  -- 3) 找寻码不是阁主凭证
  begin
    perform public.room_owner_recover(v_recovery, v_recovery);
    assert false, 'find code must NOT be an owner credential';
  exception when others then
    assert sqlerrm = 'owner_denied', 'owner_denied expected, got ' || sqlerrm;
  end;

  -- 4) 不存在 / 乱写的码：同一个错误，不泄露阁是否存在
  begin
    perform public.room_find_by_code('quiet-pond-123');
    assert false, 'unknown code must fail';
  exception when others then
    assert sqlerrm = 'room_not_found', 'unknown code -> room_not_found, got ' || sqlerrm;
  end;
  begin
    perform public.room_find_by_code('not a code at all');
    assert false, 'garbage code must fail';
  exception when others then
    assert sqlerrm = 'room_not_found', 'garbage code -> room_not_found, got ' || sqlerrm;
  end;

  -- 5) 32 位 room key 路径不受影响
  v_read := public.room_read(v_room, v_owner);
  assert v_read->>'title' = v_title, 'room_read by room key';
  v_found := public.room_find_by_code(v_room);
  assert v_found->>'room_key' = v_room and v_found->>'title' = v_title, '32-hex key still findable';

  raise notice 'DB checks passed: room=% recovery=%', v_room, v_recovery;
end $$;
