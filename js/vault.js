/**
 * 春节寄语 · 我的祝福储藏阁（vault.html）
 * 做什么：独立于送礼页的个人储藏阁。
 *   - 未创建/未恢复：注册（只取名字，日期按当前活动周期预置十六天）或找回。
 *   - 已进入：十六格木纹储藏阁；未揭晓只显示封存计数，揭晓后点红包弹信纸。
 *   - 阁主管理（分享、改名、写策略、日期、公开、删除、按确认码审核）收在折叠面板里。
 * 怎么用：vault.html 自动加载；链接形如 vault.html#r=<32 位 key>（&o=1 为阁主视图）。
 */

import {
  MAX_DAYS, MAX_TITLE, STORE_KEYS, checkRoomPayload, codeShapeOk, dayEmoji, dayLabel, dayShortLabel,
  defaultDays, errorText, normalizeCode, normalizeRecovery, parseRoomHash, recoveryFromInput, roomConfig, roomKeyFromInput,
  roomLink, rpcErrorCode,
} from './room-common.js';
import { SPRING_DAYS, springCycleDays } from './common.js';
import { renderMarkdown } from './markdown.js';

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

let roomKey = route?.roomKey || (!location.hash ? (readStore(STORE_KEYS.last, '') || '') : '');
// ponytail: 自动恢复只接受 32 位储藏阁 key；旧/坏记忆不能挡住入口。
const ownerKey = roomKey ? readStore(STORE_KEYS.owner, {})[roomKey] || '' : '';
// 本机存的主人 key 优先；用好友找寻码解锁后换成它（同样能过 owner_ok）。
let ownerSecret = ownerKey;
const myCreds = () => (roomKey ? readStore(STORE_KEYS.creds, {})[roomKey] || {} : {});
const myFindCode = () => (roomKey ? (readStore(STORE_KEYS.find, {})[roomKey] || readStore(STORE_KEYS.owner, {})[roomKey] || '') : '');
let lastPayload = null;

/* ---------- 小工具 ---------- */
let toastTimer;
function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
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
  console.error('祝福储藏阁配置问题：', config.error || '服务脚本未加载');
  $('config-error').hidden = false;
  $('vault-entry').hidden = true;
  $('vault-view').hidden = true;
}

/* ---------- 十六格储藏阁 ---------- */
function renderIntroGrid() {
  const grid = $('home-grid');
  if (!grid) return;
  grid.replaceChildren();
  for (const item of SPRING_DAYS) {
    const cell = el('div', 'vault-cell vault-cell--intro');
    const head = el('div', 'vault-cell-head');
    head.append(el('span', 'vault-emoji', item.emoji), el('span', 'vault-day', item.day));
    cell.append(head, el('p', 'vault-hint', item.hint));
    grid.append(cell);
  }
}

function renderGrid(payload) {
  const grid = $('vault-grid');
  grid.replaceChildren();
  const byDay = new Map();
  const bucket = (day) => {
    if (!byDay.has(day)) byDay.set(day, { revealed: [], sealed: 0 });
    return byDay.get(day);
  };
  for (const day of payload.days || []) bucket(day);
  for (const w of payload.wishes || []) bucket(w.day).revealed.push(w);
  for (const [day, count] of Object.entries(payload.sealed?.by_day || {})) bucket(day).sealed = Number(count) || 0;

  for (const [day, { revealed, sealed }] of [...byDay.entries()].sort()) {
    const cell = el('div', 'vault-cell');
    cell.dataset.day = day;
    const head = el('div', 'vault-cell-head');
    head.append(el('span', 'vault-emoji', dayEmoji(day)), el('span', 'vault-day', dayShortLabel(day)));
    cell.append(head);

    const packets = el('div', 'vault-packets');
    for (const w of revealed) {
      const wrap = el('div', 'vault-packet');
      const packet = el('button', 'red-packet');
      packet.type = 'button';
      packet.setAttribute('aria-label', `打开 ${w.nickname} 的祝福红包`);
      packet.append(el('span', 'rp-seal', '福'));
      packet.addEventListener('click', () => openLetter(w));
      wrap.append(packet);
      // 公开状态一眼可见：双方都公开=亮金点，只一方公开=半暗点。
      const badge = el('span', `rp-public${w.writer_public ? ' is-on' : ''}${w.mine || lastPayload?.owner ? '' : ' is-hidden'}`);
      badge.setAttribute('aria-hidden', 'true');
      wrap.append(badge);
      packets.append(wrap);
    }
    if (!revealed.length && !sealed) packets.append(el('span', 'vault-empty', '等待祝福'));
    if (sealed) packets.append(el('span', 'vault-sealed', `🔒 已封存 ${sealed}`));
    cell.append(packets);
    grid.append(cell);
  }

  const total = Number(payload.sealed?.count || 0);
  const totalBox = $('sealed-total');
  totalBox.hidden = !total;
  totalBox.textContent = total ? `🔒 还有 ${total} 个红包待揭晓（日期未公开）` : '';
}

/* ---------- 信纸弹窗 ---------- */
const letter = $('letter');
function openLetter(w) {
  $('letter-who').textContent = `写给 ${w.nickname} 的祝福`;
  renderMarkdown($('letter-text'), w.text);
  const writerRow = $('letter-writer-row');
  const ownerRow = $('letter-owner-row');
  const isOwner = Boolean(lastPayload?.owner);
  // 公开是每条红包的事：写帖人可设「允许其他人看到」，阁主可设「公开这条」。
  writerRow.hidden = !w.mine;
  ownerRow.hidden = !isOwner || w.mine;
  $('letter-public').hidden = writerRow.hidden && ownerRow.hidden;
  $('letter-writer-public').checked = Boolean(w.writer_public);
  $('letter-owner-public').checked = Boolean(lastPayload?.owner_public);
  $('letter-public-hint').textContent = w.mine
    ? '阁主也同意后，其他访客才能在揭晓后看到这条（称谓会半匿名）。'
    // ponytail: 服务端没有「每条红包的阁主同意」字段，阁主的同意仍是整阁一个开关；
    // 这里提供入口，并如实说明它影响全阁。要逐条控制得加字段 + 改 RPC。
    : '阁主的同意对全阁生效：打开后，写帖人也同意的红包都会对其他访客公开（称谓半匿名）。';
  letter.dataset.wishId = w.id;
  letter.showModal();
}
$('letter-close').addEventListener('click', () => letter.close());
letter.addEventListener('click', (event) => {
  if (event.target === letter) letter.close();
});

async function togglePublic(box, run) {
  box.disabled = true;
  try {
    await run(box.checked);
    await loadVault();
  } catch (e) {
    box.checked = !box.checked;
    showToast(errorText(e.code || e.message));
  } finally {
    box.disabled = false;
  }
}
$('letter-writer-public').addEventListener('change', (event) => {
  const box = event.target;
  const id = letter.dataset.wishId;
  togglePublic(box, async (value) => {
    await rpc('room_writer_set_public', { p_room_key: roomKey, p_wish_id: Number(id), p_token: myCreds()[id], p_public: value });
    showToast(value ? '已设为公开（还需阁主同意，其他访客才可能看到）' : '已设为不公开');
  });
});
$('letter-owner-public').addEventListener('change', (event) => {
  const box = event.target;
  togglePublic(box, async (value) => {
    await rpc('room_owner_set_public', { p_room_key: roomKey, p_owner_key: ownerSecret, p_public: value });
    showToast(value ? '已允许公开：写帖人也同意的红包，其他访客可见' : '已关闭：其他访客看不到任何正文');
  });
});

/* ---------- 阁主面板 ---------- */
function renderOwner(payload) {
  const panel = $('owner-panel');
  panel.hidden = !payload.owner;
  $('recover-form-inroom').hidden = false;
  $('review-fold').hidden = !payload.owner;
  if (!payload.owner) return;
  $('owner-title').value = payload.title;
  $('owner-policy').value = payload.write_policy === 'approval' ? 'approval' : 'open';
  syncReviewVisibility(payload);
  const pending = Number(payload.pending || 0);
  $('owner-pending').textContent = pending
    ? `还剩 ${pending} 条祝福待审核，批准后才会加入储藏阁`
    : '没有待审核的祝福。';
}

// 只有「先给我确认」的写策略下才需要审核入口；审核区是储藏阁右上角的小菜单。
function syncReviewVisibility(payload = lastPayload) {
  const fold = $('review-fold');
  fold.hidden = !payload?.owner || payload.write_policy !== 'approval';
}

// 分享 / 设置两张便利贴互斥展开：点开一张自动收起另一张，两张都能全部收起。
const notes = [$('share-note'), $('settings-note')];
notes.forEach((note) => note.addEventListener('toggle', () => {
  if (note.open) notes.forEach((other) => { if (other !== note) other.open = false; });
}));

/* ---------- 加载储藏阁 ---------- */
async function loadVault() {
  if (!roomKey) return;
  try {
    const tokens = Object.values(myCreds());
    const data = await rpc('room_read', { p_room_key: roomKey, p_owner_key: ownerSecret || null, p_view_tokens: tokens.length ? tokens : null });
    const problems = checkRoomPayload(data);
    if (problems.length) throw new Error(problems.join('；'));
    lastPayload = data;
    writeStore(STORE_KEYS.last, roomKey);
    $('vault-title').textContent = data.title;
    $('share-link').value = roomLink(roomKey, location.href, { title: data.title });
    $('owner-link').value = ownerKey ? roomLink(roomKey, location.href, { owner: true, title: data.title }) : '';
    $('owner-link-row').hidden = !ownerKey;
    $('copy-owner-link').hidden = !ownerKey;
    $('switch-vault').hidden = !ownerKey;
    renderGrid(data);
    renderOwner(data);
    $('vault-entry').hidden = true;
    $('created-panel').hidden = true;
    $('vault-view').hidden = false;
    $('vault-error').hidden = true;
  } catch (e) {
    $('vault-view').hidden = true;
    $('vault-error').hidden = false;
    $('vault-error').textContent = errorText(e.code || e.message);
  }
}

/* ---------- 入口：注册 / 找回 ---------- */
// 注册时按当前活动周期预置十六天；已经过去的日子数据库不收，所以只留今天及以后。
function vaultDays() {
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  let cycle = defaultDays();
  if (cycle[cycle.length - 1] < today) cycle = springCycleDays(new Date(Date.now() + 400 * 86400000));
  const left = cycle.filter((d) => d >= today);
  return left.length ? left : cycle;
}
const registerDialog = $('register-dialog');
const recoverDialog = $('recover-dialog');
$('vault-toggle').addEventListener('click', () => recoverDialog.showModal());
$('paste-recover').addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    $('recover-input').value = text.trim();
    $('recover-input').focus();
  } catch {
    showToast('读取剪贴板失败，请手动长按输入框粘贴');
  }
});
$('register-toggle').addEventListener('click', () => {
  recoverDialog.close();
  registerDialog.showModal();
  $('room-name').focus();
});
[registerDialog, recoverDialog].forEach((dialog) => {
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
});

$('register-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (event.submitter?.value === 'cancel') {
    registerDialog.close();
    return;
  }
  const title = $('room-name').value.trim().slice(0, MAX_TITLE);
  if (!title) return showToast('给祝福储藏阁起个名字');
  const btn = $('create-btn');
  btn.disabled = true;
  try {
    const days = vaultDays();
    const res = await rpc('room_create', { p_title: title, p_days: days });
    const owners = readStore(STORE_KEYS.owner, {});
    owners[res.room_key] = res.owner_key;
    writeStore(STORE_KEYS.owner, owners);
    roomKey = res.room_key;
    ownerSecret = res.owner_key;
    registerDialog.close();
    $('vault-entry').hidden = true;
    $('created-panel').showModal();
    $('created-room-link').value = roomLink(res.room_key, location.href, { title: res.title });
    $('created-owner-link').value = roomLink(res.room_key, location.href, { owner: true, title: res.title });
    // 好友找码只返回这一次：存本机供分享，不写入 URL；阁主 key 另走专属链接。
    $('created-recovery').value = res.recovery_phrase || '';
  } catch (e) {
    showToast(errorText(e.code || e.message));
  } finally {
    btn.disabled = false;
  }
});

// 打开：粘贴储藏阁链接、32 位编号或好友找寻码。找码只定位房间，不授予阁主权限。
$('recover-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (event.submitter?.value === 'cancel') {
    recoverDialog.close();
    return;
  }
  const raw = $('recover-input').value.trim();
  if (!raw) return showToast('先粘贴储藏阁链接或好友找寻码');
  const key = roomKeyFromInput(raw);
  const findCode = recoveryFromInput(raw);
  if (!key && !findCode) return showToast('没认出储藏阁链接或好友找寻码');
  let found = null;
  if (!key && findCode) {
    try {
      found = await rpc('room_find_by_code', { p_find_code: findCode });
    } catch (e) {
      return showToast(errorText(e.code || e.message));
    }
  }
  roomKey = key || found.room_key;
  if (findCode) {
    const finds = readStore(STORE_KEYS.find, {});
    finds[roomKey] = findCode;
    writeStore(STORE_KEYS.find, finds);
  }
  ownerSecret = '';
  history.replaceState(null, '', `#r=${roomKey}`);
  recoverDialog.close();
  showToast(found ? '已通过好友找寻码打开储藏阁' : '已打开储藏阁');
  await loadVault();
});

// 储藏阁视图内的好友找寻码
$('recover-form-inroom').addEventListener('submit', async (event) => {
  event.preventDefault();
  const phrase = normalizeRecovery($('recover-input-inroom').value);
  if (!phrase) return showToast('先输入好友找寻码');
  const btn = event.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    const found = await rpc('room_find_by_code', { p_find_code: phrase });
    if (found.room_key !== roomKey) return showToast('这个找寻码属于别的储藏阁');
    const finds = readStore(STORE_KEYS.find, {});
    finds[roomKey] = phrase;
    writeStore(STORE_KEYS.find, finds);
    $('recover-input-inroom').value = '';
    showToast('好友找寻码已保存');
    await loadVault();
  } catch (e) {
    showToast(errorText(e.code || e.message));
  } finally {
    btn.disabled = false;
  }
});

/* ---------- 分享与阁主操作 ---------- */
$('copy-room-link').addEventListener('click', () => copy($('share-link').value, '储藏阁链接已复制'));
$('copy-owner-link').addEventListener('click', () => copy($('owner-link').value, '阁主专属链接已复制，别分享给别人'));
$('copy-created-room').addEventListener('click', () => copy($('created-room-link').value, '储藏阁链接已复制'));
$('copy-created-owner').addEventListener('click', () => copy($('created-owner-link').value, '阁主专属链接已复制，自己收好'));
$('copy-created-recovery').addEventListener('click', () => copy($('created-recovery').value, '好友找寻码已复制'));
$('copy-find-code').addEventListener('click', () => copy(myFindCode(), '好友找寻码已复制'));
$('go-room').addEventListener('click', () => {
  $('created-panel').close();
});
// 关闭创建成功弹窗：收起弹窗并进入储藏阁视图（链接与找寻码只显示这一次）。
$('created-panel').addEventListener('close', () => {
  if (roomKey) loadVault();
  else $('vault-entry').hidden = false;
});
// 切换储藏阁：回到只显示「创建 / 打开」入口的状态，本机记住的 key 不受影响。
$('switch-vault').addEventListener('click', () => {
  roomKey = '';
  ownerSecret = '';
  try { localStorage.removeItem(STORE_KEYS.last); } catch { /* 隐私模式 */ }
  history.replaceState(null, '', location.pathname + location.search);
  $('vault-view').hidden = true;
  $('created-panel').hidden = true;
  $('vault-error').hidden = true;
  $('vault-entry').hidden = false;
});

$('owner-save').addEventListener('click', async () => {
  if (!ownerSecret) return;
  const title = $('owner-title').value.trim().slice(0, MAX_TITLE);
  const days = (lastPayload?.days || []).slice().sort();
  if (!title) return showToast('储藏阁名不能为空');
  if (!days.length || days.length > MAX_DAYS) return showToast(`至少留一天，最多 ${MAX_DAYS} 天`);
  try {
    await rpc('room_owner_update', { p_room_key: roomKey, p_owner_key: ownerSecret, p_title: title, p_days: days });
    showToast('已保存');
    await loadVault();
  } catch (e) {
    showToast(errorText(e.code || e.message));
  }
});

$('owner-delete').addEventListener('click', async () => {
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

$('owner-policy').addEventListener('change', async (event) => {
  if (!ownerSecret) return;
  const select = event.target;
  select.disabled = true;
  try {
    await rpc('room_owner_set_policy', { p_room_key: roomKey, p_owner_key: ownerSecret, p_policy: select.value });
    showToast(select.value === 'approval' ? '已切换：新红包需要你确认' : '已切换：任何人都可以直接写祝福');
    syncReviewVisibility({ ...lastPayload, write_policy: select.value });
    await loadVault();
  } catch (e) {
    showToast(errorText(e.code || e.message));
  } finally {
    select.disabled = false;
  }
});

$('review-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!ownerSecret) return;
  const code = normalizeCode($('review-code').value);
  if (!codeShapeOk(code)) return showToast('确认码是 6 位，不含 0/O/1/I/L');
  const approve = event.submitter?.value !== 'reject';
  const btnRow = event.target.querySelectorAll('button');
  btnRow.forEach((b) => { b.disabled = true; });
  try {
    const res = await rpc('room_review_wish', { p_room_key: roomKey, p_owner_key: ownerSecret, p_code: code, p_approve: approve });
    $('review-code').value = '';
    showToast(res?.status === 'approved' ? '已批准，红包进入储藏阁' : '已拒绝');
    await loadVault();
  } catch (e) {
    showToast(errorText(e.code || e.message));
  } finally {
    btnRow.forEach((b) => { b.disabled = false; });
  }
});

renderIntroGrid();

/* ---------- 启动 ---------- */
// 单页化后 index.html 与 vault.html 共用本脚本；主应用就是当前页面。
if (!roomKey && location.hash === '#mine') history.replaceState(null, '', location.pathname + location.search);
if (config.error || !window.supabase) {
  showConfigProblem();
} else if (roomKey) {
  history.replaceState(null, '', `#r=${roomKey}${ownerSecret ? '&o=1' : ''}`);
  loadVault();
} else {
  $('vault-entry').hidden = false;
}
