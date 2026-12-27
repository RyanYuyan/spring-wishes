-- 阁主链接 / 启用新链接 / 好友找寻码：数据库层验证（跑在本地一次性测试库）
\set ON_ERROR_STOP 1
do $$
declare
  v_res jsonb;
  v_room text;
  v_owner text;
  v_recovery text;
  v_new text;
  v_old text;
  v_read jsonb;
  v_ok boolean;
begin
  v_res := public.room_create('验证阁', array['2027-02-05','2027-02-06']::date[]);
  v_room := v_res->>'room_key';
  v_owner := v_res->>'owner_key';
  v_recovery := v_res->>'recovery_phrase';
  assert v_room ~ '^[0-9a-f]{32}$', 'room key 32 hex';
  assert v_owner ~ '^[0-9a-f]{64}$', 'owner key 64 hex (32 bytes)';
  assert v_owner <> v_room, 'owner key independent from room key';
  assert position(v_room in v_owner) = 0, 'no room key substring in owner key';

  -- 阁主 key 能核实；好友找寻码不能当阁主凭证
  assert public.room_owner_recover(v_room, v_owner)->>'owner' = 'true', 'owner key verifies';
  begin
    perform public.room_owner_recover(v_room, v_recovery);
    assert false, 'recovery phrase must NOT be an owner credential';
  exception when others then
    assert sqlerrm = 'owner_denied', 'recovery rejected with owner_denied, got ' || sqlerrm;
  end;

  -- 错误的 key 被拒
  begin
    perform public.room_owner_recover(v_room, repeat('a', 64));
    assert false, 'wrong key must be denied';
  exception when others then
    assert sqlerrm = 'owner_denied';
  end;

  -- 轮换：旧 key 立刻失效，新 key 生效，且只返回新 key
  v_old := v_owner;
  v_new := public.room_owner_rotate(v_room, v_old)->>'owner_key';
  assert v_new ~ '^[0-9a-f]{64}$', 'rotated key 64 hex';
  assert v_new <> v_old, 'rotated key differs';
  begin
    perform public.room_owner_recover(v_room, v_old);
    assert false, 'old owner key must be invalid after rotation';
  exception when others then
    assert sqlerrm = 'owner_denied';
  end;
  assert public.room_owner_recover(v_room, v_new)->>'owner' = 'true', 'new owner key verifies';

  -- 用旧 key 再轮换必须失败
  begin
    perform public.room_owner_rotate(v_room, v_old);
    assert false, 'rotate with old key must fail';
  exception when others then
    assert sqlerrm = 'owner_denied';
  end;

  -- room_read：旧 key 不是阁主，新 key 是阁主
  v_read := public.room_read(v_room, v_old, null);
  assert (v_read->>'owner')::boolean = false, 'old key is not owner in room_read';
  v_read := public.room_read(v_room, v_new, null);
  assert (v_read->>'owner')::boolean = true, 'new key is owner in room_read';

  raise notice 'DB checks passed: room=% owner(rotated)=%…', v_room, left(v_new, 8);
end $$;
