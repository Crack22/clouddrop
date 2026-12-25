import { describe, expect, it } from "vitest";
import {
  checkDownloadPolicy,
  generateId,
  isValidId,
  parseMaxDownloads,
  parseTtl,
} from "../worker/src/lib/policy";
import { hashPassword, makeAdminCookie, verifyAdminCookie, verifyPassword } from "../worker/src/lib/auth";

const base = { expires_at: 2000, max_downloads: null, download_count: 0, password_hash: null };

describe("策略判定", () => {
  it("正常可下载", () => {
    expect(checkDownloadPolicy(base, 1000, false)).toEqual({ ok: true });
  });
  it("过期返回 410", () => {
    expect(checkDownloadPolicy(base, 2000, false)).toMatchObject({ ok: false, status: 410, reason: "expired" });
  });
  it("次数用尽返回 410", () => {
    const drop = { ...base, max_downloads: 2, download_count: 2 };
    expect(checkDownloadPolicy(drop, 1000, false)).toMatchObject({ status: 410, reason: "exhausted" });
  });
  it("有密码且未通过返回 401，通过则放行", () => {
    const drop = { ...base, password_hash: "x:y" };
    expect(checkDownloadPolicy(drop, 1000, false)).toMatchObject({ status: 401 });
    expect(checkDownloadPolicy(drop, 1000, true)).toEqual({ ok: true });
  });
  it("过期优先于密码", () => {
    const drop = { ...base, password_hash: "x:y" };
    expect(checkDownloadPolicy(drop, 3000, false)).toMatchObject({ status: 410 });
  });
});

describe("参数解析", () => {
  it("TTL 预设与自定义", () => {
    expect(parseTtl("1h")).toBe(3600);
    expect(parseTtl("30d")).toBe(30 * 86400);
    expect(parseTtl("120")).toBe(120);
    expect(parseTtl(null)).toBe(86400);
    expect(parseTtl("10")).toBeNull();
    expect(parseTtl("abc")).toBeNull();
  });
  it("最大下载次数", () => {
    expect(parseMaxDownloads("")).toBeNull();
    expect(parseMaxDownloads("3")).toBe(3);
    expect(parseMaxDownloads("-1")).toBeUndefined();
    expect(parseMaxDownloads("1.5")).toBeUndefined();
  });
  it("id 生成与校验", () => {
    const id = generateId();
    expect(id).toHaveLength(10);
    expect(isValidId(id)).toBe(true);
    expect(isValidId("../etc")).toBe(false);
  });
});

describe("密码与管理员 Cookie", () => {
  it("PBKDF2 哈希可验、错密码不过", async () => {
    const stored = await hashPassword("s3cret");
    expect(stored).not.toContain("s3cret");
    expect(await verifyPassword("s3cret", stored)).toBe(true);
    expect(await verifyPassword("wrong", stored)).toBe(false);
  });
  it("管理员 Cookie 签名与过期", async () => {
    const cookie = await makeAdminCookie("token-a", 1000);
    expect(await verifyAdminCookie(cookie, "token-a", 2000)).toBe(true);
    expect(await verifyAdminCookie(cookie, "token-b", 2000)).toBe(false);
    expect(await verifyAdminCookie(cookie, "token-a", 1000 + 8 * 86400)).toBe(false);
    expect(await verifyAdminCookie(null, "token-a", 2000)).toBe(false);
  });
});
