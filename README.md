# 会员空间平台 · 工作台外壳（私有化部署交付）

本仓库是「工作台前端框架」这一工单的部署交付：**一个镜像、一套静态产物、通过环境变量适配任意环境**。
业务功能只做外壳（模块导航、部署自检、页脚构建信息），重点是把交付形态做对：多阶段构建、非 root 运行、
运行时配置注入、缓存与安全头、体积闸门、CI 流水线。

技术栈：React 18 + TypeScript + Vite 6（构建产物）、nginx 1.27-alpine（运行）、Node 20（构建镜像）。
不含任何外部 CDN 依赖，字体与静态资源全部本地托管。

---

## 1. 目录结构

```
Dockerfile                  多阶段构建：node:20-alpine 构建 → nginx:1.27-alpine 运行
Dockerfile.slim             严格解压口径 < 60 MB 变体：alpine + 同一 nginx 1.27 二进制
nginx/nginx.conf            非 root nginx：SPA 回退、缓存分层、gzip、安全头片段引用
docker/entrypoint.sh        启动脚本：白名单环境变量 → config.js / CSP / 反代片段 / 挂载前缀
index.html                  入口页：先加载 config.js，再加载应用脚本
src/                        工作台外壳（模块导航、部署自检、空闲登出、页脚构建信息）
public/config.js            开发期占位配置（容器启动时被启动脚本覆盖）
scripts/check-bundle-size.mjs  首屏 JS 体积闸门（gzip ≤ 350 KB，超出退出码 1）
scripts/check-image-size.sh    镜像体积闸门（默认 60 MB）
scripts/e2e-smoke.mjs        容器端到端验收（config.js / 响应头 / 白名单 / 反代）
e2e/api-echo.conf           端到端测试用的上游桩（验证 /api 反代）
tests/                      pytest：把启动脚本、nginx 配置、体积闸门都实跑一遍
.github/workflows/ci.yml    通用 CI 流水线
evidence/                   实跑证据（测试输出、体积闸门、镜像与容器验收记录）
```

## 2. 运行时配置：只有 5 个变量，其中 4 个进前端

| 变量 | 默认值 | 进入 config.js | 作用 | 校验规则 |
| --- | --- | --- | --- | --- |
| `APP_API_BASE` | `/api` | 是 | API 基址，可写站内前缀（`/api`）或绝对源（`https://api.example.com/v1`） | 必须以 `/` 或 `http(s)://` 开头；拒绝协议相对地址与引号/控制字符 |
| `APP_BASE_PATH` | `/` | 是 | 站点挂载前缀，前端路由与入口页按它生成链接 | 必须以 `/` 开头，只允许 `[A-Za-z0-9_/-]`，拒绝 `..` |
| `APP_IDLE_TIMEOUT_MINUTES` | `30` | 是 | 空闲登出阈值（分钟），前端真的用它跑倒计时 | 整数 1–1440 |
| `APP_TELEMETRY_ENABLED` | `false` | 是 | 前端本地事件开关；**不向任何外部地址发数据** | `true/false/1/0/yes/no/on/off` |
| `API_UPSTREAM` | 空 | **否** | 可选：把 `/api/` 反代到后端，如 `http://api:8080` | `http(s)://host[:port][/path]`，结尾不带 `/` |

三条硬规则：

1. **白名单之外的环境变量不会进入 `config.js`**。启动脚本只读这 5 个变量；其它 `APP_*` 变量（如
   `APP_SECRET_TOKEN`）会在启动日志里告警「已忽略」，`DATABASE_URL` 之类的连接串同样不会出现。
2. **`API_UPSTREAM` 只写进 nginx 片段**（`/etc/nginx/snippets/api-upstream.conf`），刻意不写进
   `config.js`：内网后端地址不该出现在浏览器可见文件里。
3. **校验失败直接退出**（fail fast），不会写半截配置——容器 healthcheck 失败，问题在启动日志里一眼可见。

`config.js` 生成在 `/usr/share/nginx/html/config.js`，内容是：

```js
window.__APP_CONFIG__ = Object.freeze({
  apiBase: "/api",
  basePath: "/",
  idleTimeoutMinutes: 30,
  telemetryEnabled: false
});
```

### 挂载前缀是怎么工作的

产物按**相对路径**构建（`base: './'`），入口页用 `./assets/...` 引用资源。容器启动时：

- `APP_BASE_PATH=/workbench/` → 入口页注入 `<base href="/workbench/" data-app-base="1">`，
  且 `src="/config.js"` 改写成 `src="/workbench/config.js"`；
- 同时生成 nginx `server` 级重写 `rewrite ^/workbench/(.*)$ /$1 last;`，先把前缀剥掉再做 location 匹配。

所以同一份 dist / 同一个镜像既能在根路径部署，也能整站挂在 `/workbench/` 下，静态资源与缓存规则不用写两套。

## 3. 构建、运行、部署

```bash
# 本地开发（config.js 用 public/ 里的占位值）
npm ci && npm run dev

# 本地构建 + 体积闸门
npm run build && node scripts/check-bundle-size.mjs --dist dist --budget-kb 350

# 单元测试 / 类型检查 / lint
npm test && npm run typecheck && npm run lint

# 构建镜像（版本号与构建时间进页脚）
docker build \
  --build-arg APP_VERSION=0.9.3 \
  --build-arg BUILD_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --build-arg APP_COMMIT="$(git rev-parse --short HEAD)" \
  -t member-space-workbench:0.9.3 .

# 镜像体积闸门（≤ 60 MB）与镜像清单
sh scripts/check-image-size.sh member-space-workbench:0.9.3 60
docker images | grep member-space-workbench

# 需要「docker images 解压口径 < 60 MB」时用 slim 变体（同一份配置与启动脚本）
docker build -f Dockerfile.slim -t member-space-workbench:0.9.3-slim \
  --build-arg APP_VERSION=0.9.3 .

# 跑起来：同源 /api 部署
docker run -d --name workbench -p 8080:8080 member-space-workbench:0.9.3

# 换环境只改环境变量（同一个镜像）
docker run -d --name workbench-b -p 8081:8080 \
  -e APP_API_BASE=https://api.example.com/v1 \
  -e APP_BASE_PATH=/workbench/ \
  -e APP_IDLE_TIMEOUT_MINUTES=15 \
  -e APP_TELEMETRY_ENABLED=true \
  -e API_UPSTREAM=http://api:8080 \
  member-space-workbench:0.9.3

# 容器级验收（Config 变化、响应头、白名单、反代）
node scripts/e2e-smoke.mjs --image member-space-workbench:0.9.3
```

容器内进程是 `uid=10001(app)`，监听 **8080**（非特权端口）。部署到 Kubernetes 时注意：

- 需要可写的 `/var/cache/nginx`、`/var/run`、`/etc/nginx/snippets`、`/usr/share/nginx/html`
  （启动脚本要写 config.js 与三个 nginx 片段）。开 `readOnlyRootFilesystem` 的话给这四处挂 `emptyDir`。
- 探针用 `GET /healthz`（容器已内置 HEALTHCHECK）。
- 优雅退出靠 `STOPSIGNAL SIGQUIT` + `exec` 交接信号，`nginx -g 'daemon off;'` 直接收到 SIGQUIT。

### 前置网关片段（当前缀由网关转发时）

如果网关只把 `/workbench/` 转给本服务，请确保 `/config.js`、`/assets/` 也转发（nginx 前缀重写会处理掉前缀）：

```nginx
location /workbench/ { proxy_pass http://workbench-upstream:8080; }
location /assets/    { proxy_pass http://workbench-upstream:8080; }
location = /config.js { proxy_pass http://workbench-upstream:8080; }
```

## 4. 缓存与安全头

| 路径 | Cache-Control | 理由 |
| --- | --- | --- |
| `/assets/*`（文件名带内容哈希） | `public, max-age=31536000, immutable` | 内容变则文件名变，可以放心缓存一年 |
| `/index.html`、`/`、SPA 路由 | `no-cache` | 每次回源拿最新入口，发布即时生效 |
| `/config.js` | `no-cache, no-store, must-revalidate` | 运行时配置，绝不能被缓存住 |
| `/healthz` | `no-store` | 探针不落盘不写日志 |

安全响应头由启动脚本生成的 `/etc/nginx/snippets/security-headers.conf` 注入，**每个 location 都显式 include**：
nginx 的 `add_header` 不会从 server 级继承到写了 `add_header` 的 location，漏掉就会出现「首页有头、静态资源没头」。

```
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self';
  img-src 'self' data:; font-src 'self'; connect-src 'self' <APP_API_BASE 的源>;
  object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
X-Frame-Options: DENY
Permissions-Policy: camera=(), microphone=(), geolocation=()
```

`connect-src` 随 `APP_API_BASE` 变化：写绝对源时放行该源，写站内前缀时只留 `'self'`。

## 5. CI 流水线

`.github/workflows/ci.yml`，通用 YAML，一条 job 顺序跑：

安装 → lint → typecheck → 单元测试（vitest）→ 构建（注入版本号/构建时间/commit）→ 体积检查 →
体积闸门负向演示（超预算必须退出码 1）→ 部署验收测试（pytest）→ 端到端测试（构建产物 + SPA 回退）→
镜像构建 → 镜像体积（`docker images` + 60 MB 闸门）→ 容器端到端验收 → 上传证据。

所有带管道的步骤都带 `set -euo pipefail`，避免 `| tee` 把失败吞掉。证据在 Actions artifact `evidence-<run_id>`。

## 6. 体积预算

- 首屏 JS（入口 chunk + 静态 import 链）gzip 后 **≤ 350 KB**，由 `scripts/check-bundle-size.mjs` 卡；
- 动态 `import()` 拆出的懒加载 chunk 不计入首屏（不在初始请求链上），脚本里明确只跟随静态 import；
- 构建阶段就跑这道闸门（`Dockerfile` 的 build 阶段），超预算直接构建失败，不会产出超标镜像；
- 镜像本体 **≤ 60 MB**，由 `scripts/check-image-size.sh` 用 `docker image inspect .Size` 判定。

镜像体积有两种口径，交付时两个数都给了（`evidence/docker-images.txt`、`evidence/docker-slim.txt`）：

| 镜像 | `docker image inspect .Size`（压缩，与镜像仓库一致） | `docker images` 的 SIZE 列（解压占用） |
| --- | --- | --- |
| `Dockerfile`（按约定用 `nginx:1.27-alpine` 运行） | **21.04 MB** | 74 MB（基础镜像自己就 74.5 MB） |
| `Dockerfile.slim`（alpine + 同一 nginx 1.27 二进制） | **4.69 MB** | **15.8 MB** |

`nginx:1.27-alpine` 这个指定基础镜像解压后本身即 74.5 MB，所以「解压口径 < 60 MB」用主 Dockerfile 不可能达成；
需要严格按 `docker images` 的 SIZE 列验收时，用 `Dockerfile.slim`（15.8 MB），它复用同一份
`nginx/nginx.conf`、`docker/entrypoint.sh` 与 `dist`，CI 上同样跑满 32 项容器断言。


## 7. 测试

```bash
npm ci && npm run build          # pytest 里有用例检查真实构建产物的体积
python -m pytest                 # 部署验收测试（启动脚本 / nginx / Dockerfile / 体积闸门 / CI 结构）
npm test                         # 前端单元测试
```

pytest 用例把 `docker/entrypoint.sh` 放到真实 shell（Git Bash / bash）里跑，覆盖：默认值与自定义值、
白名单隔离、校验失败 fail fast、CSP 随 API 源变化、`/api` 反代片段、挂载前缀与 `<base>` 注入幂等性、
体积闸门的正/负向、CI 阶段顺序与 `pipefail`。

### 验收对照

| 验收原文（摘要） | 复跑命令 / 用例 | 证据 |
| --- | --- | --- |
| 1. `docker build` 成功，镜像 ≤ 60 MB（附 `docker images`） | CI「镜像构建」「镜像体积」；`tests/test_dockerfile.py` | `evidence/docker-build.txt`、`evidence/docker-images.txt` |
| 2. 不同 `APP_API_BASE`，`config.js` 随之变化（附 curl） | `scripts/e2e-smoke.mjs` B 段；`tests::test_entrypoint_config.py` | `evidence/e2e-container.txt` |
| 3. `curl` 响应头含 CSP 与 `X-Content-Type-Options` | `scripts/e2e-smoke.mjs` A 段；`tests/test_nginx_conf.py` | `evidence/e2e-container.txt` |
| 4. 白名单外变量不出现在 `config.js`（测试断言） | `tests/test_entrypoint_config.py::test_non_whitelisted_env_never_reaches_config_js` | `evidence/tests.txt` |
| 5. 首屏 JS 超 350 KB 时体积脚本非零退出（附演示输出） | `tests/test_bundle_gate.py::test_oversized_bundle_exits_nonzero`；CI 负向演示步骤 | `evidence/bundle-gate-demo.txt` |

## 8. 对接点（后续工单）

- 本外壳只提供布局、导航与运行时配置读取；各模块页面由后续工单实现，用 `src/lib/modules.ts` 里的 `route` 挂载。
- `src/lib/runtime-config.ts` 的 `joinApiUrl` 是唯一的 API 拼接入口，后续请求层直接复用，不要在组件里手拼字符串。
- 空闲登出的时间来源是 `config.idleTimeoutMinutes`；会话续期由权限底座工单接入（当前仅展示倒计时）。
- 接口桩：`/api/health` 是外壳自检用的探测接口，未配置 `API_UPSTREAM` 时容器内返回 404，便于快速发现路由没接通。

## 9. 已知边界

- 没有引入 TDesign：本单范围是部署外壳，视觉组件留到模块工单统一接入，避免现在锁定版本。
- 镜像里不含 curl，healthcheck 用 alpine 自带的 busybox `wget`，避免为探针增加体积。
- 镜像体积 60 MB 是硬约束，因此运行阶段不装 node、不装编译工具；前端构建全部在 builder 阶段完成。

## 10. 交付证据（CI 实跑，不是本机模拟）

- 运行链接：https://github.com/laisy25/clawhunt-3313-workspace-deploy/actions/runs/47603953165
- 结论：`success`，代码提交 `171d17b0bd20ba165e33e279a82ffd7fa21e0c5e`（branch `main`）
- 覆盖：`npm ci` → lint → typecheck → vitest（31 passed）→ build → 体积检查（48.5 KB gzip）→
  体积闸门负向演示（exit 1）→ pytest（117 passed）→ 构建产物端到端 → `docker build` → `docker images`
  + 60 MB 闸门 → 真实容器端到端（32 项断言，两次启动两组环境变量）→ slim 镜像构建与同样的 32 项断言

证据文件：`evidence/ci-run.md`（汇总）、`evidence/docker-build.txt`、`evidence/docker-images.txt`、
`evidence/docker-slim.txt`、`evidence/e2e-container.txt`、`evidence/tests-ci.txt`、
`evidence/bundle-gate-demo-ci.txt`；本机侧：`evidence/tests.txt`（117 passed）、`evidence/bundle-size.txt`、
`evidence/bundle-gate-demo.txt`。

