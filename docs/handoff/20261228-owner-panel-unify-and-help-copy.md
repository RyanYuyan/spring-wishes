# 20261228 阁主面板样式统一与帮助文案核查交接

涉及文件：`vault.html`、`css/style.css`、`js/vault.js`。

## 核查结论（功能仍在生效，未删除）

「谁能写祝福」与审核链路在当前代码中完整生效，不是已删除功能：

- `vault.html`：`#owner-policy` 开关、`#owner-policy-label`、`#review-form`、`#review-code`、`#review-actions`。
- `js/vault.js`：`reviewVisible()`、`syncPolicyLabel()`、`syncReviewVisibility()`、`#owner-policy` 切换调用 `room_owner_set_policy`、`#review-form` 提交调用 `room_review_wish`。
- `js/room-common.js`：`checkRoomPayload()` 校验 `write_policy`（`open` / `approval`）。
- `js/room.js`：`res.status === 'pending'` 与 `res.confirm_code` 分支。
- `supabase/migrations/20261218000700_write_policy.sql`、`supabase/migrations/20261218000800_confirm_code.sql`、`supabase/tests/room.sql`：数据库策略、确认码与审核 RPC 及测试。
- `scripts/self-check.mjs`：`reviewVisible()` 与 `write_policy` 校验断言。

若需移除该功能，影响范围为数据库迁移/RPC（`room_owner_set_policy`、`room_review_wish`、`room_add_wish`、`room_read`）、前端审批 UI 与送礼端确认码链路，须单独确认后再做，本次未执行删除。

## 可验证行为

1. `vault.html` 阁主设置区「阁主专属链接」与「储藏阁分享码」两个面板的展示框与按钮使用同一套结构与样式：
   - 展示框：`#owner-link-display`、`#owner-find-code` 共用 `.owner-link-display`（`font-size: 0.88rem`、`padding: 0.45rem 0.65rem`、`min-height: 2.8rem`、`box-shadow: none`、圆角 12px）。
   - 重新/启用按钮：`#rotate-owner-link`、`#regen-find-code` 共用 `btn btn--small btn--quiet`。
   - 复制按钮：`#copy-owner-link`、`#copy-find-code` 共用 `btn btn--small btn--compact`。
   - 操作行：两面板共用 `.owner-link-actions`，两按钮与展示框横向排列，宽度按内容/剩余空间分配。
2. 仅「阁主专属链接」面板保留 `#owner-delete`「删除储藏阁」按钮；「储藏阁分享码」面板不包含删除按钮。
3. 阁主身份加载成功后 `#owner-link-display` 填充当前阁主专属链接；调用 `rotateOwnerLink()` 启用新链接后同步更新该展示框。
4. `vault.html` 的 `details.help` 文案为三条消费品语言描述（揭晓日期与封存可见性、送出后不可修改删除、不要写敏感信息），不含「切换谁能写祝福」「审核区」「需要确认的储藏阁」等过时描述，也不含内部实现术语。

## 分支与边界

- `#owner-link-display` 初始 `hidden`，只在阁主视图显示；访客不会看到该输入框的值。
- 展示框 `readonly`，仅用于显示与复制；分享码/阁主链接的实际来源仍为原有 RPC。
- 帮助文案为通用精简版，不再解释阁主设置、确认码、公开开关与链接长度等历史说明；「谁能写祝福」与审核功能本身仍可通过阁主设置使用。
- 未实现项：未删除 `#owner-policy` / `write_policy` / `review` / `confirm_code` 功能链路（等待用户确认是否删除）。
