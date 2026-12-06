# syntax=docker/dockerfile:1
#
# 多阶段构建：node:20-alpine 只负责产出静态资源，运行镜像只留 nginx + dist。
# 目标：镜像 < 60 MB、非 root 运行、同一镜像靠环境变量适配任意环境。
ARG NODE_IMAGE=node:20-alpine
ARG NGINX_IMAGE=nginx:1.27-alpine

# ---------- 构建阶段 ----------
FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV CI=true \
    npm_config_update_notifier=false

# 先装依赖再拷源码，命中缓存时依赖层不失效
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY tsconfig.json tsconfig.node.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src
COPY scripts ./scripts

# 构建信息注入：版本号、构建时间、commit 进页脚
ARG APP_VERSION=0.0.0
ARG BUILD_TIME=
ARG APP_COMMIT=
ENV APP_VERSION=${APP_VERSION} \
    BUILD_TIME=${BUILD_TIME} \
    APP_COMMIT=${APP_COMMIT}

# 构建即闸门：首屏 JS gzip 超过预算就让构建失败，镜像根本产不出来
RUN npm run build && node scripts/check-bundle-size.mjs --dist dist --budget-kb 350

# ---------- 运行阶段 ----------
FROM ${NGINX_IMAGE} AS runtime

LABEL org.opencontainers.image.title="member-space-workbench" \
      org.opencontainers.image.description="会员空间平台 · 工作台前端私有化部署镜像" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.licenses="proprietary"

# 非 root：uid/gid 10001；清掉默认站点与文档，控制体积与攻击面
RUN rm -rf /usr/share/nginx/html/* \
 && rm -f /etc/nginx/conf.d/default.conf \
 && rm -rf /usr/share/doc /usr/share/man /var/cache/apk/* \
 && addgroup -g 10001 -S app \
 && adduser -u 10001 -S -G app -h /var/lib/nginx app \
 && mkdir -p /usr/share/nginx/html /etc/nginx/snippets /var/cache/nginx /run \
 && chown -R 10001:10001 /usr/share/nginx/html /etc/nginx/snippets /var/cache/nginx /run

COPY --from=build --chown=10001:10001 /app/dist/ /usr/share/nginx/html/
COPY --chown=10001:10001 nginx/nginx.conf /etc/nginx/nginx.conf
COPY --chown=10001:10001 docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 0555 /usr/local/bin/entrypoint.sh

USER 10001:10001
WORKDIR /usr/share/nginx/html

# 默认值即「同源 /api」部署；换环境只需覆盖这几个变量
ENV APP_API_BASE=/api \
    APP_BASE_PATH=/ \
    APP_IDLE_TIMEOUT_MINUTES=30 \
    APP_TELEMETRY_ENABLED=false

EXPOSE 8080
STOPSIGNAL SIGQUIT

# 健康检查用 busybox wget（alpine 自带），不额外装 curl
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["nginx", "-g", "daemon off;"]
