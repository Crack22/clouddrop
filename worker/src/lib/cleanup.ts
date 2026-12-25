// Cron 清理：回收过期/用尽对象的存储。校验不依赖这里，下载时当场判定。
import type { Env } from "./store";

/** 清理过期记录、次数用尽记录与旧限流窗口，返回删除的短链条数。 */
export async function cleanupExpired(env: Env, nowSeconds: number): Promise<number> {
  const { results } = await env.DB.prepare(
    `SELECT id FROM drops
     WHERE expires_at <= ?
        OR (max_downloads IS NOT NULL AND download_count >= max_downloads)
     LIMIT 500`,
  )
    .bind(nowSeconds)
    .all<{ id: string }>();

  for (const { id } of results) {
    await env.BUCKET.delete(id);
    await env.DB.prepare("DELETE FROM drops WHERE id = ?").bind(id).run();
  }

  // 限流窗口只保留最近两小时
  await env.DB.prepare("DELETE FROM rate_limits WHERE window_start < ?")
    .bind(nowSeconds - 7200)
    .run();

  return results.length;
}
