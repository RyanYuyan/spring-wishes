# 春节寄语 · 惊喜祝福红包

把一句祝福封进红包，选好揭晓的日子，发一个链接给朋友或家人。**春节当天点开，才看见你的心意。**

无需注册、无需下载，静态页面由托管服务提供，所有寄语都在链接和你的浏览器里。

> 诚实说明适用边界：这套「寄语编码进链接」的方案适合家庭、小群、一对一送礼。它没有后端数据库和账号，因此不会跨设备同步、没有服务端托管到期、链接丢了就没了，也不适合大规模或需要统一收集的场景。静态托管仍有服务器在提供页面文件，只是不存你的寄语。详细评估见 [PRD.md](PRD.md) 第 7 节。

## 功能

- 🧧 写寄语：称呼、正文（≤1500 字）、署名、五种预设红包主题，或一个输入框自定义主题：手机输入法直接输入「emoji + 空格 + 主题文字」（如 `🎂 生日`），主题文字 ≤8 字，emoji 不计入；超 8 字会拦下并提示。留空则用选中的预设主题。
- 📅 封存到指定日期（默认下一次春节初一），到期前只显示“祝福已封存 + 倒计时”。
- ✨ 到期“点亮祝福”，红包封口翻开、金点烟花，内容优雅揭晓。
- 🔗 复制链接、一键再送一条。
- 🏮 九只福袋：除夕到元宵，点一下按那天口吻起笔。

## 本地运行

无需构建，任意静态服务器即可：

```bash
python3 -m http.server 4180
# 打开 http://127.0.0.1:4180/
```

> 需要 http 环境，因为页面使用 ES Modules（`file://` 下浏览器会拦截模块加载）。

## 自检

```bash
node scripts/self-check.mjs   # 纯逻辑：编解码往返、封存/揭晓、春节日期、主题解析
```

## 目录

```
index.html        首页：欢迎语 / 两个入口 / 16 个祝福储藏阁格子
card.html         红包页：#d= 解析 → 封存或揭晓
room.html         送礼页：粘贴朋友的储藏阁链接，写祝福红包
vault.html        我的祝福储藏阁：注册 / 找回 / 十六格储藏阁 / 阁主管理
css/style.css     红金主题、动画（尊重 prefers-reduced-motion）
js/common.js      编解码、春节日期、主题配置
js/home.js        首页交互
js/card.js        红包页交互
js/envelope.js    红包揭晓组件 + 烟花
js/room-common.js 祝福储藏阁纯逻辑（配置、校验、payload 检查、文案）
js/room.js        送礼页交互（Supabase RPC）
js/vault.js       我的祝福储藏阁页交互（Supabase RPC）
js/room-config.js 祝福储藏阁的 Supabase 地址与公开 key（部署时填写，留空则页面提示未配置）
supabase/migrations/*.sql  建表 + RPC + RLS（按时间戳顺序在 SQL Editor 执行）
supabase/tests/room.sql  数据库集成自检（需本地临时 PostgreSQL，见 README）
scripts/self-check.mjs  无框架自检
vercel.json       静态部署配置
DEPLOY.md         部署与域名说明
```

## 祝福储藏阁（可选，多人一个链接）

`room.html` 是「一个房间链接，多人认领不同日期、一天可写多条祝福，跨设备同步，到期回看」的模式。它需要你自己的 Supabase 免费项目；**没有配置时房间页只显示配置提示，不会假装能用**，`index.html` 的静态单条红包完全不受影响。

### 一次性配置步骤（你来做，agent 不碰你的账号）

1. 建项目：<https://supabase.com> → New project（免费层），记下 Project URL 与 `anon` public key（Project Settings → API）。**不要**把 `service_role` key 放到浏览器或仓库里。
2. 建表：Supabase 控制台 → SQL Editor → 按时间戳顺序把 `supabase/migrations/*.sql` 逐个全文执行一次（都可重复执行）。它们只建私有 schema `room` 和 `public.room_*` 函数，不需要任何 extension。
3. 填配置：在 `js/room-config.js` 里填 `url` 与 `anonKey`（环境变量名可对应 `PUBLIC_SUPABASE_URL` / `PUBLIC_SUPABASE_ANON_KEY`；本项目是纯静态托管，没有构建步骤，所以最终还是写进这个公开的配置文件）。
4. 部署：照常部署到 Vercel（见 [DEPLOY.md](DEPLOY.md)）→ 打开 `/room.html` 创建房间。
5. 可选：Database → Extensions 开 `pg_cron`，按 migration 末尾注释每小时清理过期房间。

> anon key 本来就是公开的；真正的权限边界在 RLS 和 RPC 里。`room-config.js` 留空、填错或填了 `service_role` key 时，页面会明确报错并拒绝工作。

### 数据模型与访问方式

| 表（`room` schema） | 内容 |
| --- | --- |
| `rooms` | 储藏阁：`key_hash` / `owner_hash` / `owner_recovery_hash`（只存 sha256）、标题、日期数组、过期时间 |
| `wishes` | 祝福红包：储藏阁、日期、昵称、正文、`delete_hash`（一次性回执的哈希） |
| `claims` | 认领：每个房间每天一人，`client_key` 保证别人不能覆盖 |
| `rate` | 限流窗口（只存哈希过的 IP 前缀，一天后清理） |

前端**不能直接 SELECT 任何表**，只能用 SQL RPC（`room_create` / `room_read` / `room_claim` / `room_add_wish` / `room_owner_recover` / `room_owner_update` / `room_owner_delete` / `room_owner_set_public`）：

- `room_create(title, days)` → 一次返回 `room_key`、`owner_key` 和 `recovery_phrase`（如 `snowy-bell-42`，均只显示一次）。owner key 与恢复短语都不落库明文，恢复短语只存 sha256。
- `room_read(room_key, owner_key?, view_tokens?)` → 返回平铺的**已揭晓红包列表**（`wishes`）和未揭晓计数（`sealed`，阁主看到总数或按日期数量，其他访客为 null）。未到日期（上海时间零点）时正文整条不返回，连写帖人也看不到；到期后按身份：阁主（owner key 或恢复码）全部；写帖人凭本机回执看自己那条。公开默认关闭，全局匿名推送暂缓。
- `room_add_wish(room_key, day, nickname, text, public?, date_public?)` → 日期属于每个红包，不要求在储藏阁日期目录里；返回 `id` 和一次性 `token`（本机回执）。发出后不可改、不可删；`date_public` 默认 true，表示揭晓前向阁主暴露日期但绝不暴露正文。储藏阁是 approval 写策略时进入 pending，并额外返回一次性 6 位 `confirm_code`（明文只返回这一次，数据库只存 sha256）。
- `room_owner_set_policy(room_key, owner_key, policy)` → 阁主切换写策略：`open`（任何人可写）或 `approval`（需阁主确认）。
- `room_review_wish(room_key, owner_key, code, approve)` → 阁主按 6 位确认码批准或拒绝 pending 红包（一次性状态转移，限速）；响应只有 `{status}`，绝不返回正文。确认码不是阁主凭据：不能登录、不能改储藏阁、不能预览正文。
- `room_writer_set_public(room_key, wish_id, token, public)` → 严格受限：只在红包已揭晓后可用，只能设置 `writer_public`；不能改日期、不能删除、不能改 `date_public`。
- `room_owner_set_public(room_key, owner_key, public)` → 只有阁主可设置储藏阁公开开关；写帖人发出后不能修改。
- `room_claim(room_key, day, nickname, client_key)` → 先到先得，别人抢不走。
- `room_owner_recover(room_key, recovery)` → 用恢复短语解锁阁主视图；失败计入限速（每 IP 10 次/10 分钟、每储藏阁 30 次/小时）。
- `room_owner_update` / `room_owner_delete` → 需要 owner key 或恢复短语；有内容的日期不能删。
- 脏话检测：`room_add_wish` 在服务端权威校验（中英文、空格/点/leetspeak 变体），命中返回通用错误码 `content_blocked`，不回显命中词；前端只是即时提示，可能漏判/误判。

### 安全边界（诚实版）

- 房间 key 在链接的 `#` 片段里：128-bit 以上随机、不可枚举，且浏览器不会把 `#` 之后的片段发给服务器。
- RLS 默认拒绝 + `room` schema 对 anon/authenticated 无任何表权限；`SECURITY DEFINER` 函数固定 `search_path = ''`，参数全部经校验，不存在 SQL 拼接。
- **到期前的内容不是前端隐藏**：API 响应里就没有正文，靠 SQL 的服务器时间判断。
- 传输由 HTTPS 保护，但内容在数据库里是明文：Supabase 管理员、以及能拿到储藏阁链接的人，最终都能看到。**这是给家人朋友的惊喜，不是端到端加密保险箱，别写密码/身份证号。**
- 公开 anon 写入无法做到严格防滥用：现有的是每 IP 每小时 5 个房间、每分钟 20 次写入、每房间 60 次/分钟、每房间 120 条、每天 15 条、正文 ≤1500 字、昵称 ≤20 字。刷量的人换个 IP 就绕过，真正的兜底是项目配额和事后删房间。

### 免费层限制与容量估算

Supabase 免费层常见额度：数据库约 500MB、文件存储 1GB、出站流量约 5GB/月；长期不活跃的项目会被暂停（链接届时打不开），额度用尽后要等下月或升级。

一条祝福约 1–5KB（1500 个汉字约 4.5KB，加索引和行开销）。500MB 粗算可放**约 10 万条以上** 1500 字祝福，或几百万条短祝福——家庭/小群完全够用。8 亿人 × 10 条 × 1500 字的量级约 36–43TB，免费层装不下万分之一，那只作为理论上限参考，见 [PRD.md](PRD.md) 第 7.3 节。

### 本地验证

- `node scripts/self-check.mjs`：前端纯逻辑（payload 形状、配置校验、清洗、错误码）。
- `supabase/tests/room.sql`：真实 PostgreSQL 上以 anon 身份跑 RPC、RLS、注入、限流、容量断言；文件头部有启动临时容器的完整命令。没有 Supabase 项目时这就是 L3 的替代；有真实项目后再用浏览器跑一遍真链路。

### 阁主恢复码与私密凭证（2026-12-18 用户决策）

- 纯匿名：不用注册/邮箱登录；阁主身份靠创建时一次性显示的恢复短语（`adjective-noun-number`，如 `snowy-bell-42`），数据库只存哈希，换设备输入即可解锁阁主视图。
- 发出后的红包：写帖人不可改正文/日期、不可删除，揭晓前看不到正文；被拒红包的草稿与确认码只存在本机 localStorage，清缓存就没了（没有阁码时无法跨设备找回）。
- 旧数据兼容：已有的 `owner_hash`（旧阁主 key）继续有效，旧链接不受影响；`rooms.days` 保留为历史字段，新逻辑以每个红包自己的日期为准。

## 部署到 Vercel

见 [DEPLOY.md](DEPLOY.md)。一句话：导入仓库 → Framework 选 Other → 直接部署，无需构建命令。

## 隐私

寄语内容编码在链接里，拿到链接的人最终都能看到；请勿填写密码、身份证号等敏感信息。

## 常见问题（与页面 FAQ 一致）

- 红包封存到你选的那天，到日子之前只显示“祝福已封存”，看不到内容。
- 链接很长是正常的，转发时请用「复制链接」按钮，不要手选地址栏。
- 请勿在寄语里填写密码、身份证号等敏感信息，拿到链接的人最终都能看到。
