/*
 * 开发/构建期占位配置。容器启动时由 /usr/local/bin/entrypoint.sh 覆盖为
 * 按白名单环境变量生成的真实配置；本文件只保证 `npm run dev` 与静态构建可独立运行。
 */
window.__APP_CONFIG__ = Object.freeze({
  apiBase: '/api',
  basePath: '/',
  idleTimeoutMinutes: 30,
  telemetryEnabled: false,
});
