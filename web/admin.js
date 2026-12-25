// 管理后台：页面本身不做权限校验，未登录时 API 返回 401，这里只显示登录框。
"use strict";
const $ = (id) => document.getElementById(id);

async function loadPanel() {
  const res = await fetch("/api/admin/drops");
  if (!res.ok) return false;
  const data = await res.json();
  const statsRes = await fetch("/api/admin/stats");
  if (statsRes.ok) {
    const s = await statsRes.json();
    $("stats").textContent =
      "共 " + s.total_drops + " 条（有效 " + s.active_drops + "）· 占用 " +
      (s.total_bytes / 1024 / 1024).toFixed(2) + " MB · 累计下载 " + s.total_downloads + " 次";
  }
  const tbody = $("rows");
  tbody.innerHTML = "";
  for (const d of data.drops) {
    const tr = document.createElement("tr");
    const cells = [
      d.id,
      d.filename + (d.has_password ? " 🔒" : "") + (d.burn_after_read ? " 🔥" : ""),
      d.download_count + (d.max_downloads ? "/" + d.max_downloads : ""),
      new Date(d.expires_at * 1000).toLocaleString(),
    ];
    for (const text of cells) {
      const td = document.createElement("td");
      td.textContent = text;
      tr.appendChild(td);
    }
    const td = document.createElement("td");
    const btn = document.createElement("button");
    btn.textContent = "删除";
    btn.addEventListener("click", async () => {
      await fetch("/api/admin/drops/" + encodeURIComponent(d.id), { method: "DELETE" });
      loadPanel();
    });
    td.appendChild(btn);
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
  $("login-card").hidden = true;
  $("panel").hidden = false;
  return true;
}

$("login").addEventListener("click", async () => {
  const res = await fetch("/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: $("token").value }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    $("login-msg").textContent = data.error || "登录失败";
    $("login-msg").className = "error";
    return;
  }
  loadPanel();
});

$("logout").addEventListener("click", async () => {
  await fetch("/api/admin/logout", { method: "POST" });
  location.reload();
});

loadPanel();
