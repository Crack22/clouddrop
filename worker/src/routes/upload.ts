// 上传：multipart 文件或纯文本，生成短链 /f/<id>。
import { generateDeleteToken, hashPassword, sha256Hex } from "../lib/auth";
import { checkRateLimit, clientIp } from "../lib/limits";
import { generateId, parseMaxDownloads, parseTtl, type DropRecord } from "../lib/policy";
import { insertDrop, type Env } from "../lib/store";

export function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

export async function handleUpload(request: Request, env: Env): Promise<Response> {
  const now = Math.floor(Date.now() / 1000);
  const limit = Number(env.RATE_LIMIT_UPLOAD_PER_HOUR ?? "60");
  if (!(await checkRateLimit(env.DB, "upload", clientIp(request), limit, now))) {
    return json({ error: "上传太频繁，请稍后再试" }, 429);
  }

  const maxBytes = Number(env.MAX_FILE_SIZE_MB ?? "25") * 1024 * 1024;
  const contentLength = Number(request.headers.get("Content-Length") ?? "0");
  if (contentLength > maxBytes + 1024 * 1024) {
    return json({ error: `文件超过上限 ${env.MAX_FILE_SIZE_MB ?? "25"} MB` }, 413);
  }

  let filename = "note.txt";
  let contentType = "text/plain; charset=utf-8";
  let body: ArrayBuffer;
  let isText = 0;
  let ttlRaw: string | null = null;
  let maxDownloadsRaw: string | null = null;
  let password: string | null = null;
  let burn = false;

  const ct = request.headers.get("Content-Type") ?? "";
  if (ct.includes("multipart/form-data")) {
    const form = await request.formData();
    ttlRaw = form.get("ttl") as string | null;
    maxDownloadsRaw = form.get("max_downloads") as string | null;
    password = (form.get("password") as string | null) || null;
    burn = form.get("burn_after_read") === "1" || form.get("burn_after_read") === "true";
    const file = form.get("file");
    const text = form.get("text");
    if (file instanceof File && file.size > 0) {
      filename = file.name || "file.bin";
      contentType = file.type || "application/octet-stream";
      body = await file.arrayBuffer();
    } else if (typeof text === "string" && text.length > 0) {
      isText = 1;
      filename = (form.get("filename") as string | null) || "note.txt";
      body = new TextEncoder().encode(text).buffer as ArrayBuffer;
    } else {
      return json({ error: "请提供文件或文本" }, 400);
    }
  } else if (ct.includes("application/json")) {
    const data = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!data || typeof data.text !== "string" || data.text.length === 0) {
      return json({ error: "请提供 text 字段" }, 400);
    }
    isText = 1;
    filename = typeof data.filename === "string" && data.filename ? data.filename : "note.txt";
    ttlRaw = data.ttl != null ? String(data.ttl) : null;
    maxDownloadsRaw = data.max_downloads != null ? String(data.max_downloads) : null;
    password = typeof data.password === "string" && data.password ? data.password : null;
    burn = data.burn_after_read === true;
    body = new TextEncoder().encode(data.text).buffer as ArrayBuffer;
  } else {
    return json({ error: "仅支持 multipart/form-data 或 application/json" }, 415);
  }

  if (body.byteLength === 0) return json({ error: "内容为空" }, 400);
  if (body.byteLength > maxBytes) {
    return json({ error: `文件超过上限 ${env.MAX_FILE_SIZE_MB ?? "25"} MB` }, 413);
  }

  const ttl = parseTtl(ttlRaw);
  if (ttl === null) return json({ error: "ttl 不合法（预设 1h/1d/7d/30d 或 60~7776000 秒）" }, 400);
  const maxDownloads = parseMaxDownloads(maxDownloadsRaw);
  if (maxDownloads === undefined) return json({ error: "max_downloads 不合法" }, 400);
  // 阅后即焚等价于只能下载一次，取更严者
  const effectiveMax = burn ? 1 : maxDownloads;

  const deleteToken = generateDeleteToken();
  const drop: DropRecord = {
    id: generateId(),
    filename,
    content_type: contentType,
    size: body.byteLength,
    is_text: isText,
    created_at: now,
    expires_at: now + ttl,
    max_downloads: effectiveMax,
    download_count: 0,
    password_hash: password ? await hashPassword(password) : null,
    burn_after_read: burn ? 1 : 0,
    delete_token_hash: await sha256Hex(deleteToken),
  };

  // id 碰撞极罕见，重试几次换新 id
  for (let attempt = 0; ; attempt++) {
    try {
      await env.BUCKET.put(drop.id, body, { httpMetadata: { contentType } });
      await insertDrop(env.DB, drop);
      break;
    } catch (err) {
      if (attempt >= 3) throw err;
      await env.BUCKET.delete(drop.id).catch(() => undefined);
      drop.id = generateId();
    }
  }

  const origin = new URL(request.url).origin;
  return json(
    {
      id: drop.id,
      url: `${origin}/f/${drop.id}`,
      filename: drop.filename,
      size: drop.size,
      expires_at: drop.expires_at,
      max_downloads: drop.max_downloads,
      burn_after_read: burn,
      has_password: drop.password_hash !== null,
      delete_token: deleteToken,
    },
    201,
  );
}
