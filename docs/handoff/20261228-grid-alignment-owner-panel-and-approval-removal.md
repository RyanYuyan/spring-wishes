# 交接文档：十六格封存徽标对齐、阁主设置两面板统一与审核模块清理（20261228）

## 一、可验证行为

### 1. 十六格储藏阁「🔒 已封存 N」徽标对齐
- `.vault-cell-head` 固定最小高度 `1.75rem`（`align-items: center`），消除 26px 日期标题与 20px「腊月二十三」等 split 标题之间的高度差。
- `js/vault.js` 的 `renderGrid()` 在插入红包卡 / 横向滑轨之前，先于 `.vault-cell-head` 之后插入 `.vault-sealed`，避免多封红包把徽标顶到下一行。
- 所有含封存徽标的格子满足 `sealed.getBoundingClientRect().top - cell.getBoundingClientRect().top` 完全相等（像素级一致）；320/390/768/1280px 下文档、网格与格子均无横向溢出。
- 访客视角 16 格蒙皮、无封存徽标；首页 `index.html` 16 格样板保持原样。

### 2. 阁主专属链接与分享码两面板一致
- `vault.html` 中两面板改用相同结构：`.owner-link-head > .owner-link-text > label + p.hint` + `.owner-link-actions > button + input.owner-link-display + button`；仅「阁主专属链接」标题右侧多 `#owner-delete`（删除储藏阁）。
- `css/style.css` 统一 label 字号 `0.92rem`/字重 700/颜色 `#ffe9c2`、hint 字号 `0.82rem`/字重 400/颜色 `rgba(255,233,194,0.8)`、操作行横排 `gap: 0.5rem`、按钮与输入框高度 `2.5rem`；移除 `.note--settings` 的 `rotate(0.2deg)` 以免子像素取整造成高度差异。
- 无 `#owner-delete` 的面板由 `:has(#owner-delete)` 规则补齐同样的文字区宽度，使两面板在窄屏也逐像素对齐（含 label/hint/按钮/输入框的 computed font-size、height、padding、color 与相对 `.owner-tab-panel` 的纵向偏移一致）。
- 显隐联动：`#owner-panel` 的 tab 显隐由 `syncOwnerTabs()` 控制；`loadFindCode()` 只切换 `.owner-link-actions > *` 的 `hidden`。切到「分享码」显示「启用新码 / 分享码输入框 / 复制发给好友」三个控件，切到其他 tab 隐藏；取码 RPC 失败时仍显示「启用新码」且分享码输入框为空。

### 3. 审核 / 确认码模块前端清理
- 阁主设置 tab 数量为 3：「阁主专属链接」「储藏阁名」「分享码」，无 `#owner-policy`、`#review-form`、`#review-code`，也无「谁能给我写祝福」审核入口。
- `js/vault.js` 不再包含 `reviewVisible()`、`syncPolicyLabel()`、`syncReviewVisibility()`、`#owner-policy` change 与 `#review-form` submit 监听、renderOwner 策略赋值。
- `js/room.js` 送礼提交后无论后端返回 `status === 'pending'` 还是 `approved`，都走普通送出成功 toast「祝福已送出。揭晓前看不到内容」，不保存 pending 草稿、不显示确认码或「等阁主确认」；`renderDrafts()` 过滤掉 `status === 'pending'` 的旧草稿（仍展示 `rejected` 等历史草稿），并保留三处计数徽标修复（`#to-count` / `#from-count` / `#subject-count`）。
- `css/style.css` 删除仅服务审核的 `.review-*`、`.btn--approve`、`.btn--reject`、`.review-count`、`.owner-tab-panel[data-panel="owner-policy"]`、`.io-*` 等样式。
- `scripts/self-check.mjs` 删除 `reviewVisible` 断言；FAQ 三页各 3 条文案未修改。
- `js/room-common.js` 保留 `write_policy` 宽松校验，后端 RPC 与数据库迁移不动。

## 二、分支 / 边界与验证方式（供独立测试构造）

| 场景 | 输入 / 条件 | 预期 |
|---|---|---|
| 封存徽标 | 阁主视图，16 天中多天含封存与多封红包卡 | 全部 `.vault-sealed` 相对格顶偏移相同；320/390/768/1280px 无横向溢出 |
| 两面板一致 | 同时测量两个 `.owner-tab-panel` 的 label / hint / 按钮 / 输入框 | computed font-size、height、padding、color、相对面板 top 全一致 |
| 面板显隐 | 点击「分享码」tab，再切「储藏阁名」tab | 前者显示三个控件，后者 `#owner-panel` 隐藏 |
| 取码 RPC 失败 | `room_owner_get_find_code` 返回 error | 显示「启用新码」按钮，分享码输入框为空 |
| 审核 UI 清理 | 检查 `#owner-tabs .owner-tab`、`#owner-policy`、`#review-form` | 3 个 tab；审核相关节点数量为 0 |
| pending 返回 | mock `room_add_wish` 返回 `status: 'pending', confirm_code: 'AB23CD'` | toast 为普通送出提示，localStorage 不写入 pending 草稿，页面无确认码 |
| 历史 pending 草稿 | localStorage `spring-wishes.room.drafts.v1` 预置 `status: 'pending'` 与 `status: 'rejected'` | pending 不渲染，无确认码与「等阁主确认」，rejected 仍显示 |
| FAQ / 计数 | 首页、vault.html、room.html | 各 3 条 FAQ；送礼表单计数徽标随输入更新 |

## 三、未实现项
- 后端 Supabase RPC（`room_owner_set_policy`、`room_review_wish`、`room_add_wish` 的 `pending` / `confirm_code` 返回）与数据库迁移未修改；历史 pending 草稿仅从渲染层过滤，不清理老用户 localStorage 中的遗留数据。
- `js/room-common.js` 仍保留 6 位确认码相关的通用工具函数与错误文案常量（无前端调用入口，避免影响旧数据校验）。
