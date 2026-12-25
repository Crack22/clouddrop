// 让 cloudflare:test 的 env 带上本项目的绑定类型
import type { Env as AppEnv } from "./lib/store";

declare global {
  namespace Cloudflare {
    interface Env extends AppEnv {}
  }
}

export {};
