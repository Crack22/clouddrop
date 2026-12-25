import { cloudflarePool } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

// 测试在本地 Workers 运行时里跑真实 Worker + D1/R2 模拟
export default defineConfig({
  test: {
    pool: cloudflarePool({
      wrangler: { configPath: "./worker/wrangler.toml" },
      miniflare: {
        bindings: {
          ADMIN_TOKEN: "test-admin-token",
          // 测试里把登录限流阈值调小，方便覆盖 429
          RATE_LIMIT_LOGIN_PER_HOUR: "5",
        },
      },
    }),
  },
});
