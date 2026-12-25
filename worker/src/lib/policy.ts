// 策略判定纯函数：不碰 IO，只根据记录与当前时间下结论，方便单测。

export interface DropRecord {
  id: string;
  filename: string;
  content_type: string;
  size: number;
  is_text: number;
  created_at: number;
  expires_at: number;
  max_downloads: number | null;
  download_count: number;
  password_hash: string | null;
  burn_after_read: number;
  delete_token_hash: string;
}

export type PolicyVerdict =
  | { ok: true }
  | { ok: false; status: 410; reason: "expired" | "exhausted" }
  | { ok: false; status: 401; reason: "password_required" };

/**
 * 下载前的策略判定（密码是否正确由调用方校验后传入 passwordOk）。
 * 顺序：先过期/次数（410，链接已死），再密码（401，还可重试）。
 */
export function checkDownloadPolicy(
  drop: Pick<DropRecord, "expires_at" | "max_downloads" | "download_count" | "password_hash">,
  now: number,
  passwordOk: boolean,
): PolicyVerdict {
  if (now >= drop.expires_at) return { ok: false, status: 410, reason: "expired" };
  if (drop.max_downloads !== null && drop.download_count >= drop.max_downloads) {
    return { ok: false, status: 410, reason: "exhausted" };
  }
  if (drop.password_hash !== null && !passwordOk) {
    return { ok: false, status: 401, reason: "password_required" };
  }
  return { ok: true };
}

/** TTL 选项（秒）；自定义秒数由调用方校验范围后直接用。 */
export const TTL_PRESETS: Record<string, number> = {
  "1h": 3600,
  "1d": 86400,
  "7d": 7 * 86400,
  "30d": 30 * 86400,
};

export const MIN_TTL_SECONDS = 60;
export const MAX_TTL_SECONDS = 90 * 86400;

/** 解析 TTL：接受预设名或秒数字符串，非法返回 null。 */
export function parseTtl(raw: string | null | undefined): number | null {
  if (!raw) return TTL_PRESETS["1d"];
  if (raw in TTL_PRESETS) return TTL_PRESETS[raw];
  const n = Number(raw);
  if (!Number.isInteger(n) || n < MIN_TTL_SECONDS || n > MAX_TTL_SECONDS) return null;
  return n;
}

/** 解析最大下载次数：空表示不限，非法返回 undefined（与 null 区分）。 */
export function parseMaxDownloads(raw: string | null | undefined): number | null | undefined {
  if (raw === null || raw === undefined || raw === "" || raw === "0") return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 100000) return undefined;
  return n;
}

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

/** 生成短链 id（默认 10 位）。random 可注入以便测试。 */
export function generateId(length = 10, random: () => number = Math.random): string {
  let out = "";
  const buf = new Uint8Array(length);
  if (random === Math.random) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < length; i++) out += ID_ALPHABET[buf[i] % ID_ALPHABET.length];
    return out;
  }
  for (let i = 0; i < length; i++) out += ID_ALPHABET[Math.floor(random() * ID_ALPHABET.length)];
  return out;
}

/** id 格式校验，避免拿任意路径打数据库。 */
export function isValidId(id: string): boolean {
  return /^[A-Za-z0-9]{6,32}$/.test(id);
}
