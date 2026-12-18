/**
 * 春节寄语 · 共享逻辑
 * 做什么：寄语链接的编码/解码、本地寄语墙存取、春节日期与主题配置、复制文本。
 * 怎么用：浏览器中以 <script type="module"> 引入；Node 中可直接 import（纯逻辑，无 DOM 依赖）。
 * 数据：所有寄语都编码在链接 #d=... 里，或存在 localStorage，不上传服务器。
 */

export const WALL_KEY = 'spring-wishes.v1';
export const MAX_TEXT = 1500;
export const MAX_NAME = 20;
export const MAX_THEME_NAME = 8;

// 除夕日期表。ponytail: 只写到 2032 年，过期后按农历补表即可。
const EVE_DATES = [
  '2026-02-16', '2027-02-05', '2028-01-25', '2029-02-12',
  '2030-02-02', '2031-01-22', '2032-02-10',
];
const DAY = 86400000;

// 除夕到元宵的九只福袋
export const SPRING_DAYS = [
  { day: '除夕', emoji: '🧧', hint: '守岁团圆，辞旧迎新。今晚的红包，记得留一只给明年。' },
  { day: '初一', emoji: '🏮', hint: '拜年问好，开门大吉。第一句话，要说给最想见的人。' },
  { day: '初二', emoji: '🍊', hint: '回娘家，走亲戚。橘子要成双，祝福要成串。' },
  { day: '初三', emoji: '🌸', hint: '小年朝，宜睡到自然醒。把去年的疲惫留在昨天。' },
  { day: '初四', emoji: '🥟', hint: '灶神回人间。饺子下锅，好事上桌。' },
  { day: '初五', emoji: '🪙', hint: '迎财神。愿你新的一年，忙有所得，钱包有余。' },
  { day: '初六', emoji: '🎆', hint: '送穷日。把不顺心的事，都放成一场烟花。' },
  { day: '初七', emoji: '🍡', hint: '人日，人人过生日。祝你健康，也祝你被爱。' },
  { day: '元宵', emoji: '🏮', hint: '花灯如昼，汤圆正甜。年过完了，团圆还要继续。' },
];

export const THEMES = {
  fu: { name: '福气', emoji: '🧧', seal: '福' },
  chun: { name: '迎春', emoji: '🌸', seal: '春' },
  yuan: { name: '团圆', emoji: '🏮', seal: '圆' },
  ping: { name: '平安', emoji: '🍊', seal: '安' },
  cai: { name: '发财', emoji: '🪙', seal: '财' },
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

/** 自定义主题输入框的友好错误文案；合法返回空串。 */
export function themeError(value) {
  if (!String(value ?? '').trim()) return '写个主题吧，例如「🎂 生日」。';
  if (hasUnsafeMarkup(value)) return '主题里不能写 <...> 这类标签符号，直接写文字就好。';
  const t = splitTheme(value);
  if (!t) return '开头先放一个 emoji，再空一格写主题，例如「🎂 生日」。';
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

/** 日期 → 春节第几天 { day, emoji, hint }；不在除夕到元宵之间返回 null。 */
export function springDayOf(value) {
  const d = value instanceof Date ? midnight(value) : parseISO(String(value).slice(0, 10));
  for (const iso of EVE_DATES) {
    const off = Math.round((d - parseISO(iso)) / DAY);
    if (off >= 0 && off < SPRING_DAYS.length) return SPRING_DAYS[off];
  }
  return null;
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

export function loadWall() {
  try {
    const list = JSON.parse(localStorage.getItem(WALL_KEY));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveWall(list) {
  try {
    localStorage.setItem(WALL_KEY, JSON.stringify(list.slice(0, 100)));
    return true;
  } catch {
    return false; // 隐私模式或空间已满
  }
}

/** 收进寄语墙（同一链接不会重复收藏），返回最新列表。 */
export function addToWall(wish) {
  const w = normalizeWish(wish);
  if (!w) return loadWall();
  const code = encodeWish(w);
  const list = loadWall().filter((item) => item.code !== code);
  list.unshift({ ...w, code, savedAt: Date.now() });
  saveWall(list);
  return list;
}

export function removeFromWall(code) {
  const list = loadWall().filter((item) => item.code !== code);
  saveWall(list);
  return list;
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

/** 寄语墙卡片上「打开」按钮的文案与提示；封存中的红包先给封存日期。 */
export function wallAction(wish, now = Date.now()) {
  return wish?.openAt && wish.openAt > now
    ? { text: '🔒 红包封存中', title: '祝福还没到日子，先看看封存日期' }
    : { text: '🧧 开启祝福', title: '打开红包，再看一眼这份祝福' };
}
