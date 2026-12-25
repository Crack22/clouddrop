-- CloudDrop 元数据表：短链、策略与下载计数
CREATE TABLE IF NOT EXISTS drops (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  is_text INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  max_downloads INTEGER,          -- NULL 表示不限次数
  download_count INTEGER NOT NULL DEFAULT 0,
  password_hash TEXT,             -- PBKDF2，格式 base64(盐):base64(派生值)，NULL 表示无密码
  burn_after_read INTEGER NOT NULL DEFAULT 0,
  delete_token_hash TEXT NOT NULL -- 删除令牌的 SHA-256 哈希（十六进制）
);
CREATE INDEX IF NOT EXISTS idx_drops_expires ON drops (expires_at);

-- 按 IP 固定窗口限流
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,           -- 形如 upload:<ip>:<窗口起始小时>
  count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL
);
