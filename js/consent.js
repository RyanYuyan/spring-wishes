/**
 * 春节寄语 · 个人信息出境单独同意弹窗
 * 做什么：以共享 DOM 弹窗承载发送方按次同意与阁主创建时同意；短版告知 + 可折叠详细版 + 独立勾选与按钮。
 * 怎么用：import { CONSENT_VERSION, ensureOverseasConsent, consentText } from './consent.js'；
 *   await ensureOverseasConsent({ mode: 'sender' | 'owner', onAccept }) —— 同意时 resolve(true) 并先 await onAccept()，拒绝 resolve(false)。
 * 占位符集中在 CONSENT_FIELDS，上线前逐项替换并同步递增 CONSENT_VERSION。
 */

export const CONSENT_VERSION = '20261229-v1';

// 上线前替换为真实主体信息；版本升级时递增 CONSENT_VERSION 以触发阁主重新确认。
export const CONSENT_FIELDS = {
  controller: '{{处理者姓名}}',
  contact: '{{联系邮箱}}',
  overseasReceiver: '{{境外接收方法定名称}}',
  overseasContact: '{{境外接收方联系方式}}',
  overseasRegion: '{{境外接收地}}',
  version: '{{告知版本}}',
  effectiveDate: '{{生效日期}}',
  retention: '{{保存期限说明}}',
  minorContact: '{{未成年人联系邮箱}}',
  domesticAlternative: '{{境内替代服务说明}}',
};

const f = CONSENT_FIELDS;

export function consentText(mode) {
  const owner = mode === 'owner';
  const short = owner
    ? `你的储藏阁、阁主管理信息，以及亲友送来的祝福，都会传输并存放在境外，用于让你在揭晓日打开和管理这些祝福。\n\n`
      + `处理者：${f.controller}，联系邮箱：${f.contact}。\n`
      + `境外接收方：${f.overseasReceiver}，联系方式：${f.overseasContact}，接收地：${f.overseasRegion}。\n\n`
      + `我们处理的内容包括：你设置的储藏阁名称、阁主凭据与分享码的校验信息、亲友填写的称呼、署名、主题、寄语、揭晓日期和送出时间，以及必要的访问与限流记录；处理方式包括传输、保存、备份和展示。保存期限：${f.retention}。\n\n`
      + `你可以随时通过 ${f.contact} 查询、更正、删除储藏阁及其中的祝福，或撤回同意；不同意的话，储藏阁不会创建，也不会在境外存放上述信息。\n\n`
      + `以后如果存放方式、存放方或这段说明有变化，我们会再次向你确认。`
    : `这份祝福会传输并存放在境外，供收礼人在揭晓日打开。\n\n`
      + `处理者：${f.controller}，联系邮箱：${f.contact}。\n`
      + `境外接收方：${f.overseasReceiver}，联系方式：${f.overseasContact}，接收地：${f.overseasRegion}。\n\n`
      + `我们会处理你填写的称呼、署名、主题、寄语、揭晓日期和送出时间，用于封存并在揭晓日展示这份祝福；处理方式包括传输、保存、备份和展示。保存期限：${f.retention}。\n\n`
      + `你可以随时通过 ${f.contact} 查询、更正、删除你的这份祝福，或撤回同意；不同意出境的话，这份祝福不会送出，也不会存到境外，草稿仍留在你本机。`;

  const checkbox = owner
    ? '我单独同意将储藏阁信息及亲友送给我的祝福传输并存放在境外'
    : '我单独同意将这份祝福传输并存放在境外，供收礼人在揭晓日打开';

  const detail = [
    `个人信息出境知情同意书（${f.version}）`,
    `生效日期：${f.effectiveDate}`,
    '一、谁在处理你的信息',
    `处理者：${f.controller}（内地个人主体），联系邮箱：${f.contact}。如有疑问、请求或投诉，请发邮件到上述邮箱，我们会尽快回复并保留沟通记录。`,
    '二、信息会传到哪里',
    `境外接收方法定名称：${f.overseasReceiver}；联系方式：${f.overseasContact}；境外接收地与备份区域：${f.overseasRegion}。除本说明列明的接收方外，我们不向其他主体提供你的祝福内容。`,
    '三、处理目的',
    '为你创建、恢复和管理祝福储藏阁，或把你的祝福按你选的日期封存、展示给收礼人；在揭晓日之前不向无关访客展示祝福正文，到期后按设定展示；维持服务运行、防止刷屏和滥用、处理你的咨询与行权请求。不用于广告推送、用户画像、对外营销，也不出售给第三方。',
    '四、处理方式',
    '传输（经由加密网络连接）、存储、备份、按揭晓日期控制可见性、展示，以及为安全防护进行的必要限流与日志记录。',
    '五、处理的个人信息种类',
    `发送方填写：称呼、署名、主题、寄语（不超过 5000 字）、揭晓日期、送出时间。阁主相关：储藏阁名称、阁主专属链接与分享码的校验信息、阁主操作记录。服务运行必要信息：访问与限流所需的网络地址摘要（不保存完整网络地址）、操作时间等日志信息，以及你与我们沟通行权请求时提供的联系信息。不要求填写真实姓名、证件号码、住址或支付信息。`,
    '六、保存期限',
    `${f.retention} 具体口径以服务当前实现为准：储藏阁自创建起 400 天后到期，到期后不再提供访问；你或阁主删除储藏阁时，其中的祝福随之删除；用于防刷屏的限流记录按 1 天滚动清理；未送出的草稿仅保存在你自己的浏览器里，清除浏览器数据即消失。`,
    '七、你如何行使权利',
    `发邮件至 ${f.contact}，说明你的请求以及能定位这条祝福的信息（例如储藏阁链接或分享码、称呼、送出日期）。你可以主张知情、查阅与复制、更正、删除、撤回同意和要求解释说明；考虑到祝福送出后不可修改的产品规则，我们会如实告知可执行范围。`,
    '八、为什么需要出境，以及可能的影响',
    '我们目前通过境外服务提供页面访问与祝福存放，以便内地与海外亲友都能打开同一个链接、在同一时间揭晓；如果不传输并存放至境外，就无法提供这项祝福储藏服务。信息经境外网络传输与存放，可能面临与境内不同的法律环境、数据保护水平，以及在发生安全事件时跨境维权、取证和联系接收方不够便利等风险。',
    `不同意的后果：不同意出境的，我们不会把你的信息写入境外，也无法为你送出祝福或创建储藏阁；你已写好的草稿会留在自己的浏览器里，不会丢失。${f.domesticAlternative}`,
    '九、撤回同意的后果',
    `你可以随时通过 ${f.contact} 撤回同意。撤回不影响撤回前基于同意已进行的处理；撤回后，我们不再继续基于该同意向境外新增提供你的信息，并按第七条删除可核验的相应内容。若撤回导致储藏阁或祝福无法继续展示，我们会在回复中说明。`,
    '十、敏感个人信息与未成年人提示',
    `祝福寄语可能包含私密情感、家庭关系、心理状态等内容，请不要填写身份证件号码、密码、银行账户、健康诊断、行踪轨迹等信息。若使用者是不满十四周岁的未成年人，请在其监护人阅读本说明并同意后再填写和送出；监护人可经由 ${f.minorContact} 联系我们行使查阅、更正、删除、撤回同意等权利。`,
    '十一、变更与版本',
    `本说明以 ${f.version}（对应版本 ${CONSENT_VERSION}）标识。若境外接收方、接收地、处理目的、处理方式、信息种类或保存期限发生变化，我们会更新本说明、递增版本号，并重新向阁主及受影响的用户弹出独立出境同意。`,
    '十二、投诉与救济',
    `如果你认为我们的信息处理行为侵害了你的权益，可先发邮件至 ${f.contact} 投诉，也可依法向履行个人信息保护职责的部门投诉、举报，或依法通过诉讼等途径寻求救济。`,
  ];

  return {
    title: owner ? '创建前，先确认储藏阁的存放方式' : '先确认一下这份祝福怎么存放',
    short,
    checkbox,
    detail,
    accept: owner ? '同意出境并创建' : '同意出境并继续',
    decline: owner ? '不同意，暂不创建' : '不同意',
    declineToast: owner
      ? '储藏阁还没有创建，也没有把信息存到境外。你随时可以回来重新决定。'
      : '这份祝福没有送出，草稿已留在你的浏览器里。你随时可以回来继续修改，或者换一种方式送给对方。',
  };
}

let dialog = null;
let check = null;
let pending = null;

function ensureDialog() {
  if (dialog) return dialog;
  dialog = document.createElement('dialog');
  dialog.id = 'overseas-consent-dialog';
  dialog.className = 'entry-dialog seal-confirm consent-dialog';
  dialog.setAttribute('aria-labelledby', 'consent-title');
  const title = document.createElement('h2');
  title.id = 'consent-title';
  const short = document.createElement('p');
  short.className = 'seal-confirm-text consent-short';
  const details = document.createElement('details');
  details.id = 'consent-details';
  details.className = 'help';
  const summary = document.createElement('summary');
  summary.textContent = '查看完整说明';
  const full = document.createElement('div');
  full.className = 'consent-full';
  details.append(summary, full);
  const label = document.createElement('label');
  label.className = 'consent-check';
  check = document.createElement('input');
  check.type = 'checkbox';
  check.id = 'consent-check';
  label.append(check, document.createTextNode(''));
  const actions = document.createElement('div');
  actions.className = 'form-actions seal-confirm-actions consent-actions';
  const accept = document.createElement('button');
  accept.id = 'consent-accept';
  accept.className = 'btn';
  accept.type = 'button';
  accept.disabled = true;
  const decline = document.createElement('button');
  decline.id = 'consent-decline';
  decline.className = 'btn btn--ghost';
  decline.type = 'button';
  actions.append(accept, decline);
  dialog.append(title, short, details, label, actions);

  check.addEventListener('change', () => { accept.disabled = !check.checked; });
  accept.addEventListener('click', () => finish(true));
  decline.addEventListener('click', () => finish(false));
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) finish(false);
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    finish(false);
  });
  document.body.append(dialog);
  return dialog;
}

async function finish(accepted) {
  const job = pending;
  pending = null;
  dialog?.close();
  if (!job) return;
  if (!accepted) {
    job.resolve(false);
    return;
  }
  try {
    await job.onAccept?.();
    job.resolve(true);
  } catch {
    job.resolve(false);
  }
}

/**
 * 弹出独立出境同意；同意时先执行 onAccept（例如写库留证），成功后 resolve(true)。
 * ponytail: 同一时刻只保留一个待决弹窗；重复调用直接复用当前弹窗，不叠层。
 */
export function ensureOverseasConsent({ mode, onAccept } = {}) {
  const d = ensureDialog();
  if (pending) return Promise.resolve(false);
  const text = consentText(mode);
  d.querySelector('#consent-title').textContent = text.title;
  d.querySelector('.consent-short').textContent = text.short;
  const full = d.querySelector('.consent-full');
  full.replaceChildren(...text.detail.map((line) => {
    const p = document.createElement('p');
    p.textContent = line;
    return p;
  }));
  const label = d.querySelector('.consent-check');
  label.lastChild.textContent = ' ' + text.checkbox;
  check.checked = false;
  const accept = d.querySelector('#consent-accept');
  accept.textContent = text.accept;
  accept.disabled = true;
  const decline = d.querySelector('#consent-decline');
  decline.textContent = text.decline;
  d.querySelector('#consent-details').open = false;
  return new Promise((resolve) => {
    pending = { onAccept, resolve };
    d.showModal();
    check.focus();
  });
}

/** 同意被拒后的友好提示：从共享模块取，避免三页重复文案。 */
export function consentDeclineToast(mode) {
  return consentText(mode).declineToast;
}

/**
 * 打开完整知情同意书只读弹窗（不触碰勾选状态，可独立关闭）。
 * 文案与弹窗同意共用 consentText(mode).detail，不再另造一套。
 */
export function openConsentDetail(mode = 'owner') {
  let d = document.getElementById('consent-detail-dialog');
  if (!d) {
    d = document.createElement('dialog');
    d.id = 'consent-detail-dialog';
    d.className = 'entry-dialog seal-confirm consent-dialog consent-detail-dialog';
    d.setAttribute('aria-labelledby', 'consent-detail-title');
    const closeForm = document.createElement('form');
    closeForm.method = 'dialog';
    closeForm.className = 'created-close-row';
    const closeBtn = document.createElement('button');
    closeBtn.className = 'dialog-close';
    closeBtn.type = 'submit';
    closeBtn.value = 'cancel';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.textContent = '✕';
    closeForm.append(closeBtn);
    const title = document.createElement('h2');
    title.id = 'consent-detail-title';
    const body = document.createElement('div');
    body.className = 'consent-full';
    d.append(closeForm, title, body);
    d.addEventListener('click', (event) => { if (event.target === d) d.close(); });
    document.body.append(d);
  }
  const text = consentText(mode);
  d.querySelector('#consent-detail-title').textContent = text.detail[0];
  d.querySelector('.consent-full').replaceChildren(...text.detail.map((line) => {
    const p = document.createElement('p');
    p.textContent = line;
    return p;
  }));
  d.showModal();
  d.querySelector('.dialog-close')?.focus();
}
