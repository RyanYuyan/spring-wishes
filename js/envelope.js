/**
 * 春节寄语 · 红包组件
 * 做什么：把一条寄语填进红包结构；处理“点亮祝福”的揭晓（含键盘与减少动画偏好）；放一场小烟花。
 * 怎么用：页面里放好 .envelope 结构后调用 fillEnvelope(el, wish) 与 bindEnvelope(el, { onOpen })。
 */

import { themeKey, themeOfWish } from './common.js';
import { renderMarkdown } from './markdown.js';

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function fillEnvelope(root, wish) {
  const theme = themeOfWish(wish);
  root.dataset.theme = themeKey(wish);
  const seal = root.querySelector('[data-env="seal"]');
  seal.textContent = theme.seal;
  seal.classList.toggle('seal--custom', wish.theme === 'custom');
  root.querySelector('[data-env="to"]').textContent = '致 ' + wish.to;
  root.querySelector('[data-env="theme"]').textContent = `${theme.emoji} ${theme.name}`;
  root.querySelector('[data-env="card-to"]').textContent = wish.to + ' 亲启';
  renderMarkdown(root.querySelector('[data-env="text"]'), wish.text);
  // ponytail: card.html 没有署名元素，有才填，避免 open 按钮绑定时整个脚本中断
  const fromEl = root.querySelector('[data-env="from"]');
  if (fromEl) fromEl.textContent = wish.from ? '—— ' + wish.from : '—— 一位朋友';
}

export function bindEnvelope(root, { onOpen } = {}) {
  const trigger = root.querySelector('[data-env="open"]');
  if (!trigger) return;
  const open = () => {
    root.classList.add('is-open');
    trigger.setAttribute('aria-expanded', 'true');
    trigger.textContent = '祝福已点亮';
    trigger.disabled = true;
    root.querySelector('.wish-card')?.focus?.();
    onOpen?.();
  };
  trigger.addEventListener('click', open);
}

/** 从红包中心放一圈金色光点；减少动画偏好时直接跳过。 */
export function startFireworks(host = document.getElementById('fireworks'), bursts = 6) {
  if (!host || reduceMotion()) return;
  for (let n = 0; n < bursts; n++) {
    const cx = 20 + Math.random() * 60;
    const cy = 15 + Math.random() * 45;
    const base = host.appendChild(document.createElement('span'));
    base.style.cssText = `position:absolute;left:${cx}%;top:${cy}%`;
    for (let i = 0; i < 14; i++) {
      const p = document.createElement('i');
      const angle = (i / 14) * Math.PI * 2;
      const dist = 40 + Math.random() * 70;
      p.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
      p.style.setProperty('--dy', `${Math.sin(angle) * dist}px`);
      p.style.animationDelay = `${n * 0.35 + 0.2}s`;
      base.appendChild(p);
    }
    setTimeout(() => base.remove(), 4000 + n * 350);
  }
}
