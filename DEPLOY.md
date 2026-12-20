# 部署到 Vercel（全部免费）

## 方式 A：网页导入（推荐，零命令行）

1. 把仓库推到 GitHub（见下）。
2. 打开 <https://vercel.com/new>，用 GitHub 登录，选这个仓库。
3. Framework Preset 选 **Other**；Build Command 留空；Output Directory 留 `.`（`vercel.json` 已写好）。
4. 点 Deploy，约 30 秒后得到 `https://<项目名>.vercel.app`。

## 方式 B：命令行

```bash
npm i -g vercel      # 或用 npx vercel
vercel login         # 需要你自己登录，本机当前没有有效的 Vercel 凭据
vercel               # 预览部署
vercel --prod        # 正式部署
```

## 推送到 GitHub

```bash
gh repo create spring-wishes --private --source=. --push   # 或 --public
```

## 免费的 vercel.app 域名候选

以下只是**建议的名字**，是否被占用需要在 Vercel 创建项目时确认：

1. `spring-wishes.vercel.app`（项目名同名，最稳妥）
2. `hongbao-wishes.vercel.app`
3. `chunjie-wishes.vercel.app`
4. `fu-bao.vercel.app`
5. `xin-nian-kuai-le.vercel.app`

改名即可在 Vercel 项目 Settings → Domains 里调整。

## 绑定自己的域名（需要花钱）

`vercel.app` 子域名免费，但**自定义域名本身不是免费的**，需要你自己去购买（常见注册商如阿里云、腾讯云、Namesilo、Cloudflare Registrar，`.com` 通常每年几十到一百多元）：

1. 先买好域名。
2. Vercel 项目 → Settings → Domains → Add，输入域名。
3. 按提示到域名注册商处添加记录：
   - 根域名：`A` 记录指向 `76.76.21.21`（以 Vercel 页面实时提示为准）。
   - `www` 子域名：`CNAME` 指向 `cname.vercel-dns.com`。
4. 等待 DNS 生效（几分钟到几小时），Vercel 会自动签发 HTTPS 证书。
