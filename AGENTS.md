# AGENTS.md

CloudDrop：Cloudflare Workers + R2 + D1 的一次性文件中转。作者 許諾。

## 约定

- 注释与文档用简体中文；小步提交，commit message 简短中性。
- 策略判定是纯函数（`worker/src/lib/policy.ts`），改策略先改单测。
- 鉴权只在后端：前端（`web/`）不做权限校验。
- 仓库不放密钥：`ADMIN_TOKEN` 走 wrangler secret，本地走 `worker/.dev.vars`。
- 改完跑 `npm run typecheck` 与 `npm run test`，全绿再提交。
- 前端是静态文件，改 `web/*.js` 后用 `node --check` 过一遍语法。
