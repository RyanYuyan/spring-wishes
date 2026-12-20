/**
 * 春节寄语 · 首页
 * 做什么：渲染十六个祝福储藏阁格子；点一格就去送礼页并预选那天的揭晓日期。
 * 怎么用：index.html 自动加载，无需参数。
 */

import { SPRING_DAYS, dayTokens, springCycleDays } from './common.js';

const $ = (id) => document.getElementById(id);

// 首页收到来源/日期参数时，原样带到送礼页，老链接的参数不丢。
$('cta-gift').href = 'room.html' + location.search;

const pockets = $('pockets');
const days = springCycleDays();

SPRING_DAYS.forEach((item, i) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'fu-pocket';
  btn.setAttribute('aria-label', `${item.day}，${item.hint}，去写祝福`);
  btn.innerHTML = '<span class="p-emoji" aria-hidden="true"></span><span class="p-day"></span><span class="p-hint"></span>';
  btn.querySelector('.p-emoji').textContent = item.emoji;
  const dayBox = btn.querySelector('.p-day');
  for (const token of dayTokens(days[i], { compact: true })) {
    const span = document.createElement('span');
    span.className = `date-${token.kind}`;
    span.textContent = token.text;
    dayBox.append(span);
  }
  btn.querySelector('.p-hint').textContent = item.hint;
  btn.addEventListener('click', () => {
    const params = new URLSearchParams(location.search);
    params.set('day', days[i]);
    location.href = `room.html?${params.toString()}`;
  });
  pockets.appendChild(btn);
});
