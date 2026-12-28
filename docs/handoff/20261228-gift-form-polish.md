# 交接清单：写祝福表单四项微调

## 可验证行为

### 1. 「🧧 封存祝福」与上方间隔减半
- 三处写祝福表单（`index.html` 与 `vault.html` 的 `#gift-dialog`、`room.html` 独立送礼页）中，`#submit-confirm` 与上方揭晓日期字段的间距一致，均为上半间距减半后的数值（实测约 43px，含字段自身下边距与表单动作区上边距）。
- 三页均使用共享样式 `css/style.css` 的 `.gift-dialog .form-actions` 与 `.gift-dialog #submit-confirm`。

### 2. 常见问题：默认展开、无边框、点击标题可折叠、统一文案
- 三页的 `details.help` 均带 `open`，载入即展开。
- 三页的常见问题文案完全一致，均为以下三条：
  - 揭晓日期很重要。红包在揭晓之前任何人无法看到具体内容。
  - 红包送出后不能修改、删除，请检查无误后再送出。
  - 请不要写密码、身份证号等敏感信息。
- `details.help` 无外框、无背景色、无内边距视觉边框；`vault.html` 常见问题保留一条顶部虚线分隔。
- 点击 `summary`「常见问题与安全说明」可折叠，再次点击可展开。

### 3. 四个字段的字数限制提示，标题同行右侧顶格
- 称呼 `#to`：`0/20` → `#to-counter`；署名 `#from`：`0/20` → `#from-counter`；主题 `#subject`：`0/30` → `#subject-counter`；寄语 `#text`：`0/1500` → `#counter`。
- 四个计数均为 `xx/xx` 格式（无空格），位于各自 `<label>` 同一行的右侧顶格（`.field-label-row`），与标题底部对齐。
- 输入时实时更新；清空表单、送出成功、草稿恢复后计数同步刷新。
- 上限与 `js/common.js` 校验常量一致：`MAX_NAME = 20`、`MAX_SUBJECT = 30`、`MAX_TEXT = 1500`；接近上限时与原有一致地变为警示色。
- 主题 `#subject`（祝福标题输入框）保留，未被删除。

### 4. 两个底部控件去阴影，三处共享样式与逻辑
- 「🧧 封存祝福」（`#submit-confirm`）与清空滑块（`#gift-reset-slide` 及其 `.gift-reset-slide-thumb`）的 `box-shadow` 均为 `none`。
- `room.html` 独立送礼页原先是普通「🧹 清空」按钮，现与两处弹窗统一改为 `#gift-reset-slide` 2 秒滑动确认清空，复用 `js/room.js` 的 `setupGiftResetSlide()` 与 `js/room-common.js` 的 `slideRatio` / `slideDone`。
- 三处 `#gift-form` 字段结构、计数、常见问题区块与封存按钮间距一致；好友视角（首页访客弹窗、独立送礼页）与阁主视角（储藏阁送礼弹窗）看到的送礼表单内容相同。
- 送出链路、封存预览、草稿恢复与校验错误提示均沿用 `js/room.js` 共享逻辑。

## 分支 / 边界

- **默认日期与草稿恢复**：`updateCounter()` 在模块加载后与各字段 `input`、`form reset`、草稿恢复、送出清空时调用，计数不会停留在旧值。
- **字符计数**：按 Unicode 码点 `[...value].length` 统计，与现有长度校验一致。
- **清空滑块**：需滑到右侧并保持 2 秒才清空表单与本机草稿；两处弹窗与独立送礼页行为相同。
- **阁主视图其他折叠项**：`#settings-note`「阁主设置」仍独立存在，默认展开样式不受 `details.help` 改动影响。
- **储藏阁主视图常见问题**：`vault.html` 的 `#vault-view details.help` 与送礼弹窗 `details.help` 使用同一份文案与默认展开状态。
- **用户可见文案**：三页表单、常见问题与计数提示均为消费品语言，不含内部实现词。

## 未实现项

- 未改动后端数据结构、接口签名与数据库校验规则。
- 未把三页 `#gift-form` 的 HTML 抽成模板或动态渲染，仍为静态 HTML + 共享 `css/style.css` / `js/room.js`。
- `room.html` 的 `#gift-link` 标签仍为「对方的祝福储藏阁链接」，两处弹窗为「对方的祝福储藏阁链接或分享码」（原有文案差异，非本轮需求）。
