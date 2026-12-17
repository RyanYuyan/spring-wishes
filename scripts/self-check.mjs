/**
 * 春节寄语 · 纯逻辑自检
 * 做什么：验证链接编码/解码往返、损坏输入、封存揭晓状态、春节日期计算、寄语墙去重。
 * 怎么用：node scripts/self-check.mjs（不依赖测试框架，失败即非零退出）。
 */

import assert from 'node:assert/strict';
import {
  addToWall, decodeWish, encodeWish, loadWall, nextSpringDate, normalizeWish,
  parseWishHash, revealState, saveWall, springStatus, untilText, wishFromInput, wishLink,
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
  rel: '家人',
  theme: 'yuan',
  openAt: 0,
});
assert.ok(wish, '有效寄语应通过校验');
assert.equal(wish.theme, 'yuan');
assert.equal(wish.rel, '家人');

// 校验与默认值
assert.equal(normalizeWish({ to: '', text: 'x' }), null, '缺称呼应无效');
assert.equal(normalizeWish({ to: 'a', text: '  ' }), null, '空寄语应无效');
assert.equal(normalizeWish({ to: 'a', text: 'b', theme: 'hack', rel: '外星人' }).theme, 'fu', '非法主题回退');
assert.equal(normalizeWish({ to: 'a', text: 'b', rel: '外星人' }).rel, '朋友', '非法关系回退');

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

// 寄语墙：追加、去重、移出
saveWall([]);
addToWall(wish);
addToWall(wish); // 同一链接不重复
assert.equal(loadWall().length, 1, '重复寄语只保留一条');
addToWall(normalizeWish({ to: '朋友', text: '恭喜发财' }));
assert.equal(loadWall().length, 2);
assert.equal(loadWall()[0].to, '朋友', '最新收下的排最前');

console.log('✅ self-check 全部通过');
