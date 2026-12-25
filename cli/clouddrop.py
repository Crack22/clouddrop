#!/usr/bin/env python3
# CloudDrop CLI：纯标准库。上传 / 列表（管理员）/ 删除 / 下载。
# 用法见 README；服务地址用 --server 或环境变量 CLOUDDROP_SERVER，
# 管理员令牌用 --admin-token 或环境变量 CLOUDDROP_ADMIN_TOKEN。
import argparse
import json
import mimetypes
import os
import sys
import urllib.error
import urllib.request
import uuid


def request(server, method, path, body=None, headers=None):
    req = urllib.request.Request(server.rstrip("/") + path, data=body, method=method)
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req) as resp:
            return resp.status, resp.headers, resp.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read()


def die(status, raw):
    try:
        msg = json.loads(raw.decode("utf-8", "replace")).get("error", "")
    except Exception:
        msg = raw.decode("utf-8", "replace")[:200]
    print(f"失败（HTTP {status}）：{msg}", file=sys.stderr)
    sys.exit(1)


def multipart(fields, file_field=None, filename=None, file_bytes=None, content_type=None):
    boundary = "----clouddrop" + uuid.uuid4().hex
    parts = []
    for name, value in fields.items():
        if value is None:
            continue
        parts.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
        )
    if file_field:
        parts.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{file_field}"; '
            f'filename="{filename}"\r\nContent-Type: {content_type}\r\n\r\n'.encode()
            + file_bytes
            + b"\r\n"
        )
    parts.append(f"--{boundary}--\r\n".encode())
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


def cmd_upload(args):
    fields = {
        "ttl": args.ttl,
        "max_downloads": str(args.max_downloads) if args.max_downloads else None,
        "password": args.password,
        "burn_after_read": "1" if args.burn else None,
    }
    if args.text is not None:
        fields["text"] = args.text
        body, ct = multipart(fields)
    else:
        with open(args.file, "rb") as f:
            data = f.read()
        name = os.path.basename(args.file)
        guess = mimetypes.guess_type(name)[0] or "application/octet-stream"
        body, ct = multipart(fields, "file", name, data, guess)
    status, _, raw = request(args.server, "POST", "/api/upload", body, {"Content-Type": ct})
    if status != 201:
        die(status, raw)
    info = json.loads(raw)
    print(info["url"])
    print(f"id: {info['id']}  删除令牌: {info['delete_token']}", file=sys.stderr)


def admin_cookie(args):
    if not args.admin_token:
        print("需要管理员令牌：--admin-token 或环境变量 CLOUDDROP_ADMIN_TOKEN", file=sys.stderr)
        sys.exit(2)
    body = json.dumps({"token": args.admin_token}).encode()
    status, headers, raw = request(
        args.server, "POST", "/api/admin/login", body, {"Content-Type": "application/json"}
    )
    if status != 200:
        die(status, raw)
    return (headers.get("Set-Cookie") or "").split(";")[0]


def cmd_list(args):
    cookie = admin_cookie(args)
    status, _, raw = request(args.server, "GET", "/api/admin/drops", headers={"Cookie": cookie})
    if status != 200:
        die(status, raw)
    for d in json.loads(raw)["drops"]:
        print(
            f"{d['id']}  {d['filename']}  {d['size']}B  "
            f"下载 {d['download_count']}/{d['max_downloads'] or '不限'}  过期 {d['expires_at']}"
        )


def cmd_delete(args):
    if args.delete_token:
        status, _, raw = request(
            args.server, "DELETE", f"/api/f/{args.id}",
            headers={"X-Delete-Token": args.delete_token},
        )
    else:
        cookie = admin_cookie(args)
        status, _, raw = request(
            args.server, "DELETE", f"/api/admin/drops/{args.id}", headers={"Cookie": cookie}
        )
    if status != 200:
        die(status, raw)
    print(f"已删除 {args.id}")


def cmd_download(args):
    headers = {"X-Drop-Password": args.password} if args.password else {}
    status, resp_headers, raw = request(
        args.server, "GET", f"/api/f/{args.id}/download", headers=headers
    )
    if status != 200:
        die(status, raw)
    out = args.output
    if not out:
        disp = resp_headers.get("Content-Disposition") or ""
        out = disp.split("UTF-8''")[-1] if "UTF-8''" in disp else args.id
        from urllib.parse import unquote

        out = unquote(out) or args.id
    with open(out, "wb") as f:
        f.write(raw)
    print(f"已保存到 {out}（{len(raw)} 字节）")


def main():
    parser = argparse.ArgumentParser(prog="clouddrop", description="CloudDrop 云端暂存箱 CLI")
    parser.add_argument("--server", default=os.environ.get("CLOUDDROP_SERVER", "http://127.0.0.1:8787"))
    parser.add_argument("--admin-token", default=os.environ.get("CLOUDDROP_ADMIN_TOKEN"))
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("upload", help="上传文件或文本")
    p.add_argument("file", nargs="?", help="要上传的文件路径")
    p.add_argument("--text", help="直接上传一段文本（与文件二选一）")
    p.add_argument("--ttl", default="1d", help="1h/1d/7d/30d 或秒数，默认 1d")
    p.add_argument("--max-downloads", type=int, help="最大下载次数")
    p.add_argument("--password", help="下载密码")
    p.add_argument("--burn", action="store_true", help="阅后即焚")
    p.set_defaults(func=cmd_upload)

    p = sub.add_parser("list", help="列出全部短链（管理员）")
    p.set_defaults(func=cmd_list)

    p = sub.add_parser("delete", help="删除短链（删除令牌或管理员）")
    p.add_argument("id")
    p.add_argument("--delete-token", help="上传时返回的删除令牌")
    p.set_defaults(func=cmd_delete)

    p = sub.add_parser("download", help="下载短链内容")
    p.add_argument("id")
    p.add_argument("--password", help="下载密码")
    p.add_argument("-o", "--output", help="保存路径")
    p.set_defaults(func=cmd_download)

    args = parser.parse_args()
    if args.command == "upload" and not args.file and args.text is None:
        parser.error("upload 需要文件路径或 --text")
    args.func(args)


if __name__ == "__main__":
    main()
