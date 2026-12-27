# 交接清单：首页与储藏阁脚本职责隔离

本次仅修复 `js/vault.js` 在首页误绑定储藏阁私有元素导致模块中断的问题。页面与样式保持现有结构。

## 可验证行为

- 首页 `index.html`：
  - 「🧧 给朋友送祝福」打开 `#gift-dialog`，入口按钮始终可见。
  - 本机无已记住房间时，「🏮我的祝福储藏阁」打开 `#recover-dialog`；`#register-toggle` 在 label 右侧，`#paste-recover` 在输入框内右侧，打开按钮保留。
  - 本机有已记住房间时，点击跳转到 `vault.html#r=<roomKey>`，首页不出现 `#vault-view`。
  - 十六个介绍格只显示介绍文案，不显示封存数。
- 储藏阁 `vault.html`：
  - `#back-home` 清除本机 `last`/`owner` 状态并回到 `index.html`。
  - 个人阁每格显示「🔒 已封存 n」；`n=0` 使用 `.vault-sealed.is-empty` 低强调样式，`n>0` 使用醒目样式。
  - `wood-frame` 与 `vault-grid` 高度一致，不额外留两行空背景。
  - `#owner-link-row` 与创建成功弹窗都无明文链接输入框，只保留直接复制按钮；复制后按钮显示「√复制成功」，3 秒后恢复。
  - `#owner-delete` 位于「阁主专属链接 / 日常一键打开和管理用，别分享。」文字右侧同一行（随阁主专属行一起只对阁主显示），保留二次确认与删除后回首页。
- 低对比按钮：`#reset-confirm`、`details.help summary`、`#open-calendar` 在弹窗浅底上为深棕字、浅底和清晰红边；`room.html` 的同类按钮有通用兜底样式。

## 边界与未实现项

- 修复依赖 `data-page` 正确取值：`home`、`vault`、`gift`。
- 首页只绑定创建成功弹窗相关按钮；储藏阁独占复制、改名、策略、审核、删除等绑定。
- 线上 Supabase 真实数据未在本交接中验证；本地功能验证使用相同 RPC 形状的桩数据。
- 独立测试 agent 负责最终验收。
