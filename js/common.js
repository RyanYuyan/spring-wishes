/**
 * 春节寄语 · 共享逻辑
 * 做什么：寄语链接的编码/解码、春节日期与主题配置、复制文本。
 * 怎么用：浏览器中以 <script type="module"> 引入；Node 中可直接 import（纯逻辑，无 DOM 依赖）。
 * 数据：所有寄语都编码在链接 #d=... 里，不上传服务器。
 */

export const MAX_TEXT = 1500;
export const MAX_NAME = 20;
export const MAX_THEME_NAME = 8;

// 除夕日期表。ponytail: 只写到 2032 年，过期后按农历补表即可。
const EVE_DATES = [
  '2026-02-16', '2027-02-05', '2028-01-25', '2029-02-12',
  '2030-02-02', '2031-01-22', '2032-02-10',
];
const DAY = 86400000;

// 从腊月二十三到正月初七，再加元宵，一共十六天。
// offset 是相对除夕的天数：除夕 0，腊月二十三 -7，元宵 +14。
export const SPRING_DAYS = [
  { day: '腊月二十三', short: '腊月 二十三', emoji: '🍬', hint: '祭灶祈福', offset: -7 },
  { day: '腊月二十四', short: '腊月 二十四', emoji: '🧹', hint: '扫尘迎新', offset: -6 },
  { day: '腊月二十五', short: '腊月 二十五', emoji: '🍲', hint: '磨豆腐，盼富足', offset: -5 },
  { day: '腊月二十六', short: '腊月 二十六', emoji: '🥩', hint: '备年货，添丰盛', offset: -4 },
  { day: '腊月二十七', short: '腊月 二十七', emoji: '🌿', hint: '洗旧岁，换新衣', offset: -3 },
  { day: '腊月二十八', short: '腊月 二十八', emoji: '🫓', hint: '发面蒸福气', offset: -2 },
  { day: '腊月二十九', short: '腊月 二十九', emoji: '🥟', hint: '蒸年食，团团圆', offset: -1 },
  { day: '除夕', short: '除夕', emoji: '🧧', hint: '辞旧守岁，灯火可亲', offset: 0 },
  { day: '正月初一', short: '正月 初一', emoji: '🏮', hint: '拜年道喜', offset: 1 },
  { day: '正月初二', short: '正月 初二', emoji: '🍊', hint: '回娘家，叙亲情', offset: 2 },
  { day: '正月初三', short: '正月 初三', emoji: '🌸', hint: '探亲友，迎春意', offset: 3 },
  { day: '正月初四', short: '正月 初四', emoji: '🥟', hint: '迎灶神，纳吉祥', offset: 4 },
  { day: '正月初五', short: '正月 初五', emoji: '🪙', hint: '迎财神，开门红', offset: 5 },
  { day: '正月初六', short: '正月 初六', emoji: '🎆', hint: '送旧秽，赴新程', offset: 6 },
  { day: '正月初七', short: '正月 初七', emoji: '🍡', hint: '人日安康', offset: 7 },
  { day: '元宵', short: '元宵', emoji: '🏮', hint: '赏灯团圆', offset: 14 },
];

export const THEMES = {
  fu: { name: '福气', emoji: '🧧', seal: '福' },
  chun: { name: '迎春', emoji: '🌸', seal: '春' },
  yuan: { name: '团圆', emoji: '🏮', seal: '圆' },
  ping: { name: '平安', emoji: '🍊', seal: '安' },
  cai: { name: '发财', emoji: '🪙', seal: '财' },
  xi: { name: '喜乐', emoji: '🎉', seal: '喜' },
  shou: { name: '长寿', emoji: '🍑', seal: '寿' },
  xue: { name: '学业', emoji: '📚', seal: '学' },
};

function midnight(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function parseISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** 春节状态：eve 为参照除夕；days 为距下一个除夕的天数（春节期间为 0）；inSpring 表示除夕到元宵之间。 */
export function springStatus(now = new Date()) {
  const today = midnight(now);
  let prev = null;
  let next = null;
  for (const iso of EVE_DATES) {
    const eve = parseISO(iso);
    if (eve <= today) prev = eve;
    else { next = eve; break; }
  }
  if (prev && Math.round((today - prev) / DAY) <= 14) return { eve: prev, days: 0, inSpring: true };
  if (next) return { eve: next, days: Math.round((next - today) / DAY), inSpring: false };
  return { eve: null, days: null, inSpring: false };
}

/** 按字素（grapheme）切分：肤色修饰、ZWJ 家庭 emoji、旗帜都算一个整体。 */
function graphemes(value) {
  const s = String(value ?? '');
  if (typeof Intl.Segmenter !== 'function') return [...s];
  return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)].map((x) => x.segment);
}

/** 日期 → 可独立换行的语义片段：公历日、农历月、农历日；每段内部不拆字。 */
export function dayTokens(iso, { compact = false } = {}) {
  const [, m, d] = String(iso).split('-').map(Number);
  const gregorian = Number.isFinite(m) && Number.isFinite(d) ? `${m}月${d}日` : '';
  const spring = springDayOf(iso);
  const short = spring?.short || spring?.day || '';
  const [lunarMonth, lunarDay] = short.includes(' ') ? short.split(' ') : ['', short];
  return [
    !compact && gregorian ? { text: gregorian, kind: 'greg' } : null,
    lunarMonth ? { text: lunarMonth, kind: 'lunar-month' } : null,
    lunarDay ? { text: lunarDay, kind: 'lunar-day' } : null,
  ].filter(Boolean);
}

/** 按字素截断，避免把 emoji 劈成半个。 */
function clip(value, max) {
  return graphemes(String(value ?? '').trim()).slice(0, max).join('');
}

/**
 * 去掉像 HTML 标签的 `<...>` 片段：`<b>`、`</b>`、`<img src=x>`。
 * 只匹配「< + 字母」开头的完整标签，`2 < 3`、`<3`、`a > b` 这类正常文本原样保留。
 * 只用于称呼/署名/主题名等标题短字段；显示仍一律走 textContent，本函数不替代转义。
 */
export function stripUnsafeMarkup(value) {
  return String(value ?? '').replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*)?\/?>/g, '');
}

/** 标题字段里是否含有明显 HTML 标签片段（用于提交前给友好提示）。 */
export function hasUnsafeMarkup(value) {
  return stripUnsafeMarkup(value) !== String(value ?? '');
}

const isEmoji = (g) => /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u.test(g);
const isBlank = (g) => /^\s+$/u.test(g);

/**
 * 拆分「emoji + 空格 + 主题文字」，如「🎂 生日」。
 * 开头必须是恰好一个 emoji 字素（Intl.Segmenter 取整段，不拆坏 👍🏽 / 👨‍👩‍👧 / 🇨🇳）；
 * 主题文字忽略空白与 emoji。格式不对返回 null。
 */
function splitTheme(value) {
  const parts = graphemes(stripUnsafeMarkup(String(value ?? '')).trim());
  let i = 0;
  while (i < parts.length && isEmoji(parts[i])) i++;
  if (i !== 1) return null;
  return { emoji: parts[0], nameParts: parts.slice(1).filter((g) => !isBlank(g) && !isEmoji(g)) };
}

/** 自定义主题 → { emoji, name }；主题文字 1–8 字，无效或超长返回 null。 */
export function normalizeTheme(value) {
  const t = splitTheme(value);
  if (!t || !t.nameParts.length || t.nameParts.length > MAX_THEME_NAME) return null;
  return { emoji: t.emoji, name: t.nameParts.join('') };
}

/** 有主题文字、但开头没放 emoji 时返回主题文字（用于「不强制 emoji」的温和提醒）；否则 null。 */
export function splitThemeName(value) {
  const parts = graphemes(stripUnsafeMarkup(String(value ?? '')).trim());
  const name = parts.filter((g) => !isBlank(g) && !isEmoji(g));
  if (!name.length || name.length > MAX_THEME_NAME || parts.some(isEmoji)) return null;
  return name.join('');
}

/**
 * 自定义主题的提交判定：
 * 'ok' 无需处理；'warn' 只缺 emoji，第一次点先提醒；'retry' 已提醒过，继续提交；'invalid' 真非法（空、标签、超长等）。
 */
export function themeGate(value, warned = false) {
  if (!String(value ?? '').trim() || normalizeTheme(value)) return 'ok';
  if (!splitThemeName(value)) return 'invalid';
  return warned ? 'retry' : 'warn';
}

/** 自定义主题输入框的友好错误文案；合法返回空串。 */
export function themeError(value) {
  if (!String(value ?? '').trim()) return '写个主题吧，例如「🎂 生日」。';
  if (hasUnsafeMarkup(value)) return '主题里不能写 <...> 这类标签符号，直接写文字就好。';
  const t = splitTheme(value);
  if (!t) return '建议开头先放一个 emoji，再空一格写主题，例如「🎂 生日」。';
  if (!t.nameParts.length) return '再写点主题文字吧，例如「🎂 生日」。';
  if (t.nameParts.length > MAX_THEME_NAME) return `主题文字最多 ${MAX_THEME_NAME} 个字，emoji 不算哦。`;
  return '';
}

/** 校验并补齐一条寄语；无效返回 null。openAt 为揭晓时间戳（毫秒），0 表示立即可揭晓。 */
export function normalizeWish(raw) {
  if (!raw || typeof raw !== 'object') return null;
  // 称呼/署名是标题短字段：历史链接里残留的 <b> 之类标签片段在这里一次性清掉。
  // 祝福正文保留原字符（仍以 textContent 显示），避免误改 2 < 3 这类语义。
  const to = clip(stripUnsafeMarkup(raw.to), MAX_NAME);
  const text = clip(raw.text, MAX_TEXT);
  if (!to || !text) return null;
  // 旧链接只有预设主题 key；白名单不认识就回退福气，保证旧链接永远能打开。
  const preset = THEMES[raw.theme];
  // 自定义主题在链接里仍拆成 themeEmoji + themeName 两个字段，旧链接照常解码
  const custom = preset ? null : normalizeTheme([raw.themeEmoji, raw.themeName].filter(Boolean).join(' '));
  return {
    v: 1,
    to,
    text,
    from: clip(stripUnsafeMarkup(raw.from), MAX_NAME),
    theme: preset ? raw.theme : custom ? 'custom' : 'fu',
    ...(custom ? { themeEmoji: custom.emoji, themeName: custom.name } : {}),
    openAt: Number.isFinite(raw.openAt) && raw.openAt > 0 ? raw.openAt : 0,
    ts: Number.isFinite(raw.ts) ? raw.ts : Date.now(),
  };
}

/** 日期 → 春节第几天 { day, emoji, hint, offset }；不在腊月二十三到元宵之间返回 null。 */
export function springDayOf(value) {
  const d = value instanceof Date ? midnight(value) : parseISO(String(value).slice(0, 10));
  for (const iso of EVE_DATES) {
    const off = Math.round((d - parseISO(iso)) / DAY);
    const hit = SPRING_DAYS.find((s) => s.offset === off);
    if (hit) return hit;
  }
  return null;
}

/** 当前活动周期的十六天（yyyy-mm-dd），除夕取最近或下一个除夕；固定周期，不接农历库。 */
export function springCycleDays(now = new Date()) {
  const status = springStatus(now);
  let eve = status.eve;
  if (!eve) {
    for (const iso of EVE_DATES) {
      const d = parseISO(iso);
      if (d >= midnight(now)) { eve = d; break; }
    }
  }
  if (!eve) eve = parseISO(EVE_DATES[EVE_DATES.length - 1]);
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return SPRING_DAYS.map((s) => iso(new Date(eve.getFullYear(), eve.getMonth(), eve.getDate() + s.offset)));
}

/** 下次春节（初一）的日期；已过元宵则取下一年的除夕次日。 */
export function nextSpringDate(now = new Date()) {
  const today = midnight(now);
  for (const iso of EVE_DATES) {
    const firstDay = new Date(parseISO(iso).getTime() + DAY);
    if (firstDay >= today) return firstDay;
  }
  return null;
}

/** 揭晓状态：sealed（未到）/ ready（可揭晓）/ immediate（无封存）。 */
export function revealState(wish, now = Date.now()) {
  if (!wish?.openAt) return 'immediate';
  return now < wish.openAt ? 'sealed' : 'ready';
}

/** “还有 3 天 4 小时”式的倒计时文案。 */
export function untilText(openAt, now = Date.now()) {
  let ms = Math.max(0, openAt - now);
  const days = Math.floor(ms / DAY);
  ms -= days * DAY;
  const hours = Math.floor(ms / 3600000);
  const mins = Math.floor((ms % 3600000) / 60000);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${mins} 分钟`;
  return `${Math.max(1, mins)} 分钟`;
}

/** 时间戳 → 中文日期，如 2027年2月6日。 */
export function formatDate(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

function bytesToB64url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlToBytes(code) {
  const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** 寄语对象 → 可放进链接的短码（UTF-8 JSON 的 base64url）。 */
export function encodeWish(wish) {
  const w = normalizeWish(wish);
  if (!w) return '';
  return bytesToB64url(new TextEncoder().encode(JSON.stringify(w)));
}

/** 短码 → 寄语对象；损坏或缺失返回 null。 */
export function decodeWish(code) {
  if (typeof code !== 'string' || !code) return null;
  try {
    return normalizeWish(JSON.parse(new TextDecoder().decode(b64urlToBytes(code))));
  } catch {
    return null;
  }
}

/** 从 #d=xxx 这样的 hash 中取出寄语。 */
export function parseWishHash(hash = '') {
  const m = /(?:^#?|&)d=([A-Za-z0-9_-]+)/.exec(hash);
  return m ? decodeWish(m[1]) : null;
}

/** 用户粘贴的完整链接、裸 hash 或短码都尽量解析。 */
export function wishFromInput(value = '') {
  const s = String(value).trim();
  if (!s) return null;
  try {
    const url = new URL(s);
    if (url.hash) return parseWishHash(url.hash);
  } catch {
    /* 不是完整 URL，继续按短码解析 */
  }
  return parseWishHash(s) || decodeWish(s);
}

/** 生成分享链接：card.html#d=... */
export function wishLink(wish, base = location.href) {
  const code = encodeWish(wish);
  if (!code) return '';
  const url = new URL('card.html', base);
  url.hash = 'd=' + code;
  return url.toString();
}

/** 复制文本：优先 Clipboard API，失败时退回 execCommand。 */
export async function copyText(text) {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 继续走兜底方案 */
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

export function themeOf(key) {
  return THEMES[key] || THEMES.fu;
}

/** 一条寄语的主题：自定义主题优先，旧链接仍走预设白名单。 */
export function themeOfWish(wish) {
  if (wish?.theme === 'custom') {
    const custom = normalizeTheme([wish.themeEmoji, wish.themeName].filter(Boolean).join(' '));
    if (custom) return { name: custom.name, emoji: custom.emoji, seal: graphemes(custom.name)[0] };
  }
  return themeOf(wish?.theme);
}

/** 给 [data-theme] 用的主题 key。 */
export function themeKey(wish) {
  return wish?.theme === 'custom' ? 'custom' : THEMES[wish?.theme] ? wish.theme : 'fu';
}
