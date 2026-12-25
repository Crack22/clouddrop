// 下载页：先读元信息决定要不要密码框，再带密码头下载。
"use strict";
const $ = (id) => document.getElementById(id);
const id = new URLSearchParams(location.search).get("id") || "";
let meta = null;

(async () => {
  try {
    const res = await fetch("/api/f/" + encodeURIComponent(id));
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "链接不可用");
    meta = data;
    $("info").textContent =
      data.filename + "（" + (data.size / 1024).toFixed(1) + " KB）· 过期 " +
      new Date(data.expires_at * 1000).toLocaleString() +
      (data.burn_after_read ? " · 阅后即焚，下载后即删除" : "") +
      (data.max_downloads ? " · 已下载 " + data.download_count + "/" + data.max_downloads : "");
    if (data.has_password) $("pwlabel").hidden = false;
    $("download").hidden = false;
  } catch (err) {
    $("info").textContent = String(err.message || err);
    $("info").className = "error";
  }
})();

$("download").addEventListener("click", async () => {
  const msg = $("msg");
  msg.textContent = "";
  msg.className = "";
  try {
    const headers = {};
    if (meta && meta.has_password) headers["X-Drop-Password"] = $("password").value;
    const res = await fetch("/api/f/" + encodeURIComponent(id) + "/download", { headers });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || ("下载失败 " + res.status));
    }
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = meta ? meta.filename : "download";
    a.click();
    URL.revokeObjectURL(a.href);
    msg.textContent = "下载已开始。";
  } catch (err) {
    msg.textContent = String(err.message || err);
    msg.className = "error";
  }
});
