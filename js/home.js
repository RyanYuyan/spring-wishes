/**
 * 春节寄语 · 首页
 * 做什么：渲染九只福袋与倒计时、主题选择；校验并生成分享链接；显示红包储藏阁配置状态。
 * 怎么用：index.html 自动加载，无需参数。
 */

import { SPRING_DAYS, THEMES, hasUnsafeMarkup, nextSpringDate, normalizeTheme, normalizeWish, springStatus, themeError, wishLink } from './common.js';
import { roomConfig } from './room-common.js';

const $ = (id) => document.getElementById(id);
const status = springStatus();
const config = roomConfig(location.search);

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
// 自定义主题：一个输入框，手机输入法直接输入「emoji 空格 主题文字」，如「🎂 生日」。
const customField = document.createElement('div');
customField.className = 'field theme-custom';
customField.innerHTML = `
  <label for="theme-custom">🎨 自定义</label>
  <input id="theme-custom" type="text" autocomplete="off" enterkeyhint="done" placeholder="🎂 生日快乐、🌕 团圆夜">`;
picker.append(customField);
// 一碰自定义输入框就取消预设单选，避免“选了自定义又用了预设”的歧义。
$('theme-custom').addEventListener('focus', () => picker.querySelectorAll('input[name="theme"]').forEach((el) => { el.checked = false; }));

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
  // 自定义输入优先；留空则用选中的预设主题。
  const customRaw = $('theme-custom').value;
  // 主题名也是标题文字：先拒绝 <...> 标签片段，再校验格式。
  if (hasUnsafeMarkup(customRaw)) {
    error.textContent = themeError(customRaw);
    $('theme-custom').focus();
    return;
  }
  const custom = customRaw.trim() ? normalizeTheme(customRaw) : null;
  if (customRaw.trim() && !custom) {
    error.textContent = themeError(customRaw);
    $('theme-custom').focus();
    return;
  }
  const picked = custom ? 'custom' : (document.querySelector('input[name="theme"]:checked')?.value || 'fu');
  // 称呼/署名只是标题文字，不认 HTML；发现 <...> 标签片段就提示改写，别让它进分享链接。
  for (const [id, label] of [['to', '称呼'], ['from', '署名']]) {
    if (hasUnsafeMarkup($(id).value)) {
      error.textContent = `${label}里不能写 <...> 这类标签符号，直接写文字就好。`;
      $(id).focus();
      return;
    }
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

/* ---------- 红包储藏阁入口状态：未配置就说未配置，不把本机功能说成云端 ---------- */
const sharedStatus = $('shared-status');
sharedStatus.textContent = config.error === 'missing'
  ? '红包储藏阁未配置：需要先填 Supabase 地址与 anon key（见 README）。单条红包链接不受影响。'
  : config.error
    ? '红包储藏阁配置有误：检查 Supabase 地址与 anon key。单条红包链接不受影响。'
    : '红包储藏阁已配置：多人一个链接，跨设备同步，到期一起揭晓。';
