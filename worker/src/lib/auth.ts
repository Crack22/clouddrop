// 鉴权：文件密码用 PBKDF2（WebCrypto），管理员 Cookie 用 HMAC 签名。
// 前端不做任何权限校验，这里是唯一入口。

const PBKDF2_ITERATIONS = 100_000;

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pbkdf2(password: string, salt: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: PBKDF2_ITERATIONS },
    key,
    256,
  );
  return new Uint8Array(bits);
}

/** 哈希文件密码，返回 base64(盐):base64(派生值)。 */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const derived = await pbkdf2(password, salt);
  return `${toBase64(salt)}:${toBase64(derived)}`;
}

/** 校验文件密码（恒定时间比较）。 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [saltB64, hashB64] = stored.split(":");
  if (!saltB64 || !hashB64) return false;
  const derived = await pbkdf2(password, fromBase64(saltB64));
  return timingSafeEqual(derived, fromBase64(hashB64));
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** SHA-256 十六进制哈希（存删除令牌用）。 */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 生成删除令牌（32 位十六进制）。 */
export function generateDeleteToken(): string {
  const buf = crypto.getRandomValues(new Uint8Array(16));
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- 管理员 Cookie ----
// Cookie 值 = base64url(过期时间戳) + "." + base64url(HMAC-SHA256(ADMIN_TOKEN, 载荷))
// 不落库；改 ADMIN_TOKEN 即全部失效。

export const ADMIN_COOKIE = "clouddrop_admin";
const ADMIN_SESSION_SECONDS = 7 * 86400;

function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): Uint8Array {
  return fromBase64(s.replace(/-/g, "+").replace(/_/g, "/"));
}

async function hmac(secret: string, payload: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return new Uint8Array(sig);
}

export async function makeAdminCookie(adminToken: string, nowSeconds: number): Promise<string> {
  const payload = String(nowSeconds + ADMIN_SESSION_SECONDS);
  const sig = await hmac(adminToken, payload);
  return `${toBase64Url(new TextEncoder().encode(payload))}.${toBase64Url(sig)}`;
}

export async function verifyAdminCookie(
  cookieValue: string | null,
  adminToken: string | undefined,
  nowSeconds: number,
): Promise<boolean> {
  if (!cookieValue || !adminToken) return false;
  const [payloadB64, sigB64] = cookieValue.split(".");
  if (!payloadB64 || !sigB64) return false;
  let payload: string;
  let sig: Uint8Array;
  try {
    payload = new TextDecoder().decode(fromBase64Url(payloadB64));
    sig = fromBase64Url(sigB64);
  } catch {
    return false;
  }
  const expires = Number(payload);
  if (!Number.isFinite(expires) || nowSeconds >= expires) return false;
  const expected = await hmac(adminToken, payload);
  return timingSafeEqual(sig, expected);
}

/** 从请求头里取某个 Cookie。 */
export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return null;
}

/** 校验管理员令牌本身（登录时用，恒定时间）。 */
export function verifyAdminToken(given: string, adminToken: string | undefined): boolean {
  if (!adminToken || !given) return false;
  return timingSafeEqual(new TextEncoder().encode(given), new TextEncoder().encode(adminToken));
}
