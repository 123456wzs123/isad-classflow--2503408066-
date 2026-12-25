#!/usr/bin/env python3
"""ClassFlow 课堂联调服务器：静态站 + 同源反向代理 WorkBuddy 云端。

用途：跨电脑/跨设备多人联调（教师一台电脑、学生各一台电脑/手机）。
云端 CORS 白名单只放行 http://localhost:8000，其它来源（局域网 IP、GitHub Pages）会被 403。
本脚本在教师电脑上启动后：
  - 静态文件：直接托管仓库根目录；
  - /.cloud/*：服务端转发到 WorkBuddy 云端（不携带浏览器 Origin，不受 CORS 限制），
    并在返回的 HTML 中注入 window.CF_CLOUD_ENDPOINT = location.origin，让前端走同源代理。
学生与教师用浏览器打开 http://<教师电脑局域网IP>:8080/html教材/index.html 即可互通。

用法：python tools/cloud-proxy.py [端口=8080]
依赖：仅 Python 标准库。手机/其他电脑需与教师电脑同一局域网（必要时放行防火墙）。
"""
import os
import posixpath
import sys
import urllib.request
import urllib.error
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse, urlunparse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UPSTREAM = "https://isad-classflow.app.workbuddy.host"
INJECT = b"<script>window.CF_CLOUD_ENDPOINT=location.origin;</script>"
HOP = {"host", "origin", "referer", "connection", "content-length", "accept-encoding",
       "transfer-encoding", "keep-alive", "proxy-connection", "upgrade"}


def normalize_cloud_path(raw_path):
    """规范化请求路径；仅当规范化后仍位于 /.cloud 或 /.cloud/ 下时返回该路径，否则返回 None。"""
    parsed = urlparse(raw_path)
    decoded = unquote(parsed.path or "")
    if "\\" in decoded or "\x00" in decoded:
        return None
    norm = posixpath.normpath(decoded)
    if norm == "/.cloud" or norm.startswith("/.cloud/"):
        return urlunparse(("", "", norm, "", parsed.query, ""))
    return None


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, fmt, *args):
        sys.stderr.write("[cloud-proxy] " + (fmt % args) + "\n")

    def do_GET(self):
        if self._is_cloud():
            return self._proxy("GET")
        return self._static(head=False)

    def do_HEAD(self):
        if self._is_cloud():
            return self._proxy("HEAD")
        return self._static(head=True)

    def do_POST(self):
        if self._is_cloud():
            return self._proxy("POST")
        self.send_error(405)

    def do_PUT(self):
        if self._is_cloud():
            return self._proxy("PUT")
        self.send_error(405)

    def do_PATCH(self):
        if self._is_cloud():
            return self._proxy("PATCH")
        self.send_error(405)

    def do_DELETE(self):
        if self._is_cloud():
            return self._proxy("DELETE")
        self.send_error(405)

    def do_OPTIONS(self):
        # 同源请求不会预检；这里兜底，避免浏览器跨域探测直接失败
        self.send_response(204)
        self.send_header("Allow", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _is_cloud(self):
        return urlparse(self.path).path.startswith("/.cloud")

    def _static(self, head):
        parsed = urlparse(self.path)
        path = parsed.path
        fs = self.translate_path(self.path)
        if os.path.isdir(fs):
            if not path.endswith("/"):
                loc = path + "/" + (("?" + parsed.query) if parsed.query else "")
                self.send_response(301)
                self.send_header("Location", loc)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            fs_index = os.path.join(fs, "index.html")
        else:
            fs_index = fs
        if path.endswith(".html") or path.endswith("/"):
            if os.path.isfile(fs_index) and fs_index.endswith(".html"):
                try:
                    with open(fs_index, "rb") as f:
                        data = f.read()
                except OSError:
                    return self.send_error(404)
                low = data.lower()
                pos = low.find(b"</head>")
                data = (data[:pos] + INJECT + data[pos:]) if pos > -1 else (INJECT + data)
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                if not head:
                    self.wfile.write(data)
                return
        if head:
            # 复用标准库 HEAD 实现（不注入的普通文件）
            return SimpleHTTPRequestHandler.do_HEAD(self)
        return super().do_GET()

    def _proxy(self, method):
        target_path = normalize_cloud_path(self.path)
        if target_path is None:
            self.send_error(403, "Forbidden proxy path")
            return
        if "chunked" in (self.headers.get("Transfer-Encoding") or "").lower():
            self.send_error(411, "Chunked transfer encoding is not supported")
            return
        raw_len = self.headers.get("Content-Length")
        try:
            length = int(raw_len) if raw_len is not None and raw_len != "" else 0
            if length < 0:
                raise ValueError("negative")
        except ValueError:
            self.send_error(400, "Invalid Content-Length")
            return
        body = self.rfile.read(length) if length > 0 else None
        url = UPSTREAM + target_path
        req = urllib.request.Request(url, data=body, method=method)
        for k, v in self.headers.items():
            if k.lower() in HOP:
                continue
            req.add_header(k, v)
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                status = resp.status
                headers = resp.getheaders()
                data = resp.read()
        except urllib.error.HTTPError as e:
            status = e.code
            headers = list(e.headers.items()) if e.headers else []
            data = e.read()
        except Exception as e:  # 上游不可达
            self.send_response(502)
            msg = ("cloud proxy error: " + str(e)).encode("utf-8")
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            if method != "HEAD":
                self.wfile.write(msg)
            return
        self.send_response(status)
        for k, v in headers:
            kl = k.lower()
            if kl in ("content-length", "transfer-encoding", "connection", "content-encoding") or kl.startswith("access-control-"):
                continue
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if method != "HEAD":
            self.wfile.write(data)


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    srv = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    print("ClassFlow 联调服务器已启动：")
    print("  本机教师页  http://localhost:%d/html教材/index.html" % port)
    print("  学生设备    http://<本机局域网IP>:%d/html教材/index.html" % port)
    print("  云端代理    /.cloud/* -> %s" % UPSTREAM)
    print("按 Ctrl+C 停止")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")


if __name__ == "__main__":
    main()
