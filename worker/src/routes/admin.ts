// 管理后台 API：ADMIN_TOKEN 登录换 HttpOnly Cookie，未登录一律 401。
import {
  ADMIN_COOKIE,
  makeAdminCookie,
  readCookie,
  verifyAdminCookie,
  verifyAdminToken,
} from "../lib/auth";
import { checkRateLimit, clientIp } from "../lib/limits";
import { isValidId } from "../lib/policy";
import { deleteDrop, getDrop, getStats, listDrops, type Env } from "../lib/store";
import { json } from "./upload";

async function requireAdmin(request: Request, env: Env): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  return verifyAdminCookie(readCookie(request, ADMIN_COOKIE), env.ADMIN_TOKEN, now);
}

export async function handleAdminLogin(request: Request, env: Env): Promise<Response> {
  const now = Math.floor(Date.now() / 1000);
  const limit = Number(env.RATE_LIMIT_LOGIN_PER_HOUR ?? "20");
  if (!(await checkRateLimit(env.DB, "login", clientIp(request), limit, now))) {
    return json({ error: "登录尝试太频繁，请稍后再试" }, 429);
  }
  if (!env.ADMIN_TOKEN) return json({ error: "服务端未设置 ADMIN_TOKEN" }, 503);
  const data = (await request.json().catch(() => null)) as { token?: string } | null;
  if (!data?.token || !verifyAdminToken(data.token, env.ADMIN_TOKEN)) {
    return json({ error: "令牌不正确" }, 401);
  }
  const cookie = await makeAdminCookie(env.ADMIN_TOKEN, now);
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return json({ ok: true }, 200, {
    "Set-Cookie": `${ADMIN_COOKIE}=${cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 86400}${secure}`,
  });
}

export async function handleAdminLogout(): Promise<Response> {
  return json({ ok: true }, 200, {
    "Set-Cookie": `${ADMIN_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
  });
}

export async function handleAdminList(request: Request, env: Env): Promise<Response> {
  if (!(await requireAdmin(request, env))) return json({ error: "未登录" }, 401);
  const url = new URL(request.url);
  const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") ?? "100") || 100));
  const offset = Math.max(0, Number(url.searchParams.get("offset") ?? "0") || 0);
  const drops = await listDrops(env.DB, limit, offset);
  // 列表不回哈希字段
  return json({
    drops: drops.map(({ password_hash, delete_token_hash, ...rest }) => ({
      ...rest,
      has_password: password_hash !== null,
    })),
  });
}

export async function handleAdminGet(request: Request, id: string, env: Env): Promise<Response> {
  if (!(await requireAdmin(request, env))) return json({ error: "未登录" }, 401);
  if (!isValidId(id)) return json({ error: "链接不存在" }, 404);
  const drop = await getDrop(env.DB, id);
  if (!drop) return json({ error: "链接不存在" }, 404);
  const { password_hash, delete_token_hash, ...rest } = drop;
  return json({ ...rest, has_password: password_hash !== null });
}

export async function handleAdminDelete(request: Request, id: string, env: Env): Promise<Response> {
  if (!(await requireAdmin(request, env))) return json({ error: "未登录" }, 401);
  if (!isValidId(id)) return json({ error: "链接不存在" }, 404);
  const drop = await getDrop(env.DB, id);
  if (!drop) return json({ error: "链接不存在" }, 404);
  await deleteDrop(env, id);
  return json({ ok: true, id });
}

export async function handleAdminStats(request: Request, env: Env): Promise<Response> {
  if (!(await requireAdmin(request, env))) return json({ error: "未登录" }, 401);
  const now = Math.floor(Date.now() / 1000);
  return json(await getStats(env.DB, now));
}
