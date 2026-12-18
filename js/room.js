/**
 * 春节寄语 · 红包储藏阁页
 * 做什么：一个储藏阁链接，多人写祝福红包，跨设备同步，到期回看。
 *   - 没有 #r=：创建储藏阁（标题 + 1–9 个日期目录），生成分享链接和阁主链接。
 *   - 有 #r=：平铺显示已揭晓的红包；未揭晓整条不显示（除非阁主且写帖人暴露了日期）。
 *   - 主人（#r=...&o=1 或恢复码解锁）：可改标题/日期、删房间、开关公开；揭晓后能看到全部正文，
 *     揭晓前同样被日期 gate 封存。确认码审批流程尚未实现（确认码只确认发送，不预览正文）。
 * 怎么用：room.html 自动加载。Supabase 地址与 anon key 配在 room.html 的 <head>。
 */

import {
  MAX_DAYS, MAX_TITLE, STORE_KEYS, checkRoomPayload, cleanBody, cleanNickname, cleanToken, dayEmoji, dayLabel,
  defaultDays, errorText, hasProfanity, normalizeRecovery, parseRoomHash, randomUUID, roomConfig, roomLink, rpcErrorCode,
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
    /* 隐私模式：阁主 key 只在本次会话有效 */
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
// 日期卡片的 DOM 结构/class 保持不变（大宽格），只按新规则决定里面显示什么。
// 数据是平铺的：payload.wishes = 已揭晓且可见的红包；payload.sealed = 阁主可见的未揭晓计数。
function renderDays(payload) {
  const list = $('days');
  const ownerMode = Boolean(payload.owner);
  list.replaceChildren();

  const byDay = new Map();
  const bucket = (day) => {
    if (!byDay.has(day)) byDay.set(day, { revealed: [], sealed: 0 });
    return byDay.get(day);
  };
  // rooms.days 只是历史兼容：目录里保留这些日期的写入入口。
  for (const day of payload.days || []) bucket(day);
  for (const w of payload.wishes || []) bucket(w.day).revealed.push(w);
  // 未揭晓数量按天数展示；by_day 是阁主可见的「已暴露日期」数量，count 是总待揭晓数。
  const sealed = payload.sealed || {};
  for (const [day, count] of Object.entries(sealed.by_day || {})) bucket(day).sealed = Number(count) || 0;
  const totalSealed = Number(sealed.count || 0);

  for (const [day, { revealed, sealed: sealedCount }] of [...byDay.entries()].sort()) {
    const item = el('li', 'day-card');
    item.dataset.day = day;
    item.dataset.unlocked = revealed.length ? '1' : '0';

    const head = el('div', 'day-head');
    head.append(el('span', 'day-emoji', dayEmoji(day)), el('strong', 'day-name', dayLabel(day)));
    const meta = el('span', 'day-meta');
    meta.textContent = sealedCount ? `待揭晓 ${sealedCount} 条` : '';
    head.append(meta);
    item.append(head);

    if (sealedCount) {
      const box = el('p', 'sealed');
      box.append(el('span', '', '🔒 红包已封存'), el('span', 'sealed-count', `已暴露 ${sealedCount} 条`));
      item.append(box);
    }

    if (revealed.length) {
      const wishes = el('div', 'wishes');
      for (const w of revealed) {
        const card = el('article', 'wish');
        const whead = el('div', 'wish-head');
        whead.append(el('span', 'wish-who', w.nickname), el('span', 'wish-no', `#${w.id}`));
        if (w.writer_public) whead.append(el('span', 'wish-no', '公开'));
        card.append(whead, el('p', 'wish-text', w.text));
        // ponytail: 发出后的公开决定不可改；私密回执只用于本机识别，不提供修改入口。
        wishes.append(card);
      }
      item.append(wishes);
    }

    if (!ownerMode) item.append(writeForm(day));
    list.append(item);
  }
  if (ownerMode && totalSealed) {
    const item = el('li', 'day-card');
    const box = el('p', 'sealed');
    box.append(el('span', '', '🔒 还有红包待揭晓'), el('span', 'sealed-count', `共 ${totalSealed} 条（日期未公开）`));
    item.append(box);
    list.append(item);
  }
}

function writeForm(day) {
  const form = el('form', 'write-form');
  const textarea = el('textarea');
  textarea.rows = 3;
  textarea.maxLength = 1500;
  textarea.placeholder = '写一条祝福，可以写多条……';
  textarea.setAttribute('aria-label', `${dayLabel(day)} 的祝福`);
  const warn = el('p', 'hint', '');
  warn.hidden = true;
  const pubLabel = el('label', 'chip');
  const pub = document.createElement('input');
  pub.type = 'checkbox';
  pubLabel.append(pub, ' 到期后允许其他人看（阁主也同意时）');
  const dateLabel = el('label', 'chip');
  const datePub = document.createElement('input');
  datePub.type = 'checkbox';
  dateLabel.append(datePub, ' 揭晓前把日期告诉阁主（正文仍然看不到）');
  datePub.checked = true;
  const send = el('button', 'btn btn--small', '🧧 送出祝福');
  send.type = 'submit';
  form.append(textarea, warn, pubLabel, dateLabel, send);
  textarea.addEventListener('input', () => {
    const hit = hasProfanity(textarea.value);
    warn.hidden = !hit;
    warn.textContent = hit ? '可能含有不适宜的词（自动检测，可能漏判或误判）' : '';
  });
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
    if (hasProfanity(nickname) || hasProfanity(body)) {
      showToast('内容可能含有不适宜的词（自动检测，可能漏判或误判），改一下再试');
      return;
    }
    send.disabled = true;
    try {
      const res = await rpc('room_add_wish', { p_room_key: roomKey, p_day: day, p_nickname: nickname, p_text: body, p_public: pub.checked, p_date_public: datePub.checked });
      writeStore(STORE_KEYS.nick, nickname);
      if (res?.id && res?.token) saveCred(res.id, res.token);
      textarea.value = '';
      pub.checked = false;
      datePub.checked = true;
      warn.hidden = true;
      // 私密回执只返回这一次；发出后不可改、不可删，揭晓前连自己也不能看正文。
      showToast('祝福已送达，揭晓前不可查看；回执只存本机');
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
  const ownerMode = Boolean(payload.owner);
  panel.hidden = !ownerMode;
  if (!ownerMode) return;
  $('owner-title').value = payload.title;
  const chips = $('owner-days');
  chips.replaceChildren();
  for (const day of payload.days || []) {
    const label = el('label', 'chip');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = day;
    cb.checked = true;
    label.append(cb, ` ${dayLabel(day)}`);
    chips.append(label);
  }
  $('owner-preview').textContent = '主人可管理房间并在揭晓后看到全部祝福；确认码只用于确认发送，不能预览未揭晓正文。';
  const pub = $('owner-public');
  if (pub) pub.checked = Boolean(payload.owner_public);
}

/* ---------- 数据加载 ---------- */
async function loadRoom() {
  if (!roomKey) return;
  try {
    const tokens = Object.values(myCreds());
    const data = await rpc('room_read', { p_room_key: roomKey, p_owner_key: ownerSecret || null, p_view_tokens: tokens.length ? tokens : null });
    const problems = checkRoomPayload(data);
    if (problems.length) throw new Error(problems.join('；'));
    $('room-title').textContent = data.title;
    document.title = `${data.title} · 红包储藏阁`;
    renderDays(data);
    renderOwner(data);
    $('share-panel').hidden = false;
    $('share-link').value = roomLink(roomKey, location.href, { title: data.title });
    $('owner-link').value = ownerKey ? roomLink(roomKey, location.href, { owner: true, title: data.title }) : '';
    $('owner-link-row').hidden = !ownerKey;
    $('copy-owner-link').hidden = !ownerKey;
    $('recover-panel').hidden = data.owner;
    $('join-owner-hint').hidden = !data.owner;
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
    if (!title) return showToast('给储藏阁起个名字');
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

/* ---------- 分享与阁主操作 ---------- */
$('copy-room-link')?.addEventListener('click', () => copy($('share-link').value, '储藏阁链接已复制'));
$('copy-owner-link')?.addEventListener('click', () => copy($('owner-link').value, '阁主链接已复制，别分享给别人'));
$('copy-created-room')?.addEventListener('click', () => copy($('created-room-link').value, '储藏阁链接已复制'));
$('copy-created-owner')?.addEventListener('click', () => copy($('created-owner-link').value, '阁主链接已复制，自己收好'));
$('copy-created-recovery')?.addEventListener('click', () => copy($('created-recovery').value, '恢复码已复制，自己收好'));
$('go-room')?.addEventListener('click', () => { location.href = $('created-room-link').value; });

/* ---------- 我是主人：恢复码解锁（跨设备，不靠设备指纹） ---------- */
$('recover-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const phrase = normalizeRecovery($('recover-input').value);
  if (!phrase) return showToast('先输入阁主恢复码');
  const btn = event.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    await rpc('room_owner_recover', { p_room_key: roomKey, p_recovery: phrase });
    ownerSecret = phrase;
    $('recover-input').value = '';
    showToast('已解锁阁主视图');
    await loadRoom();
  } catch (e) {
    showToast(errorText(e.code || e.message));
  } finally {
    btn.disabled = false;
  }
});

/* ponytail: 发出后的红包不可删除，写帖人删除入口已按 PRD 移除。 */

$('owner-save')?.addEventListener('click', async () => {
  if (!ownerSecret) return;
  const title = $('owner-title').value.trim().slice(0, MAX_TITLE);
  const days = [...$('owner-days').querySelectorAll('input:checked')].map((i) => i.value).sort();
  if (!title) return showToast('储藏阁名不能为空');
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
  if (!ownerSecret || !confirm('删除整个储藏阁？所有祝福红包都会一起删除，不能恢复。')) return;
  try {
    await rpc('room_owner_delete', { p_room_key: roomKey, p_owner_key: ownerSecret });
    const owners = readStore(STORE_KEYS.owner, {});
    delete owners[roomKey];
    writeStore(STORE_KEYS.owner, owners);
    showToast('储藏阁已删除');
    setTimeout(() => { location.href = 'index.html'; }, 900);
  } catch (e) {
    showToast(errorText(e.code || e.message));
  }
});

$('owner-public')?.addEventListener('change', async (event) => {
  if (!ownerSecret) return;
  const box = event.target;
  box.disabled = true;
  try {
    await rpc('room_owner_set_public', { p_room_key: roomKey, p_owner_key: ownerSecret, p_public: box.checked });
    showToast(box.checked ? '已允许：其他访客可看双方都公开的祝福' : '已关闭：其他访客看不到任何正文');
    await loadRoom();
  } catch (e) {
    box.checked = !box.checked;
    box.disabled = false;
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
