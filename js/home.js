/**
 * 春节寄语 · 首页
 * 做什么：渲染九只福袋与倒计时、主题选择；校验并生成分享链接；管理本地寄语墙与导入。
 * 怎么用：index.html 自动加载，无需参数。
 */

import {
  SPRING_DAYS, THEMES, addToWall, copyText, formatDate, loadWall, nextSpringDate, normalizeWish,
  parseWishHash, removeFromWall, springStatus, themeOf, wishFromInput, wishLink,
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
  const wish = normalizeWish({
    to: $('to').value,
    from: $('from').value,
    text: $('text').value,
    theme: document.querySelector('input[name="theme"]:checked')?.value,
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
    p.textContent = '还没有收下的寄语。打开别人的红包链接，点「收进寄语墙」，就会出现在这里。';
    wallList.append(p);
    return;
  }
  for (const item of list) {
    const card = document.createElement('article');
    card.className = 'wall-item';
    card.style.borderLeftColor = item.theme === 'cai' ? '#9c6b0a' : item.theme === 'ping' ? '#c76a12' : '';
    const meta = item.openAt && item.openAt > Date.now()
      ? `封存至 ${formatDate(item.openAt)}`
      : themeOf(item.theme).name;
    card.innerHTML = `
      <span class="w-to"></span>
      <span class="w-text"></span>
      <span class="w-meta"><span></span></span>
      <span class="w-links"><a>打开红包</a><button type="button">移出</button></span>`;
    card.querySelector('.w-to').textContent = `致 ${item.to}` + (item.from ? ` · 来自 ${item.from}` : '');
    card.querySelector('.w-text').textContent = item.text;
    const [m1] = card.querySelectorAll('.w-meta span');
    m1.textContent = meta;
    card.querySelector('a').href = `card.html#d=${item.code}`;
    card.querySelector('a').textContent = item.openAt && item.openAt > Date.now() ? '查看封存的红包' : '打开红包';
    card.querySelector('button').addEventListener('click', () => {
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
    $('import-error').textContent = '先粘贴朋友发来的链接或短码。';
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
  showToast('已收进寄语墙');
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
