/**
 * 春节寄语 · 首页
 * 做什么：渲染九只福袋与倒计时、主题选择；校验并生成分享链接；管理本地寄语墙与导入。
 * 怎么用：index.html 自动加载，无需参数。
 */

import {
  MAX_THEME_NAME, SPRING_DAYS, THEMES, addToWall, copyText, formatDate, loadWall, nextSpringDate,
  normalizeTheme, normalizeWish, parseWishHash, removeFromWall, springStatus, themeKey, themeOfWish,
  wallAction, wishFromInput, wishLink,
} from './common.js';

const $ = (id) => document.getElementById(id);
const toast = $('toast');
const status = springStatus();

/* ---------- 倒计时 ---------- */
if (status.days === 0 || status.inSpring) {
  $('countdown').textContent = '🏮 春节到，福气正当时';
} else if (status.days != null) {
  $('countdown').textContent = `距离下一个除夕还有 ${status.days} 天`;
} else {
  $('countdown').textContent = '🏮 新春快乐';
}

/* ---------- 九只福袋 ---------- */
const pockets = $('pockets');
const todayIndex = status.days === 0 ? 0 : status.inSpring
  ? Math.min(SPRING_DAYS.length - 1, Math.max(0, Math.round((Date.now() - status.eve) / 86400000)))
  : -1;

SPRING_DAYS.forEach((item, i) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'fu-pocket';
  if (i === todayIndex) btn.setAttribute('aria-current', 'true');
  btn.setAttribute('aria-label', `${item.day}福袋：${item.hint}`);
  btn.innerHTML = `<span class="p-emoji" aria-hidden="true"></span><span class="p-day"></span><span class="p-hint"></span>`;
  btn.querySelector('.p-emoji').textContent = item.emoji;
  btn.querySelector('.p-day').textContent = item.day;
  btn.querySelector('.p-hint').textContent = item.hint;
  btn.addEventListener('click', () => {
    $('text').value = $('text').value.trim() || item.hint;
    updateCounter();
    $('text').focus();
    $('write').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  pockets.appendChild(btn);
});

/* ---------- 主题选择 ---------- */
const picker = document.querySelector('.theme-picker');
Object.entries(THEMES).forEach(([key, theme], i) => {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = 'theme';
  input.value = key;
  input.checked = i === 0;
  label.append(input, `${theme.emoji} ${theme.name}`);
  picker.appendChild(label);
});
// 自定义主题：emoji 用系统输入法输入，名称 ≤7 字；校验在提交时做。
const customLabel = document.createElement('label');
customLabel.className = 'theme-custom-label';
customLabel.innerHTML = '<input type="radio" name="theme" value="custom"> 🎨 自定义';
const customBox = document.createElement('div');
customBox.className = 'theme-custom';
customBox.innerHTML = `
  <input id="theme-emoji" type="text" inputmode="text" autocomplete="off" aria-label="自定义主题 emoji" placeholder="😀 emoji" maxlength="8">
  <input id="theme-name" type="text" autocomplete="off" aria-label="自定义主题名称，最多 7 个字" placeholder="主题名（≤7 字）" maxlength="14">
  <span class="hint">例：🎂 生日、🌕 团圆夜</span>`;
picker.append(customLabel, customBox);
customBox.querySelectorAll('input').forEach((el) => el.addEventListener('focus', () => {
  customLabel.querySelector('input').checked = true;
}));

/* ---------- 字符计数 ---------- */
const counter = $('counter');
function updateCounter() {
  const len = $('text').value.length;
  counter.textContent = `${len} / 1500`;
  counter.classList.toggle('warn', len > 1450);
}
$('text').addEventListener('input', updateCounter);

/* ---------- 揭晓日期：默认下一次春节（初一） ---------- */
const dateInput = $('open-date');
const pad = (n) => String(n).padStart(2, '0');
const spring = nextSpringDate();
if (spring) dateInput.value = `${spring.getFullYear()}-${pad(spring.getMonth() + 1)}-${pad(spring.getDate())}`;
dateInput.min = new Date().toISOString().slice(0, 10);

/* ---------- 表单提交 ---------- */
$('wish-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const error = $('form-error');
  const picked = document.querySelector('input[name="theme"]:checked')?.value;
  const custom = picked === 'custom' ? normalizeTheme($('theme-emoji').value, $('theme-name').value) : null;
  if (picked === 'custom' && !custom) {
    error.textContent = '自定义主题需要一个 emoji 和 1–7 个字的名称。';
    ($('theme-emoji').value.trim() ? $('theme-name') : $('theme-emoji')).focus();
    return;
  }
  const wish = normalizeWish({
    to: $('to').value,
    from: $('from').value,
    text: $('text').value,
    theme: picked,
    themeEmoji: custom?.emoji,
    themeName: custom?.name,
    // ponytail: 按本地时区当天 0 点揭晓；精确到时刻属于过度设计
    openAt: dateInput.value ? new Date(dateInput.value + 'T00:00:00').getTime() : 0,
  });
  if (!wish) {
    error.textContent = '称呼和寄语都要填写哦。';
    ($('to').value.trim() ? $('text') : $('to')).focus();
    return;
  }
  error.textContent = '';
  location.href = wishLink(wish);
});
$('wish-form').addEventListener('reset', () => setTimeout(updateCounter));

/* ---------- 寄语墙 ---------- */
const wallList = $('wall-list');
function renderWall() {
  const list = loadWall();
  wallList.replaceChildren();
  if (!list.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = '还没有收下的寄语。打开别人的红包链接，点「🧱 收进我的墙」，就会出现在这里。';
    wallList.append(p);
    return;
  }
  for (const item of list) {
    const card = document.createElement('article');
    card.className = 'wall-item';
    card.dataset.theme = themeKey(item);
    const sealed = Boolean(item.openAt && item.openAt > Date.now());
    card.innerHTML = `
      <span class="w-head">
        <span class="w-who">
          <span class="w-to"></span>
          <span class="theme-badge"><span aria-hidden="true"></span><span class="t-name"></span></span>
        </span>
        <span class="w-from"></span>
      </span>
      <span class="w-text"></span>
      <span class="w-meta"><span class="w-date"></span></span>
      <span class="w-links"><a></a><button type="button"></button></span>`;
    card.querySelector('.w-to').textContent = `致 ${item.to}`;
    card.querySelector('.w-from').textContent = item.from ? `来自 ${item.from}` : '';
    card.querySelector('.w-text').textContent = item.text;
    const theme = themeOfWish(item);
    const badge = card.querySelector('.theme-badge');
    badge.dataset.theme = themeKey(item);
    badge.querySelector('span[aria-hidden]').textContent = theme.emoji;
    badge.querySelector('.t-name').textContent = theme.name;
    card.querySelector('.w-date').textContent = sealed ? `封存至 ${formatDate(item.openAt)}` : '';
    const link = card.querySelector('a');
    link.href = `card.html#d=${item.code}`;
    const action = wallAction(item);
    link.textContent = action.text;
    link.title = link.ariaLabel = action.title;
    const remove = card.querySelector('button');
    remove.textContent = '移出我的墙';
    remove.title = remove.ariaLabel = '从这台设备的寄语墙移除';
    remove.addEventListener('click', () => {
      removeFromWall(item.code);
      renderWall();
    });
    wallList.append(card);
  }
}
renderWall();

$('copy-import').addEventListener('click', async () => {
  const value = $('import-input').value.trim();
  if (!value) {
    $('import-error').textContent = '先粘贴朋友发来的红包链接或短码。';
    $('import-input').focus();
    return;
  }
  $('import-error').textContent = '';
  showToast((await copyText(value)) ? '链接已复制' : '复制失败，请手动复制');
});

$('import-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const wish = wishFromInput($('import-input').value);
  if (!wish) {
    $('import-error').textContent = '没认出这条寄语，请检查链接是否完整。';
    return;
  }
  $('import-error').textContent = '';
  addToWall(wish);
  $('import-input').value = '';
  renderWall();
  showToast('已收进我的墙');
});

/* ---------- 小提示 ---------- */
let toastTimer;
function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2200);
}

/* ---------- 如果地址里带着寄语，直接收下 ---------- */
const incoming = parseWishHash(location.hash);
if (incoming) {
  addToWall(incoming);
  renderWall();
  showToast('已收下一条寄语');
  history.replaceState(null, '', location.pathname);
}
