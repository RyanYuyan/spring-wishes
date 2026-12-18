/**
 * 春节寄语 · 共享房间页
 * 做什么：一个房间链接，多人认领日期、写多条祝福，跨设备同步，到期回看。
 *   - 没有 #r=：创建房间（标题 + 1–9 个日期），生成分享链接和房主链接。
 *   - 有 #r=：显示日期列表；封存日期只显示「祝福已封存」和条数，到期后显示正文。
 *   - 房主（#r=...&o=1 且本机存着 owner key）：可预览封存内容、改标题/日期、删房间。
 * 怎么用：room.html 自动加载。Supabase 地址与 anon key 配在 room.html 的 <head>。
 */

import {
  MAX_DAYS, MAX_TITLE, STORE_KEYS, checkRoomPayload, cleanBody, cleanNickname, cleanToken, dayEmoji, dayLabel,
  defaultDays, errorText, normalizeRecovery, parseRoomHash, randomUUID, roomConfig, roomLink, rpcErrorCode,
} from './room-common.js';

const $ = (id) => document.getElementById(id);
const config = roomConfig(location.search);
const route = parseRoomHash(location.hash);

/* ---------- 本机存储 ---------- */
function readStore(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function writeStore(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 隐私模式：房主 key 只在本次会话有效 */
  }
}

let roomKey = route?.roomKey || '';
const ownerKey = roomKey ? readStore(STORE_KEYS.owner, {})[roomKey] || '' : '';
// 本机存的主人 key 优先；用恢复码解锁后换成恢复码（同样能过 owner_ok）。
let ownerSecret = ownerKey;
const myCreds = () => (roomKey ? readStore(STORE_KEYS.creds, {})[roomKey] || {} : {});
function saveCred(wishId, token) {
  if (!roomKey) return;
  const all = readStore(STORE_KEYS.creds, {});
  all[roomKey] = { ...(all[roomKey] || {}), [wishId]: token };
  writeStore(STORE_KEYS.creds, all);
}
function dropCred(wishId) {
  const all = readStore(STORE_KEYS.creds, {});
  if (all[roomKey]) { delete all[roomKey][wishId]; writeStore(STORE_KEYS.creds, all); }
}

/* ---------- 小工具 ---------- */
let toastTimer;
function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2400);
}

async function copy(text, okMessage) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(okMessage);
  } catch {
    showToast('复制失败，请手动选中链接复制');
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/* ---------- Supabase 客户端 ---------- */
let client = null;
function db() {
  if (client) return client;
  if (config.error) throw new Error('not_configured');
  client = window.supabase.createClient(config.url, config.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

async function rpc(name, args) {
  const { data, error } = await db().rpc(name, args);
  if (error) {
    const code = rpcErrorCode(error);
    const wrapped = new Error(code);
    wrapped.code = code;
    throw wrapped;
  }
  return data;
}

function showConfigProblem() {
  $('config-error').hidden = false;
  if (config.error === 'not_anon' || config.error === 'bad_key') {
    $('config-error').textContent = '配置的 anon key 无效（只允许 anon key，不能放 service_role key）。';
  } else if (config.error === 'bad_url') {
    $('config-error').textContent = 'Supabase 地址必须是以 https:// 开头的项目地址。';
  }
  if (!window.supabase) {
    $('config-error').textContent = 'Supabase 脚本没有加载成功，检查网络后再刷新。';
  }
  document.querySelectorAll('form, #create-panel').forEach((n) => { n.inert = true; });
}

/* ---------- 渲染 ---------- */
function renderDays(payload) {
  const list = $('days');
  list.replaceChildren();
  for (const day of payload.days) {
    const item = el('li', 'day-card');
    item.dataset.day = day.day;
    item.dataset.unlocked = day.unlocked ? '1' : '0';

    const head = el('div', 'day-head');
    head.append(el('span', 'day-emoji', dayEmoji(day.day)), el('strong', 'day-name', dayLabel(day.day)));
    const meta = el('span', 'day-meta');
    meta.textContent = day.claimed_by ? `认领：${day.claimed_by}` : '还没人认领';
    head.append(meta);
    item.append(head);

    if (!day.unlocked) {
      const sealed = el('p', 'sealed');
      sealed.append(el('span', '', '🔒 祝福已封存'), el('span', 'sealed-count', day.wish_count ? `已收 ${day.wish_count} 条` : '等你的祝福'));
      item.append(sealed);
      if (!payload.preview) item.append(writeForm(day.day));
    } else {
      const wishes = el('div', 'wishes');
      if (!day.wishes.length) wishes.append(el('p', 'hint', '这一天还没人写。'));
      for (const w of day.wishes) {
        const card = el('article', 'wish');
        const head = el('div', 'wish-head');
        head.append(el('span', 'wish-who', w.nickname), el('span', 'wish-no', `#${w.id}`));
        card.append(head, el('p', 'wish-text', w.text));
        const token = myCreds()[w.id];
        if (token) {
          const del = el('button', 'btn btn--small btn--ghost', '🗑 删除我的这条');
          del.type = 'button';
          del.addEventListener('click', async () => {
            if (!confirm('删除这条祝福？不能恢复。')) return;
            del.disabled = true;
            try {
              await rpc('room_delete_wish', { p_room_key: roomKey, p_wish_id: w.id, p_token: token });
              dropCred(w.id);
              showToast('已删除');
              await loadRoom();
            } catch (e) {
              showToast(errorText(e.code || e.message));
              del.disabled = false;
            }
          });
          card.append(del);
        }
        wishes.append(card);
      }
      item.append(wishes);
      if (!payload.preview) item.append(writeForm(day.day));
    }

    if (!payload.preview) {
      item.append(claimRow(day));
    }
    list.append(item);
  }
}

function claimRow(day) {
  const row = el('div', 'claim-row');
  const mine = readStore(STORE_KEYS.mine, {})[roomKey]?.[day.day];
  const btn = el('button', 'btn btn--small btn--ghost', mine ? '✋ 我已认领 · 改名' : '✋ 认领这一天');
  btn.type = 'button';
  btn.addEventListener('click', async () => {
    const nickname = cleanNickname($('nickname').value);
    if (!nickname) {
      showToast('先在上面填一个昵称');
      $('nickname').focus();
      return;
    }
    const mineMap = readStore(STORE_KEYS.mine, {});
    const clientKey = mineMap[roomKey]?.[day.day] || randomUUID();
    btn.disabled = true;
    try {
      const res = await rpc('room_claim', { p_room_key: roomKey, p_day: day.day, p_nickname: nickname, p_client_key: clientKey });
      if (res.mine) {
        mineMap[roomKey] = { ...(mineMap[roomKey] || {}), [day.day]: clientKey };
        writeStore(STORE_KEYS.mine, mineMap);
        writeStore(STORE_KEYS.nick, nickname);
        showToast('认领成功');
      } else {
        showToast(`${dayLabel(day.day)} 已被 ${res.claimed_by} 认领`);
      }
      await loadRoom();
    } catch (e) {
      showToast(errorText(e.code || e.message));
      btn.disabled = false;
    }
  });
  row.append(btn);
  return row;
}

function writeForm(day) {
  const form = el('form', 'write-form');
  const textarea = el('textarea');
  textarea.rows = 3;
  textarea.maxLength = 1500;
  textarea.placeholder = '写一条祝福，可以写多条……';
  textarea.setAttribute('aria-label', `${dayLabel(day)} 的祝福`);
  const send = el('button', 'btn btn--small', '🧧 送出祝福');
  send.type = 'submit';
  form.append(textarea, send);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const nickname = cleanNickname($('nickname').value);
    const body = cleanBody(textarea.value);
    if (!nickname) {
      showToast('先在上面填一个昵称');
      $('nickname').focus();
      return;
    }
    if (!body) {
      showToast('祝福不能为空');
      textarea.focus();
      return;
    }
    send.disabled = true;
    try {
      const res = await rpc('room_add_wish', { p_room_key: roomKey, p_day: day, p_nickname: nickname, p_text: body });
      writeStore(STORE_KEYS.nick, nickname);
      if (res?.id && res?.token) saveCred(res.id, res.token);
      textarea.value = '';
      // 删除凭证只返回这一次：给用户一个可保存的私密链接 + 凭证。
      showToast('祝福已送达，到期揭晓；删除凭证已存本机');
      if (res?.id && res?.token) {
        $('delete-id').value = res.id;
        $('delete-token').value = res.token;
        $('delete-panel').hidden = false;
        $('delete-panel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      await loadRoom();
    } catch (e) {
      showToast(errorText(e.code || e.message));
      send.disabled = false;
    }
  });
  return form;
}

function renderOwner(payload) {
  const panel = $('owner-panel');
  panel.hidden = !payload.preview;
  if (!payload.preview) return;
  $('owner-title').value = payload.title;
  const chips = $('owner-days');
  chips.replaceChildren();
  for (const day of payload.days) {
    const label = el('label', 'chip');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = day.day;
    cb.checked = true;
    cb.disabled = day.wish_count > 0 || Boolean(day.claimed_by);
    label.append(cb, ` ${dayLabel(day.day)}${cb.disabled ? '（有内容）' : ''}`);
    chips.append(label);
  }
  $('owner-preview').textContent = payload.preview ? '👁 房主预览：封存中的内容也可见' : '';
}

/* ---------- 数据加载 ---------- */
async function loadRoom() {
  if (!roomKey) return;
  try {
    const data = await rpc('room_read', { p_room_key: roomKey, p_owner_key: ownerSecret || null });
    const problems = checkRoomPayload(data);
    if (problems.length) throw new Error(problems.join('；'));
    $('room-title').textContent = data.title;
    document.title = `${data.title} · 春节共享房间`;
    renderDays(data);
    renderOwner(data);
    $('share-panel').hidden = false;
    $('share-link').value = roomLink(roomKey, location.href, { title: data.title });
    $('owner-link').value = ownerKey ? roomLink(roomKey, location.href, { owner: true, title: data.title }) : '';
    $('owner-link-row').hidden = !ownerKey;
    $('copy-owner-link').hidden = !ownerKey;
    $('recover-panel').hidden = data.preview;
    $('join-owner-hint').hidden = !data.preview;
    $('join-panel').hidden = false;
    $('room-view').hidden = false;
    $('create-panel').hidden = true;
    $('nickname').value = readStore(STORE_KEYS.nick, '');
  } catch (e) {
    $('room-view').hidden = true;
    $('room-error').hidden = false;
    $('room-error').textContent = errorText(e.code || e.message);
  }
}

/* ---------- 创建房间 ---------- */
if (!route) {
  $('create-panel').hidden = false;
  const daysBox = $('day-picker');
  for (const iso of defaultDays()) {
    const label = el('label', 'chip');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = iso;
    cb.checked = true;
    label.append(cb, ` ${dayLabel(iso)}`);
    daysBox.append(label);
  }
  $('create-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const title = $('room-name').value.trim().slice(0, MAX_TITLE);
    const days = [...daysBox.querySelectorAll('input:checked')].map((i) => i.value).sort();
    if (!title) return showToast('给房间起个名字');
    if (days.length < 1 || days.length > MAX_DAYS) return showToast(`选 1–${MAX_DAYS} 个日期`);
    const btn = $('create-btn');
    btn.disabled = true;
    try {
      const res = await rpc('room_create', { p_title: title, p_days: days });
      const owners = readStore(STORE_KEYS.owner, {});
      owners[res.room_key] = res.owner_key;
      writeStore(STORE_KEYS.owner, owners);
      $('create-panel').hidden = true;
      $('created-panel').hidden = false;
      $('created-room-link').value = roomLink(res.room_key, location.href, { title: res.title });
      $('created-owner-link').value = roomLink(res.room_key, location.href, { owner: true, title: res.title });
      // 恢复短语只返回这一次：只显示，不写入 URL、不写进本机存储。
      $('created-recovery').value = res.recovery_phrase || '';
    } catch (e) {
      showToast(errorText(e.code || e.message));
      btn.disabled = false;
    }
  });
}

/* ---------- 分享与房主操作 ---------- */
$('copy-room-link')?.addEventListener('click', () => copy($('share-link').value, '房间链接已复制'));
$('copy-owner-link')?.addEventListener('click', () => copy($('owner-link').value, '房主链接已复制，别分享给别人'));
$('copy-created-room')?.addEventListener('click', () => copy($('created-room-link').value, '房间链接已复制'));
$('copy-created-owner')?.addEventListener('click', () => copy($('created-owner-link').value, '房主链接已复制，自己收好'));
$('copy-created-recovery')?.addEventListener('click', () => copy($('created-recovery').value, '恢复码已复制，自己收好'));
$('go-room')?.addEventListener('click', () => { location.href = $('created-room-link').value; });

/* ---------- 我是主人：恢复码解锁（跨设备，不靠设备指纹） ---------- */
$('recover-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const phrase = normalizeRecovery($('recover-input').value);
  if (!phrase) return showToast('先输入主人恢复码');
  const btn = event.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    await rpc('room_owner_recover', { p_room_key: roomKey, p_recovery: phrase });
    ownerSecret = phrase;
    $('recover-input').value = '';
    showToast('已解锁主人视图');
    await loadRoom();
  } catch (e) {
    showToast(errorText(e.code || e.message));
  } finally {
    btn.disabled = false;
  }
});

/* ---------- 删除我的一条祝福：本机凭证自动记住，换设备粘贴凭证也行 ---------- */
$('delete-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const wishId = $('delete-id').value.trim();
  const token = cleanToken($('delete-token').value);
  if (!/^\d+$/.test(wishId)) return showToast('祝福编号是数字，如 42');
  if (!token) return showToast('删除凭证是 32 位十六进制，请检查');
  if (!confirm('删除这条祝福？不能恢复。')) return;
  try {
    await rpc('room_delete_wish', { p_room_key: roomKey, p_wish_id: Number(wishId), p_token: token });
    dropCred(wishId);
    $('delete-id').value = '';
    $('delete-token').value = '';
    showToast('已删除');
    await loadRoom();
  } catch (e) {
    showToast(errorText(e.code || e.message));
  }
});

$('owner-save')?.addEventListener('click', async () => {
  if (!ownerSecret) return;
  const title = $('owner-title').value.trim().slice(0, MAX_TITLE);
  const days = [...$('owner-days').querySelectorAll('input:checked')].map((i) => i.value).sort();
  if (!title) return showToast('房间名不能为空');
  if (!days.length) return showToast('至少留一天');
  try {
    await rpc('room_owner_update', { p_room_key: roomKey, p_owner_key: ownerSecret, p_title: title, p_days: days });
    showToast('已保存');
    await loadRoom();
  } catch (e) {
    showToast(errorText(e.code || e.message));
  }
});

$('owner-delete')?.addEventListener('click', async () => {
  if (!ownerSecret || !confirm('删除整个房间？所有祝福都会一起删除，不能恢复。')) return;
  try {
    await rpc('room_owner_delete', { p_room_key: roomKey, p_owner_key: ownerSecret });
    const owners = readStore(STORE_KEYS.owner, {});
    delete owners[roomKey];
    writeStore(STORE_KEYS.owner, owners);
    showToast('房间已删除');
    setTimeout(() => { location.href = 'index.html'; }, 900);
  } catch (e) {
    showToast(errorText(e.code || e.message));
  }
});

$('nickname')?.addEventListener('change', () => writeStore(STORE_KEYS.nick, cleanNickname($('nickname').value)));

/* ---------- 启动 ---------- */
if (config.error || !window.supabase) {
  showConfigProblem();
} else {
  loadRoom();
}
