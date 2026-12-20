/**
 * 春节寄语 · 轻量 Markdown
 * 做什么：把受限 Markdown 转成白名单 HTML；支持标题、粗体、引用、代码、有序/无序列表与嵌套缩进。
 *   另含输入框编辑辅助（纯函数，自检可测）：Tab 缩进、列表行回车续写/连续回车取消。
 * 怎么用：import { markdownToHtml } from './markdown.js'；只输出本文件生成的标签和 class，不解析链接、图片或 HTML。
 * ponytail: 不引第三方解析器和消毒器；解析器只认下面这些语法，未知输入按普通文字输出。
 */

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function inline(value) {
  let html = escapeHtml(value);
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  return html;
}

function itemText(value, ordered) {
  const m = ordered ? /^(\d+)\.\s+(.*)$/.exec(value) : /^[-*+]\s+(.*)$/.exec(value);
  return m ? (ordered ? m[2] : m[1]) : value;
}

/** 源码 → 安全 HTML。列表按前导空格缩进嵌套（每 2 空格一层）。 */
export function markdownToHtml(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let list = null;
  let listDepth = 0;
  let paragraph = [];
  let code = false;
  let quoteLines = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    out.push(`<p>${paragraph.map(inline).join('<br>')}</p>`);
    paragraph = [];
  };
  const closeList = () => {
    if (!list) return;
    while (listDepth > 0) { out.push(`</${list}>`); listDepth--; }
    out.push(`</${list}>`);
    list = null;
  };
  const flushQuote = () => {
    if (!quoteLines.length) return;
    out.push(`<blockquote>${quoteLines.map(inline).join('<br>')}</blockquote>`);
    quoteLines = [];
  };

  for (const raw of lines) {
    // Tab 缩进与两空格缩进等价（粘贴进来的 Tab 也按层级处理）。
    const line = raw.replace(/^\t+/, (tabs) => '  '.repeat(tabs.length));
    const fence = /^\s*```/.test(line);
    if (fence) {
      flushParagraph(); closeList(); flushQuote();
      if (code) { out.push('</code></pre>'); code = false; }
      else { out.push('<pre><code>'); code = true; }
      continue;
    }
    if (code) { out.push(escapeHtml(line)); continue; }

    const indentMatch = /^( *)(.*)$/.exec(line);
    const depth = Math.floor((indentMatch[1] || '').length / 2);
    const text = indentMatch[2] || '';

    if (!text.trim()) {
      flushParagraph(); flushQuote();
      // 空行后同类型列表从顶层继续时，只收起嵌套层，不结束整个列表。
      if (list && listDepth > 0) {
        const tag = list;
        while (listDepth > 0) { out.push(`</${tag}>`); listDepth--; }
      } else if (list) {
        out.push(`</${list}>`); list = null;
      }
      continue;
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(text);
    if (heading) {
      flushParagraph(); closeList(); flushQuote();
      const level = Math.min(4, heading[1].length + 2);
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }

  const bullet = /^([-+*]|\d+\.)\s+(.*)$/.exec(text);
  if (bullet) {
    const ordered = /\d/.test(bullet[1]);
    const tag = ordered ? 'ol' : 'ul';
    // 深度回零且列表相同：视为同一列表的顶层项，不因中间空行另起列表。
    if (list === tag && depth === 0) { flushQuote(); out.push(`<li>${inline(itemText(text, ordered))}</li>`); continue; }
    if (list && depth === 0) { while (listDepth > 0) { out.push(`</${list}>`); listDepth--; } }
    flushParagraph(); flushQuote();
    if (!list || list !== tag) { closeList(); out.push(`<${tag}>`); list = tag; listDepth = 0; }
    while (listDepth < depth) { out.push(`<${tag}>`); listDepth++; }
    while (listDepth > depth) { out.push(`</${tag}>`); listDepth--; }
    out.push(`<li>${inline(itemText(text, ordered))}</li>`);
    continue;
    }

    const quoteMatch = /^>\s?(.*)$/.exec(text);
    if (quoteMatch) {
      flushParagraph(); closeList();
      quoteLines.push(quoteMatch[1]);
      continue;
    }

    closeList(); flushQuote();
    paragraph.push(text);
  }

  if (code) out.push('</code></pre>');
  flushParagraph(); closeList(); flushQuote();
  return out.join('\n');
}

/** 把已生成的 HTML 安全挂到节点：只由 markdownToHtml 生成，不解析外部 HTML。 */
export function renderMarkdown(node, source) {
  node.innerHTML = markdownToHtml(source);
}

/* ---------- 输入框编辑辅助（纯函数，不碰 DOM） ---------- */

const INDENT = '  ';

/** Tab / Shift+Tab：按行增减一级缩进；返回新的 { value, start, end }。 */
export function indentEdit(value, start, end, { outdent = false } = {}) {
  const text = String(value ?? '');
  const from = text.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  const toIndex = text.indexOf('\n', end);
  const to = toIndex === -1 ? text.length : toIndex;
  const block = text.slice(from, to);
  const next = block
    .split('\n')
    .map((line) => (outdent ? line.replace(/^ {1,2}/, '') : INDENT + line))
    .join('\n');
  return { value: text.slice(0, from) + next + text.slice(to), start: from, end: from + next.length };
}

/**
 * 列表行回车：普通行返回 null（交给浏览器换行）。
 * 列表项有内容 → 续写同类型标记（有序列表编号 +1）；列表项为空 → 连续回车，取消标记退出列表。
 */
export function enterInList(value, cursor) {
  const text = String(value ?? '');
  const from = text.lastIndexOf('\n', Math.max(0, cursor - 1)) + 1;
  const toIndex = text.indexOf('\n', cursor);
  const to = toIndex === -1 ? text.length : toIndex;
  const line = text.slice(from, to);
  const m = /^(\s*)([-*+]|(\d+)\.)\s+(.*)$/.exec(line);
  if (!m) return null;
  const [lead, marker, num, rest] = [m[1], m[2], m[3], m[4]];
  if (!rest.trim()) {
    const next = text.slice(0, from) + lead + text.slice(to);
    return { value: next, cursor: from + lead.length };
  }
  const nextMarker = num ? `${Number(num) + 1}.` : marker;
  const insert = `\n${lead}${nextMarker} `;
  return { value: text.slice(0, cursor) + insert + text.slice(cursor), cursor: cursor + insert.length };
}
