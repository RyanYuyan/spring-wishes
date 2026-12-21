/**
 * 春节寄语 · 独立送礼页（room.html）
 * 做什么：拿到朋友的祝福储藏阁链接后，写一个祝福红包并送出。
 *   - 链接可以是完整 room.html#r=…、裸 hash 或 32 位裸编号；
 *   - 老链接 room.html#r=… 仍然可用；#mine 或阁主链接一次性转到 vault.html；
 *   - 送出仍走原有 room_add_wish RPC，确认码/审核流程不变。
 * 怎么用：room.html 自动加载；index.html 的格子会带上 ?day=yyyy-mm-dd 预选日期。
 */

import {
  STORE_KEYS, cleanNickname, dayLabel, dayTokens, errorText, hasProfanity,
  parseRoomHash, roomConfig, roomKeyFromInput, rpcErrorCode, shouldAutosave,
} from './room-common.js';
import { SPRING_DAYS, THEMES, hasUnsafeMarkup, springCycleDays, themeError, themeGate } from './common.js';
import { enterInList, indentEdit, renderMarkdown } from './markdown.js';

const $ = (id) => document.getElementById(id);
const config = roomConfig(location.search);

/* ---------- 小工具 ---------- */
let toastTimer;
function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}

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
    /* 隐私模式：回执只在本次会话有效 */
  }
}

/* ---------- Supabase 客户端（与储藏阁页同一套配置） ---------- */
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
if (config.error || !window.supabase) {
  console.error('祝福储藏阁配置问题：', config.error || '服务脚本未加载');
  $('config-error').hidden = false;
  $('gift-form').querySelectorAll('input, textarea, button').forEach((el) => { el.disabled = true; });
}

/* ---------- 老链接兼容：#mine 或阁主链接进 vault.html ---------- */
const isGiftPage = document.body.dataset.page === 'gift';
const incoming = parseRoomHash(location.hash);
const wantsMine = location.hash.replace(/^#/, '').split('&').includes('mine');
if (isGiftPage && (wantsMine || incoming?.owner)) location.replace('vault.html' + location.hash);

/* ---------- 储藏阁链接 ---------- */
const linkInput = $('gift-link');
const roomTitleHint = $('gift-room-title');
const seed = new URLSearchParams(location.search);
// 送礼页保留老链接预填；储藏阁页不预填阁主链接，避免把红包误送给自己。
if (isGiftPage && incoming) linkInput.value = location.href;

let activeRoomKey = incoming?.roomKey || '';
function syncRoomFromInput() {
  activeRoomKey = roomKeyFromInput(linkInput.value) || '';
  const hashTitle = /(?:^#|&)t=([^&]*)/.exec(linkInput.value)?.[1];
  const title = hashTitle ? decodeURIComponent(hashTitle.replace(/\+/g, ' ')) : incoming?.title;
  roomTitleHint.textContent = activeRoomKey
    ? title ? `要送进「${title}」` : '已认出这个祝福储藏阁链接'
    : '';
}
linkInput.addEventListener('input', syncRoomFromInput);
syncRoomFromInput();

/* ---------- 揭晓日期：原生日历可选任意日期，春节窗口给出语义提示 ---------- */
const todayISO = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const maxISO = new Date(Date.now() + 8 * 3600000 + 400 * 86400000).toISOString().slice(0, 10);
const wantedDay = seed.get('day');
const revealInput = $('reveal-date');
const revealLabel = $('reveal-label');
revealInput.min = todayISO;
revealInput.max = maxISO;
let selectedDay = /^\d{4}-\d{2}-\d{2}$/.test(wantedDay || '') && wantedDay >= todayISO && wantedDay <= maxISO
  ? wantedDay
  : (springCycleDays().find((d) => d >= todayISO) || todayISO);
revealInput.value = selectedDay;

function syncRevealLabel() {
  selectedDay = revealInput.value;
  const tokens = dayTokens(selectedDay);
  const label = tokens.map((t) => t.text).join(' · ');
  revealLabel.textContent = label && label !== selectedDay ? label : '';
}
revealInput.addEventListener('input', syncRevealLabel);
revealInput.addEventListener('change', syncRevealLabel);
$('open-calendar').addEventListener('click', () => {
  revealInput.showPicker?.();
  revealInput.focus();
});
syncRevealLabel();

/* ---------- 红包主题：预设 + 自定义 ---------- */
const themeRow = $('theme-row');
Object.entries(THEMES).forEach(([key, theme], i) => {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = 'theme';
  input.value = key;
  input.checked = i === 0;
  label.append(input, `${theme.emoji} ${theme.name}`);
  themeRow.append(label);
});
$('theme-custom').addEventListener('focus', () => themeRow.querySelectorAll('input[name="theme"]').forEach((el) => { el.checked = false; }));

/* ---------- 寄语输入辅助：Tab 缩进、列表行回车 ---------- */
const textArea = $('text');
textArea.addEventListener('keydown', (event) => {
  if (event.key === 'Tab') {
    event.preventDefault();
    const r = indentEdit(textArea.value, textArea.selectionStart, textArea.selectionEnd, { outdent: event.shiftKey });
    textArea.value = r.value;
    textArea.setSelectionRange(r.start, r.end);
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    const r = enterInList(textArea.value, textArea.selectionStart);
    if (!r || textArea.selectionStart !== textArea.selectionEnd) return;
    event.preventDefault();
    textArea.value = r.value;
    textArea.setSelectionRange(r.cursor, r.cursor);
  }
});

const counter = $('counter');
function updateCounter() {
  const len = $('text').value.length;
  counter.textContent = `${len} / 1500`;
  counter.classList.toggle('warn', len > 1450);
}
$('text').addEventListener('input', updateCounter);

/* ---------- 自动缓存：填写中每 1 分钟存一次，刷新可恢复，提交/清空后清除 ---------- */
let lastSavedAt = 0;
let lastGiftJson = '';
function giftSnapshot() {
  return {
    link: linkInput.value, to: $('to').value, from: $('from').value, text: $('text').value,
    theme: $('theme-custom').value,
    themeKey: document.querySelector('input[name="theme"]:checked')?.value || 'fu',
    day: selectedDay, public: $('opt-public').checked, datePublic: $('opt-date-public').checked,
  };
}
function autosave() {
  if (!shouldAutosave(lastSavedAt, Date.now())) return;
  const json = JSON.stringify(giftSnapshot());
  if (json === lastGiftJson) return;
  lastSavedAt = Date.now();
  lastGiftJson = json;
  writeStore(STORE_KEYS.gift, JSON.parse(json));
}
setInterval(autosave, 60000);

function restoreGiftDraft() {
  const d = readStore(STORE_KEYS.gift, null);
  if (!d) return;
  lastGiftJson = JSON.stringify(d);
  linkInput.value = d.link || '';
  syncRoomFromInput();
  $('to').value = d.to || '';
  $('from').value = d.from || '';
  $('text').value = d.text || '';
  $('theme-custom').value = d.theme || '';
  if (!d.theme) {
    const radio = document.querySelector(`input[name="theme"][value="${d.themeKey}"]`);
    if (radio) radio.checked = true;
  }
  if (d.day && dayTokens(d.day).length) {
    selectedDay = d.day;
    revealInput.value = selectedDay;
    syncRevealLabel();
    const radio = document.getElementById(`day-${d.day}`);
    if (radio) radio.checked = true;
  }
  $('opt-public').checked = Boolean(d.public);
  $('opt-date-public').checked = d.datePublic !== false;
  updateCounter();
}
restoreGiftDraft();
function clearGiftDraft() {
  try { localStorage.removeItem(STORE_KEYS.gift); } catch { /* 隐私模式 */ }
}

/* ---------- 草稿：待确认 / 被拒的红包只在本机 ---------- */
function myDrafts() {
  return activeRoomKey ? readStore(STORE_KEYS.drafts, {})[activeRoomKey] || [] : [];
}
function saveDrafts(list) {
  if (!activeRoomKey) return;
  const all = readStore(STORE_KEYS.drafts, {});
  if (list.length) all[activeRoomKey] = list; else delete all[activeRoomKey];
  writeStore(STORE_KEYS.drafts, all);
}
function renderDrafts() {
  const panel = $('drafts-panel');
  const list = $('drafts');
  const drafts = myDrafts();
  panel.hidden = !drafts.length;
  list.replaceChildren();
  for (const d of drafts) {
    const card = document.createElement('article');
    card.className = 'wish';
    const head = document.createElement('div');
    head.className = 'wish-head';
    const status = d.status === 'rejected' ? '被阁主拒绝' : d.status === 'approved' ? '已通过' : '等阁主确认';
    head.append(Object.assign(document.createElement('span'), { className: 'wish-who', textContent: `${dayLabel(d.day)} · ${status}` }));
    const draftBody = document.createElement('div');
    draftBody.className = 'md-body';
    renderMarkdown(draftBody, d.body);
    card.append(head, draftBody);
    if (d.code && d.status === 'pending') {
      card.append(Object.assign(document.createElement('p'), { className: 'hint', textContent: `确认码：${d.code}` }));
      card.append(Object.assign(document.createElement('p'), { className: 'hint', textContent: '把确认码发给阁主。码只用于这一条，不能登录或预览正文。' }));
    }
    if (d.status !== 'approved') {
      const row = document.createElement('div');
      row.className = 'claim-row';
      const del = document.createElement('button');
      del.className = 'btn btn--small btn--ghost';
      del.type = 'button';
      del.textContent = '丢弃草稿';
      del.addEventListener('click', () => {
        if (!confirm('丢弃这条草稿？正文只在本机，丢了就找不回。')) return;
        saveDrafts(myDrafts().filter((x) => x.id !== d.id));
        renderDrafts();
      });
      row.append(del);
      card.append(row);
    }
    list.append(card);
  }
}
renderDrafts();

/* ---------- 表单提交 ---------- */
const submitBtn = $('gift-submit');
let emojiWarned = false;
// ponytail: 缺 emoji 不拦死：第一次只提醒，再点一次才提交。
$('theme-custom').addEventListener('input', () => {
  emojiWarned = false;
});

$('gift-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  await sendGift();
});
async function sendGift() {
  const error = $('form-error');
  error.textContent = '';
  if (!activeRoomKey) {
    error.textContent = '先把对方的祝福储藏阁链接粘贴到最上面。';
    linkInput.focus();
    return;
  }
  const to = $('to').value.trim();
  const from = $('from').value.trim();
  const text = $('text').value.trim();
  if (!to || !from || !text) {
    error.textContent = '带 * 的都要填写哦。';
    (!to ? $('to') : !from ? $('from') : $('text')).focus();
    return;
  }
  for (const [value, label] of [[to, '称呼'], [from, '署名']]) {
    if (hasUnsafeMarkup(value)) {
      error.textContent = `${label}里不能写 <...> 这类标签符号，直接写文字就好。`;
      return;
    }
  }
  if (/<\/?[a-zA-Z][^>]*>/.test(text)) {
    error.textContent = '寄语里不能写网页标签，直接写文字就好。';
    $('text').focus();
    return;
  }
  if (hasProfanity(to) || hasProfanity(from) || hasProfanity(text)) {
    error.textContent = '内容可能含有不适宜的词（自动检测，可能漏判或误判），改一下再试。';
    return;
  }
  const customRaw = $('theme-custom').value;
  if (hasUnsafeMarkup(customRaw)) {
    error.textContent = themeError(customRaw);
    $('theme-custom').focus();
    return;
  }
  const gate = themeGate(customRaw, emojiWarned);
  if (gate === 'warn') {
    emojiWarned = true;
    error.textContent = '没放 emoji 也没关系，主题会用默认的福气样式。';
    return;
  }
  if (gate === 'invalid') {
    error.textContent = themeError(customRaw);
    $('theme-custom').focus();
    return;
  }
  emojiWarned = false;

  // 署名并进正文：数据库没有单独的署名列，也不新增。
  if (!selectedDay || selectedDay < todayISO || selectedDay > maxISO) {
    error.textContent = '揭晓日期请选今天之后的 400 天内。';
    revealInput.focus();
    return;
  }
  const body = `${text}\n\n> —— ${from}`;
  const nickname = cleanNickname(to);
  submitBtn.disabled = true;
  try {
    const res = await rpc('room_add_wish', {
      p_room_key: activeRoomKey, p_day: selectedDay, p_nickname: nickname, p_text: body,
      p_public: $('opt-public').checked, p_date_public: $('opt-date-public').checked,
    });
    if (res?.id && res?.token) {
      const creds = readStore(STORE_KEYS.creds, {});
      creds[activeRoomKey] = { ...(creds[activeRoomKey] || {}), [res.id]: res.token };
      writeStore(STORE_KEYS.creds, creds);
    }
    if (res?.status === 'pending') {
      saveDrafts([...myDrafts().filter((d) => d.id !== res.id), { id: res.id, day: selectedDay, status: 'pending', body, code: res.confirm_code || '', at: res.at }]);
      showToast(res.confirm_code ? `已送出，等阁主确认。确认码：${res.confirm_code}（只显示这一次）` : '已送出，等阁主确认');
    } else {
      showToast('祝福已送出。揭晓前看不到内容，回执只保存在本机');
    }
    renderDrafts();
    $('text').value = '';
    clearGiftDraft();
    updateCounter();
    // 单页里送完就收起弹窗，回到自己的储藏阁；room.html 没有弹窗，不受影响。
    document.getElementById('gift-dialog')?.close();
  } catch (e) {
    error.textContent = errorText(e.code || e.message);
  } finally {
    submitBtn.disabled = false;
  }
}

/* 普通动作按钮：封存前明确二次确认，清空保留浏览器确认 */
$('submit-confirm').addEventListener('click', () => {
  if (!confirm('您确定封存祝福？封存后在揭晓日前都无法修改或查看。')) return;
  $('gift-form').requestSubmit(submitBtn);
});
$('reset-confirm').addEventListener('click', () => {
  if (!confirm('清空当前填写的祝福？本机草稿也会一起清掉。')) return;
  $('gift-form').reset();
  clearGiftDraft();
});
$('gift-form').addEventListener('reset', () => setTimeout(() => {
  $('opt-public').checked = false;
  $('opt-date-public').checked = true;
  updateCounter();
  renderDrafts();
}));

/* ---------- 送礼弹窗（储藏阁单页里使用；room.html 没有这个弹窗） ---------- */
const giftDialog = $('gift-dialog');
if (giftDialog) {
  document.querySelectorAll('[data-open-gift]').forEach((btn) => btn.addEventListener('click', () => {
    giftDialog.showModal();
    // 已经打开自己的储藏阁时，默认送给朋友（空链接），不预填阁主链接。
    if (!linkInput.value) linkInput.focus();
  }));
  giftDialog.addEventListener('click', (event) => {
    if (event.target === giftDialog) giftDialog.close();
  });
}
