// 按 IP 固定窗口限流，状态存 D1（Worker 实例间不共享内存，内存限流无效）。

/** 取客户端 IP：优先 Cloudflare 注入的 CF-Connecting-IP，本地开发回退到 X-Forwarded-For。 */
export function clientIp(request: Request): string {
  return (
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

/**
 * 记一次并判断是否超限。窗口为整点小时。
 * 返回 true 表示允许，false 表示已超限（应回 429）。
 */
export async function checkRateLimit(
  db: D1Database,
  bucket: string,
  ip: string,
  limitPerHour: number,
  nowSeconds: number,
): Promise<boolean> {
  if (limitPerHour <= 0) return true;
  const windowStart = Math.floor(nowSeconds / 3600) * 3600;
  const key = `${bucket}:${ip}:${windowStart}`;
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, count, window_start) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET count = count + 1
       RETURNING count`,
    )
    .bind(key, windowStart)
    .first<{ count: number }>();
  return (row?.count ?? 1) <= limitPerHour;
}
