// CloudDrop 入口：路由分发 + Cron 清理。静态前端由 Workers Assets 托管。
import { cleanupExpired } from "./lib/cleanup";
import type { Env } from "./lib/store";
import {
  handleAdminDelete,
  handleAdminGet,
  handleAdminList,
  handleAdminLogin,
  handleAdminLogout,
  handleAdminStats,
} from "./routes/admin";
import { handleDownload, handleMeta, handleSelfDelete } from "./routes/download";
import { handleUpload, json } from "./routes/upload";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    try {
      // 健康检查
      if (path === "/api/health") {
        const maxMb = Number(env.MAX_FILE_SIZE_MB ?? "25");
        return json({
          ok: true,
          service: "clouddrop",
          max_file_size_mb: Number.isFinite(maxMb) && maxMb > 0 ? maxMb : 25,
        });
      }

      // 上传
      if (path === "/api/upload" && method === "POST") return handleUpload(request, env);

      // 短链：GET /f/<id> 给前端下载页（静态页带 id 参数），
      // 真正下载走 /api/f/<id>/download，避免静态资源与 API 混杂。
      const pageMatch = path.match(/^\/f\/([A-Za-z0-9]+)$/);
      if (pageMatch && method === "GET") {
        const pageUrl = new URL("/download.html", url.origin);
        pageUrl.searchParams.set("id", pageMatch[1]);
        return env.ASSETS.fetch(new Request(pageUrl, request));
      }

      const metaMatch = path.match(/^\/api\/f\/([A-Za-z0-9]+)$/);
      if (metaMatch && method === "GET") return handleMeta(metaMatch[1], env);
      if (metaMatch && method === "DELETE") return handleSelfDelete(request, metaMatch[1], env);

      const dlMatch = path.match(/^\/api\/f\/([A-Za-z0-9]+)\/download$/);
      if (dlMatch && (method === "GET" || method === "POST")) {
        return handleDownload(request, dlMatch[1], env);
      }

      // 管理后台（单独命名空间，未登录 401）
      if (path === "/api/admin/login" && method === "POST") return handleAdminLogin(request, env);
      if (path === "/api/admin/logout" && method === "POST") return handleAdminLogout();
      if (path === "/api/admin/drops" && method === "GET") return handleAdminList(request, env);
      if (path === "/api/admin/stats" && method === "GET") return handleAdminStats(request, env);
      const adminMatch = path.match(/^\/api\/admin\/drops\/([A-Za-z0-9]+)$/);
      if (adminMatch && method === "GET") return handleAdminGet(request, adminMatch[1], env);
      if (adminMatch && method === "DELETE") return handleAdminDelete(request, adminMatch[1], env);

      if (path.startsWith("/api/")) return json({ error: "接口不存在" }, 404);

      // 其余交给静态资源（首页、管理页、PWA 文件）
      return env.ASSETS.fetch(request);
    } catch (err) {
      console.error("处理请求失败", err);
      return json({ error: "服务器内部错误" }, 500);
    }
  },

  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    const now = Math.floor(Date.now() / 1000);
    const removed = await cleanupExpired(env, now);
    console.log(`Cron 清理完成，删除 ${removed} 条过期/用尽记录`);
  },
};
