/**
 * 春节寄语 · 寄语页
 * 做什么：从 #d= 解析寄语，显示“惊喜祝福红包”；到揭晓日期前只显示封条和倒计时，到期后点亮祝福、揭晓内容。
 * 怎么用：card.html 自动加载；不传参数时显示“红包里是空的”。
 */

import {
  addToWall, copyText, formatDate, parseWishHash, revealState, themeOfWish, untilText,
} from './common.js';
import { bindEnvelope, fillEnvelope, startFireworks } from './envelope.js';

const wish = parseWishHash(location.hash);
// 同一标签页里换了链接时，重新加载以解析新的寄语
addEventListener('hashchange', () => location.reload());
const envelope = document.getElementById('envelope');
const missing = document.getElementById('missing');
const toast = document.getElementById('toast');
const openBtn = envelope.querySelector('[data-env="open"]');
const sealNote = document.getElementById('seal-note');

let toastTimer;
function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2200);
}

if (!wish) {
  missing.hidden = false;
  envelope.hidden = true;
} else {
  envelope.hidden = false;
  fillEnvelope(envelope, wish);
  document.title = `给 ${wish.to} 的惊喜祝福红包 · 春节寄语`;
  const state = revealState(wish);

  if (state === 'sealed') {
    openBtn.textContent = '🔒 祝福已封存';
    openBtn.disabled = true;
    sealNote.hidden = false;
    sealNote.textContent = `祝福封存至 ${formatDate(wish.openAt)}，春节当天揭晓`;
    const timer = setInterval(() => {
      if (revealState(wish) !== 'sealed') {
        clearInterval(timer);
        location.reload(); // ponytail: 到点直接刷新一次，最省事
        return;
      }
      sealNote.textContent = `祝福封存至 ${formatDate(wish.openAt)}，还有 ${untilText(wish.openAt)}`;
    }, 30000);
  } else {
    openBtn.textContent = state === 'ready' ? '✨ 点亮祝福' : '🧧 开启祝福';
    bindEnvelope(envelope, { onOpen: startFireworks });
  }

  const theme = themeOfWish(wish);
  document.getElementById('save-wall').addEventListener('click', () => {
    addToWall(wish);
    showToast('已收进我的墙');
  });
  document.getElementById('copy-link').addEventListener('click', async () => {
    showToast((await copyText(location.href)) ? '链接已复制' : '复制失败，请手动复制地址栏');
  });
  document.getElementById('back-home').textContent = `${theme.emoji} 我也送一条`;
}
