# 交接文档：移除分享码/链接展示框与浅底 FAQ 配色（20261229）

## 可验证行为

### 1. 阁主两面板移除只读展示框、复制按钮拉长占位
- `vault.html` 中 `#owner-link-display`、`#owner-find-code` 两个只读 `input` 已删除，`.owner-link-display` CSS 同步删除。
- 「阁主专属链接」面板 `.owner-link-actions` 只剩 `#rotate-owner-link`（启用新链接）与 `#copy-owner-link`（🔗 复制阁主链接）；「储藏阁分享码」面板只剩 `#regen-find-code`（启用新码）与 `#copy-find-code`（复制发给好友）。两面板结构、按钮宽高与相对操作行位置一致，仅「阁主专属链接」标题右侧多 `#owner-delete`（删除储藏阁）。
- 复制按钮按 `.owner-link-actions .btn--compact { flex: 1 1 8rem; }` 拉长占满剩余宽度；`.owner-link-actions .btn--quiet { flex: 0 0 6.5rem; }` 使两个「启用*」按钮等宽（104px），两面板按钮起点逐像素对齐，高度统一 40px。
- `#copy-find-code` 复制内容取自 `readStore(STORE_KEYS.find, {})[roomKey]`：`loadFindCode()` 仍调用 `room_owner_get_find_code` 并把返回码写入该存储，不写 DOM；取码为空或接口报错时点击复制按钮提示「未取到分享码，请点「启用新码」重新生成」，不复制空串。
- `#regen-find-code` 调 `room_owner_regenerate_find_code` 后把新码写入同一存储并立即复制；`#copy-owner-link` 与 `rotateOwnerLink()` 仍通过 `ownerCopyLink()` 取当前阁主链接（轮换后更新 `history.replaceState`），不再写展示框。

### 2. 浅底弹窗 FAQ 深红字
- `css/style.css` 新增 `.gift-dialog details.help summary, .gift-dialog details.help summary::marker, .gift-dialog details.help p, .gift-dialog details.help li { color: var(--red-deep); }`，只命中浅米色渐变底（`#fffaf0 → #fff1d6`）送礼弹窗内常见问题，标题、marker 与三条正文均为 `#7a0d12`（`rgb(122, 13, 18)`），与浅底对比清晰。
- `vault.html`、`room.html` 深红底页面的 FAQ 标题与 marker 保持 `--gold-soft`（`#ffd98a`）、正文保持 `rgba(255, 246, 230, 0.82)`；`vault.html` 顶部虚线分隔保留；首页弹窗无虚线上边框。

## 分支 / 边界

| 场景 | 预期结果 |
|---|---|
| 阁主链接进入 `vault.html` | 两面板各 2 个按钮，无 `#owner-link-display` / `#owner-find-code`，复制按钮拉长且几何逐像素一致 |
| 点击 `#copy-find-code`（`room_owner_get_find_code` 返回 `lucky-drum-551`） | 剪贴板为 `lucky-drum-551`，toast「储藏阁分享码已复制」 |
| 点击 `#copy-owner-link` | 剪贴板为 `#r=<roomKey>&k=<ownerKey>&o=1` 阁主链接 |
| 点击 `#regen-find-code`（返回 `fresh-lantern-882`） | 新码写入本机存储并复制到剪贴板；再点 `#copy-find-code` 复制新码 |
| `room_owner_get_find_code` 失败 / 返回空码 | 页面无异常，按钮可见；点复制不写空串，提示重新启用新码 |
| 访客视图（无 `k` 的 `#r=<key>`） | 阁主设置整体隐藏，无报错，页面上不存在展示框 ID |
| `index.html` 送礼弹窗 FAQ | summary / marker / li 均为深红 `#7a0d12`，无虚线上边框 |
| `vault.html` / `room.html` FAQ | 深底浅金/奶白配色不变，`vault.html` 保留虚线上边框 |
| 320 / 390 / 768 / 1280px | 无横向溢出；多日期含封存徽标与多封红包的格子中，`.vault-sealed` 相对格顶偏移一致 |

## 未实现项

- 无展示框后，用户无法直接目视核对当前分享码或阁主链接全文；本轮按反馈仅通过复制按钮提供内容。
- `room_owner_get_find_code` 报错时保留「启用新码」路径，不额外提供错误详情展示（沿用现有 toast 文案）。
