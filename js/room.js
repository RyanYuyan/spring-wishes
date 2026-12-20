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
  parseRoomHash, roomConfig, roomKeyFromInput, rpcErrorCode,
} from './room-common.js';
import { SPRING_DAYS, THEMES, hasUnsafeMarkup, springCycleDays, themeError, themeGate } from './common.js';
import { renderMarkdown } from './markdown.js';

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
const incoming = parseRoomHash(location.hash);
const wantsMine = location.hash.replace(/^#/, '').split('&').includes('mine');
if (wantsMine || incoming?.owner) location.replace('vault.html' + location.hash);

/* ---------- 储藏阁链接 ---------- */
const linkInput = $('gift-link');
const roomTitleHint = $('gift-room-title');
const seed = new URLSearchParams(location.search);
if (incoming) linkInput.value = location.href;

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

/* ---------- 揭晓日期：当前活动周期的十六天 ---------- */
const todayISO = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
let cycle = springCycleDays();
// 整个周期都过去了就顺延到下一周期，避免日期全部落在过去。
if (cycle[cycle.length - 1] < todayISO) cycle = springCycleDays(new Date(Date.now() + 400 * 86400000));
const dayGrid = $('day-grid');
const wantedDay = seed.get('day');
let selectedDay = cycle.includes(wantedDay)
  ? wantedDay
  : cycle.find((d) => d >= todayISO) || cycle[cycle.length - 1];

SPRING_DAYS.forEach((item, i) => {
  const iso = cycle[i];
  const id = `day-${iso}`;
  const label = document.createElement('label');
  label.className = 'day-chip';
  label.htmlFor = id;
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = 'day';
  input.id = id;
  input.value = iso;
  input.checked = iso === selectedDay;
  input.addEventListener('change', () => { selectedDay = iso; });
  const labelText = document.createElement('span');
  labelText.className = 'day-text';
  const compact = matchMedia('(max-width: 640px)').matches;
  for (const token of dayTokens(iso, { compact })) {
    const span = document.createElement('span');
    span.className = `date-${token.kind}`;
    span.textContent = token.text;
    labelText.append(span);
  }
  label.append(input, labelText);
  dayGrid.append(label);
});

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

/* ---------- 寄语格式工具条（所见即源码：只插入标记，随时可继续手写） ---------- */
const textArea = $('text');
function mdWrap(before, after = before, placeholder = '文字') {
  const start = textArea.selectionStart;
  const end = textArea.selectionEnd;
  const selected = textArea.value.slice(start, end) || placeholder;
  textArea.setRangeText(`${before}${selected}${after}`, start, end, 'select');
  textArea.setSelectionRange(start + before.length, start + before.length + selected.length);
  textArea.focus();
  textArea.dispatchEvent(new Event('input'));
}
function mdPrefix(pattern, fallback) {
  const pos = textArea.selectionStart;
  const start = textArea.value.lastIndexOf('\n', pos - 1) + 1;
  const endIndex = textArea.value.indexOf('\n', pos);
  const end = endIndex === -1 ? textArea.value.length : endIndex;
  const line = textArea.value.slice(start, end);
  const next = pattern.test(line) ? line.replace(pattern, '') : `${fallback}${line}`;
  textArea.setRangeText(next, start, end, 'end');
  textArea.focus();
  textArea.dispatchEvent(new Event('input'));
}
function mdIndent(back = false) {
  const start = textArea.value.lastIndexOf('\n', textArea.selectionStart - 1) + 1;
  const endIndex = textArea.value.indexOf('\n', textArea.selectionEnd);
  const end = endIndex === -1 ? textArea.value.length : endIndex;
  const block = textArea.value.slice(start, end);
  const next = back ? block.replace(/^ {1,2}/gm, '') : block.replace(/^/gm, '  ');
  textArea.setRangeText(next, start, end, 'select');
  textArea.focus();
  textArea.dispatchEvent(new Event('input'));
}
document.querySelectorAll('[data-md]').forEach((button) => {
  button.addEventListener('click', () => {
    const mode = button.dataset.md;
    if (mode === 'h') mdPrefix(/^#{1,4}\s+/, '# ');
    else if (mode === 'b') mdWrap('**');
    else if (mode === 'ul') mdPrefix(/^[-*+]\s+/, '- ');
    else if (mode === 'ol') mdPrefix(/^\d+\.\s+/, '1. ');
    else if (mode === 'quote') mdPrefix(/^>\s?/, '> ');
    else if (mode === 'indent') mdIndent();
    else if (mode === 'outdent') mdIndent(true);
  });
});

/* ---------- 字符计数 ---------- */
const counter = $('counter');
function updateCounter() {
  const len = $('text').value.length;
  counter.textContent = `${len} / 1500`;
  counter.classList.toggle('warn', len > 1450);
}
$('text').addEventListener('input', updateCounter);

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
const submitBtn = document.querySelector('#gift-form button[type="submit"]');
const SUBMIT_TEXT = submitBtn.textContent;
// ponytail: 缺 emoji 不拦死：第一次只提醒，按钮换成「忽略提醒，继续送出」，再点才提交。
let emojiWarned = false;
$('theme-custom').addEventListener('input', () => {
  emojiWarned = false;
  submitBtn.textContent = SUBMIT_TEXT;
});

$('gift-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const error = $('form-error');
  error.textContent = '';
  if (!activeRoomKey) {
    error.textContent = '先把朋友的祝福储藏阁链接粘贴到最上面。';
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
    error.textContent = '寄语里不能写网页标签，直接用上面的格式按钮就好。';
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
    submitBtn.textContent = '忽略提醒，继续送出';
    return;
  }
  if (gate === 'invalid') {
    error.textContent = themeError(customRaw);
    $('theme-custom').focus();
    return;
  }
  emojiWarned = false;
  submitBtn.textContent = SUBMIT_TEXT;

  // 署名并进正文：数据库没有单独的署名列，也不新增。
  const body = `${text}\n\n> —— ${from}`;
  const nickname = cleanNickname(to);
  submitBtn.disabled = true;
  try {
    const res = await rpc('room_add_wish', {
      p_room_key: activeRoomKey, p_day: selectedDay, p_nickname: nickname, p_text: body,
      p_public: false, p_date_public: true,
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
    updateCounter();
  } catch (e) {
    error.textContent = errorText(e.code || e.message);
  } finally {
    submitBtn.disabled = false;
  }
});
$('gift-form').addEventListener('reset', () => setTimeout(() => { updateCounter(); renderDrafts(); }));
