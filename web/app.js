// 上传页逻辑：拖拽 / 选择 / 粘贴文件，或粘贴文本。
"use strict";
const $ = (id) => document.getElementById(id);
let chosenFile = null;

const zone = $("dropzone");
zone.addEventListener("click", () => $("file").click());
$("file").addEventListener("change", (e) => setFile(e.target.files[0]));
zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("over"); });
zone.addEventListener("dragleave", () => zone.classList.remove("over"));
zone.addEventListener("drop", (e) => {
  e.preventDefault();
  zone.classList.remove("over");
  setFile(e.dataTransfer.files[0]);
});
document.addEventListener("paste", (e) => {
  const f = e.clipboardData && e.clipboardData.files && e.clipboardData.files[0];
  if (f) setFile(f);
});

function setFile(f) {
  if (!f) return;
  chosenFile = f;
  $("filename").textContent = "已选：" + f.name + "（" + (f.size / 1024).toFixed(1) + " KB）";
}

$("upload").addEventListener("click", async () => {
  const msg = $("msg");
  const result = $("result");
  msg.textContent = "";
  msg.className = "";
  result.innerHTML = "";
  const form = new FormData();
  if (chosenFile) form.set("file", chosenFile);
  else if ($("text").value.trim()) form.set("text", $("text").value);
  else { msg.textContent = "请先选择文件或填写文本"; msg.className = "error"; return; }
  form.set("ttl", $("ttl").value);
  if ($("max").value) form.set("max_downloads", $("max").value);
  if ($("password").value) form.set("password", $("password").value);
  if ($("burn").checked) form.set("burn_after_read", "1");

  $("upload").disabled = true;
  msg.textContent = "上传中…";
  try {
    const res = await fetch("/api/upload", { method: "POST", body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || ("上传失败 " + res.status));
    msg.textContent = "已生成短链：";
    const link = document.createElement("a");
    link.href = data.url;
    link.textContent = data.url;
    result.appendChild(link);
    const note = document.createElement("p");
    note.className = "muted";
    note.textContent =
      "过期：" + new Date(data.expires_at * 1000).toLocaleString() +
      (data.max_downloads ? " · 最多下载 " + data.max_downloads + " 次" : "") +
      (data.burn_after_read ? " · 阅后即焚" : "") +
      (data.has_password ? " · 需密码" : "") +
      " · 删除令牌（妥善保存）：" + data.delete_token;
    result.appendChild(note);
    const copy = document.createElement("button");
    copy.className = "ghost";
    copy.textContent = "复制链接";
    copy.addEventListener("click", () => navigator.clipboard.writeText(data.url));
    result.appendChild(copy);
  } catch (err) {
    msg.textContent = String(err.message || err);
    msg.className = "error";
  } finally {
    $("upload").disabled = false;
  }
});

// 单文件上限从后端配置读取，改配置页面自动跟随；接口失败时兜底 25 MB。
fetch("/api/health")
  .then((r) => r.json())
  .then((d) => {
    const mb = Number(d && d.max_file_size_mb);
    $("limit").textContent = "单文件上限 " + (mb > 0 ? mb : 25) + " MB";
  })
  .catch(() => { $("limit").textContent = "单文件上限 25 MB"; });

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");
