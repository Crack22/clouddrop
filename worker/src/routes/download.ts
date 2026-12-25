// 下载与自助删除：策略校验在这里当场完成。
// 过期/次数用尽 -> 410；密码缺失或错误 -> 401；不存在 -> 404。
import { sha256Hex, timingSafeEqual, verifyPassword } from "../lib/auth";
import { checkDownloadPolicy, isValidId } from "../lib/policy";
import { deleteDrop, getDrop, tryConsumeDownload, type Env } from "../lib/store";
import { json } from "./upload";

/** 公开元信息（不含哈希），前端下载页用它决定要不要密码框。 */
export async function handleMeta(id: string, env: Env): Promise<Response> {
  if (!isValidId(id)) return json({ error: "链接不存在" }, 404);
  const drop = await getDrop(env.DB, id);
  if (!drop) return json({ error: "链接不存在或已被删除" }, 404);
  const now = Math.floor(Date.now() / 1000);
  const verdict = checkDownloadPolicy(drop, now, true);
  if (!verdict.ok && verdict.status === 410) {
    return json({ error: verdict.reason === "expired" ? "链接已过期" : "下载次数已用尽" }, 410);
  }
  return json({
    id: drop.id,
    filename: drop.filename,
    size: drop.size,
    is_text: drop.is_text === 1,
    expires_at: drop.expires_at,
    max_downloads: drop.max_downloads,
    download_count: drop.download_count,
    burn_after_read: drop.burn_after_read === 1,
    has_password: drop.password_hash !== null,
  });
}

export async function handleDownload(request: Request, id: string, env: Env): Promise<Response> {
  if (!isValidId(id)) return json({ error: "链接不存在" }, 404);
  const drop = await getDrop(env.DB, id);
  if (!drop) return json({ error: "链接不存在或已被删除" }, 404);

  const now = Math.floor(Date.now() / 1000);
  // 先判过期/次数（410 优先于密码），再验密码
  const pre = checkDownloadPolicy(drop, now, true);
  if (!pre.ok) {
    return json({ error: pre.reason === "expired" ? "链接已过期" : "下载次数已用尽" }, 410);
  }
  if (drop.password_hash) {
    const given =
      request.headers.get("X-Drop-Password") ||
      new URL(request.url).searchParams.get("password") ||
      "";
    if (!given || !(await verifyPassword(given, drop.password_hash))) {
      return json({ error: "密码不正确" }, 401);
    }
  }

  // 原子扣次数，并发下不超限
  if (!(await tryConsumeDownload(env.DB, id))) {
    return json({ error: "下载次数已用尽" }, 410);
  }

  const object = await env.BUCKET.get(id);
  if (!object) {
    await deleteDrop(env, id).catch(() => undefined);
    return json({ error: "文件已不存在" }, 410);
  }
  // 先读完再处理焚毁，保证这一次下载完整
  const bytes = await object.arrayBuffer();

  if (drop.burn_after_read === 1) {
    await deleteDrop(env, id);
  }

  const encodedName = encodeURIComponent(drop.filename);
  return new Response(bytes, {
    headers: {
      "Content-Type": drop.content_type,
      "Content-Length": String(bytes.byteLength),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodedName}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}

/** 创建者凭 delete_token 删除自己的短链。 */
export async function handleSelfDelete(request: Request, id: string, env: Env): Promise<Response> {
  if (!isValidId(id)) return json({ error: "链接不存在" }, 404);
  const drop = await getDrop(env.DB, id);
  if (!drop) return json({ error: "链接不存在或已被删除" }, 404);
  const token =
    request.headers.get("X-Delete-Token") ||
    new URL(request.url).searchParams.get("delete_token") ||
    "";
  const givenHash = await sha256Hex(token);
  const ok = timingSafeEqual(
    new TextEncoder().encode(givenHash),
    new TextEncoder().encode(drop.delete_token_hash),
  );
  if (!token || !ok) return json({ error: "删除令牌不正确" }, 401);
  await deleteDrop(env, id);
  return json({ ok: true, id });
}
