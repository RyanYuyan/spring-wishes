/**
 * 春节寄语 · 红包储藏阁纯逻辑
 * 做什么：储藏阁配置读取、URL/本地存储、昵称与祝福校验、提示文案、payload 形状检查。
 * 怎么用：room.html 通过 js/room.js 引入；Node 可直接 import（无 DOM 依赖，localStorage 需自备）。
 */

import { MAX_NAME, MAX_TEXT, SPRING_DAYS, springCycleDays, springDayOf } from './common.js';

export const MAX_TITLE = 30;
export const MAX_DAYS = 16;

// 部署时在 room.html 的 <head> 里设置；也可以用 ?supabase=https://xxx.supabase.co 临时试用。
export const SUPABASE_URL = globalThis.SPRING_WISHES_SUPABASE?.url || '';
export const SUPABASE_ANON_KEY = globalThis.SPRING_WISHES_SUPABASE?.anonKey || '';
// 只允许公开 key：新版 sb_publishable_…，或旧版 anon JWT（role 必须是 anon）。
// service_role / sb_secret_… 绝不该出现在浏览器。
const ANON_KEY_SHAPE = /^(sb_publishable_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;

export const STORE_KEYS = {
  owner: 'spring-wishes.room.owner.v1', // 阁主 key（本机）
  nick: 'spring-wishes.room.nick.v1',   // 参与者昵称（本机）
  drafts: 'spring-wishes.room.drafts.v1', // 被拒红包草稿（本机；没有阁码时只在这里）
  creds: 'spring-wishes.room.creds.v1', // 本机记住的回执 { roomKey: { wishId: token } }
  last: 'spring-wishes.room.last.v1',   // 上次打开的储藏阁，下次一键继续
  find: 'spring-wishes.room.find.v1',   // 储藏阁分享码：只定位储藏阁，不是阁主凭证
  gift: 'spring-wishes.room.gift.v1',   // 写红包时的自动缓存（每分钟一次，提交后清除）
};

/** 私密回执（128-bit hex）：去空白、小写；形状不对返回空串。 */
export function cleanToken(value) {
  const v = String(value ?? '').trim().toLowerCase();
  return /^[0-9a-f]{32}$/.test(v) ? v : '';
}

/*
 * 储藏阁引用（#r= 的值）有两种形态，服务端 room.find 都认：
 *   - 32 位十六进制储藏阁 key；
 *   - 储藏阁分享码 adjective-noun-number（如 peachy-wish-788）。
 * 分享码只等价于「好友视图」，绝不是阁主凭证：阁主凭证（k 参数 / owner key）单独校验，
 * 永远是 32–64 位十六进制，分享码不能升级成阁主权限。
 */
export const ROOM_KEY_SHAPE = /^[0-9a-f]{32}$/;
const FIND_CODE_SHAPE = /^[a-z]{2,14}(?:-[a-z]{2,14})+-[0-9]{2,3}$/;

/** 储藏阁分享码归一化（与服务端 room.recovery_norm 一致）：小写，空格/下划线/连续横线当一个横线；形态不对返回空串。 */
export function normalizeFindCode(value) {
  const v = normalizeRecovery(value);
  return FIND_CODE_SHAPE.test(v) ? v : '';
}

/** #r= 的值 → 规范形态（32 位 key 或储藏阁分享码）；都不是返回空串。 */
export function cleanRoomRef(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (ROOM_KEY_SHAPE.test(v)) return v;
  return normalizeFindCode(v);
}

/** 6 位易读确认码：去分隔符、转大写（与数据库 room.confirm_norm 一致）。 */
export function normalizeCode(value) {
  return String(value ?? '').trim().toUpperCase().replace(/[^0-9A-Z]/g, '');
}

/** 确认码形状：6 位，字母表不含 0/O/1/I/L。 */
export function codeShapeOk(code) {
  return /^[2-9A-HJ-KM-NP-Z]{6}$/.test(normalizeCode(code));
}

/**
 * 用 room_read 的回执同步本机草稿：只改状态，不碰正文（正文只在发帖人本机）。
 * 返回 { drafts, freshRejected }：freshRejected 是刚变成被拒的草稿 id，用于立刻通知。
 */
export function syncDrafts(drafts, receipts) {
  const byId = new Map((receipts || []).map((r) => [String(r.id), r.status]));
  const freshRejected = [];
  const next = (drafts || []).map((d) => {
    const status = byId.get(String(d.id));
    if (!status || status === d.status) return d;
    if (status === 'rejected') freshRejected.push(d.id);
    return { ...d, status };
  });
  return { drafts: next, freshRejected };
}

/** 恢复短语归一化（与服务端 room.recovery_norm 一致）：小写，空格/下划线/连续横线都当一个横线。 */
export function normalizeRecovery(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[\s_-]+/g, '-');
}

/**
 * 从「储藏阁链接 + 恢复码」的混合输入里提取恢复短语（adjective-noun-数字），没有返回空串。
 * 容忍大小写、全角数字、空格/下划线/连续横线；只认三段式短语，不误吞链接里的 32 位编号。
 */
export function recoveryFromInput(value) {
  const s = String(value ?? '').normalize('NFKC');
  // 每个词 2–14 个字母：链接里的 32 位编号不会被当成词。
  const m = s.match(/\b[A-Za-z]{2,14}(?:[\s_-]+[A-Za-z]{2,14}){1,}[\s_-]+\d{2,3}\b/);
  return m ? normalizeRecovery(m[0]) : '';
}

/* ---------- 滑动确认 + 自动缓存（纯逻辑，供页面与自检共用） ---------- */
export const SLIDE_HOLD_MS = 2000;

/** 滑块位移 → 0..1 进度（夹在两端，容差交给调用方）。 */
export function slideRatio(left, max) {
  if (!(max > 0)) return 0;
  return Math.min(1, Math.max(0, left / max));
}

/** 是否已滑到最右并保持够久：ratio 需 ≥ 0.98，heldMs ≥ 2000。 */
export function slideDone(ratio, heldMs) {
  return ratio >= 0.98 && heldMs >= SLIDE_HOLD_MS;
}

/** 自动缓存节流：距上次保存满 intervalMs 才保存。 */
export function shouldAutosave(lastSavedAt, now, intervalMs = 60000) {
  return now - lastSavedAt >= intervalMs;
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
  if (anonKey.startsWith('sb_publishable_')) return { url, anonKey, error: '' };
  try {
    const payload = JSON.parse(atob(anonKey.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (payload?.role && payload.role !== 'anon') return { url, anonKey, error: 'not_anon' };
  } catch {
    return { url, anonKey, error: 'bad_key' };
  }
  return { url, anonKey, error: '' };
}

/** 储藏阁链接：#r=<roomKey>&t=<标题>（&o=1 表示阁主视图）。标题只是提示，以服务器为准。 */
export function roomLink(roomKey, base = location.href, { owner = false, title = '' } = {}) {
  const url = new URL('vault.html', base);
  url.hash = new URLSearchParams({ r: roomKey, ...(title ? { t: title } : {}), ...(owner ? { o: '1' } : {}) }).toString();
  return url.toString();
}

/** 解析 #r=...&o=1；#r= 可以是 32 位储藏阁 key，也可以是储藏阁分享码（只读视图）。 */
export function parseRoomHash(hash = '') {
  const q = new URLSearchParams(String(hash).replace(/^#/, ''));
  const roomKey = cleanRoomRef(q.get('r'));
  if (!roomKey) return null;
  return { roomKey, owner: q.get('o') === '1', title: (q.get('t') || '').slice(0, MAX_TITLE) };
}

/**
 * 阁主专属链接：vault.html#r=<roomKey>&k=<owner secret>&o=1。
 * k 是独立生成的随机十六进制（新建/轮换后为 32 字节），与房间 key 没有推导关系；
 * 链接里不带标题，避免和分享链接长得像。parseRoomHash 不认识 k，分享链接永远拿不到阁主凭证。
 */
export function ownerLink(roomKey, ownerKey, base = location.href) {
  const url = new URL('vault.html', base);
  url.hash = new URLSearchParams({ r: roomKey, k: ownerKey, o: '1' }).toString();
  return url.toString();
}

/** 解析阁主链接里的 k；没有或不合法返回 null。兼容早期 16 字节（32 位）owner key。 */
export function parseOwnerHash(hash = '') {
  const q = new URLSearchParams(String(hash).replace(/^#/, ''));
  const roomKey = (q.get('r') || '').toLowerCase();
  const ownerKey = (q.get('k') || '').toLowerCase();
  // 阁主链接的 r 只认 32 位 key：分享码是好友视图，不能带阁主凭证。
  if (!ROOM_KEY_SHAPE.test(roomKey) || !/^[0-9a-f]{32,64}$/.test(ownerKey)) return null;
  return { roomKey, ownerKey };
}

/** 用户粘贴的内容 → 储藏阁引用：完整链接、裸 hash、32 位裸编号或储藏阁分享码都认。 */
export function roomKeyFromInput(value = '') {
  const s = String(value ?? '').trim();
  if (!s) return null;
  const whole = cleanRoomRef(s);
  if (whole) return whole;
  try {
    const url = new URL(s);
    const parsed = parseRoomHash(url.hash);
    if (parsed) return parsed.roomKey;
  } catch {
    /* 不是完整 URL，继续按裸 hash 解析 */
  }
  return parseRoomHash(s.startsWith('#') ? s : `#${s}`)?.roomKey || null;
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

/** 祝福正文：保留换行，去控制字符，1–5000 字；无效返回空串。 */
export function cleanBody(value) {
  const v = String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  return [...v].length <= MAX_TEXT ? v : [...v].slice(0, MAX_TEXT).join('');
}

/** 服务器错误码 → 中文提示。 */
export function errorText(code) {
  const map = {
    room_not_found: '储藏阁不存在或已过期，检查链接是否完整。',
    invalid_key: '储藏阁链接格式不对。',
    consent_required: '请先同意信息存放说明，再继续。',
    owner_denied: '阁主凭证不对：检查恢复码（如 snowy-bell-42），或是否用了别的储藏阁链接。',
    invalid_token: '本机保存的回执信息不完整，换设备或清缓存后可能这样。',
    delete_denied: '这条红包不能这样操作。',
    wish_rejected: '这条红包被阁主拒绝了，可以修改后重新送。',
    send_denied: '这个储藏阁需要阁主确认后才能写入。',
    invalid_code: '确认码不对，或者已经被处理过了。确认码是 6 位（不含 0/O/1/I/L），找发帖人再核对一下。',
    invalid_policy: '这个设置暂时不可用，换一个再试。',
    not_revealed: '这个红包还没到揭晓日期，暂时不能设置公开。',
    missing_day: '先选一个日期。',
    day_passed: '这一天已经过去了，不能再写。',
    day_full: '这一天已经写满 15 条了，换一天吧。',
    room_full: '这个储藏阁已经写满 120 条了。',
    rate_limited: '操作太频繁了，等一分钟再试。',
    missing_nickname: '先填一个昵称。',
    nickname_too_long: `昵称最多 ${MAX_NAME} 个字。`,
    missing_text: '祝福不能为空。',
    text_too_long: `祝福最多 ${MAX_TEXT} 个字。`,
    missing_title: '给储藏阁起个名字。',
    title_too_long: `储藏阁名最多 ${MAX_TITLE} 个字。`,
    invalid_days: `选 1–${MAX_DAYS} 个日期。`,
    day_out_of_range: '日期范围不对。',
    days_span_too_wide: '日期跨度最多 31 天。',
    days_in_use: '选的日期里已经有红包，不能删。',
        content_blocked: '内容可能含有不适宜的词（自动检测，可能漏判或误判），改一下再试。',
    failed_to_fetch: '连不上服务器：检查网络后再试。',
  };
  const key = String(code || '').trim();
  return map[key] || '出了点问题，稍后再试。';
}

/** RSS 风格错误里取出数据库错误码（PostgREST 放在 message 里）。 */
export function rpcErrorCode(error) {
  const message = String(error?.message || error || '');
  const known = [
    'room_not_found', 'invalid_key', 'owner_denied', 'invalid_token', 'delete_denied', 'missing_day', 'day_passed', 'day_full',
    'room_full', 'rate_limited', 'missing_nickname', 'nickname_too_long', 'missing_text', 'consent_required',
    'text_too_long', 'missing_title', 'title_too_long', 'invalid_days', 'day_out_of_range',
    'days_span_too_wide', 'days_in_use', 'content_blocked', 'wish_rejected', 'send_denied', 'failed_to_fetch',
    'invalid_code', 'invalid_policy', 'not_revealed',
  ];
  // 已知业务错误码优先（PostgREST 把它们放在 message 里，code 只是 P0001）。
  const hit = known.find((k) => message.includes(k));
  if (hit) return hit;
  // 再保留 PostgREST/数据库错误码（如 PGRST202：函数不存在），供调用方区分。
  if (error?.code) return String(error.code);
  return message.slice(0, 80);
}

/**
 * 检查 room_read 的返回形状；未揭晓红包只可返回计数/日期数量，不能返回正文。
 * 到期与否一律以服务器返回为准，不看本机时间。
 */
export function checkRoomPayload(data) {
  const problems = [];
  if (!data || typeof data !== 'object') return ['payload 不是对象'];
  if (typeof data.title !== 'string' || !data.title) problems.push('title 缺失');
  if (data.owner !== undefined && typeof data.owner !== 'boolean') problems.push('owner 类型错误');
  if (!Array.isArray(data.days)) problems.push('days 类型错误');
  if (!Array.isArray(data.wishes)) problems.push('wishes 类型错误');
  for (const w of Array.isArray(data.wishes) ? data.wishes : []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(w?.day || '')) problems.push(`日期格式错误：${w?.day}`);
    if (typeof w?.text !== 'string' || !w.text) problems.push(`${w?.day} 祝福正文缺失`);
    if (typeof w?.writer_public !== 'boolean') problems.push(`${w?.day} 缺少 writer_public`);
    if (typeof w?.mine !== 'boolean') problems.push(`${w?.day} 缺少 mine`);
  }
  if (data.sealed != null && typeof data.sealed !== 'object') problems.push('sealed 类型错误');
  if (data.sealed != null) {
    if ('text' in data.sealed) problems.push('未揭晓条目泄漏了正文');
    if (data.sealed.count !== undefined && typeof data.sealed.count !== 'number') problems.push('sealed 计数类型错误');
  }
  if (data.receipts != null) {
    if (!Array.isArray(data.receipts)) problems.push('receipts 类型错误');
    for (const r of Array.isArray(data.receipts) ? data.receipts : []) {
      if (!['pending', 'approved', 'rejected'].includes(r?.status)) problems.push(`回执状态错误：${r?.status}`);
      if ('text' in (r || {}) || 'body' in (r || {})) problems.push('回执泄漏了正文');
    }
  }
  if (data.write_policy != null && !['open', 'approval'].includes(data.write_policy)) problems.push('write_policy 类型错误');
  return problems;
}

/**
 * 脏话检测（前端即时提示，服务端仍是权威）：小写 → leetspeak 还原 → 去掉非字母数字，
 * 再匹配词表。与数据库 room.profanity_hit 保持同一套规则。
 * ponytail: 启发式，必然漏判/误判；词表是唯一扩展点。
 */
const PROFANITY_WORDS = /(fuck|shit|bitch|cunt|pussy|asshole|bastard|slut|whore|nigger|faggot|retard|tmd|nmsl|cnm|nmb|傻逼|煞笔|沙比|操你妈|草泥马|你妈的|妈的|卧槽|尼玛|贱人|婊子|鸡巴)/;
const LEET_MAP = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
export function hasProfanity(text) {
  const flat = String(text ?? '')
    .toLowerCase()
    .replace(/[013457@$!]/g, (c) => LEET_MAP[c])
    .replace(/[^\p{L}\p{N}]/gu, '');
  return PROFANITY_WORDS.test(flat);
}

/** 日期 → 「2月5日 · 除夕」；农历短标签整体换行，不拆语义。 */
export function dayLabel(iso) {
  const [, m, d] = String(iso).split('-').map(Number);
  const spring = springDayOf(iso);
  return `${m}月${d}日${spring ? ` · ${spring.day}` : ''}`;
}

export { dayTokens } from './common.js';

/** 日期 → 短标签（完整农历标签整段不拆字，如「腊月二十三」「正月初一」「除夕」「元宵」）。 */
export function dayShortLabel(iso) {
  const spring = springDayOf(iso);
  return spring?.day || `${Number(String(iso).slice(5, 7))}月${Number(String(iso).slice(8, 10))}日`;
}
export function dayEmoji(iso) {
  return springDayOf(iso)?.emoji || SPRING_DAYS[0].emoji;
}

/*
 * 信件拆成 { subject, from, body }，纯文本、不碰 DOM（调用方逐段 textContent 渲染）：
 *   - 主题：正文第一行 `# 主题`（写信用 markdown 一级标题，数据库没有主题列）。
 *   - 署名：正文末尾的 `> —— 名字`（写红包时把署名拼进正文，数据库没有署名列）。
 *   - 解析不到就返回空串，旧数据（没有主题 / 署名）原样当正文显示。
 */
export function splitLetter(text) {
  let body = String(text ?? '').replace(/\r\n?/g, '\n').trim();
  let subject = '';
  let from = '';
  const head = /^#[ \t]+(.+)\n?/.exec(body);
  if (head) {
    subject = head[1].trim();
    body = body.slice(head[0].length).replace(/^\n+/, '');
  }
  const tail = /(?:^|\n)>[ \t]*[—–-]{1,2}[ \t]*(.+?)[ \t]*\n*$/.exec(body);
  if (tail) {
    from = tail[1].trim();
    body = body.slice(0, tail.index).replace(/\s+$/, '');
  }
  return { subject, from, body };
}

/** 上海时区的今天（yyyy-mm-dd），只用做输入框 min 与乐观提示，服务端仍会再校验。 */
export function todayISO(now = Date.now()) {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
}

/** 最近十六天的默认日期：当前活动周期，从腊月二十三到元宵。 */
export function defaultDays(now = Date.now()) {
  return springCycleDays(new Date(now));
}
