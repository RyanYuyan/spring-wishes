# 交接：信件排版 / 公开开关搬家 / 主题 / 多红包堆叠 / 离开储藏阁 / 找寻码兼容

## 可验证行为

### 1. 公开开关文案与位置
- 信纸弹窗里，写帖人本人的红包开关文案是「半匿名公开分享」，下方说明：「开启后，将会隐藏发送者与接收者称谓，但会公开分享给其他人。」（另加一句说明阁主也需同意）。
- 信纸里不再有整阁公开开关（`#letter-owner-row` / `#letter-owner-public` 已删除）。
- 整阁公开开关 `#owner-public` 在 `#settings-note` 的 `#owner-panel` 里，与 `#owner-policy`（谁能写祝福）同一行（`.row-2`，窄屏上下排列）。
- `js/vault.js` 的 `openLetter` 不再读写 owner 开关；`togglePublic` 成功后同步 `#owner-public` 状态。

### 2. 信件头部称呼
- 收件人只显示名字（`room.wishes.nickname`），不再有「写给 / 的祝福」。
- 寄件人从正文末尾 `> —— 名字` 解析（`splitLetter`），显示为右对齐的「来自 名字」；解析不到则整行隐藏。
- 解析成功后正文不再重复显示该署名行。
- 数据库无署名列，未改 schema。

### 3. 主题
- `#gift-form`（index.html / vault.html / room.html）新增 `#subject`：required、maxlength 30、placeholder「一句祝福的标题」。
- 送出时正文为 `# 主题\n\n寄语\n\n> —— 署名`；数据库无主题列。
- 渲染时 `splitLetter` 抽出主题显示为 `.letter-subject`：衬线、800 加粗、金色→深红渐变、32px（1280 视口）。
- 收件人 `.letter-who-name` 20.8px、加粗倾斜；寄件人 `.letter-from` 加粗倾斜；正文 16.8px。
- 全部 DOM + textContent，无 innerHTML 拼接。
- 旧数据（无主题 / 无署名）照常当正文显示。

### 4. 多红包堆叠
- `ab.html`：纯静态对比页，含「≤1 封」正常态、方案 A（错位堆叠 + 「还有 N 封」）、方案 B（扇形展开）。
- `js/vault.js` 的 `renderGrid` 已实装方案 A：一天 >1 封时 `.vault-packets.is-stack`，第一封在最上层完整可点，其余错位露边且 `inert`；点「还有 N 封」展开成一行（`is-open`），每封都可点。

### 5. 离开储藏阁与入口按钮
- `#switch-vault`：清 `STORE_KEYS.last`、内存 `roomKey` / `ownerSecret`，直接跳 `index.html`。
- `rememberedRoomKey()` 只读 `STORE_KEYS.last`，不再回退读 `STORE_KEYS.owner`。离开后再点「🏮我的祝福储藏阁」必弹 `#recover-dialog`。
- 用阁主链接打开仍直接进阁（`#r=…&k=…&o=1`）。
- 入口按钮文字无多余空格：`.vault-entry-actions > .btn` 的 `gap` 改为 `0`，HTML 两个按钮之间的空白去掉。1280/768/390/320/260 测得两段间隙均为 0px；压窄到 96px 时仍在两个 `.btn-seg` 之间换行（`.btn-seg { white-space: nowrap; }` 保留）。

### 6. 好友找寻码前端兼容
- `js/room-common.js`：新增 `ROOM_KEY_SHAPE`、`normalizeFindCode`、`cleanRoomRef`。
  - `#r=` 接受 32 位十六进制 key 或 adjective-noun-number 找寻码（归一化与服务端 `room.recovery_norm` 一致）。
  - 阁主凭证（`k`）仍然只认 32–64 位十六进制，找寻码不能升级成阁主权限（`parseOwnerHash` 的 r 仅认 32 位 key）。
- `js/vault.js`：`rememberedRoomKey`、`room_find_by_code` 返回值都用 `cleanRoomRef`；`vaultUrl` 只在 32 位 key 上带阁主凭证。
- `cleanToken` 未改：它只用于写帖人回执（32 位十六进制），不用于 #r=。

## 分支 / 边界
- 找寻码视图是只读好友视图；数据库迁移 `20261223000200_find_by_code.sql` 由另一个 agent 负责，未部署前用找寻码打开会显示「储藏阁不存在或已过期」。
- 找寻码带 `&o=1` 时只是分享视图，不带阁主凭证。

## 未实现项
- 未新增数据库列（主题 / 署名都编码进正文）。
- `ab.html` 的「还有 N 封」用内联 onclick 演示；真实交互在 vault.js。
