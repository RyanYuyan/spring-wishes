# 境外合规：出境单独同意与最小留证交接

## 涉及文件

- `js/consent.js`：共享弹窗与告知文案模块（`CONSENT_VERSION`、`CONSENT_FIELDS`、`consentText`、`ensureOverseasConsent`、`consentDeclineToast`）。
- `js/room.js`：发送方 `sendGift()` 在「确认封存」之后、写库之前调用 `ensureOverseasConsent({ mode: 'sender' })`；同意后带 `p_consent_version` 调 `room_add_wish`。
- `js/vault.js`：阁主进入视图时比对 `disclosure_version`；不一致时弹 `ensureOverseasConsent({ mode: 'owner' })`，同意后调 `room_owner_accept_disclosure` 写库。
- `js/room-common.js`：新增 `consent_required` 错误提示与已知错误码。
- `css/style.css`：同意弹窗必要样式（复用 `.entry-dialog`、`.seal-confirm`、`.btn`）。
- `index.html` / `vault.html` / `room.html`：`footer.foot` 内新增隐藏备案号占位 `<p id="foot-filing" hidden>`。
- `supabase/migrations/20261229000200_overseas_consent.sql`：新增迁移（用户自行执行，可重复执行）。
- `scripts/self-check.mjs`：5000 字与同意模块、页脚占位的静态断言。

## 可验证行为

1. 发送方（无账号，三页共用）点击「确认封存」后弹出独立出境同意弹窗；默认不勾选，勾选前「同意出境并继续」禁用。
2. 勾选并同意后调用 `room_add_wish`，参数包含 `p_consent_version = CONSENT_VERSION`（当前 `20261229-v1`），写入 `wishes.consent_version`。
3. 发送方点击「不同意」、点遮罩或按 Esc：弹窗关闭，不调用 `room_add_wish`、不写库，显示「草稿已留在浏览器里」提示，表单内容保留，不提供本机同步兜底。
4. 阁主（持有阁主凭据）进入阁主视图且 `room_read` 返回的 `disclosure_version` 与 `CONSENT_VERSION` 不一致时，弹出独立同意弹窗；同意后调用 `room_owner_accept_disclosure(p_room_key, p_owner_key, p_version)`，写入 `rooms.disclosure_version` 与 `disclosure_at`。
5. 阁主拒绝同意：不调用写库接口，显示「储藏阁还没有创建」提示。
6. 弹窗含短版告知、可折叠详细版知情同意书（`<details>`）、独立勾选框与独立同意/不同意按钮；用户可见文案不含内部实现词，主体信息使用 `{{处理者姓名}}`、`{{联系邮箱}}`、`{{境外接收方法定名称}}`、`{{境外接收方联系方式}}`、`{{告知版本}}` 等占位。
7. 三页 FAQ 三条文案未改动；`footer.foot` 备案号占位隐藏、不显示内容。
8. 所有写库留证仅含版本号与时间，不采集 IP 或设备标识。

## 分支与边界

- **旧 RPC 兼容**：若后端尚未执行新迁移，`room_add_wish` 带 7 参数报 `PGRST202` / `undefined_function` 时，前端回退为旧 6 参数调用一次；迁移执行后走 7 参数主路径。
- **版本校验**：新 SQL 对 `p_consent_version` 校验正则 `^[0-9]{8}-v[0-9]+$`，不符合时报 `consent_required`；`room_owner_accept_disclosure` 同样校验阁主凭据与版本格式。
- **版本升级重弹**：`CONSENT_VERSION` 递增且用户已执行新迁移后，`room_read` 返回的旧版本或空值不等于当前版本，阁主再次进入时重新弹窗并覆盖留证；同版本不再弹、不重复写库。
- **按次同意**：发送方每次送出祝福都弹同意，不落本机同意态；同一时刻只保留一个待决弹窗，重复调用直接返回 `false`。
- **同意写库失败**：`onAccept` 抛错时 `ensureOverseasConsent` 返回 `false`，按拒绝处理，不继续送出祝福。
- **响应式**：弹窗宽度适配 320/390/768/1280px，无横向溢出。

## 上线前待替换与未实现项

- `js/consent.js` 的 `CONSENT_FIELDS` 全部为占位值，上线前须替换为真实处理者、境外接收方、联系邮箱、接收地、保存期限、未成年人联系邮箱与境内替代服务说明，并递增 `CONSENT_VERSION` 触发阁主重新同意；短版告知与详细版文案据此同步。
- `supabase/migrations/20261229000200_overseas_consent.sql` 需用户在 SQL Editor 执行，之后旧 6 参数回退路径不再需要；旧 `room_add_wish` 签名在未执行迁移时仍允许无同意版本写入。
- 页脚备案号占位 `<p id="foot-filing" hidden>` 待取得公安联网备案号后填入内容并移除 `hidden`。
- 未实现：境内替代存储/同步方案（按已确认口径不做本地兜底）；撤回同意的行权入口与自动化处理流程（当前通过告知中的联系邮箱人工受理）。
