/**
 * 春节寄语 · 纯逻辑自检
 * 做什么：验证链接编码/解码往返、损坏输入、封存揭晓状态、春节日期计算、寄语墙去重。
 * 怎么用：node scripts/self-check.mjs（不依赖测试框架，失败即非零退出）。
 */

import assert from 'node:assert/strict';
import {
  addToWall, decodeWish, encodeWish, loadWall, nextSpringDate, normalizeTheme, normalizeWish,
  parseWishHash, revealState, saveWall, springStatus, themeError, themeKey, themeOf, themeOfWish, untilText, wallAction, wishFromInput, wishLink,
} from '../js/common.js';

// localStorage 的最小替身，只为在 Node 里跑通寄语墙逻辑
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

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

// 1500 字长文：中文、换行、emoji 往返一致
const longText = '岁岁平安 🧧🎉'.repeat(300);
const longWish = normalizeWish({ to: '妈妈', text: longText, from: '小周', theme: 'yuan' });
assert.equal([...longWish.text].length, 1500, '长文应是 1500 个字符');
assert.deepEqual(decodeWish(encodeWish(longWish)), longWish, '1500 字长文往返一致');
assert.ok(decodeWish(encodeWish(longWish)).text.includes('🧧🎉'), 'emoji 未被截坏');

// 超长：截断到 1500，且不劈开 emoji（代理对）
const over = normalizeWish({ to: 'a', text: '春'.repeat(1500) + '🧧尾巴' });
assert.equal([...over.text].length, 1500, '超长截断为 1500 字');
assert.equal(over.text.endsWith('🧧'), false, '不会留下半个 emoji');
assert.equal(over.text.at(-1), '春');

// 寄语墙：追加、去重、移出
saveWall([]);
addToWall(wish);
addToWall(wish); // 同一链接不重复
assert.equal(loadWall().length, 1, '重复寄语只保留一条');
addToWall(normalizeWish({ to: '朋友', text: '恭喜发财' }));
assert.equal(loadWall().length, 2);
assert.equal(loadWall()[0].to, '朋友', '最新收下的排最前');

// 寄语墙卡片按钮文案：封存中 → 锁定文案；已到期/无封存 → 喜庆的开启文案
assert.equal(wallAction(sealed).text, '🔒 红包封存中');
assert.equal(wallAction(sealed, sealed.openAt + 1).text, '🧧 开启祝福');
assert.equal(wallAction({ openAt: 0 }).text, '🧧 开启祝福');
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

console.log('✅ self-check 全部通过');
