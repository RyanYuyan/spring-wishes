/**
 * 春节寄语 · 纯逻辑自检
 * 做什么：验证链接编码/解码往返、损坏输入、封存揭晓状态、春节日期计算、主题解析。
 * 怎么用：node scripts/self-check.mjs（不依赖测试框架，失败即非零退出）。
 */

import assert from 'node:assert/strict';
import { enterInList, indentEdit, markdownToHtml } from '../js/markdown.js';
import {
  decodeWish, encodeWish, hasUnsafeMarkup, nextSpringDate, normalizeTheme,
  normalizeWish, parseWishHash, revealState, splitThemeName, springStatus, stripUnsafeMarkup, themeError, themeGate,
  themeKey, themeOf, themeOfWish, untilText, wishFromInput, wishLink, SPRING_DAYS, springCycleDays, dayTokens,
} from '../js/common.js';

// Markdown：嵌套列表、有序列表、引用、粗体、代码，且 HTML 被转义
{
  const html = markdownToHtml('# 标题\n\n- 一\n  - 二\n\n1. 甲\n2. 乙\n\n> —— 小周\n\n**加粗** 和 `代码`\n\n<script>alert(1)</script>');
  assert.match(html, /<h3>标题<\/h3>/);
  const flat = html.replace(/\n/g, '');
  assert.match(flat, /<ul><li>一<\/li><ul><li>二<\/li><\/ul><\/ul>/);
  assert.match(flat, /<ol><li>甲<\/li><li>乙<\/li><\/ol>/);
  assert.match(html, /<blockquote>—— 小周<\/blockquote>/);
  assert.match(html, /<strong>加粗<\/strong> 和 <code>代码<\/code>/);
  assert.ok(!html.includes('<script>'));
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
}

const wish = normalizeWish({
  to: '妈妈',
  text: '新年好！愿您身体康健，笑口常开 🧧',
  from: '小周',
  theme: 'yuan',
  openAt: 0,
});
assert.ok(wish, '有效寄语应通过校验');
assert.equal(wish.theme, 'yuan');

// 校验与默认值
assert.equal(normalizeWish({ to: '', text: 'x' }), null, '缺称呼应无效');
assert.equal(normalizeWish({ to: 'a', text: '  ' }), null, '空寄语应无效');
assert.equal(normalizeWish({ to: 'a', text: 'b', theme: 'hack' }).theme, 'fu', '非法主题回退');

// 编码/解码往返（含中文与 emoji）
const code = encodeWish(wish);
assert.match(code, /^[A-Za-z0-9_-]+$/, '短码只含 URL 安全字符');
assert.deepEqual(decodeWish(code), wish, '解码应与原寄语完全一致');

// 损坏输入不抛错
assert.equal(decodeWish('not-valid-base64!!'), null);
assert.equal(decodeWish(''), null);
assert.equal(decodeWish(undefined), null);
assert.equal(parseWishHash('#d=abc'), null);

// 从 hash / 完整链接 / 裸短码解析
assert.deepEqual(parseWishHash('#d=' + code), wish);
assert.deepEqual(wishFromInput(`https://spring-wishes.vercel.app/card.html#d=${code}`), wish);
assert.deepEqual(wishFromInput(code), wish);
assert.equal(wishFromInput('随便一段文字'), null);

// 分享链接
const link = wishLink(wish, 'https://example.com/index.html');
assert.equal(link, `https://example.com/card.html#d=${code}`);
assert.deepEqual(parseWishHash(new URL(link).hash), wish, '链接往返一致');

// 封存 → 到期揭晓
const sealed = normalizeWish({ to: '爸', text: '新春大吉', openAt: Date.now() + 3 * 86400000 });
assert.equal(revealState(sealed), 'sealed');
assert.equal(revealState(sealed, sealed.openAt + 1), 'ready');
assert.equal(revealState({ ...sealed, openAt: 0 }), 'immediate');
assert.match(untilText(sealed.openAt, sealed.openAt - (2 * 86400000 + 3 * 3600000)), /^2 天 3 小时$/);
assert.equal(untilText(sealed.openAt, sealed.openAt + 5000), '1 分钟');

// 春节日期：除夕当天 → 0 天；初一 → 已进入春节；年末 → 倒数下一年
assert.equal(springStatus(new Date(2027, 1, 5, 12)).days, 0, '2027 除夕应为 0 天');
assert.equal(springStatus(new Date(2027, 1, 5, 12)).inSpring, true, '除夕当天已在春节期间');
assert.equal(springStatus(new Date(2027, 1, 6, 12)).inSpring, true, '初一应处于春节期间');
assert.equal(springStatus(new Date(2026, 11, 1)).days > 0, true, '年末应倒数下一年');
assert.equal(nextSpringDate(new Date(2027, 0, 1)).getFullYear(), 2027);

// 5000 字长文：中文、换行、emoji 往返一致
const longText = '岁岁平安 🧧🎉'.repeat(1000);
const longWish = normalizeWish({ to: '妈妈', text: longText, from: '小周', theme: 'yuan' });
assert.equal([...longWish.text].length, 5000, '长文应是 5000 个字符');
assert.deepEqual(decodeWish(encodeWish(longWish)), longWish, '5000 字长文往返一致');
assert.ok(decodeWish(encodeWish(longWish)).text.includes('🧧🎉'), 'emoji 未被截坏');

// 超长：截断到 5000，且不劈开 emoji（代理对）
const over = normalizeWish({ to: 'a', text: '春'.repeat(5000) + '🧧尾巴' });
assert.equal([...over.text].length, 5000, '超长截断为 5000 字');
assert.equal(over.text.endsWith('🧧'), false, '不会留下半个 emoji');
assert.equal(over.text.at(-1), '春');

assert.equal(themeOf('cai').emoji + themeOf('cai').name, '🪙发财', '主题徽章 = emoji + 名称');
assert.equal(themeOf('hack').name, '福气', '未知主题回退福气');

// 自定义主题：单输入框「emoji + 空格 + 主题文字」，文字 1–8 字，emoji 不计入
assert.deepEqual(normalizeTheme('🎂 生日'), { emoji: '🎂', name: '生日' });
assert.deepEqual(normalizeTheme('🌕 团圆夜'), { emoji: '🌕', name: '团圆夜' });
assert.deepEqual(normalizeTheme(' 👍🏽   长命 百岁 '), { emoji: '👍🏽', name: '长命百岁' }, '肤色组合、多空格');
assert.deepEqual(normalizeTheme('👨‍👩‍👧 家'), { emoji: '👨‍👩‍👧', name: '家' }, 'ZWJ 家庭 emoji 不被拆');
assert.deepEqual(normalizeTheme('🇨🇳中国'), { emoji: '🇨🇳', name: '中国' }, '无空格也认，旗帜是单个字素');
assert.ok(normalizeTheme('🎂 一二三四五六七八'), '主题文字 8 字有效');
assert.equal(normalizeTheme('🎂 一二三四五六七八九'), null, '主题文字超过 8 字无效');
assert.equal(normalizeTheme('🎂🎉 生日'), null, 'emoji 只能一个');
assert.equal(normalizeTheme('生日'), null, '开头必须是 emoji');
assert.equal(normalizeTheme('🎂'), null, '主题文字必填');
assert.equal(normalizeTheme(''), null, '空值无效');
assert.match(themeError('🎂 一二三四五六七八九'), /最多 8 个字/, '超长给出友好错误');
assert.equal(themeError('🎂 生日'), '', '合法值无错误');
assert.match(themeError('生日'), /建议开头先放一个 emoji/, '缺 emoji 的提示是建议语气');

// emoji 不强制：没 emoji 第一次只提醒，第二次继续；真正非法的输入仍然拦截
assert.equal(themeGate('生日'), 'warn', '无 emoji 第一次提醒');
assert.equal(themeGate('生日', true), 'retry', '已提醒过，第二次继续');
assert.equal(themeGate('🎂 生日'), 'ok', '合法主题直接通过');
assert.equal(themeGate(''), 'ok', '空值走预设主题');
assert.equal(themeGate('🎂 一二三四五六七八九'), 'invalid', '超长仍拦截');
assert.equal(themeGate('🎂'), 'invalid', '只有 emoji 仍拦截');
assert.equal(themeGate('生日', true), 'retry');
assert.equal(splitThemeName('生日'), '生日');
assert.equal(splitThemeName('🎂 生日'), null, '已有 emoji 不走提醒');

const customWish = normalizeWish({ to: '妈妈', text: '生日快乐', theme: 'custom', themeEmoji: '🎂', themeName: '生日' });
assert.equal(customWish.theme, 'custom');
assert.equal(themeOfWish(customWish).emoji + themeOfWish(customWish).name, '🎂生日', '自定义徽章');
assert.equal(themeKey(customWish), 'custom');
assert.deepEqual(decodeWish(encodeWish(customWish)), customWish, '自定义主题随链接往返');

// 旧链接兼容：只有预设 key 的链接仍按白名单解析
const legacy = normalizeWish({ to: '爸', text: '新年好', theme: 'ping' });
assert.equal(legacy.theme, 'ping');
assert.equal(legacy.themeEmoji, undefined);
assert.deepEqual(themeOfWish(legacy).name, '平安');
assert.equal(normalizeWish({ to: 'a', text: 'b', theme: 'custom', themeEmoji: '🎂' }).theme, 'fu', '自定义主题缺名称回退福气');

// 旧版自定义链接：themeEmoji/themeName 分开存的码仍能解码
const legacyCustom = encodeWish({ to: '妈', text: '生日快乐', theme: 'custom', themeEmoji: '🎂', themeName: '生日' });
const legacyDecoded = decodeWish(legacyCustom);
assert.equal(legacyDecoded.theme, 'custom');
assert.equal(themeOfWish(legacyDecoded).emoji + themeOfWish(legacyDecoded).name, '🎂生日', '旧自定义链接仍兼容');

// 标题字段清理：只去像 HTML 标签的 <...>，正常比较/emoji 文本不动；正文保留原文
assert.equal(stripUnsafeMarkup('朋友 <b>x</b>'), '朋友 x');
assert.equal(stripUnsafeMarkup('<img src=x onerror=alert(1)>坏人'), '坏人');
assert.equal(stripUnsafeMarkup('2 < 3 且 a > b'), '2 < 3 且 a > b', '比较符不是标签');
assert.equal(stripUnsafeMarkup('<3 爱你'), '<3 爱你', '心形不被误伤');
assert.equal(hasUnsafeMarkup('妈妈<b>'), true);
assert.equal(hasUnsafeMarkup('妈妈'), false);
const tagged = normalizeWish({ to: '<b>朋友</b> 😀', from: '<b>坏人</b>', text: '祝福 <b>正文</b> 保留 2 < 3', theme: 'fu' });
assert.equal(tagged.to, '朋友 😀');
assert.equal(tagged.from, '坏人');
assert.equal(tagged.text, '祝福 <b>正文</b> 保留 2 < 3', '正文不改写语义');
assert.deepEqual(decodeWish(encodeWish(tagged)), tagged, '清理后的标题随链接往返');
assert.match(themeError('🎂 <b>生日</b>'), /标签符号/, '主题里的标签给出友好提示');

// ---------- 共享房间纯逻辑 ----------
{
  const {
    checkRoomPayload, cleanBody, cleanNickname, cleanToken, codeShapeOk, dayEmoji, dayLabel, dayShortLabel, defaultDays, errorText, hasProfanity, roomKeyFromInput,
    normalizeCode, normalizeRecovery, ownerLink, parseOwnerHash, parseRoomHash, randomKey, randomUUID, recoveryFromInput, roomConfig, roomLink, rpcErrorCode, shouldAutosave, slideDone, slideRatio, syncDrafts, todayISO,
  } = await import('../js/room-common.js');

  // 删除凭证与恢复码归一化（与数据库 room.recovery_norm 一致）
  assert.equal(cleanToken('  A1B2' + 'C'.repeat(28) + ' '), 'a1b2' + 'c'.repeat(28), 'token 去空白转小写');
  assert.equal(cleanToken('xyz'), '', 'token 形状不对');
  assert.equal(normalizeRecovery('  Snowy_Bell--42 '), 'snowy-bell-42', '恢复码归一化');
  assert.equal(errorText('delete_denied'), '这条红包不能这样操作。');
  assert.equal(rpcErrorCode({ message: 'invalid_token' }), 'invalid_token');

  const key = 'a'.repeat(32);
  assert.deepEqual(parseRoomHash(`#r=${key}&o=1&t=%E6%88%91%E5%AE%B6`), { roomKey: key, owner: true, title: '我家' });
  assert.deepEqual(parseRoomHash(`#r=${key.toUpperCase()}`), { roomKey: key, owner: false, title: '' }, '大写 key 归一');
  assert.equal(parseRoomHash('#r=short'), null, '短 key 无效');
  assert.equal(parseRoomHash('#r=' + 'g'.repeat(32)), null, '非十六进制无效');
  assert.equal(parseRoomHash(''), null);

  const link = roomLink(key, 'https://example.com/index.html', { title: '我家', owner: true });
  assert.equal(link, `https://example.com/vault.html#r=${key}&t=%E6%88%91%E5%AE%B6&o=1`);
  assert.equal(parseRoomHash(new URL(link).hash).roomKey, key, '链接往返');
  assert.equal(roomLink(key, 'https://example.com/').includes('#r=' + key), true);

  // 阁主链接：k 是独立随机凭证，分享链接解析不出它，反过来也一样
  const ownerKey = 'b'.repeat(64);
  const olink = ownerLink(key, ownerKey, 'https://example.com/index.html');
  assert.equal(olink, `https://example.com/vault.html#r=${key}&k=${ownerKey}&o=1`);
  assert.deepEqual(parseOwnerHash(new URL(olink).hash), { roomKey: key, ownerKey });
  assert.equal(parseOwnerHash(`#r=${key}&o=1`), null, '没有 k 不是阁主链接');
  assert.equal(parseOwnerHash(`#r=${key}&k=short&o=1`), null, 'k 形状不对');
  assert.equal(parseRoomHash(new URL(olink).hash).owner, true, '分享链接解析器看不到 k');
  assert.equal(parseRoomHash(new URL(olink).hash).roomKey, key);
  assert.equal(ownerLink(key, ownerKey, 'https://example.com/').includes('t='), false, '阁主链接不带标题');

  // 随机 key：32 字节 → 64 位十六进制，两次不同
  const k1 = randomKey();
  assert.match(k1, /^[0-9a-f]{64}$/, '房间 key 是 256-bit');
  assert.notEqual(k1, randomKey());
  assert.match(randomUUID(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

  // 配置校验：缺配置 / 非 https / 形状不对 / 不是 anon
  const jwt = (payload) => `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.sig`;
  assert.equal(roomConfig('').error, 'missing', '未配置时明确报错，不假装可用');
  assert.equal(roomConfig('?supabase=http://x.test&anon=' + jwt({ role: 'anon' })).error, 'bad_url');
  assert.equal(roomConfig('?supabase=http://localhost:54321&anon=' + jwt({ role: 'anon' })).error, '', '本地开发允许 http://localhost');
  assert.equal(roomConfig('?supabase=https://x.supabase.co&anon=nope').error, 'bad_key');
  assert.equal(roomConfig('?supabase=https://x.supabase.co&anon=' + jwt({ role: 'service_role' })).error, 'not_anon', '拒绝 service_role');
  assert.equal(roomConfig('?supabase=https://x.supabase.co&anon=sb_publishable_AbC123_-xyz').error, '', '接受新版 publishable key');
  assert.equal(roomConfig('?supabase=https://x.supabase.co&anon=sb_secret_AbC123_-xyz').error, 'bad_key', '拒绝 secret key');
  assert.equal(roomConfig('?supabase=https://x.supabase.co/&anon=' + jwt({ role: 'anon' })).error, '');
  assert.equal(roomConfig('?supabase=https://x.supabase.co&anon=' + jwt({ role: 'anon' })).url, 'https://x.supabase.co', '去掉结尾斜杠');

  // 昵称 / 正文清洗与长度
  assert.equal(cleanNickname('  小周  '), '小周');
  assert.equal(cleanNickname('a\u0000b'), 'ab', '去掉控制字符');
  assert.equal([...cleanNickname('名'.repeat(30))].length, 20, '昵称截断到 20 字');
  assert.equal(cleanBody('  你好\n世界  '), '你好\n世界', '保留换行');
  assert.equal([...cleanBody('春'.repeat(5100))].length, 5000, '正文截断到 5000 字');

  // payload 形状：未揭晓条目整条不该出现；wishes 只放已揭晓的
  const good = {
    title: '我家', now: '2026-12-18T00:00:00Z', owner: false, owner_public: false,
    days: ['2027-02-05', '2027-02-06'],
    wishes: [{ id: 1, day: '2027-02-06', nickname: '小周', text: '新年好', at: 'x', mine: false, writer_public: false }],
    sealed: { count: 1 },
  };
  assert.deepEqual(checkRoomPayload(good), [], '合法 payload');
  assert.match(checkRoomPayload({ ...good, wishes: [{ ...good.wishes[0], text: '' }] }).join(), /祝福正文缺失/);
  assert.match(checkRoomPayload({ ...good, wishes: [{ ...good.wishes[0], writer_public: undefined }] }).join(), /缺少 writer_public/);
  assert.match(checkRoomPayload({ ...good, sealed: { text: '泄露' } }).join(), /未揭晓条目泄漏了正文/);
  assert.match(checkRoomPayload({ ...good, sealed: { count: 'x' } }).join(), /sealed 计数类型错误/);
  assert.match(checkRoomPayload({ ...good, wishes: null }).join(), /wishes 类型错误/);
  assert.match(checkRoomPayload(null).join(), /不是对象/);

  // 确认码：归一化与形状（去掉 0/O/1/I/L）
  assert.equal(normalizeCode(' ab-23 4 '), 'AB234');
  assert.equal(codeShapeOk('AB2345'), true);
  assert.equal(codeShapeOk('ab2345'), true, '小写也认');
  assert.equal(codeShapeOk('AB234'), false, '必须 6 位');
  assert.equal(codeShapeOk('AB0O15'), false, '不允许 0/O/1/L');
  assert.equal(codeShapeOk(''), false);

  // 回执同步本机草稿：只改状态，不碰正文；被拒的立刻通知一次
  const drafts = [
    { id: 1, status: 'pending', body: '草稿一', day: '2027-02-05' },
    { id: 2, status: 'pending', body: '草稿二', day: '2027-02-06' },
    { id: 3, status: 'rejected', body: '已处理', day: '2027-02-07' },
  ];
  const synced = syncDrafts(drafts, [
    { id: 1, status: 'approved' }, { id: 2, status: 'rejected' }, { id: 3, status: 'rejected' },
  ]);
  assert.deepEqual(synced.freshRejected, [2], '只有刚被拒的通知一次');
  assert.equal(synced.drafts[0].status, 'approved');
  assert.equal(synced.drafts[1].status, 'rejected');
  assert.equal(synced.drafts[1].body, '草稿二', '回执同步不碰正文');
  assert.deepEqual(syncDrafts(drafts, []).drafts, drafts, '没有回执时原样返回');

  // 回执形状：绝不带正文
  const withReceipts = { ...good, write_policy: 'approval', pending: 0, receipts: [{ id: 1, day: '2027-02-05', status: 'pending', at: 'x' }] };
  assert.deepEqual(checkRoomPayload(withReceipts), [], '合法回执');
  assert.match(checkRoomPayload({ ...withReceipts, receipts: [{ id: 1, status: 'pending', text: '泄漏' }] }).join(), /回执泄漏了正文/);
  assert.match(checkRoomPayload({ ...withReceipts, receipts: [{ id: 1, status: 'weird' }] }).join(), /回执状态错误/);
  assert.match(checkRoomPayload({ ...withReceipts, write_policy: 'closed' }).join(), /write_policy 类型错误/);

  // 错误码
  assert.match(errorText('room_not_found'), /不存在或已过期/);
  assert.match(errorText('rate_limited'), /太频繁/);
  assert.equal(errorText('weird_code'), '出了点问题，稍后再试。', '未知错误码不把内部词暴露给用户');
  assert.equal(rpcErrorCode({ message: 'rate_limited' }), 'rate_limited');
  assert.equal(rpcErrorCode(new Error('boom')).startsWith('boom'), true);

  // 脏话检测（与数据库 room.profanity_hit 同一套规则；启发式，只保证这些样例）
  for (const bad of ['傻 逼', '傻逼', 'tmd', 'T.M.D', 'f.u.c.k', 'fuck', 'sh1t', 's h i t', '$hit']) {
    assert.equal(hasProfanity(bad), true, `应命中：${bad}`);
  }
  for (const fine of ['草莓', 'hello', '新年快乐', 'shirt', 'classic', '']) {
    assert.equal(hasProfanity(fine), false, `不应误伤：${fine}`);
  }
  assert.match(errorText('content_blocked'), /漏判或误判/);

  // 日期展示与默认日期
  assert.equal(dayLabel('2027-02-05'), '2月5日 · 除夕');
  assert.equal(dayShortLabel('2027-01-29'), '腊月二十三');
  assert.equal(dayShortLabel('2027-02-06'), '正月初一');
  assert.equal(dayShortLabel('2027-02-05'), '除夕');
  assert.equal(dayShortLabel('2027-02-19'), '元宵');
  assert.deepEqual(dayTokens('2027-01-29').map((t) => t.text), ['1月29日', '腊月二十三'], '只拆两份：公历日 + 完整农历标签');
  assert.deepEqual(dayTokens('2027-02-06', { compact: true }).map((t) => t.text), ['正月初一']);
  assert.deepEqual(dayTokens('2027-02-05').map((t) => t.text), ['2月5日', '除夕']);
  assert.deepEqual(dayTokens('2027-02-19', { compact: true }).map((t) => t.text), ['元宵']);
  assert.equal(dayLabel('2027-02-06'), '2月6日 · 正月初一');
  assert.equal(dayLabel('2027-03-01'), '3月1日');
  assert.equal(dayEmoji('2027-02-06'), '🏮');
  const days = defaultDays(Date.parse('2026-12-18T00:00:00Z'));
  assert.equal(days.length, 16, '默认是腊月二十三到元宵共十六天');
  assert.equal(new Set(days).size, 16, '默认日期不重复');
  assert.deepEqual(days, springCycleDays(new Date('2026-12-18T00:00:00Z')), '与活动周期一致');
  assert.equal(SPRING_DAYS.length, 16, '十六个日期格');
  assert.equal(SPRING_DAYS[0].hint, '祭灶祈福');
  assert.equal(SPRING_DAYS[6].hint, '蒸年食，团团圆');
  assert.equal(SPRING_DAYS[7].day, '除夕');
  assert.ok(!SPRING_DAYS.some((item) => /杀|血|肉/.test(item.hint)), '民俗介绍不含血腥措辞');
  assert.equal(SPRING_DAYS.at(-1).hint, '赏灯团圆');
  assert.equal(roomKeyFromInput(`#r=${key}`), key, '裸 hash 也认');
  assert.equal(roomKeyFromInput(key), key, '裸编号也认');
  assert.equal(roomKeyFromInput(link), key, '完整链接也认');
  assert.equal(roomKeyFromInput('随便一段文字'), null);
  assert.match(todayISO(Date.parse('2026-12-18T00:00:00Z')), /^2026-12-18$/);

  // 恢复码解析：链接 + 恢复码、各种分隔写法、全角数字；纯链接/裸码不误判
  const rk = 'a'.repeat(32);
  const rlink = `https://x.test/vault.html#r=${rk}`;
  assert.equal(recoveryFromInput(`${rlink} hardy-maple-192`), 'hardy-maple-192');
  assert.equal(recoveryFromInput('Hardy_Maple_192'), 'hardy-maple-192', '大小写/下划线归一');
  assert.equal(recoveryFromInput('snowy bell 42'), 'snowy-bell-42', '空格归一');
  assert.equal(recoveryFromInput(`${rlink} hardy-maple-１９２`), 'hardy-maple-192', '全角数字');
  assert.equal(recoveryFromInput('snowy-bell-mountain-42'), 'snowy-bell-mountain-42', '多词短语');
  assert.equal(recoveryFromInput(rlink), '', '纯链接不误判');
  assert.equal(recoveryFromInput(rk), '', '裸 32 位编号不误判');
  assert.equal(recoveryFromInput(''), '');

  // 好友找寻码：#r= 接受 adjective-noun-number，但阁主凭证仍然只认十六进制
  const { cleanRoomRef, normalizeFindCode, splitLetter } = await import('../js/room-common.js');
  assert.equal(normalizeFindCode('  Peachy_Wish--788 '), 'peachy-wish-788', '找寻码归一化与服务端一致');
  assert.equal(normalizeFindCode('peachy-788'), '', '缺一段词不是找寻码');
  assert.equal(normalizeFindCode('a'.repeat(32)), '', '32 位编号不是找寻码');
  assert.equal(cleanRoomRef('PEACHY-WISH-788'), 'peachy-wish-788');
  assert.equal(cleanRoomRef('A'.repeat(32)), 'a'.repeat(32), '32 位 key 原样小写');
  assert.equal(cleanRoomRef('not a code'), '');
  assert.deepEqual(parseRoomHash('#r=peachy-wish-788&t=x'), { roomKey: 'peachy-wish-788', owner: false, title: 'x' }, '#r= 可以是找寻码');
  assert.equal(roomKeyFromInput('peachy-wish-788'), 'peachy-wish-788', '粘贴裸找寻码也认');
  assert.equal(roomKeyFromInput(`https://x.test/vault.html#r=peachy-wish-788`), 'peachy-wish-788');
  assert.equal(parseOwnerHash('#r=peachy-wish-788&k=' + 'b'.repeat(32) + '&o=1'), null, '找寻码不能带阁主凭证');
  assert.equal(parseOwnerHash('#r=' + key + '&k=peachy-wish-788&o=1'), null, '阁主凭证不能是找寻码');

  // 信件拆分：主题 / 署名 / 正文；旧数据（无主题无署名）原样显示
  assert.deepEqual(splitLetter('# 新春大吉\n\n愿你平安。\n\n> —— 小周'), { subject: '新春大吉', from: '小周', body: '愿你平安。' });
  assert.deepEqual(splitLetter('普通正文\n\n> —— 妈妈'), { subject: '', from: '妈妈', body: '普通正文' });
  assert.deepEqual(splitLetter('没有主题也没有署名'), { subject: '', from: '', body: '没有主题也没有署名' });
  assert.deepEqual(splitLetter('# 只有主题'), { subject: '只有主题', from: '', body: '' });
  assert.deepEqual(splitLetter(''), { subject: '', from: '', body: '' });
  assert.deepEqual(splitLetter('# 标题\n正文里的引用\n\n> 普通引用'), { subject: '标题', from: '', body: '正文里的引用\n\n> 普通引用' });

  // 滑动确认：滑到最右（≥98%）并保持 2000ms 才算完成
  assert.equal(slideRatio(0, 100), 0);
  assert.equal(slideRatio(150, 100), 1, '超出右端夹到 1');
  assert.equal(slideRatio(50, 0), 0, '无空间时不算完成');
  assert.equal(slideDone(1, 1999), false, '不足 2 秒不触发');
  assert.equal(slideDone(1, 2000), true);
  assert.equal(slideDone(0.5, 5000), false, '没滑到底不触发');

  // 自动缓存节流：每 60 秒最多一次
  assert.equal(shouldAutosave(0, 59_000), false);
  assert.equal(shouldAutosave(0, 60_000), true);
  assert.equal(shouldAutosave(60_000, 90_000), false);
  assert.equal(shouldAutosave(60_000, 120_000), true);

  // 本轮前端纯逻辑：标题截断、分享文本拼接
  const { OWNER_KEY_SHAPE, ownerRouteAccepted, shortTitle, shareText } = await import('../js/vault.js');
  assert.equal(shortTitle('新春祝福储藏阁'), '新春祝福储藏阁');
  assert.equal(shortTitle('一二三四五六七八九十一二三四五'), '一二三四五六七八九十一二三四…', '超长省略且不超字数');
  assert.equal([...shortTitle('一二三四五六七八九十一二三四五')].length, 15, '总长不超过 max + 省略号');
  assert.equal([...shortTitle('🎂🎉 团圆年夜饭_long_name', 10)].length, 11, 'emoji 与长名按字素截断（含省略号）');
  assert.equal(shortTitle('  多个   空格  '), '多个 空格', '空白归一');
  const shareLink = 'https://x.test/vault.html#r=' + key;
  assert.equal(shareText(shareLink, 'warm-rabbit-551'), `${shareLink}\nwarm-rabbit-551\n`, '链接一行、找寻码一行');
  assert.equal(shareText(shareLink, ''), `${shareLink}\n`, '没有找寻码时只给链接');
  assert.equal(OWNER_KEY_SHAPE.test('b'.repeat(64)), true, '轮换后 64 位阁主 key 合法');
  assert.equal(OWNER_KEY_SHAPE.test('b'.repeat(32)), true, '兼容 32 位旧阁主 key');
  assert.equal(OWNER_KEY_SHAPE.test('peachy-wish-788'), false, '好友找寻码不是阁主凭证');
  assert.equal(ownerRouteAccepted({ owner: true }), true, '服务器确认阁主身份才认链接');
  assert.equal(ownerRouteAccepted({ owner: false }), false, '服务器否认阁主身份则拒绝旧链接');
  assert.equal(ownerRouteAccepted(null), false, '空响应不能进阁主视图');

  // 第 9 条：信纸与阁主设置无公开开关、无过时公开文案
  const fs = await import('node:fs');
  const html = ['index.html', 'vault.html', 'room.html'].map((f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')).join('\n');
  assert.ok(!/半匿名公开分享|允许其他人看到|公开这条|整阁公开|letter-public|letter-writer-public|opt-public/.test(html));
  assert.ok(!/opt-public|p_public/.test(fs.readFileSync(new URL('../js/room.js', import.meta.url), 'utf8')));
  // 访客格子点击不触发阁主红包；全员 toast 文案一致
  const roomJs = fs.readFileSync(new URL('../js/room.js', import.meta.url), 'utf8');
  assert.ok(roomJs.includes('.vault-cell--veiled[data-day]'), '访客格子点击只匹配蒙皮格子');
  const vaultJs = fs.readFileSync(new URL('../js/vault.js', import.meta.url), 'utf8');
  assert.ok(!vaultJs.includes("return showToast('需要阁主链接"), '找回校验统一 showToast 后 return');
  assert.ok(vaultJs.includes("settings-note').hidden = !ownerSecret"), '访客隐藏阁主设置');
  assert.ok(!/room_writer_set_public|room_owner_set_public/.test(fs.readFileSync(new URL('../js/vault.js', import.meta.url), 'utf8')));
  assert.ok(!/回执只保存在本机/.test(roomJs), '成功 toast 不再提回执');
  assert.ok(roomJs.includes("showToast('祝福已送出。揭晓前看不到内容')"), '送出成功 toast 文案');
  assert.ok(roomJs.includes('form-error-dialog'), '校验错误走顶层小弹窗');
  assert.ok(roomJs.includes('gift-reset-slide'), '清空改为滑块保持 2 秒');
  assert.ok(roomJs.includes("['text', 'counter', MAX_TEXT]"), '寄语计数沿用 #counter');
  assert.ok(roomJs.includes("['to', 'to-counter', MAX_NAME]"), '称呼计数 ID 与表单一致');
  assert.ok(roomJs.includes("['from', 'from-counter', MAX_NAME]"), '署名计数 ID 与表单一致');
  assert.ok(roomJs.includes("['subject', 'subject-counter', MAX_SUBJECT]"), '主题计数 ID 与表单一致');
  assert.ok(roomJs.includes('lockRoomLink'), '访客入口锁定送礼链接');
  assert.ok(fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8').includes('id="form-error-dialog"'), '首页含错误小弹窗');
  // 三处写祝福表单与常见问题文案一致
  const pages = ['index.html', 'vault.html', 'room.html'].map((f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
  const faqLines = [
    '揭晓日期很重要。红包在揭晓之前任何人无法看到具体内容。',
    '红包送出后不能修改、删除，请检查无误后再送出。',
    '请不要写密码、身份证号等敏感信息。',
  ];
  for (const [i, pageHtml] of pages.entries()) {
    assert.ok(pageHtml.includes('<details class="help" open>'), `${['index', 'vault', 'room'][i]} 常见问题默认展开`);
    for (const line of faqLines) assert.ok(pageHtml.includes(line), `${['index', 'vault', 'room'][i]} 常见问题文案：${line}`);
    for (const id of ['to-counter', 'from-counter', 'subject-counter', 'counter']) {
      assert.ok(pageHtml.includes(`id="${id}" class="counter"`), `${['index', 'vault', 'room'][i]} 缺少计数 ${id}`);
    }
    assert.ok(pageHtml.includes('id="gift-reset-slide"'), `${['index', 'vault', 'room'][i]} 使用共享清空滑块`);
  }
}

// ---------- 寄语输入辅助：Tab 缩进 / 列表行回车 ----------
{
  // Tab：整行加一级缩进，Shift+Tab 退回
  const two = '第一行\n第二行';
  const tabbed = indentEdit(two, 0, two.length);
  assert.equal(tabbed.value, '  第一行\n  第二行', '选中多行时每行都缩进');
  assert.equal(indentEdit(tabbed.value, 0, tabbed.value.length, { outdent: true }).value, two);
  assert.equal(indentEdit('单行', 2, 2).value, '  单行', '光标所在行也会缩进');
  // Tab 后的缩进在渲染时按层级嵌套
  assert.match(markdownToHtml('- 一\n\t- 二').replace(/\n/g, ''), /<ul><li>一<\/li><ul><li>二<\/li><\/ul><\/ul>/);

  // 列表项有内容：回车续写同类型标记，有序列表编号 +1
  assert.deepEqual(enterInList('- 苹果', 4), { value: '- 苹果\n- ', cursor: 7 });
  assert.deepEqual(enterInList('1. 甲', 4), { value: '1. 甲\n2. ', cursor: 8 });
  assert.deepEqual(enterInList('  - 子项', 6), { value: '  - 子项\n  - ', cursor: 11 }, '保留缩进');
  // 空列表项再回车：取消标记，退出列表
  assert.deepEqual(enterInList('- 苹果\n- ', 8), { value: '- 苹果\n', cursor: 5 });
  // 普通行不拦截
  assert.equal(enterInList('普通文字', 4), null);
}

// 个人信息出境告知：占位符齐全、版本形态合法、两个角色的文案独立且无内部词
{
  const { CONSENT_VERSION, CONSENT_FIELDS, consentText, openConsentDetail } = await import('../js/consent.js');
  assert.match(CONSENT_VERSION, /^[0-9]{8}-v[0-9]+$/, '告知版本符合数据库留证格式');
  for (const key of ['controller', 'contact', 'overseasReceiver', 'overseasContact', 'version', 'effectiveDate', 'retention', 'domesticAlternative']) {
    assert.match(CONSENT_FIELDS[key], /^\{\{.+\}\}$/, `占位符 ${key} 未填前保持双花括号`);
  }
  for (const mode of ['sender', 'owner']) {
    const t = consentText(mode);
    assert.ok(t.checkbox && t.accept && t.decline && t.short && t.detail.length >= 10, `${mode} 告知文案完整`);
    assert.ok(t.short.includes(CONSENT_FIELDS.overseasReceiver) && t.short.includes(CONSENT_FIELDS.overseasContact));
    assert.ok(!/Supabase|Vercel|localhost|anon|RPC|RLS|schema|token|API|key|README/.test(JSON.stringify(t)), `${mode} 文案不含内部实现词`);
  }
  const sender = consentText('sender');
  assert.equal(sender.detail.length, 27, '发送方完整告知书覆盖标题与十二节全文');
  const sections = sender.detail.filter((line) => /^[一二三四五六七八九十]+、/.test(line));
  assert.equal(sections.length, 12, '完整告知书包含十二节');
  assert.equal(sender.detail[0], `个人信息出境知情同意书（${CONSENT_FIELDS.version}）`);
  assert.match(sender.detail.at(-1), /侵害了你的权益.*我们将尽快妥善处理/, '第十二节投诉与救济正文齐全');
  for (const t of [sender, consentText('owner')]) {
    const text = [t.short, t.checkbox, t.decline, t.declineToast, ...t.detail].join('\n');
    assert.ok(!/400 天|查阅|复制|更正|解释说明|对应版本|监管|举报|诉讼|私密情感|minorContact/.test(text), '告知文案无旧口径');
  }
  assert.match(sender.detail[15], /删除，或撤回同意；撤回同意后，此前保存的内容都会丢失且不可恢复/);
  assert.match(sender.detail[13], /\{\{保存期限说明\}\}/);
  assert.match(sender.detail[22], /此前保存的内容都会丢失且不可恢复/);
  assert.match(sender.detail[22], /监护人可经由 \{\{联系邮箱\}\}/);
  assert.match(sender.checkbox, /传输并存放在境外/, '勾选文案明确点出境外');
  assert.equal(typeof openConsentDetail, 'function', '共享细则弹窗 helper 可复用');
  const fs = await import('node:fs');
  const roomHtml = fs.readFileSync(new URL('../room.html', import.meta.url), 'utf8');
  const roomJs = fs.readFileSync(new URL('../js/room.js', import.meta.url), 'utf8');
  assert.match(roomHtml, /<input id="seal-consent" type="checkbox">/, '封存勾选默认不勾且不用 required');
  assert.match(roomHtml, /id="seal-consent-detail"[^>]*>数据存放方式与细则</, '细则按钮一键可达');
  assert.match(roomHtml, /我同意<button type="button" id="seal-consent-detail" class="consent-link">数据存放方式与细则<\/button>/, '内联勾选采用简版文案');
  assert.match(roomJs, /if \(!sealConsent\?\.checked\)[\s\S]*?showToast\('请先阅读并单独同意境外存放方式'\)[\s\S]*?return;/, '未勾选阻断封存并提示');
  assert.match(roomJs, /p_consent_version: CONSENT_VERSION/, '写库带当前同意版本');
  assert.ok(!roomJs.includes("ensureOverseasConsent({ mode: 'sender' })"), '发送方不再弹独立同意大弹窗');
  const { errorText, rpcErrorCode } = await import('../js/room-common.js');
  assert.match(errorText('consent_required'), /同意/);
  assert.equal(rpcErrorCode({ message: 'consent_required' }), 'consent_required');
  const pages = ['index.html', 'vault.html', 'room.html'].map((f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
  for (const pageHtml of pages) {
    assert.ok(pageHtml.includes('id="foot-filing" hidden'), '备案号预留且默认隐藏');
  }
}

console.log('✅ self-check 全部通过');
