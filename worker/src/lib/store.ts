// D1 元数据存取。对象本体在 R2，键即短链 id。
import type { DropRecord } from "./policy";

export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  ASSETS: Fetcher;
  ADMIN_TOKEN?: string;
  MAX_FILE_SIZE_MB?: string;
  RATE_LIMIT_UPLOAD_PER_HOUR?: string;
  RATE_LIMIT_LOGIN_PER_HOUR?: string;
}

export async function insertDrop(db: D1Database, drop: DropRecord): Promise<void> {
  await db
    .prepare(
      `INSERT INTO drops (id, filename, content_type, size, is_text, created_at, expires_at,
         max_downloads, download_count, password_hash, burn_after_read, delete_token_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      drop.id,
      drop.filename,
      drop.content_type,
      drop.size,
      drop.is_text,
      drop.created_at,
      drop.expires_at,
      drop.max_downloads,
      drop.download_count,
      drop.password_hash,
      drop.burn_after_read,
      drop.delete_token_hash,
    )
    .run();
}

export async function getDrop(db: D1Database, id: string): Promise<DropRecord | null> {
  return db.prepare("SELECT * FROM drops WHERE id = ?").bind(id).first<DropRecord>();
}

export async function deleteDrop(env: Env, id: string): Promise<void> {
  await env.BUCKET.delete(id);
  await env.DB.prepare("DELETE FROM drops WHERE id = ?").bind(id).run();
}

/**
 * 原子递增下载计数：带次数上限条件，超限时不递增并返回 false。
 * 这是并发下载不超次数的关键，不依赖先查后改。
 */
export async function tryConsumeDownload(db: D1Database, id: string): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE drops SET download_count = download_count + 1
       WHERE id = ? AND (max_downloads IS NULL OR download_count < max_downloads)`,
    )
    .bind(id)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

export async function listDrops(db: D1Database, limit = 100, offset = 0): Promise<DropRecord[]> {
  const { results } = await db
    .prepare("SELECT * FROM drops ORDER BY created_at DESC LIMIT ? OFFSET ?")
    .bind(limit, offset)
    .all<DropRecord>();
  return results;
}

export interface Stats {
  total_drops: number;
  total_bytes: number;
  total_downloads: number;
  active_drops: number;
}

export async function getStats(db: D1Database, now: number): Promise<Stats> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS total_drops,
              COALESCE(SUM(size), 0) AS total_bytes,
              COALESCE(SUM(download_count), 0) AS total_downloads,
              COALESCE(SUM(CASE WHEN expires_at > ? THEN 1 ELSE 0 END), 0) AS active_drops
       FROM drops`,
    )
    .bind(now)
    .first<Stats>();
  return row ?? { total_drops: 0, total_bytes: 0, total_downloads: 0, active_drops: 0 };
}
