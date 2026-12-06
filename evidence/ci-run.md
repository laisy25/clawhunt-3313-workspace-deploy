# CI 实跑记录（GitHub Actions，2026-12-06）

- 运行链接：https://github.com/laisy25/clawhunt-3313-workspace-deploy/actions/runs/47603370734
- 结论：`success`（2026-12-06T03:27:49Z 起，约 60 秒，含 npm 安装、lint、typecheck、单测、构建、体积检查、pytest、端到端、镜像构建、镜像体积与容器验收）
- 代码提交：`928945cc31dda07fe9426e4e027dc1ad9808d88b`（branch `main`）
- 工作流：`.github/workflows/ci.yml`，单 job `工作台外壳流水线`，ubuntu-latest + Node 20

## 验收 1：镜像构建与体积

```
$ docker images
REPOSITORY                                   TAG       IMAGE ID       SIZE
member-space-workbench                       ci        6f79bd6acd48   74MB
ghcr.io/github/gh-aw-firewall/squid          latest    ccc189ace632   85.1MB
ghcr.io/github/gh-aw-firewall/agent          latest    fef2443688fc   1.47GB
ghcr.io/github/gh-aw-firewall/api-proxy      latest    3293e5813a4e   532MB
ghcr.io/github/gh-aw-mcpg                    latest    3f6567e6db31   270MB
ghcr.io/dependabot/dependabot-updater-core   latest    b2d988a0d270   1.27GB
ghcr.io/github/github-mcp-server             latest    f8ee4dedc7d5   73MB
$ docker image inspect --format "{{.Size}}" member-space-workbench:ci
21043508
$ sh scripts/check-image-size.sh
member-space-workbench:ci 体积：21.04 MB（21043508 字节）
上限：60 MB
✓ 镜像在体积预算内
# 对照：基础镜像本身的体积（解释 docker images 的 SIZE 口径）
REPOSITORY   TAG           IMAGE ID       SIZE
nginx        1.27-alpine   65645c7bb6a0   74.5MB
nginx base .Size = 20984244
```

`docker images` 的 SIZE 列是**解压后**占用；`docker image inspect .Size` 是**压缩后**的内容大小，与 Docker Hub 显示一致。同一台 runner 上 `nginx:1.27-alpine` 基础镜像解压后本身即 74.5 MB，所以 60 MB 预算只能按压缩口径判定：本镜像 **21.04 MB**，比基础镜像只多 60 KB。

## 验收 2/3/4：容器运行时（两次启动、两组环境变量）

```
mple.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'
✓ A X-Content-Type-Options: nosniff（验收 3） — nosniff
✓ A X-Frame-Options: DENY — DENY
✓ A Referrer-Policy 正确 — strict-origin-when-cross-origin
✓ A 入口页 no-cache — no-cache, no-store, must-revalidate
✓ A gzip 已开启（配置项） — gzip on
✓ A 能从 index.html 解析出入口脚本 — /assets/index-C_8OQOlG.js
✓ A 入口脚本 200 — status=200
✓ A 带哈希静态资源 immutable 长缓存 — public, max-age=31536000, immutable
✓ A SPA 深链回退到 index.html — status=200
$ curl -sS -D- http://127.0.0.1:18080/config.js
HTTP 200
accept-ranges: bytes
cache-control: no-cache, no-store, must-revalidate
connection: keep-alive
content-length: 424
content-security-policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://api.example.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'
content-type: application/javascript; charset=utf-8
date: Sun, 06 Dec 2026 03:28:29 GMT
etag: "6b14d65d-1a8"
last-modified: Sun, 06 Dec 2026 03:28:29 GMT
permissions-policy: camera=(), microphone=(), geolocation=()
referrer-policy: strict-origin-when-cross-origin
server: nginx
x-content-type-options: nosniff
x-frame-options: DENY
/* 由 /usr/local/bin/entrypoint.sh 在容器启动时生成，请勿手工修改。
 * 只包含白名单内的运行时配置；白名单：APP_API_BASE / APP_BASE_PATH /
 * APP_IDLE_TIMEOUT_MINUTES / APP_TELEMETRY_ENABLED。
 * 生成时间：2026-12-06T03:28:29Z
 */
window.__APP_CONFIG__ = Object.freeze({
  apiBase: "https://api.example.com/v1",
  basePath: "/",
  idleTimeoutMinutes: 15,
  telemetryEnabled: true
});
✓ A config.js 200 — status=200
✓ A config.js 不缓存 — no-cache, no-store, must-revalidate
✓ A config.js 写入 APP_API_BASE — 命中
✓ A config.js 写入 APP_IDLE_TIMEOUT_MINUTES — 命中
✓ A config.js 把 yes 归一化成 true — 命中
✓ A 白名单外变量未进入 config.js（验收 4） — 未泄漏
✓ A 数据库连接串未进入 config.js — 未泄漏
✓ A config.js 只含 4 个白名单键 — apiBase,basePath,idleTimeoutMinutes,telemetryEnabled
✓ A 容器内进程非 root — uid=10001
✓ B 容器 /healthz 就绪
$ curl -sS -D- http://127.0.0.1:18081/config.js
HTTP 200
accept-ranges: bytes
cache-control: no-cache, no-store, must-revalidate
connection: keep-alive
content-length: 422
content-security-policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'
content-type: application/javascript; charset=utf-8
date: Sun, 06 Dec 2026 03:28:30 GMT
etag: "6b14d65d-1a6"
last-modified: Sun, 06 Dec 2026 03:28:29 GMT
permissions-policy: camera=(), microphone=(), geolocation=()
referrer-policy: strict-origin-when-cross-origin
server: nginx
x-content-type-options: nosniff
x-frame-options: DENY
/* 由 /usr/local/bin/entrypoint.sh 在容器启动时生成，请勿手工修改。
 * 只包含白名单内的运行时配置；白名单：APP_API_BASE / APP_BASE_PATH /
 * APP_IDLE_TIMEOUT_MINUTES / APP_TELEMETRY_ENABLED。
 * 生成时间：2026-12-06T03:28:29Z
 */
window.__APP_CONFIG__ = Object.freeze({
  apiBase: "/internal-api",
  basePath: "/workbench/",
  idleTimeoutMinutes: 90,
  telemetryEnabled: false
});
✓ B 同一镜像换 APP_API_BASE 后 config.js 变化（验收 2） — 命中
✓ B config.js 写入 APP_BASE_PATH — 命中
✓ B config.js 写入新的空闲阈值 — 命中
✓ B 两次启动的 config.js 内容不同（验收 2） — 不同
✓ B 挂载前缀 /workbench/ 可访问 — status=200
✓ B CSP connect-src 回到 self（无外部源） — default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'
✓ B CSP 不带上一环境的源 — 无残留
✓ B 前缀下的静态资源可访问 — status=200 path=/workbench/assets/index-C_8OQOlG.js
$ curl -sS -D- http://127.0.0.1:18081/api/health
HTTP 200
cache-control: no-store
connection: keep-alive
content-length: 31
content-security-policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'
content-type: application/json
date: Sun, 06 Dec 2026 03:28:30 GMT
permissions-policy: camera=(), microphone=(), geolocation=()
referrer-policy: strict-origin-when-cross-origin
server: nginx
x-content-type-options: nosniff
x-frame-options: DENY
{"ok":true,"source":"api-echo"}
✓ B /api 反代到 API_UPSTREAM — status=200 body={"ok":true,"source":"api-echo"}
===== 验收汇总 =====
PASS  镜像存在
PASS  A 容器 /healthz 就绪
PASS  A 首页 200
PASS  A CSP connect-src 放行 APP_API_BASE 的源
PASS  A X-Content-Type-Options: nosniff（验收 3）
PASS  A X-Frame-Options: DENY
PASS  A Referrer-Policy 正确
PASS  A 入口页 no-cache
PASS  A gzip 已开启（配置项）
PASS  A 能从 index.html 解析出入口脚本
PASS  A 入口脚本 200
PASS  A 带哈希静态资源 immutable 长缓存
PASS  A SPA 深链回退到 index.html
PASS  A config.js 200
PASS  A config.js 不缓存
PASS  A config.js 写入 APP_API_BASE
PASS  A config.js 写入 APP_IDLE_TIMEOUT_MINUTES
PASS  A config.js 把 yes 归一化成 true
PASS  A 白名单外变量未进入 config.js（验收 4）
PASS  A 数据库连接串未进入 config.js
PASS  A config.js 只含 4 个白名单键
PASS  A 容器内进程非 root
PASS  B 容器 /healthz 就绪
PASS  B 同一镜像换 APP_API_BASE 后 config.js 变化（验收 2）
PASS  B config.js 写入 APP_BASE_PATH
PASS  B config.js 写入新的空闲阈值
PASS  B 两次启动的 config.js 内容不同（验收 2）
PASS  B 挂载前缀 /workbench/ 可访问
PASS  B CSP connect-src 回到 self（无外部源）
PASS  B CSP 不带上一环境的源
PASS  B 前缀下的静态资源可访问
PASS  B /api 反代到 API_UPSTREAM
全部 32 项通过
```

## 验收 5：体积闸门负向演示

```
$ node scripts/check-bundle-size.mjs --dist "$tmp" --budget-kb 350
首屏 JS 体积检查 · /tmp/tmp.NksHnrtbl9
  文件                              原始       gzip
  assets/main.js                   1187.3 KB   898.3 KB
  合计：1187.3 KB 原始 / 898.3 KB gzip
  预算：350 KB gzip
✗ 首屏 JS 体积超预算：898.3 KB > 350.0 KB（超出 548.3 KB）
  下一步：拆分路由级 chunk、检查是否误引入大依赖（图表/日程/富文本编辑器），或复核 manualChunks。
exit code = 1
```

## 说明

本机（Windows）没有 Docker，因此镜像构建、`docker images`、容器内 `curl` 这几项在 GitHub Actions 上真实执行；启动脚本、nginx 配置、体积闸门与 CI 结构在本机用 pytest 实跑（`evidence/tests.txt`，115 passed）。两条路径跑的是同一份 `docker/entrypoint.sh` 与同一份 `scripts/check-bundle-size.mjs`。
