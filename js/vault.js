/**
 * 春节寄语 · 我的祝福储藏阁（vault.html）
 * 做什么：独立于送礼页的个人储藏阁。
 *   - 未创建/未恢复：注册或找回，进入后十六格木纹储藏阁；未揭晓只显示封存计数，揭晓后点红包弹信纸。
 *   - 一天多封用横向滑轨卡片；阁主管理（分享、改名、删除、轮换链接、取回分享码）收在折叠面板里。
 * 怎么用：index.html 只渲染介绍格；vault.html 自动加载；链接形如 vault.html#r=<32 位 key>（&o=1 为阁主视图）。
 */

import {
  MAX_DAYS, MAX_TITLE, ROOM_KEY_SHAPE, STORE_KEYS, checkRoomPayload, cleanRoomRef, dayLabel, dayShortLabel,
  defaultDays, errorText, ownerLink, parseOwnerHash, parseRoomHash, recoveryFromInput, roomConfig, roomKeyFromInput,
  roomLink, rpcErrorCode, slideDone, slideRatio, splitLetter,
} from './room-common.js';

// 纯逻辑：供 self-check 直接验证，不依赖浏览器。
export function shortTitle(text, max = 14) {
  const clean = String(text ?? '').trim().replace(/\s+/g, ' ');
  return [...clean].length > max ? `${[...clean].slice(0, max).join('')}…` : clean;
}
export function shareText(link, findCode) {
  return findCode ? `${link}\n${findCode}\n` : `${link}\n`;
}
export const OWNER_KEY_SHAPE = /^[0-9a-f]{32,64}$/;
export function ownerRouteAccepted(payload) {
  return payload?.owner === true;
}
// 创建阁时的境外存放单独同意：默认不勾、与创建动作绑定但不与其他条款捆绑；
// 勾选后才允许提交，并在创建时把 CONSENT_VERSION 随房间一并落库，避免创建后再弹大框。
export function registerConsentReady(consentChecked, title = '') {
  return Boolean(consentChecked && title.trim());
}
export function isLegacyCreateSignatureError(code) {
  return code === 'PGRST202' || /p_consent_version|Could not find the function|undefined_function/i.test(String(code || ''));
}
import { SPRING_DAYS, springCycleDays, springDayOf } from './common.js';
import { CONSENT_VERSION, consentDeclineToast, ensureOverseasConsent, openConsentDetail } from './consent.js';
import { renderMarkdown } from './markdown.js';

const $ = (id) => document.getElementById(id);
const inBrowser = typeof document !== 'undefined';
const config = inBrowser ? roomConfig(location.search) : {};
const route = inBrowser ? parseRoomHash(location.hash) : null;
const isHome = inBrowser ? document.body.dataset.page === 'home' : false;
let roomKey = '';
let ownerSecret = '';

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

// 阁主链接自带凭证：#r=…&k=…&o=1（k 是独立随机的阁主 key，与房间 key 无推导关系）。
// 纯逻辑自检在 Node 下只导入本文件顶部的导出，不启动页面副作用。
if (inBrowser) browserOnly();
function browserOnly() {
const ownerRoute = parseOwnerHash(location.hash);
const switchVaultBtn = $('switch-vault');
const ownerPanelEl = $('owner-panel');
roomKey = route?.roomKey || ownerRoute?.roomKey || (!location.hash ? cleanRoomRef(readStore(STORE_KEYS.last, '')) : '');
// ponytail: 只有显式阁主路由（#r=…&k=…&o=1）才走本机缓存凭证做自动恢复；
// 纯分享链接 #r=<key> / #r=<key>&f=<code> 永远是好友视角，即使本机缓存了该 key 的阁主凭证也不套用。
// 首页点【🏮我的祝福储藏阁】由 vaultUrl(key, true) 显式带 k=…&o=1，同样走阁主路由。
ownerSecret = ownerRoute || !route?.owner ? '' : (roomKey && ROOM_KEY_SHAPE.test(roomKey) ? readStore(STORE_KEYS.owner, {})[roomKey] || '' : '');

const myCreds = () => (roomKey ? readStore(STORE_KEYS.creds, {})[roomKey] || {} : {});
let lastPayload = null;

function rememberOwner(key, secret) {
  const owners = readStore(STORE_KEYS.owner, {});
  owners[key] = secret;
  writeStore(STORE_KEYS.owner, owners);
}
// 服务器不认这个凭证了（比如链接已轮换）：本机缓存一起删掉，别再用旧 key 冒充阁主。
function dropOwner(key) {
  const owners = readStore(STORE_KEYS.owner, {});
  delete owners[key];
  writeStore(STORE_KEYS.owner, owners);
}
// 储藏阁分享码是哈希存储的，服务器不返回明文：只认本机创建时留下的一次性明文。
function findCodeFor(key) {
  return readStore(STORE_KEYS.find, {})[key] || '';
}
const storedFindCode = () => findCodeFor(roomKey);

/* ---------- 小工具 ---------- */
// 日期 → 主页同一条风俗文案；不在春节十六天内返回空串。
function customOf(iso) {
  return springDayOf(iso)?.hint || '';
}
let toastTimer;
let toastHost = null;
function showToast(message, ms = 2600) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  // <dialog> 在 top layer，普通 fixed z-index 盖不住它的 backdrop：有打开的弹窗时
  // 临时把 toast 挂进该弹窗内，close 时移回原位，让提示浮在黑色幕布之上。
  const openDialog = document.querySelector('dialog[open]:not(#toast)');
  if (openDialog) {
    if (toastHost !== openDialog) {
      toastHost = openDialog;
      openDialog.append(toast);
      openDialog.addEventListener('close', () => restoreToast(), { once: true });
    }
  } else {
    restoreToast();
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), ms);
}
function restoreToast() {
  const toast = $('toast');
  if (toastHost && !toastHost.open) {
    $('main')?.append(toast);
    toastHost = null;
  }
}
async function copy(text, okMessage, btn) {
  try {
    await navigator.clipboard.writeText(text);
    showCopyFeedback(btn);
    if (okMessage) showToast(okMessage);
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
// 日期标签：月名（腊月/正月）与日名拆成两段，宽屏同行、窄屏在月名后换行，避免被格子裁掉。
function dayNode(label) {
  const [, month, rest] = /^(腊月|正月)(.+)$/.exec(label) || [];
  const node = el('span', month ? 'vault-day vault-day--split' : 'vault-day');
  if (month) for (const part of [month, rest]) node.append(el('span', 'vault-day-part', part));
  else node.textContent = label;
  return node;
}
function showCopyFeedback(btn, restingText, ms = 3000) {
  if (!btn) return;
  if (!btn.dataset.resting) btn.dataset.resting = restingText || btn.dataset.resting || btn.textContent;
  btn.textContent = '√复制成功';
  clearTimeout(Number(btn.dataset.timer || 0));
  btn.dataset.timer = String(setTimeout(() => { btn.textContent = btn.dataset.resting || btn.textContent; }, ms));
}
function ownerCopyLink() {
  return ownerSecret ? ownerLink(roomKey, ownerSecret, location.href) : '';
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
    head.append(el('span', 'vault-emoji', item.emoji), dayNode(item.day));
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
  // 已揭晓的日期格子不再显示「已封存」：到期后 sealed 计数本来就不该出现。
  const now = payload.now ? new Date(payload.now).getTime() : Date.now();
  // isUnlocked 与服务器一致：揭晓时刻是当天 00:00（Asia/Shanghai）。
  const isUnlocked = (day) => new Date(`${day}T00:00:00+08:00`).getTime() <= now;

  for (const [day, { revealed, sealed }] of [...byDay.entries()].sort()) {
    const cell = el('div', 'vault-cell');
    cell.dataset.day = day;
    const head = el('div', 'vault-cell-head');
    head.append(dayNode(dayShortLabel(day)));
    cell.append(head);
    // 封存徽标紧跟固定高度的标题行，避免滑轨红包卡把它顶到下一行而错位。
    const sealedBadge = payload.owner && !isUnlocked(day) && sealed ? el('span', 'vault-sealed', `🔒 已封存 ${sealed}`) : null;
    if (sealedBadge) cell.append(sealedBadge);

    // 访客视图：只展示完整的日期格子，红包与封存数量全部蒙皮，点格子直接引导写祝福。
    if (!payload.owner) {
      cell.classList.add('vault-cell--veiled');
      cell.tabIndex = 0;
      cell.setAttribute('role', 'button');
      cell.setAttribute('aria-label', `${dayShortLabel(day)}，点此给这个日子送祝福`);
      const spring = springDayOf(day);
      if (spring) {
        head.prepend(el('span', 'vault-emoji', spring.emoji));
        cell.append(el('p', 'vault-hint', spring.hint));
      }
      cell.append(el('span', 'vault-veil', '🧧 在这天给TA送祝福'));
      grid.append(cell);
      continue;
    }

    // 一天多封：横向滑轨，一封一张小卡（红包 + 寄件人 + 主题），一行固定高度，可左右滑。
    if (revealed.length > 1) {
      const wrap = el('div', 'vault-rail-wrap');
      const rail = el('div', 'vault-packets vault-rail');
      rail.setAttribute('role', 'group');
      rail.setAttribute('aria-label', `${dayShortLabel(day)} ${revealed.length} 封祝福，可左右滑动`);
      for (const w of revealed) {
        const { subject } = splitLetter(w.text);
        const slide = el('button', 'vault-slide');
        slide.type = 'button';
        slide.setAttribute('aria-label', `打开 ${w.nickname} 的祝福红包${subject ? `：${subject}` : ''}`);
        const packet = el('span', 'red-packet');
        packet.setAttribute('aria-hidden', 'true');
        packet.append(el('span', 'rp-seal', '福'));
        const txt = el('span', 'vault-slide-txt');
        txt.append(el('span', 'vault-slide-from', w.nickname));
        if (subject) txt.append(el('span', 'vault-slide-theme', subject));
        slide.append(packet, txt);
        slide.addEventListener('click', () => openLetter(w));
        rail.append(slide);
      }
      // 滑到最右时撤掉渐隐，最后一封不被遮住。
      const syncFade = () => wrap.classList.toggle('is-end', rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 4);
      rail.addEventListener('scroll', syncFade, { passive: true });
      requestAnimationFrame(syncFade);
      wrap.append(rail);
      cell.append(wrap);
    } else {
      const packets = el('div', 'vault-packets');
      for (const w of revealed) {
        const wrap = el('div', 'vault-packet');
        const packet = el('button', 'red-packet');
        packet.type = 'button';
        packet.setAttribute('aria-label', `打开 ${w.nickname} 的祝福红包`);
        packet.append(el('span', 'rp-seal', '福'));
        packet.addEventListener('click', () => openLetter(w));
        wrap.append(packet);
        wrap.title = `${w.nickname} 的祝福`;
        packets.append(wrap);
      }
      cell.append(packets);
    }
    grid.append(cell);
  }

  const total = Number(payload.sealed?.count || 0);
  const totalBox = $('sealed-total');
  totalBox.hidden = !total || !payload.owner;
  totalBox.textContent = total && payload.owner ? `🔒 还有 ${total} 个红包待揭晓（日期未公开）` : '';
}

/* ---------- 信纸弹窗 ---------- */
const letter = $('letter');
function openLetter(w) {
  // 主题 / 收件人 / 寄件人 / 正文都拆开单独排版；全部用 DOM + textContent，绝不拼 HTML。
  const { subject, from, body } = splitLetter(w.text);
  $('letter-subject').textContent = subject;
  $('letter-subject').hidden = !subject;
  $('letter-who').replaceChildren(
    Object.assign(document.createElement('span'), { className: 'letter-who-name', textContent: w.nickname }),
  );
  $('letter-from').textContent = from ? `来自 ${from}` : '';
  $('letter-from').hidden = !from;
  renderMarkdown($('letter-text'), body);
  letter.dataset.wishId = w.id;
  letter.showModal();
}
$('letter-close')?.addEventListener('click', () => letter.close());
letter?.addEventListener('click', (event) => {
  if (event.target === letter) letter.close();
});
/* ---------- 阁主面板 ---------- */
function renderOwner(payload) {
  syncOwnerTabs();
  if (!payload.owner) return;
  $('owner-title').value = payload.title;
  $('owner-title-counter').textContent = `${[...payload.title].length} / ${MAX_TITLE}`;
  loadFindCode(payload);
}

// 阁主随时取回当前储藏阁分享码；旧阁没有明文时提示重新生成。
async function loadFindCode(payload = lastPayload) {
  const controls = ownerPanelEl.querySelectorAll('.owner-link-actions > *');
  if (!payload?.owner || !ownerSecret) { controls.forEach((c) => { c.hidden = true; }); return; }
  try {
    const res = await rpc('room_owner_get_find_code', { p_room_key: roomKey, p_owner_key: ownerSecret });
    const code = String(res?.find_code || '');
    controls.forEach((c) => { c.hidden = false; });
    if (code) {
      const finds = readStore(STORE_KEYS.find, {});
      finds[roomKey] = code;
      writeStore(STORE_KEYS.find, finds);
    }
  } catch (e) {
    // PGRST202 = 后台还没执行新增迁移，此时归到「旧储藏阁」路径，提示重新生成。
    controls.forEach((c) => { c.hidden = false; });
    $('regen-find-code').hidden = false;
  }
}

// 阁主同意留证：同版本不重复弹/不重复写；版本升级时重弹并覆盖留证版本。
async function ensureOwnerDisclosure(version) {
  if (!ownerSecret || !roomKey) return true;
  if (lastPayload?.disclosure_version === version) return true;
  return ensureOverseasConsent({
    mode: 'owner',
    onAccept: () => rpc('room_owner_accept_disclosure', {
      p_room_key: roomKey, p_owner_key: ownerSecret, p_version: version,
    }),
  });
}

/* ---------- 加载储藏阁 ---------- */
// 本机有阁主 key 就带上它拼阁主链接，没有就只是普通储藏阁链接。
function vaultUrl(key, owner) {
  // 分享码只是好友视图：绝不带阁主凭证，也不替它去阁主存储里找。
  const secret = owner && ROOM_KEY_SHAPE.test(key) ? readStore(STORE_KEYS.owner, {})[key] : '';
  return secret ? ownerLink(key, secret, location.href) : `vault.html#r=${key}`;
}
async function loadVault() {
  if (!roomKey || isHome) return;
  try {
    const tokens = Object.values(myCreds());
    // ownerSecret 只是请求参数：是否阁主由服务器返回的 owner 字段决定。
    const data = await rpc('room_read', { p_room_key: roomKey, p_owner_key: ownerSecret || null, p_view_tokens: tokens.length ? tokens : null });
    const problems = checkRoomPayload(data);
    if (problems.length) throw new Error(problems.join('；'));
    // 服务器说不是阁主：本机缓存的旧凭证立刻作废（轮换后旧链接就是这种情况）。
    if (!data.owner && ownerSecret) { dropOwner(roomKey); try { localStorage.removeItem(STORE_KEYS.last); } catch { /* 隐私模式 */ } }
    ownerSecret = data.owner ? ownerSecret : '';
    $('vault-title').hidden = false;
    $('copy-room-link').hidden = !ownerSecret;
    $('create-own-vault').hidden = Boolean(ownerSecret);
    $('settings-note').hidden = !ownerSecret;
    document.querySelector('.vault-bar')?.classList.toggle('is-visitor', !ownerSecret);
    lastPayload = data;
    if (ownerSecret) writeStore(STORE_KEYS.last, roomKey);
    $('vault-title').textContent = shortTitle(data.title);
    $('vault-title').title = data.title;
    $('owner-link-row')?.removeAttribute('hidden');
    $('copy-owner-link').hidden = false;
    $('rotate-owner-link').hidden = false;
    $('owner-tabs')?.removeAttribute('hidden');
    switchVaultBtn.hidden = false;
    renderGrid(data);
    renderOwner(data);
    $('vault-entry').hidden = true;
    // 创建成功弹窗正开着时别把它藏掉：创建是在访客阁上直接发起的。
    if (!document.querySelector('#created-panel')?.open) $('created-panel').hidden = true;
    $('vault-view').hidden = false;
    $('vault-error').hidden = true;
    // 创建时已把 CONSENT_VERSION 写入房间；仅告知版本升级的旧阁需要重新确认。
    if (ownerSecret && data.disclosure_version !== CONSENT_VERSION) {
      const ok = await ensureOwnerDisclosure(CONSENT_VERSION);
      if (!ok) showToast(consentDeclineToast('owner'), 5000);
      else data.disclosure_version = CONSENT_VERSION;
    }
  } catch (e) {
    $('vault-view').hidden = true;
    $('vault-error').hidden = false;
    $('vault-error').textContent = errorText(e.code || e.message);
  }
}

// 返回主页只是导航，不算登出：保留本机记忆，下次点入口直接缓存进入。
// 只有「离开当前储藏阁」才清空记忆（登出）。
$('back-home')?.addEventListener('click', () => {
  // 仅好友视角清掉本机进入该阁的缓存；阁主视角返回主页不算登出，缓存要留着一键进阁。
  if (!ownerSecret) {
    try { localStorage.removeItem(STORE_KEYS.last); } catch { /* 隐私模式 */ }
  }
  location.href = 'index.html';
});

/* ---------- 入口：注册 / 找回 ---------- */
// 只信上一次打开且没主动离开的储藏阁。主动离开会清掉 last；
// 这里绝不回退去读阁主存储的 keys，否则「离开后又默认进入之前那个阁」。
function rememberedRoomKey() {
  const last = readStore(STORE_KEYS.last, '');
  return typeof last === 'string' ? cleanRoomRef(last) : '';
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
    // 【我的祝福储藏阁】只进阁主视角：必须本机持有该阁的阁主 key；好友/分享码视图不缓存为个人阁。
    const key = rememberedRoomKey();
    if (key && readStore(STORE_KEYS.owner, {})[key]) location.href = vaultUrl(key, true);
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
  $('create-own-vault')?.addEventListener('click', () => {
    registerDialog.showModal();
    $('room-name').focus();
  });
  [registerDialog, recoverDialog].forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  });

  const consentBox = $('register-consent');
  const consentHint = $('register-consent-hint');
  const consentDetail = $('register-consent-detail');
  const btn = $('create-btn');
  const syncCreateBtn = () => {
    btn.disabled = !registerConsentReady(consentBox.checked, $('room-name').value);
    if (consentBox.checked) consentHint.hidden = true;
  };
  consentBox.checked = false;
  consentHint.hidden = true;
  syncCreateBtn();
  consentBox.addEventListener('change', syncCreateBtn);
  $('room-name').addEventListener('input', syncCreateBtn);
  consentDetail.addEventListener('click', () => openConsentDetail('owner'));

  $('register-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (event.submitter?.value === 'cancel') {
      registerDialog.close();
      return;
    }
    const title = $('room-name').value.trim().slice(0, MAX_TITLE);
    if (!title) return showToast('给祝福储藏阁起个名字');
    if (!consentBox.checked) {
      consentHint.hidden = false;
      showToast('请先阅读并单独同意境外存放方式');
      return;
    }
    btn.disabled = true;
    try {
      const days = vaultDays();
      let res;
      try {
        res = await rpc('room_create', { p_title: title, p_days: days, p_consent_version: CONSENT_VERSION });
      } catch (e) {
        // 线上尚未执行新迁移时退回旧两步：先建阁，再立即单独留证；失败则清掉本机凭证，不留无同意记录的阁。
        if (!isLegacyCreateSignatureError(e.code)) throw e;
        res = await rpc('room_create', { p_title: title, p_days: days });
        try {
          await rpc('room_owner_accept_disclosure', {
            p_room_key: res.room_key, p_owner_key: res.owner_key, p_version: CONSENT_VERSION,
          });
        } catch (acceptError) {
          dropOwner(res.room_key);
          throw new Error(acceptError.code || acceptError.message);
        }
      }
      rememberOwner(res.room_key, res.owner_key);
      if (res.recovery_phrase) {
        const finds = readStore(STORE_KEYS.find, {});
        finds[res.room_key] = res.recovery_phrase;
        writeStore(STORE_KEYS.find, finds);
      }
      const base = location.href.split('#')[0];
      $('copy-created-room').dataset.link = roomLink(res.room_key, base, { title: res.title });
      $('created-owner-link').dataset.link = ownerLink(res.room_key, res.owner_key, base);
      $('created-owner-link').textContent = '';
      $('copy-created-owner').dataset.link = $('created-owner-link').dataset.link;
      $('copy-created-recovery').dataset.code = res.recovery_phrase || '';
      registerDialog.close();
      createdPanel.dataset.roomKey = res.room_key;
      createdPanel.dataset.owner = '1';
      createdPanel.hidden = false;
      createdPanel.showModal();
    } catch (e) {
      showToast(errorText(e.code || e.message));
    } finally {
      consentBox.checked = false;
      consentHint.hidden = true;
      syncCreateBtn();
    }
  });

  // 打开：粘贴储藏阁链接、32 位编号或储藏阁分享码。分享码只定位房间，不授予阁主权限。
  $('recover-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (event.submitter?.value === 'cancel') {
      recoverDialog.close();
      return;
    }
    const raw = $('recover-input').value.trim();
    if (!raw) return showToast('先粘贴阁主链接');
    // 粘贴的是阁主链接（带 k）：原样带过去，由 claimOwnerRoute 向数据库核实。
    const ownerIn = parseOwnerHash((raw.match(/#.*$/)?.[0] || raw));
    if (ownerIn) {
      location.href = `vault.html#r=${ownerIn.roomKey}&k=${ownerIn.ownerKey}&o=1`;
      return;
    }
    if (roomKeyFromInput(raw) || recoveryFromInput(raw)) {
      showToast('需要阁主链接才能打开，而非给好友的分享链接');
      return;
    }
    showToast('需要阁主链接才能打开，而非给好友的分享链接');
  });

  /* ---------- 分享与阁主操作（首页只有创建成功弹窗，其他元素不在 DOM） ---------- */
  $('copy-created-owner')?.addEventListener('click', async () => { await copy($('copy-created-owner').dataset.link || ownerCopyLink(), '阁主专属链接已复制，自己收好', $('copy-created-owner')); });
  $('copy-created-room')?.addEventListener('click', async (event) => { await copy($('copy-created-room').dataset.link || '', '分享链接已复制，发给家人朋友', event.currentTarget); });
  $('copy-created-recovery')?.addEventListener('click', (event) => copy($('copy-created-recovery').dataset.code || '', '储藏阁分享码已复制', event.currentTarget));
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
    $('copy-room-link')?.addEventListener('click', async () => {
      await copy(roomLink(roomKey, location.href, { title: lastPayload?.title }), '', $('copy-room-link'));
    });
    $('copy-find-code')?.addEventListener('click', (event) => {
      const code = storedFindCode();
      if (!code) return showToast('未取到分享码，请点「启用新码」重新生成');
      return copy(code, '储藏阁分享码已复制', event.currentTarget);
    });
    $('regen-find-code')?.addEventListener('click', async () => {
      if (!ownerSecret || !confirm('启用新储藏阁分享码？旧码会立刻失效，需要把新码发给家人朋友。')) return;
      const btn = $('regen-find-code');
      btn.disabled = true;
      try {
        const res = await rpc('room_owner_regenerate_find_code', { p_room_key: roomKey, p_owner_key: ownerSecret });
        const code = String(res?.find_code || '');
        if (!code) throw new Error('bad_code');
        $('copy-find-code').hidden = false;
        const finds = readStore(STORE_KEYS.find, {});
        finds[roomKey] = code;
        writeStore(STORE_KEYS.find, finds);
        if (!btn.dataset.resting) btn.dataset.resting = btn.textContent;
        clearTimeout(Number(btn.dataset.timer || 0));
        clearTimeout(Number(btn.dataset.rotateTimer || 0));
        await copy(code, '', btn);
        btn.textContent = '√已启用';
        btn.dataset.rotateTimer = String(setTimeout(() => { btn.textContent = btn.dataset.resting; }, 5000));
        showToast('旧码已失效，新储藏阁分享码已启用并已复制', 5000);
      } catch (e) {
        showToast(errorText(e.code || e.message));
      } finally {
        btn.disabled = false;
      }
    });
    $('copy-owner-link')?.addEventListener('click', async () => { await copy(ownerCopyLink(), '阁主专属链接已复制，别分享给别人', $('copy-owner-link')); });
    $('rotate-owner-link')?.addEventListener('click', rotateOwnerLink);
    // 离开当前储藏阁：先确认已保存阁主链接，再滑块保持 2 秒才真正登出。
    const leaveDialog = $('leave-confirm');
    switchVaultBtn.addEventListener('click', () => leaveDialog?.showModal());
    $('leave-copy-owner')?.addEventListener('click', (event) => copy(ownerCopyLink(), '阁主专属链接已复制，请保存好', event.currentTarget));
    leaveDialog?.addEventListener('click', (event) => { if (event.target === leaveDialog) leaveDialog.close(); });
    setupLeaveSlide(leaveDialog);

    const ownerTitle = $('owner-title');
    const ownerTitleCounter = $('owner-title-counter');
    const syncTitleCounter = () => {
      ownerTitleCounter.textContent = `${[...ownerTitle.value].length} / ${MAX_TITLE}`;
    };
    ownerTitle.addEventListener('input', syncTitleCounter);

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

    const deleteDialog = $('delete-confirm');
    $('owner-delete')?.addEventListener('click', () => deleteDialog?.showModal());
    deleteDialog?.addEventListener('click', (event) => { if (event.target === deleteDialog) deleteDialog.close(); });
    setupDeleteSlide(deleteDialog);
  }
}

renderIntroGrid();

/* ---------- 阁主链接：凭证在链接里，打开时先向数据库核实 ---------- */
// 核实成功才写本机存储并进阁主视图；失败就丢掉链接里的凭证，绝不静默当阁主。
async function claimOwnerRoute() {
  const hash = `#r=${ownerRoute.roomKey}&k=${ownerRoute.ownerKey}&o=1`;
  try {
    const res = await rpc('room_owner_recover', { p_room_key: ownerRoute.roomKey, p_recovery: ownerRoute.ownerKey });
    if (!ownerRouteAccepted(res)) throw new Error('owner_denied');
    ownerSecret = ownerRoute.ownerKey;
    rememberOwner(ownerRoute.roomKey, ownerSecret);
    history.replaceState(null, '', hash);
    return true;
  } catch (e) {
    // 旧链接已失效：清掉这个房间的本机阁主凭证与「上次打开」记忆，
    // 返回主页点【我的祝福储藏阁】也不能进阁主视角；只展示纯失效提示视图。
    dropOwner(ownerRoute.roomKey);
    ownerSecret = '';
    try { localStorage.removeItem(STORE_KEYS.last); } catch { /* 隐私模式 */ }
    history.replaceState(null, '', `#r=${ownerRoute.roomKey}`);
    return false;
  }
}

// 启用新链接：数据库生成新的随机阁主 key，旧的立刻失效。
async function rotateOwnerLink() {
  if (!ownerSecret) return;
  if (!confirm('启用新阁主链接？旧的阁主链接会立刻失效，别的设备上保存的旧链接也打不开。')) return;
  const btn = $('rotate-owner-link');
  btn.disabled = true;
  try {
    const res = await rpc('room_owner_rotate', { p_room_key: roomKey, p_owner_key: ownerSecret });
    const next = String(res?.owner_key || '').toLowerCase();
    if (!OWNER_KEY_SHAPE.test(next)) throw new Error('bad_key');
    ownerSecret = next;
    rememberOwner(roomKey, next);
    history.replaceState(null, '', new URL(ownerCopyLink()).hash);
    const btnText = btn.textContent;
    btn.textContent = '√已启用';
    clearTimeout(Number(btn.dataset.rotateTimer || 0));
    btn.dataset.rotateTimer = String(setTimeout(() => { btn.textContent = btnText; }, 5000));
    // 先启用新链接，紧接着复制新链接：旧的立刻失效。
    await copy(ownerCopyLink());
    showToast('旧阁主链接已失效，新阁主链接已启用并已复制', 5000);
  } catch (e) {
    const code = e.code || e.message;
    showToast(code === 'PGRST202'
      ? '数据库还没执行迁移，暂时不能启用新链接。'
      : errorText(code));
  } finally {
    btn.disabled = false;
  }
}

/* ---------- 启动 ---------- */
async function boot() {
if (!isHome) {
  if (!roomKey && location.hash === '#mine') history.replaceState(null, '', location.pathname + location.search);
  if (config.error || !window.supabase) {
    showConfigProblem();
  } else if (ownerRoute) {
    // 链接里的 k 是这一跳的唯一凭证：核实失败就只展示失效提示，
    // 不加载储藏阁，也不读本机缓存冒充（否则「提示已失效」却又进了阁主视图）。
    const ok = await claimOwnerRoute();
    if (!ok) {
      const expired = document.createElement('div');
      expired.className = 'panel owner-expired-banner';
      expired.setAttribute('role', 'alert');
      expired.textContent = '旧链接已失效，请使用新链接访问储藏阁';
      $('main').querySelector('.lanterns')?.after(expired);
      document.body.classList.add('is-owner-link-expired');
      return;
    }
    loadVault();
  } else if (roomKey) {
    // 纯分享链接不带阁主凭证：不往地址栏补 &o=1，避免把好友链接升级成阁主链接。
    history.replaceState(null, '', `#r=${roomKey}`);
    loadVault();
  } else {
    $('vault-entry').hidden = false;
  }
}
}
boot();

// 离开确认滑块：拖到最右并保持 2 秒才真正登出（复用 room-common 的 slideRatio / slideDone）。
function setupLeaveSlide(dialog, onFinish, slideId = 'leave-slide') {
  const slide = $(slideId);
  if (!slide || !dialog) return;
  const thumb = slide.querySelector('.leave-slide-thumb');
  let left = 0, max = 0, heldMs = 0, startAt = 0, timer = 0, dragging = false, done = false;
  const reset = () => {
    left = 0; heldMs = 0; done = false;
    slide.classList.remove('is-done');
    slide.setAttribute('aria-valuenow', '0');
    if (thumb) {
      thumb.style.left = '0.2rem';
      thumb.style.background = '';
    }
    clearInterval(timer);
  };
  const finish = () => {
    if (done) return;
    done = true;
    slide.classList.add('is-done');
    dialog.close();
    if (onFinish) {
      Promise.resolve(onFinish()).catch((e) => {
        console.error('删除储藏阁失败：', e);
        const msg = errorText(e.code || e.message);
        const toast = $('toast');
        if (toast) { toast.textContent = msg; toast.classList.add('show'); setTimeout(() => toast.classList.remove('show'), 4000); }
      });
      return;
    }
    roomKey = '';
    ownerSecret = '';
    try { localStorage.removeItem(STORE_KEYS.last); } catch { /* 隐私模式 */ }
    location.href = 'index.html';
  };
  const tick = () => {
    if (!dragging) return;
    if (slideDone(slideRatio(left, max), heldMs)) { clearInterval(timer); finish(); return; }
    heldMs = Date.now() - startAt;
    const ratio = slideRatio(left, max);
    slide.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
    // 顺时针倒计时色环：滑到最右保持 2 秒时从 0deg 渐变到 360deg。
    if (thumb && ratio >= 0.98) {
      const deg = Math.round(Math.min(1, heldMs / 2000) * 360);
      thumb.style.background = `conic-gradient(#fff ${deg}deg, var(--gold) ${deg}deg)`;
    }
  };
  const move = (clientX) => {
    max = Math.max(1, slide.clientWidth - thumb.offsetWidth - 12);
    left = Math.min(max, Math.max(0, clientX - slide.getBoundingClientRect().left - thumb.offsetWidth / 2));
    if (thumb) {
      thumb.style.left = `${left}px`;
      thumb.style.background = '';
    }
    if (slideRatio(left, max) < 0.98) { heldMs = 0; startAt = Date.now(); }
    else if (!startAt) startAt = Date.now();
  };
  const onPointerDown = (e) => {
    reset(); dragging = true; startAt = 0;
    slide.setPointerCapture?.(e.pointerId);
    move(e.clientX);
    timer = setInterval(tick, 100);
  };
  const onPointerMove = (e) => { if (dragging) move(e.clientX); };
  const onPointerUp = () => { dragging = false; clearInterval(timer); if (!done) reset(); };
  slide.addEventListener('pointerdown', onPointerDown);
  slide.addEventListener('pointermove', onPointerMove);
  slide.addEventListener('pointerup', onPointerUp);
  slide.addEventListener('pointercancel', onPointerUp);
  dialog.addEventListener('close', () => { dragging = false; clearInterval(timer); reset(); });
}

// 删除确认滑块：复用离开滑块的指针与 2 秒倒计时逻辑。
function setupDeleteSlide(dialog) {
  setupLeaveSlide(dialog, async () => {
    const key = roomKey, secret = ownerSecret;
    const toast = (msg) => {
      const node = $('toast');
      if (node) { node.textContent = msg; node.classList.add('show'); setTimeout(() => node.classList.remove('show'), 2600); }
    };
    if (!secret) { toast('阁主凭证已失效，请重新打开阁主链接'); return; }
    try {
      const ok = await rpc('room_owner_delete', { p_room_key: key, p_owner_key: secret });
      if (!ok) throw new Error('owner_denied');
      dropOwner(key);
      roomKey = '';
      ownerSecret = '';
      try { localStorage.removeItem(STORE_KEYS.last); } catch { /* 隐私模式 */ }
      toast('储藏阁已删除');
      setTimeout(() => { location.href = 'index.html'; }, 900);
    } catch (e) {
      console.error('删除储藏阁失败：', e);
      toast(errorText(e.code || e.message));
    }
  }, 'delete-slide');
}

// 按当前激活 tab 统一收敛面板可见性，避免首次加载时分享码串到「阁主专属链接」。
function syncOwnerTabs() {
  const name = document.querySelector('.owner-tab.is-active')?.dataset.tab || 'owner-link';
  document.querySelectorAll('.owner-tab-panel').forEach((panel) => {
    panel.hidden = panel.dataset.panel !== name;
  });
}

// 阁主设置子 tab：点击只展示对应一组内容，底部「离开 / 保存」常驻。
if (typeof document !== 'undefined') {
  const activateTab = (tab) => {
    const name = tab.dataset.tab;
    document.querySelectorAll('.owner-tab').forEach((t) => {
      const active = t === tab;
      t.classList.toggle('is-active', active);
      t.setAttribute('aria-selected', String(active));
    });
    syncOwnerTabs();
  };
  document.querySelectorAll('.owner-tab').forEach((tab) => {
    tab.addEventListener('mouseenter', () => activateTab(tab));
    tab.addEventListener('focus', () => activateTab(tab));
    tab.addEventListener('click', () => activateTab(tab));
  });
}
}
