/**
 * 春节寄语 · 共享房间纯逻辑
 * 做什么：房间配置读取、URL/本地存储、昵称与祝福校验、提示文案、payload 形状检查。
 * 怎么用：room.html 通过 js/room.js 引入；Node 可直接 import（无 DOM 依赖，localStorage 需自备）。
 */

import { MAX_NAME, MAX_TEXT, SPRING_DAYS, springDayOf } from './common.js';

export const MAX_TITLE = 30;
export const MAX_DAYS = 9;

// 部署时在 room.html 的 <head> 里设置；也可以用 ?supabase=https://xxx.supabase.co 临时试用。
export const SUPABASE_URL = globalThis.SPRING_WISHES_SUPABASE?.url || '';
export const SUPABASE_ANON_KEY = globalThis.SPRING_WISHES_SUPABASE?.anonKey || '';
// 只允许正式 anon key（JWTs 里的 role 必须是 anon）。service_role 绝不该出现在浏览器。
const ANON_KEY_SHAPE = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export const STORE_KEYS = {
  owner: 'spring-wishes.room.owner.v1', // 房主 key（本机）
  nick: 'spring-wishes.room.nick.v1',   // 参与者昵称（本机）
  mine: 'spring-wishes.room.mine.v1',   // 我的认领 { roomKey: { day: clientKey } }
  creds: 'spring-wishes.room.creds.v1', // 我的删除凭证 { roomKey: { wishId: token } }
};

/** 删除凭证（128-bit hex）：去空白、小写；形状不对返回空串。 */
export function cleanToken(value) {
  const v = String(value ?? '').trim().toLowerCase();
  return /^[0-9a-f]{32}$/.test(v) ? v : '';
}

/** 恢复短语归一化（与服务端 room.recovery_norm 一致）：小写，空格/下划线/连续横线都当一个横线。 */
export function normalizeRecovery(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[\s_-]+/g, '-');
}

/** 配置状态：{ url, anonKey, error }。error 为空串表示可连接。 */
export function roomConfig(search = '') {
  const q = new URLSearchParams(search);
  const url = (q.get('supabase') || SUPABASE_URL).trim().replace(/\/+$/, '');
  const anonKey = (q.get('anon') || SUPABASE_ANON_KEY).trim();
  if (!url || !anonKey) return { url, anonKey, error: 'missing' };
  try {
    const u = new URL(url);
    // 生产必须 https；本地开发/自测允许 http://localhost 与 http://127.0.0.1
    const local = u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);
    if (u.protocol !== 'https:' && !local) throw new Error('https');
  } catch {
    return { url, anonKey, error: 'bad_url' };
  }
  if (!ANON_KEY_SHAPE.test(anonKey)) return { url, anonKey, error: 'bad_key' };
  try {
    const payload = JSON.parse(atob(anonKey.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (payload?.role && payload.role !== 'anon') return { url, anonKey, error: 'not_anon' };
  } catch {
    return { url, anonKey, error: 'bad_key' };
  }
  return { url, anonKey, error: '' };
}

/** 房间链接：#r=<roomKey>&t=<标题>（&o=1 表示房主视图）。标题只是提示，以服务器为准。 */
export function roomLink(roomKey, base = location.href, { owner = false, title = '' } = {}) {
  const url = new URL('room.html', base);
  url.hash = new URLSearchParams({ r: roomKey, ...(title ? { t: title } : {}), ...(owner ? { o: '1' } : {}) }).toString();
  return url.toString();
}

/** 解析 #r=...&o=1；房间 key 必须是 32 位十六进制。 */
export function parseRoomHash(hash = '') {
  const q = new URLSearchParams(String(hash).replace(/^#/, ''));
  const roomKey = (q.get('r') || '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(roomKey)) return null;
  return { roomKey, owner: q.get('o') === '1', title: (q.get('t') || '').slice(0, MAX_TITLE) };
}

/** 32 字节随机数的十六进制（浏览器用 crypto；Node 自检用 webcrypto）。 */
export function randomKey(cryptoObj = globalThis.crypto) {
  const bytes = cryptoObj.getRandomValues(new Uint8Array(32));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomUUID(cryptoObj = globalThis.crypto) {
  if (cryptoObj?.randomUUID) return cryptoObj.randomUUID();
  const b = cryptoObj.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** 昵称：去首尾空白、去控制字符，1–20 字；无效返回空串。 */
export function cleanNickname(value) {
  const v = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return [...v].length <= MAX_NAME ? v : [...v].slice(0, MAX_NAME).join('');
}

/** 祝福正文：保留换行，去控制字符，1–1500 字；无效返回空串。 */
export function cleanBody(value) {
  const v = String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  return [...v].length <= MAX_TEXT ? v : [...v].slice(0, MAX_TEXT).join('');
}

/** 服务器错误码 → 中文提示。 */
export function errorText(code) {
  const map = {
    room_not_found: '房间不存在或已过期，检查链接是否完整。',
    invalid_key: '房间链接格式不对。',
    owner_denied: '主人凭证不对：检查恢复码（如 snowy-bell-42），或是否用了别的房间的链接。',
    invalid_token: '删除凭证格式不对，请粘贴完整的凭证。',
    delete_denied: '删除凭证不对，或这条祝福已经被删了。',
    day_not_in_room: '这个日期不在房间里。',
    day_passed: '这一天已经过去了，不能再写。',
    day_full: '这一天已经写满 15 条了，换一天吧。',
    room_full: '这个房间已经写满 120 条了。',
    rate_limited: '操作太频繁了，等一分钟再试。',
    missing_nickname: '先填一个昵称。',
    nickname_too_long: `昵称最多 ${MAX_NAME} 个字。`,
    missing_text: '祝福不能为空。',
    text_too_long: `祝福最多 ${MAX_TEXT} 个字。`,
    missing_title: '给房间起个名字。',
    title_too_long: `房间名最多 ${MAX_TITLE} 个字。`,
    invalid_days: `选 1–${MAX_DAYS} 个日期。`,
    day_out_of_range: '日期范围不对。',
    days_span_too_wide: '日期跨度最多 31 天。',
    days_in_use: '选的日期里已经有祝福或认领，不能删。',
    missing_client_key: '认领信息缺失，刷新页面再试。',
    failed_to_fetch: '连不上服务器：检查网络，或 Supabase 项目是否已暂停。',
  };
  const key = String(code || '').trim();
  return map[key] || `出错了（${key || '未知错误'}），稍后再试。`;
}

/** RSS 风格错误里取出数据库错误码（PostgREST 放在 message 里）。 */
export function rpcErrorCode(error) {
  const message = String(error?.message || error || '');
  const known = [
    'room_not_found', 'invalid_key', 'owner_denied', 'invalid_token', 'delete_denied', 'day_not_in_room', 'day_passed', 'day_full',
    'room_full', 'rate_limited', 'missing_nickname', 'nickname_too_long', 'missing_text',
    'text_too_long', 'missing_title', 'title_too_long', 'invalid_days', 'day_out_of_range',
    'days_span_too_wide', 'days_in_use', 'missing_client_key', 'failed_to_fetch',
  ];
  return known.find((k) => message.includes(k)) || message.slice(0, 80);
}

/**
 * 检查 room_read 的返回形状；封存日期带正文就是服务器泄露，直接报错。
 * 到期与否一律以服务器返回的 unlocked 为准，不看本机时间。
 */
export function checkRoomPayload(data) {
  const problems = [];
  if (!data || typeof data !== 'object') return ['payload 不是对象'];
  if (typeof data.title !== 'string' || !data.title) problems.push('title 缺失');
  if (!Array.isArray(data.days) || !data.days.length) problems.push('days 为空');
  for (const d of data.days || []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d?.day || '')) problems.push(`日期格式错误：${d?.day}`);
    if (typeof d?.unlocked !== 'boolean') problems.push(`${d?.day} 缺少 unlocked`);
    if (!Number.isInteger(d?.wish_count)) problems.push(`${d?.day} 缺少 wish_count`);
    if (!Array.isArray(d?.wishes) && d?.wishes !== null) problems.push(`${d?.day} wishes 类型错误`);
    if (!d.unlocked && Array.isArray(d.wishes) && d.wishes.length) problems.push(`${d.day} 封存却返回了正文`);
    for (const w of Array.isArray(d.wishes) ? d.wishes : []) {
      if (typeof w?.text !== 'string' || !w.text) problems.push(`${d.day} 祝福正文缺失`);
    }
  }
  return problems;
}

/** 日期 → 「2月5日 · 除夕」。 */
export function dayLabel(iso) {
  const [, m, d] = String(iso).split('-').map(Number);
  const spring = springDayOf(iso);
  return `${m}月${d}日${spring ? ` · ${spring.day}` : ''}`;
}

/** 日期 → 福袋 emoji。 */
export function dayEmoji(iso) {
  return springDayOf(iso)?.emoji || SPRING_DAYS[0].emoji;
}

/** 上海时区的今天（yyyy-mm-dd），只用做输入框 min 与乐观提示，服务端仍会再校验。 */
export function todayISO(now = Date.now()) {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
}

/** 最近九天的默认日期：从今天起连续九天。 */
export function defaultDays(now = Date.now()) {
  const start = Date.parse(todayISO(now));
  return Array.from({ length: MAX_DAYS }, (_, i) => new Date(start + i * 86400000).toISOString().slice(0, 10));
}
