import { env, exports } from "cloudflare:workers";

const SELF = (exports as unknown as { default: Fetcher }).default;
import { beforeAll, describe, expect, it } from "vitest";

const ORIGIN = "http://clouddrop.test";

async function uploadJson(data: Record<string, unknown>) {
  const res = await SELF.fetch(`${ORIGIN}/api/upload`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  return { res, body: (await res.json()) as Record<string, any> };
}

beforeAll(async () => {
  // 本地 D1 模拟里建表（与 migrations/0001_init.sql 一致）
  await env.DB.batch([
    env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS drops (id TEXT PRIMARY KEY, filename TEXT NOT NULL, content_type TEXT NOT NULL, size INTEGER NOT NULL, is_text INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, max_downloads INTEGER, download_count INTEGER NOT NULL DEFAULT 0, password_hash TEXT, burn_after_read INTEGER NOT NULL DEFAULT 0, delete_token_hash TEXT NOT NULL)",
    ),
    env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_drops_expires ON drops (expires_at)"),
    env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0, window_start INTEGER NOT NULL)",
    ),
  ]);
});

describe("上传与下载全流程", () => {
  it("文本上传后可下载，内容一致", async () => {
    const { res, body } = await uploadJson({ text: "你好 CloudDrop", ttl: "1h" });
    expect(res.status).toBe(201);
    expect(body.url).toContain(`/f/${body.id}`);
    const dl = await SELF.fetch(`${ORIGIN}/api/f/${body.id}/download`);
    expect(dl.status).toBe(200);
    expect(await dl.text()).toBe("你好 CloudDrop");
  });

  it("文件 multipart 上传后可下载", async () => {
    const form = new FormData();
    form.set("file", new File(["file-bytes"], "a.txt", { type: "text/plain" }));
    form.set("ttl", "1d");
    const res = await SELF.fetch(`${ORIGIN}/api/upload`, { method: "POST", body: form });
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, any>;
    const dl = await SELF.fetch(`${ORIGIN}/api/f/${body.id}/download`);
    expect(await dl.text()).toBe("file-bytes");
    expect(dl.headers.get("Content-Disposition")).toContain("a.txt");
  });

  it("密码错 401、对 200", async () => {
    const { body } = await uploadJson({ text: "secret", password: "pw123" });
    const wrong = await SELF.fetch(`${ORIGIN}/api/f/${body.id}/download`, {
      headers: { "X-Drop-Password": "nope" },
    });
    expect(wrong.status).toBe(401);
    const none = await SELF.fetch(`${ORIGIN}/api/f/${body.id}/download`);
    expect(none.status).toBe(401);
    const right = await SELF.fetch(`${ORIGIN}/api/f/${body.id}/download`, {
      headers: { "X-Drop-Password": "pw123" },
    });
    expect(right.status).toBe(200);
    expect(await right.text()).toBe("secret");
  });

  it("次数用尽返回 410", async () => {
    const { body } = await uploadJson({ text: "once", max_downloads: 1 });
    const first = await SELF.fetch(`${ORIGIN}/api/f/${body.id}/download`);
    expect(first.status).toBe(200);
    const second = await SELF.fetch(`${ORIGIN}/api/f/${body.id}/download`);
    expect(second.status).toBe(410);
    const meta = await SELF.fetch(`${ORIGIN}/api/f/${body.id}`);
    expect(meta.status).toBe(410);
  });

  it("过期返回 410", async () => {
    const { body } = await uploadJson({ text: "old", ttl: 60 });
    await env.DB.prepare("UPDATE drops SET expires_at = ? WHERE id = ?")
      .bind(Math.floor(Date.now() / 1000) - 10, body.id)
      .run();
    const dl = await SELF.fetch(`${ORIGIN}/api/f/${body.id}/download`);
    expect(dl.status).toBe(410);
  });

  it("阅后即焚首次下载后记录删除", async () => {
    const { body } = await uploadJson({ text: "burn", burn_after_read: true });
    const dl = await SELF.fetch(`${ORIGIN}/api/f/${body.id}/download`);
    expect(dl.status).toBe(200);
    expect(await dl.text()).toBe("burn");
    const meta = await SELF.fetch(`${ORIGIN}/api/f/${body.id}`);
    expect(meta.status).toBe(404);
    const again = await SELF.fetch(`${ORIGIN}/api/f/${body.id}/download`);
    expect(again.status).toBe(404);
  });

  it("创建者凭 delete_token 删除，错令牌 401", async () => {
    const { body } = await uploadJson({ text: "del" });
    const wrong = await SELF.fetch(`${ORIGIN}/api/f/${body.id}`, {
      method: "DELETE",
      headers: { "X-Delete-Token": "wrong" },
    });
    expect(wrong.status).toBe(401);
    const ok = await SELF.fetch(`${ORIGIN}/api/f/${body.id}`, {
      method: "DELETE",
      headers: { "X-Delete-Token": body.delete_token },
    });
    expect(ok.status).toBe(200);
    const meta = await SELF.fetch(`${ORIGIN}/api/f/${body.id}`);
    expect(meta.status).toBe(404);
  });

  it("不存在的 id 返回 404，非法 ttl 返回 400", async () => {
    const meta = await SELF.fetch(`${ORIGIN}/api/f/abcdefghij`);
    expect(meta.status).toBe(404);
    const { res } = await uploadJson({ text: "x", ttl: "5" });
    expect(res.status).toBe(400);
  });
});

describe("管理后台", () => {
  it("未登录无法访问管理路由", async () => {
    for (const path of ["/api/admin/drops", "/api/admin/stats"]) {
      const res = await SELF.fetch(`${ORIGIN}${path}`);
      expect(res.status).toBe(401);
    }
  });

  it("登录后可列表、统计、删除", async () => {
    const { body } = await uploadJson({ text: "admin-target" });
    const bad = await SELF.fetch(`${ORIGIN}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "wrong" }),
    });
    expect(bad.status).toBe(401);

    const login = await SELF.fetch(`${ORIGIN}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "test-admin-token" }),
    });
    expect(login.status).toBe(200);
    const setCookie = login.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    const cookie = setCookie.split(";")[0];

    const list = await SELF.fetch(`${ORIGIN}/api/admin/drops`, { headers: { Cookie: cookie } });
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as Record<string, any>;
    expect(listBody.drops.some((d: any) => d.id === body.id)).toBe(true);
    expect(JSON.stringify(listBody)).not.toContain("password_hash");

    const stats = await SELF.fetch(`${ORIGIN}/api/admin/stats`, { headers: { Cookie: cookie } });
    expect(stats.status).toBe(200);
    expect(((await stats.json()) as Record<string, any>).total_drops).toBeGreaterThan(0);

    const del = await SELF.fetch(`${ORIGIN}/api/admin/drops/${body.id}`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
    expect(del.status).toBe(200);
    const meta = await SELF.fetch(`${ORIGIN}/api/f/${body.id}`);
    expect(meta.status).toBe(404);
  });

  it("登录限流：超限返回 429", async () => {
    let saw429 = false;
    for (let i = 0; i < 8; i++) {
      const res = await SELF.fetch(`${ORIGIN}/api/admin/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: "wrong" }),
      });
      if (res.status === 429) saw429 = true;
    }
    expect(saw429).toBe(true);
  });
});
