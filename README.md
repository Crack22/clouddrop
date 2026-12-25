# CloudDrop · 云端暂存箱

给自己和小团队用的一次性文件中转/暂存箱：拖文件或粘贴文本 → 得到短链，
支持**密码、过期时间、下载次数限制、阅后即焚**，带管理后台和 CLI，
全部跑在 Cloudflare 免费额度上（Workers + R2 + D1 + Workers Assets + Cron）。

作者：許諾 · 许可证：MIT

<!-- 截图位：部署后把首页截图放这里 -->

## 功能

- 上传文本或文件（默认 ≤ 25 MB，可配置）→ 短链 `/f/<id>`
- 策略：TTL（1h / 1d / 7d / 30d / 自定义秒数）、最大下载次数、可选密码（PBKDF2）、可选阅后即焚
- 下载校验：次数用尽或过期返回 `410`，密码错误返回 `401`，不存在返回 `404`
- 管理后台 `/admin.html`：列表 / 查看 / 删除 / 用量统计，`ADMIN_TOKEN` 登录 + HttpOnly Cookie
- Cron 每小时清理过期对象与记录、旧限流窗口
- 按 IP 速率限制（上传、管理员登录分别计数，阈值可调）
- PWA 前端：手机浏览器可添加到主屏幕，支持拖拽与粘贴上传
- Python 纯标准库 CLI：上传 / 列表 / 删除 / 下载
- 创建者凭上传返回的 `delete_token` 可删除自己的短链

设计取舍见 [docs/THINKING.md](docs/THINKING.md)。

## 本地开发

```bash
npm install
cp worker/.dev.vars.example worker/.dev.vars   # 填本地测试用 ADMIN_TOKEN（不要提交）
npm run db:migrate:local                       # 本地 D1 建表
npm run dev                                    # wrangler dev --local，默认 http://127.0.0.1:8787
npm run typecheck
npm run test                                   # vitest + @cloudflare/vitest-pool-workers
```

## 部署到 Cloudflare

前置：一个 Cloudflare 账号，`npx wrangler login` 登录。

```bash
# 1. 建 R2 bucket 与 D1 数据库
npx wrangler r2 bucket create clouddrop-files
npx wrangler d1 create clouddrop-db
#    把输出的 database_id 填进 worker/wrangler.toml 的 database_id

# 2. 迁移 D1 表结构到远程
npm run db:migrate:remote

# 3. 设置管理员令牌（只进 Worker Secret，不进仓库）
npx wrangler secret put ADMIN_TOKEN -c worker/wrangler.toml

# 4. 部署
npm run deploy
```

部署后得到 `https://clouddrop.<你的子域>.workers.dev`，也可绑自己的域名
（Cloudflare 控制台 Workers → clouddrop → Settings → Domains & Routes）。

可选变量（`worker/wrangler.toml` 的 `[vars]`）：
`MAX_FILE_SIZE_MB`（默认 25）、`RATE_LIMIT_UPLOAD_PER_HOUR`（默认 60）、
`RATE_LIMIT_LOGIN_PER_HOUR`（默认 20）。Cron 已在 wrangler.toml 里配好（每小时清理）。

打 tag（`v*`）时 GitHub Actions 会自动部署，需要在仓库 Secrets 里配
`CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID`；不配则只有测试 CI。

## CLI

```bash
export CLOUDDROP_SERVER=https://你的域名
python3 cli/clouddrop.py upload ./文件.zip --ttl 1d --password 1234 --max-downloads 3
python3 cli/clouddrop.py upload --text "一段文本" --burn
python3 cli/clouddrop.py download <id> --password 1234 -o 输出文件
python3 cli/clouddrop.py delete <id> --delete-token <上传时返回的令牌>
CLOUDDROP_ADMIN_TOKEN=xxx python3 cli/clouddrop.py list
CLOUDDROP_ADMIN_TOKEN=xxx python3 cli/clouddrop.py delete <id>
```

## API 一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/upload` | multipart（`file` 或 `text`，加 `ttl`/`max_downloads`/`password`/`burn_after_read`）或 JSON（`text` 等字段）；返回短链与 `delete_token` |
| GET | `/api/f/<id>` | 公开元信息（文件名/大小/过期/是否需密码） |
| GET | `/api/f/<id>/download` | 下载；密码走请求头 `X-Drop-Password`；410 过期/用尽，401 密码错 |
| DELETE | `/api/f/<id>` | 创建者删除，请求头 `X-Delete-Token` |
| POST | `/api/admin/login` | JSON `{token}`，成功写 HttpOnly Cookie |
| POST | `/api/admin/logout` | 退出登录 |
| GET | `/api/admin/drops` | 管理员列表 |
| GET/DELETE | `/api/admin/drops/<id>` | 管理员查看/删除 |
| GET | `/api/admin/stats` | 用量统计 |
| GET | `/api/health` | 健康检查 |

## 安全说明

- 鉴权只认后端：前端不做权限校验，CLI 与浏览器走同一条校验路径。
- 文件密码用 WebCrypto PBKDF2-HMAC-SHA256（10 万次迭代、随机盐）存储，不存明文。
- 管理员令牌只存在 Worker Secret；Cookie 为 HMAC 签名 + HttpOnly，改令牌即全部失效。
- 下载响应带 `attachment` 与 `nosniff`，上传的 HTML 不会在本站域名下被当页面执行。
- 短链 id 是随机 10 位字母数字，但它本身不是权限凭证：敏感内容请叠加密码与短 TTL。
- 仓库不含任何密钥；本地 `.dev.vars` 已 gitignore。

## 成本说明

默认配置按 Cloudflare 免费套餐设计：Workers 每日请求、R2 存储（10 GB 量级）、
D1 读写都有免费额度，个人与小团队自用通常零成本。额度政策以
[Cloudflare 官方定价页](https://developers.cloudflare.com/workers/platform/pricing/) 为准；
单文件上限默认 25 MB 也是为免费额度留余量，付费套餐可在变量里调大
（仍受 Workers 请求体上限约束）。

## 已知限制

- 不做分片/断点续传，超上限文件直接拒绝（413）。
- 无账号体系：谁拿到短链谁就能下（除非设密码），删除靠 delete_token 或管理员。
- 限流是固定窗口（整点小时），不是精确令牌桶。
- 阅后即焚在首次成功下载后删除；下载中途断网也算已焚。

## 免责声明

本项目按 MIT 许可证提供，不对数据丢失、链接泄露等后果负责。
请勿用它传输违法内容；自部署者对自己实例上的内容负责。
