# 20261229 知情同意书文案修订与创建按钮禁用修复 · 交接文档

## 可验证行为

### 一、知情同意书（`js/consent.js` 的 `consentText()`）
- 完整告知书仍为标题 + 十二节（共 27 行），标题为「个人信息出境知情同意书（{{告知版本}}）」。
- 第六条：保留 `${f.retention}` 占位符，删除「储藏阁自创建起 400 天后到期，到期后不再提供访问」「具体口径以服务当前实现为准：」；保留删除储藏阁、限流记录 1 天滚动清理、草稿仅在本机三句。
- 第七条：只提供「删除」与「撤回同意」两项；明确撤回同意后此前保存的内容都会丢失且不可恢复；无查阅、复制、更正、要求解释说明等字眼。
- 第八条「不同意的后果」、第九条「撤回同意的后果」、短版 `short`、拒绝提示 `declineToast` 同步为删除/撤回口径，均含丢失且不可恢复的提示，不提 400 天。
- 第十条：删除「祝福寄语可能包含私密情感、家庭关系、心理状态等内容，」整句；监护人联系邮箱统一为 `${f.contact}`，监护人权利只有删除与撤回同意；`CONSENT_FIELDS` 移除 `minorContact`。
- 第十一条：只写「本说明以 ${f.version} 标识。」，用户可见文案不再出现 `${CONSENT_VERSION}`（`-v*` 版本号）；同版本不重弹、版本升级重弹机制保留在代码中。
- 第十二条：整句为「如果你认为我们的信息处理行为侵害了你的权益，可发邮件至 ${f.contact} 进行投诉，我们将尽快妥善处理」，不引导外部投诉举报或诉讼。
- 勾选仍默认不勾、独立不捆绑；点击细则按钮打开只读完整 12 节弹窗（`openConsentDetail`），不改变勾选状态。

### 二、内联勾选文案与样式
- `index.html`、`vault.html` 的 `#register-consent` 与 `room.html` 的 `#seal-consent` 统一为「我同意<button type="button" ... class="consent-link">数据存放方式与细则</button>」。
- `css/style.css`：`.consent-check` 字号 0.84rem、margin 收紧，`#register-dialog .consent-check` 覆盖只收紧 margin 不放大字号；`.consent-link` 保持下划线、主题色与可点击。
- `scripts/self-check.mjs` 移除 `minorContact` 断言，更新新口径与内联文案断言。
- 三页 DOM 差异修复：`index.html` 的 `#register-dialog` 内多余 `</div>` 曾把 `#register-consent`、`#register-consent-hint`、`#create-btn` 弹到 `<dialog>` 外；`vault.html` 中 `#register-consent-hint` 多余 `</div>` 导致解析错位。两页已对齐为与 `room.html` 一致的合法结构。

### 三、创建按钮禁用 bug
- 根因 1（`index.html`）：`#register-dialog` 中 `.field` 提前闭合后多了一个 `</div>`，浏览器闭合 `<dialog>`，`#register-consent` 与 `#create-btn` 被移到弹窗外；`js/vault.js` 虽绑定了 `change` 与 `input` 监听，但弹窗内的可见控件并不是绑定对象，导致勾选后创建按钮仍灰。
- 根因 2（`vault.html`）：`#register-consent-hint` 后多一个 `</div>`，同样造成弹窗 DOM 错位。
- 修复：只改两处 HTML 标签结构，不改 `js/vault.js` 的事件绑定与 `registerConsentReady()` 逻辑。

### 四、三页浏览器验证路径
- `index.html`、`vault.html`：打开 `#register-dialog` → 初始 `#create-btn` 禁用 → 输入阁名仍禁用 → 勾选 `#register-consent` 后启用 → 点 `#register-consent-detail` 打开 12 节弹窗且勾选不变 → 取消勾选再禁用；三页无 pageerror。
- `room.html`：未勾选点「封存祝福」显示 `#seal-consent-hint` 提示，不发任何数据请求；点 `#seal-consent-detail` 打开完整弹窗且不改变勾选。

### 五、合规文档同步
- `docs/compliance/overseas-consent-pack.md`、`docs/compliance/README.md`、`docs/compliance/domestic-backend-todo.md`：仅在明显冲突处修正 400 天到期、查阅更正、外部投诉与未成年人邮箱表述，保留法律条文依据等原有结构。

## 分支 / 边界
- 只修订文案与两处 HTML 结构，不改 `CONSENT_VERSION`、不改数据库迁移、不部署线上。
- `f.retention` 仍是双花括号占位符，由上游填充具体期限；代码内 `CONSENT_VERSION` 留证与升级重弹逻辑不变。
- 未勾选即提交：两页 `#create-btn` 保持禁用；`room.html` 提示并阻断，不发出数据请求。
- 提交过程中 `btn.disabled` 在 `finally` 中复位；勾选被清空，不残留同意态。

## 未实现项 / 风险
- 法律提示：勾选简版文案「我同意数据存放方式与细则」按要求未直接写「境外」，细则弹窗标题仍为「个人信息出境知情同意书」，且默认不勾、独立不捆绑、一键可达完整 12 节。若后续合规审查要求勾选行直接点明「境外」，可在简版中加「境外」二字。
- 后端数据库当前尚未执行 `supabase/migrations/20261229000200_overseas_consent.sql` 与 `20261229000300_room_create_consent.sql`（线上 `room.rooms` 缺 `disclosure_version` 列），因此真实提交创建会返回 400「column disclosure_version does not exist」；本次不涉及后端迁移执行。
- 数据库 `expires_at` 仍为创建后 400 天到期（见 `supabase/migrations/20261218000100_shared_room.sql`），对外文案已不再宣称 400 天；`docs/compliance/to-c-legal-checklist.md` 中保留了该后端事实与待办。
