/**
 * 春节寄语 · 独立送礼页（room.html）
 * 做什么：拿到朋友的祝福储藏阁链接后，写一个祝福红包并送出。
 *   - 链接可以是完整 room.html#r=…、裸 hash 或 32 位裸编号；
 *   - 老链接 room.html#r=… 仍然可用；#mine 或阁主链接一次性转到 vault.html；
 *   - 送出仍走原有 room_add_wish RPC，确认码/审核流程不变。
 * 怎么用：room.html 自动加载；index.html 的格子会带上 ?day=yyyy-mm-dd 预选日期。
 */

import {
  SLIDE_HOLD_MS, STORE_KEYS, cleanNickname, dayLabel, dayTokens, errorText, hasProfanity,
  parseRoomHash, roomConfig, roomKeyFromInput, rpcErrorCode, shouldAutosave,
  slideDone, slideRatio, splitLetter,
} from './room-common.js';
import { MAX_NAME, MAX_SUBJECT, MAX_TEXT, SPRING_DAYS, THEMES, hasUnsafeMarkup, springCycleDays, themeError, themeGate } from './common.js';
import { enterInList, indentEdit, renderMarkdown } from './markdown.js';

const $ = (id) => document.getElementById(id);
const config = roomConfig(location.search);

/* ---------- 小工具 ---------- */
let toastTimer;
function showToast(message, ms = 2600) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), ms);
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
const seed = new URLSearchParams(location.search);
// 送礼页保留老链接预填；储藏阁页不预填阁主链接，避免把红包误送给自己。
if (isGiftPage && incoming) linkInput.value = location.href;

let lockedRoomLink = false;
function lockRoomLink() {
  lockedRoomLink = true;
  linkInput.readOnly = true;
  linkInput.tabIndex = -1;
  linkInput.setAttribute('aria-readonly', 'true');
  linkInput.classList.add('is-locked', 'gift-link-locked');
  linkInput.style.cursor = 'default';
}
let activeRoomKey = incoming?.roomKey || '';
function syncRoomFromInput() {
  activeRoomKey = roomKeyFromInput(linkInput.value) || '';
  renderDrafts();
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
  const len = [...$('text').value].length;
  counter.textContent = `${len} / ${MAX_TEXT}`;
  counter.classList.toggle('warn', len > MAX_TEXT - 50);
}
$('text').addEventListener('input', updateCounter);

/* ---------- 自动缓存：填写中每 1 分钟存一次，刷新可恢复，提交/清空后清除 ---------- */
let lastSavedAt = 0;
let lastGiftJson = '';
function giftSnapshot() {
  return {
    link: linkInput.value, to: $('to').value, from: $('from').value, subject: $('subject').value, text: $('text').value,
    theme: $('theme-custom').value,
    themeKey: document.querySelector('input[name="theme"]:checked')?.value || 'fu',
    day: selectedDay, datePublic: $('opt-date-public').checked,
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
  $('subject').value = d.subject || '';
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
  if (lockedRoomLink) {
    linkInput.value = lockedShareLink;
    syncRoomFromInput();
  }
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
    const status = d.status === 'rejected' ? '被阁主拒绝' : d.status === 'approved' ? '已通过' : '等阁主确认';
    const summary = `${dayLabel(d.day)} · ${status}`;
    const card = document.createElement('details');
    card.className = 'wish draft-fold';
    const sum = document.createElement('summary');
    sum.className = 'wish-who';
    sum.textContent = summary;
    if (d.code && d.status === 'pending') {
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn btn--small btn--ghost draft-copy-code';
      copyBtn.textContent = '复制确认码';
      copyBtn.dataset.code = String(d.code);
      copyBtn.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        try {
          await navigator.clipboard.writeText(copyBtn.dataset.code);
          copyBtn.textContent = '√已复制';
          showToast('确认码已复制');
          setTimeout(() => { copyBtn.textContent = '复制确认码'; }, 3000);
        } catch {
          showToast('复制失败，请手动选中确认码复制');
        }
      });
      sum.append(document.createTextNode(` · 确认码：${d.code}`), copyBtn);
    }
    card.append(sum);
    const preview = document.createElement('div');
    preview.className = 'draft-preview';
    const raw = typeof d.body === 'string' ? d.body : '';
    // 旧草稿可能把 DOM 节点误存进正文，JSON 序列化后变成 [object HTMLInputElement]。
    const clean = raw.replace(/\s*\[object HTMLInputElement\]\s*/g, '\n\n').trim();
    // 正文由 `# 主题` + 正文 + `> —— 署名` 拼成，拆开后与封存预览、实际信纸同样式。
    const letter = splitLetter(clean);
    const subject = d.subject || letter.subject;
    const from = d.from || letter.from;
    if (subject) {
      preview.append(Object.assign(document.createElement('h3'), {
        className: 'letter-subject', textContent: subject,
      }));
    }
    preview.append(Object.assign(document.createElement('p'), {
      className: 'letter-who', textContent: d.to || '',
    }));
    if (from) {
      preview.append(Object.assign(document.createElement('p'), {
        className: 'letter-from', textContent: `来自 ${from}`,
      }));
    }
    const text = document.createElement('div');
    text.className = 'letter-text';
    renderMarkdown(text, letter.body);
    preview.append(text);
    card.append(preview);
    if (d.status !== 'approved') {
      const del = document.createElement('button');
      del.className = 'btn btn--small btn--ghost';
      del.type = 'button';
      del.textContent = '丢弃草稿';
      del.addEventListener('click', () => {
        if (!confirm('丢弃这条草稿？正文只在本机，丢了就找不回。')) return;
        saveDrafts(myDrafts().filter((x) => x.id !== d.id));
        renderDrafts();
      });
      card.append(del);
    }
    list.append(card);
  }
}

// 草稿状态同步：room_read 用本机 writer token 返回自己的回执（不含正文）。
// 已批准的草稿直接从本机移除；被拒的留着可重写，pending 原样保留。
async function syncMyDrafts() {
  const key = activeRoomKey;
  const original = readStore(STORE_KEYS.drafts, {})[key] || [];
  if (!key || !original.length) return;
  const tokens = Object.values(readStore(STORE_KEYS.creds, {})[key] || {});
  if (!tokens.length) return;
  try {
    const res = await rpc('room_read', { p_room_key: key, p_view_tokens: tokens });
    const byId = new Map((res?.receipts || []).map((r) => [String(r.id), r.status]));
    const next = original
      .filter((d) => byId.has(String(d.id)) && byId.get(String(d.id)) !== 'approved')
      .map((d) => ({ ...d, status: byId.get(String(d.id)) }));
    const same = next.length === original.length && next.every((d, i) => d.status === original[i].status);
    if (same) return;
    const all = readStore(STORE_KEYS.drafts, {});
    if (next.length) all[key] = next; else delete all[key];
    writeStore(STORE_KEYS.drafts, all);
    renderDrafts();
  } catch { /* 网络异常时保留本机草稿，下次打开再同步 */ }
}
renderDrafts();
syncMyDrafts();

let lockedShareLink = '';
/* ---------- 错误提示：独立顶层小弹窗，避免被送礼弹窗背景遮住 ---------- */
const formError = $('form-error');
const formErrorDialog = $('form-error-dialog');
const formErrorDialogText = $('form-error-dialog-text');
function showFormError(message) {
  formError.textContent = message;
  if (!formErrorDialog || !formErrorDialogText) {
    alert(message);
    return;
  }
  formErrorDialogText.textContent = message;
  if (!formErrorDialog.open) formErrorDialog.showModal();
}
formErrorDialog?.addEventListener('click', (event) => {
  if (event.target === formErrorDialog) formErrorDialog.close();
});
$('form-error-ok')?.addEventListener('click', () => formErrorDialog?.close());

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
  formError.textContent = '';
  formErrorDialog?.close();
  if (!activeRoomKey) {
    showFormError('先把对方的祝福储藏阁链接粘贴到最上面。');
    linkInput.focus();
    return;
  }
  const to = String($('to').value ?? '').trim();
  const from = String($('from').value ?? '').trim();
  const subject = String($('subject').value ?? '').trim();
  const text = String($('text').value ?? '').trim();
  if (!validateRequired()) return;
  for (const [value, label] of [[to, '称呼'], [from, '署名'], [subject, '主题']]) {
    if (hasUnsafeMarkup(value)) {
      showFormError(`${label}里不能写 <...> 这类标签符号，直接写文字就好。`);
      return;
    }
  }
  if (/<\/?[a-zA-Z][^>]*>/.test(text)) {
    showFormError('寄语里不能写网页标签，直接写文字就好。');
    $('text').focus();
    return;
  }
  if (hasProfanity(to) || hasProfanity(from) || hasProfanity(subject) || hasProfanity(text)) {
    showFormError('内容可能含有不适宜的词（自动检测，可能漏判或误判），改一下再试。');
    return;
  }
  if (validateLengths({ to, from, subject, text })) return;
  const customRaw = $('theme-custom').value;
  if (hasUnsafeMarkup(customRaw)) {
    showFormError(themeError(customRaw));
    $('theme-custom').focus();
    return;
  }
  const gate = themeGate(customRaw, emojiWarned);
  if (gate === 'warn') {
    emojiWarned = true;
    showFormError('没放 emoji 也没关系，主题会用默认的福气样式。');
    return;
  }
  if (gate === 'invalid') {
    showFormError(themeError(customRaw));
    $('theme-custom').focus();
    return;
  }
  emojiWarned = false;

  // 署名并进正文：数据库没有单独的署名列，也不新增。
  if (!selectedDay || selectedDay < todayISO || selectedDay > maxISO) {
    showFormError('揭晓日期请选今天之后的 400 天内。');
    revealInput.focus();
    return;
  }
  // 主题与署名并进正文：数据库没有主题 / 署名列，也不新增。
  // 第一行 `# 主题` 由 splitLetter 抽成大字标题，末尾 `> —— 署名` 抽成寄件人行。
  const body = `# ${subject}\n\n${text}\n\n> —— ${from}`;
  const nickname = cleanNickname(to);
  submitBtn.disabled = true;
  try {
    const res = await rpc('room_add_wish', {
      p_room_key: activeRoomKey, p_day: selectedDay, p_nickname: nickname, p_text: body,
      p_date_public: $('opt-date-public').checked,
    });
    if (res?.id && res?.token) {
      const creds = readStore(STORE_KEYS.creds, {});
      creds[activeRoomKey] = { ...(creds[activeRoomKey] || {}), [res.id]: res.token };
      writeStore(STORE_KEYS.creds, creds);
    }
    if (res?.status === 'pending') {
      const code = res.confirm_code || '';
      saveDrafts([...myDrafts().filter((d) => d.id !== res.id), { id: res.id, day: selectedDay, status: 'pending', body, code, at: res.at, subject, to, from }]);
      // 确认码只返回这一次：除短暂 toast 外，同时留在草稿区，避免提示消失后无法验收审核流程。
      if (code) showToast(`已送出，等阁主确认。确认码：${code}（只显示这一次）`, 10000);
      else showToast('已送出，等阁主确认（请刷新页面查看草稿与确认码）');
    } else {
      showToast('祝福已送出。揭晓前看不到内容');
    }
    renderDrafts();
    $('text').value = '';
    clearGiftDraft();
    updateCounter();
    // 单页里送完就收起弹窗，回到自己的储藏阁；room.html 没有弹窗，不受影响。
    document.getElementById('gift-dialog')?.close();
  } catch (e) {
    showFormError(errorText(e.code || e.message));
  } finally {
    submitBtn.disabled = false;
  }
}

/* 普通动作按钮：封存前明确二次确认，清空需滑到右侧保持 2 秒 */
// 清空滑块：圆形滑块 + 顺时针一圈倒计时环（conic-gradient 画在 thumb 上）。
// ponytail: 复用 room-common 的 slideRatio / slideDone，只在 index.html 的送礼弹窗生效；room.html 无此滑块。
function setupGiftResetSlide() {
  const slide = $('gift-reset-slide');
  if (!slide) return;
  const thumb = slide.querySelector('.gift-reset-slide-thumb');
  let left = 0, max = 0, heldMs = 0, startAt = 0, timer = 0, dragging = false, done = false;
  const paint = () => {
    const ratio = slideRatio(left, max);
    const elapsed = Math.min(1, heldMs / SLIDE_HOLD_MS);
    slide.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
    if (thumb) {
      thumb.style.left = `calc(${left}px + 0.2rem)`;
      thumb.style.background = ratio < 0.98
        ? 'var(--gold)'
        : `conic-gradient(#fff ${elapsed * 360}deg, var(--gold) ${elapsed * 360}deg)`;
    }
  };
  const reset = () => {
    left = 0; heldMs = 0; startAt = 0; done = false;
    slide.classList.remove('is-done');
    slide.setAttribute('aria-valuenow', '0');
    clearInterval(timer);
    paint();
  };
  const finish = () => {
    if (done) return;
    done = true;
    clearInterval(timer);
    slide.classList.add('is-done');
    $('gift-form').reset();
    clearGiftDraft();
    formError.textContent = '';
    formErrorDialog?.close();
    showToast('已清空');
    setTimeout(reset, 400);
  };
  const tick = () => {
    if (!dragging) return;
    heldMs = Math.max(0, Date.now() - startAt);
    if (slideDone(slideRatio(left, max), heldMs)) { finish(); return; }
    paint();
  };
  const move = (clientX) => {
    max = Math.max(1, slide.clientWidth - (thumb?.offsetWidth || 40) - 12);
    left = Math.min(max, Math.max(0, clientX - slide.getBoundingClientRect().left - (thumb?.offsetWidth || 40) / 2 - 4));
    const ratio = slideRatio(left, max);
    if (ratio < 0.98) { heldMs = 0; startAt = 0; }
    else if (!startAt) startAt = Date.now();
    paint();
  };
  slide.addEventListener('pointerdown', (e) => {
    reset(); dragging = true;
    slide.setPointerCapture(e.pointerId);
    move(e.clientX);
    timer = setInterval(tick, 50);
  });
  slide.addEventListener('pointermove', (e) => { if (dragging) move(e.clientX); });
  const stop = () => { dragging = false; clearInterval(timer); if (!done) reset(); };
  slide.addEventListener('pointerup', stop);
  slide.addEventListener('pointercancel', stop);
  slide.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showFormError('请按住滑块拖到右侧并保持2秒'); }
  });
}
setupGiftResetSlide();
// 封存预览：从当前表单实时取值，与真实信纸同样式；全部 DOM + textContent，绝不拼 innerHTML。
function syncSealPreview() {
  const preview = $('seal-preview');
  if (!preview) return;
  const subject = $('subject').value.trim();
  const to = $('to').value.trim();
  const from = $('from').value.trim();
  const text = $('text').value.trim();
  const sub = $('seal-preview-subject');
  sub.textContent = subject;
  sub.hidden = !subject;
  $('seal-preview-who').textContent = to;
  const sign = $('seal-preview-from');
  sign.textContent = from ? `来自 ${from}` : '';
  sign.hidden = !from;
  renderMarkdown($('seal-preview-text'), text);
}
['subject', 'to', 'from', 'text'].forEach((id) => $(id)?.addEventListener('input', syncSealPreview));

// 封存前二次确认：有自定义弹窗就用弹窗（主按钮显眼、次要按钮可读），否则退回浏览器确认。
const sealDialog = $('seal-confirm');
// 各字段单独限长：正文 1500，主题 30，称呼/署名各 20；不把主题署名算进正文字数。
function validateLengths({ to, from, subject, text }) {
  const over = [
    ['称呼', String(to ?? '').trim(), MAX_NAME, 'to'],
    ['署名', String(from ?? '').trim(), MAX_NAME, 'from'],
    ['主题', String(subject ?? '').trim(), MAX_SUBJECT, 'subject'],
    ['正文', String(text ?? '').trim(), MAX_TEXT, 'text'],
  ].filter(([, val, max]) => [...val].length > max);
  if (over.length) {
    showFormError(over.map(([label, val, max]) => `${label}最多 ${max} 个字（当前 ${[...val].length} 个）`).join('；') + '，请分别精简。');
    $(over[0][3])?.focus();
  }
  return over[0] || null;
}

function validateRequired() {
  if (!activeRoomKey) {
    showFormError('先把对方的祝福储藏阁链接粘贴到最上面。');
    linkInput.focus();
    return false;
  }
  const first = ['to', 'from', 'subject', 'text', 'reveal-date']
    .map((id) => $(id))
    .find((el) => el && !el.value.trim());
  if (first) {
    showFormError('带 * 的都要填写哦。');
    first.focus();
    return false;
  }
  return true;
}

$('submit-confirm').addEventListener('click', () => {
  if (!validateRequired()) return;
  // 预览前先做与提交一致的纯内容校验，避免先弹预览、点确认后才报错。
  const preText = String($('text').value ?? '').trim();
  if (/<\/?[a-zA-Z][^>]*>/.test(preText)) {
    showFormError('寄语里不能写网页标签，直接写文字就好。');
    $('text').focus();
    return;
  }
  const overflow = validateLengths({ to: $('to').value, from: $('from').value, subject: $('subject').value, text: preText });
  if (overflow) return;
  if (!sealDialog) {
    if (!confirm('封存这份祝福？封存后无法修改和查看，只能到期日才能揭晓。')) return;
    $('gift-form').requestSubmit(submitBtn);
    return;
  }
  syncSealPreview();
  sealDialog.showModal();
});
$('seal-ok')?.addEventListener('click', () => {
  sealDialog.close();
  $('gift-form').requestSubmit(submitBtn);
});
$('seal-cancel')?.addEventListener('click', () => sealDialog.close());
$('gift-form').addEventListener('reset', () => setTimeout(() => {
  $('opt-date-public').checked = true;
  updateCounter();
  renderDrafts();
}));

/* ---------- 送礼弹窗（储藏阁单页里使用；room.html 没有这个弹窗） ---------- */
const giftDialog = $('gift-dialog');
if (giftDialog) {
  document.querySelectorAll('[data-open-gift]').forEach((btn) => btn.addEventListener('click', () => {
    giftDialog.showModal();
    syncMyDrafts();
    // 已经打开自己的储藏阁时，默认送给朋友（空链接），不预填阁主链接。
    if (!linkInput.value) linkInput.focus();
  }));
  // 访客点日期格子：打开写祝福弹窗，自动填本阁链接与对应揭晓日，并锁定链接。
  document.addEventListener('click', (event) => {
    const cell = event.target.closest?.('#vault-grid .vault-cell--veiled[data-day]');
    if (!cell) return;
    const day = cell.dataset.day;
    const key = roomKeyFromInput(location.hash);
    lockedShareLink = key ? `${location.href.split('#')[0]}#r=${key}` : location.href;
    linkInput.value = lockedShareLink;
    lockRoomLink();
    syncRoomFromInput();
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && day >= todayISO && day <= maxISO) {
      revealInput.value = day;
      syncRevealLabel();
    }
    giftDialog.showModal();
  });
  giftDialog.addEventListener('click', (event) => {
    if (event.target === giftDialog) giftDialog.close();
  });
}
