/**
 * 春节寄语 · 我的祝福储藏阁（vault.html）
 * 做什么：独立于送礼页的个人储藏阁。
 *   - 未创建/未恢复：注册（只取名字，日期按当前活动周期预置十六天）或找回。
 *   - 已进入：十六格木纹储藏阁；未揭晓只显示封存计数，揭晓后点红包弹信纸。
 *   - 阁主管理（分享、改名、写策略、日期、公开、删除、按确认码审核）收在折叠面板里。
 * 怎么用：index.html 只渲染介绍格；vault.html 自动加载；链接形如 vault.html#r=<32 位 key>（&o=1 为阁主视图）。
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
const isHome = document.body.dataset.page === 'home';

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
let ownerSecret = ownerKey;
const myCreds = () => (roomKey ? readStore(STORE_KEYS.creds, {})[roomKey] || {} : {});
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
function showCopyFeedback(btn) {
  if (!btn.dataset.resting) btn.dataset.resting = btn.textContent;
  btn.textContent = '√复制成功';
  clearTimeout(Number(btn.dataset.timer || 0));
  btn.dataset.timer = String(setTimeout(() => { btn.textContent = btn.dataset.resting || btn.textContent; }, 3000));
}
function ownerCopyLink() {
  return roomLink(roomKey, location.href, { owner: true, title: lastPayload?.title });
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
  if (!isHome) {
    $('vault-entry').hidden = true;
    $('vault-view').hidden = true;
  }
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
    const sealedLabel = el('span', `vault-sealed${sealed ? '' : ' is-empty'}`, `🔒 已封存 ${sealed}`);
    packets.append(sealedLabel);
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
$('letter-close')?.addEventListener('click', () => letter.close());
letter?.addEventListener('click', (event) => {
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
$('letter-writer-public')?.addEventListener('change', (event) => {
  const box = event.target;
  const id = letter.dataset.wishId;
  togglePublic(box, async (value) => {
    await rpc('room_writer_set_public', { p_room_key: roomKey, p_wish_id: Number(id), p_token: myCreds()[id], p_public: value });
    showToast(value ? '已设为公开（还需阁主同意，其他访客才可能看到）' : '已设为不公开');
  });
});
$('letter-owner-public')?.addEventListener('change', (event) => {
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

/* ---------- 加载储藏阁 ---------- */
function vaultUrl(key, owner) {
  return `vault.html#r=${key}${owner ? '&o=1' : ''}`;
}
async function loadVault() {
  if (!roomKey || isHome) return;
  try {
    const tokens = Object.values(myCreds());
    const data = await rpc('room_read', { p_room_key: roomKey, p_owner_key: ownerSecret || null, p_view_tokens: tokens.length ? tokens : null });
    const problems = checkRoomPayload(data);
    if (problems.length) throw new Error(problems.join('；'));
    lastPayload = data;
    writeStore(STORE_KEYS.last, roomKey);
    $('vault-title').textContent = data.title;
    $('share-link').value = roomLink(roomKey, location.href, { title: data.title });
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

// 返回主页在任何状态下都可用：清掉本机记忆，避免下次又直接跳回旧房间。
$('back-home')?.addEventListener('click', () => {
  try {
    localStorage.removeItem(STORE_KEYS.last);
  } catch { /* 隐私模式 */ }
  roomKey = '';
  ownerSecret = '';
  location.href = 'index.html';
});

/* ---------- 入口：注册 / 找回 ---------- */
function rememberedRoomKey() {
  const last = readStore(STORE_KEYS.last, '') || '';
  if (typeof last === 'string' && /^[0-9a-f]{32,64}$/i.test(last)) return last.toLowerCase();
  const owners = readStore(STORE_KEYS.owner, {});
  const keys = owners && typeof owners === 'object' ? Object.keys(owners) : [];
  return keys.find((key) => /^[0-9a-f]{32,64}$/i.test(key))?.toLowerCase() || '';
}
// 注册时按当前活动周期预置十六天；已经过去的日子数据库不收，所以只留今天及以后。
function vaultDays() {
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  let cycle = defaultDays();
  if (cycle[cycle.length - 1] < today) cycle = springCycleDays(new Date(Date.now() + 400 * 86400000));
  const left = cycle.filter((d) => d >= today);
  return left.length ? left : cycle;
}

// 入口逻辑两页共用：无本机房间→找回/创建弹窗；有房间→跳个人阁。
const registerDialog = $('register-dialog');
const recoverDialog = $('recover-dialog');
const createdPanel = $('created-panel');
if (registerDialog && recoverDialog && createdPanel) {
  $('vault-toggle').addEventListener('click', () => {
    const key = rememberedRoomKey();
    if (key) location.href = vaultUrl(key, Boolean(readStore(STORE_KEYS.owner, {})[key]));
    else recoverDialog.showModal();
  });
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
      const base = location.href.split('#')[0];
      $('created-room-link').value = roomLink(res.room_key, base, { title: res.title });
      $('created-owner-link').dataset.link = roomLink(res.room_key, base, { owner: true, title: res.title });
      $('created-owner-link').textContent = '';
      $('copy-created-owner').dataset.link = $('created-owner-link').dataset.link;
      $('created-recovery').value = res.recovery_phrase || '';
      registerDialog.close();
      createdPanel.dataset.roomKey = res.room_key;
      createdPanel.dataset.owner = '1';
      createdPanel.showModal();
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
    location.href = vaultUrl(roomKey, false);
  });

  /* ---------- 分享与阁主操作（首页只有创建成功弹窗，其他元素不在 DOM） ---------- */
  $('copy-created-owner')?.addEventListener('click', async () => { await copy($('copy-created-owner').dataset.link || roomLink(roomKey, location.href, { owner: true, title: lastPayload?.title }), '阁主专属链接已复制，自己收好'); showCopyFeedback($('copy-created-owner')); });
  $('copy-created-recovery')?.addEventListener('click', () => copy($('created-recovery').value, '好友找寻码已复制'));
  $('go-room')?.addEventListener('click', () => {
    const key = createdPanel.dataset.roomKey;
    createdPanel.close();
    if (key) location.href = vaultUrl(key, createdPanel.dataset.owner === '1');
  });
  // 关掉创建成功弹窗：如果已经拿到房间编号，直接进入储藏阁页面。
  createdPanel.addEventListener('close', () => {
    const key = createdPanel.dataset.roomKey;
    if (key) location.href = vaultUrl(key, createdPanel.dataset.owner === '1');
    else $('vault-entry').hidden = false;
  });

  if (!isHome) {
    $('copy-room-link')?.addEventListener('click', async () => { await copy($('share-link').value, '储藏阁链接已复制'); showCopyFeedback($('copy-room-link')); });
    $('copy-owner-link')?.addEventListener('click', async () => { await copy(ownerCopyLink(), '阁主专属链接已复制，别分享给别人'); showCopyFeedback($('copy-owner-link')); });
    // 切换储藏阁：回到只显示「创建 / 打开」入口的状态，本机记住的 key 不受影响。
    $('switch-vault').addEventListener('click', () => {
      roomKey = '';
      ownerSecret = '';
      try { localStorage.removeItem(STORE_KEYS.last); } catch { /* 隐私模式 */ }
      location.href = 'vault.html';
    });

    $('owner-save')?.addEventListener('click', async () => {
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

    $('owner-policy')?.addEventListener('change', async (event) => {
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

    $('review-form')?.addEventListener('submit', async (event) => {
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
  }
}

renderIntroGrid();

/* ---------- 启动 ---------- */
if (!isHome) {
  if (!roomKey && location.hash === '#mine') history.replaceState(null, '', location.pathname + location.search);
  if (config.error || !window.supabase) {
    showConfigProblem();
  } else if (roomKey) {
    history.replaceState(null, '', `#r=${roomKey}${ownerSecret ? '&o=1' : ''}`);
    loadVault();
  } else {
    $('vault-entry').hidden = false;
  }
}
