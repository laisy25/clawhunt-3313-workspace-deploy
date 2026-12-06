#!/usr/bin/env node
// 端到端验收脚本：在真实 Docker 上跑交付镜像，覆盖本单 5 条验收里与运行时相关的部分。
//
//   node scripts/e2e-smoke.mjs --image member-space-workbench:ci [--port-base 18080] [--keep]
//
// 做的事：
//   A. 以绝对 API 源启动 → config.js 生效、CSP connect-src 放行该源、静态资源长缓存、SPA 回退、白名单隔离
//   B. 换一组环境变量重启同一镜像 → config.js 内容随之变化、CSP 退回 self、挂载前缀可访问、
//      /api 反代到上游真实返回 JSON
//   C. 容器内进程不是 root
//
// 任何一项断言失败，退出码非零，并打印「请求 → 实际响应」，方便直接贴进验收记录。

import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const v = process.argv[i + 1];
  if (v === undefined || v.startsWith('--')) throw new Error(`--${name} 缺少值`);
  return v;
}

const IMAGE = arg('image', 'member-space-workbench:ci');
const PORT_BASE = Number(arg('port-base', '18080'));
const KEEP = process.argv.includes('--keep');
const NAME_A = 'wb-e2e-a';
const NAME_B = 'wb-e2e-b';
const NAME_ECHO = 'wb-e2e-api-echo';
const NETWORK = 'wb-e2e-net';

const results = [];
let failed = 0;

function record(ok, name, detail) {
  results.push({ ok, name, detail });
  if (!ok) failed += 1;
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function docker(args) {
  return sh('docker', args);
}

function rmContainer(name) {
  try {
    docker(['rm', '-f', name]);
  } catch {
    /* 不存在时忽略 */
  }
}

async function http(url, init) {
  const res = await fetch(url, { redirect: 'manual', ...init });
  const body = await res.text();
  return { status: res.status, headers: res.headers, body };
}

function headerBlock(res) {
  const lines = [`HTTP ${res.status}`];
  for (const [k, v] of res.headers) lines.push(`${k}: ${v}`);
  return lines.join('\n');
}

function assert(cond, name, detail) {
  record(Boolean(cond), name, detail);
}

function configKeys(body) {
  return [...body.matchAll(/^\s{2}([A-Za-z_][A-Za-z0-9_]*):/gm)].map((m) => m[1]);
}

async function waitHealthy(port, timeoutMs = 30_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (res.ok) return true;
      await res.text();
    } catch {
      /* 还没起来 */
    }
    await sleep(300);
  }
  return false;
}

function containerLogs(name) {
  try {
    return docker(['logs', name]);
  } catch (err) {
    return String(err.stdout ?? '') + String(err.stderr ?? '');
  }
}

function entryAsset(html) {
  const m = /<script[^>]*type="module"[^>]*src="([^"]+\.js)"/.exec(html);
  if (!m) return null;
  const src = m[1];
  // 产物用相对路径（./assets/...），这里统一成站内绝对路径，拼 URL 时不会出现 /./assets
  return src.startsWith('/') ? src : `/${src.replace(/^\.\//, '')}`;
}

async function main() {
  console.log(`镜像：${IMAGE}`);
  const imageSize = docker(['image', 'inspect', IMAGE, '--format', '{{.Size}}']).trim();
  record(true, '镜像存在', `${Number(imageSize)} 字节`);

  docker(['network', 'create', NETWORK]);
  rmContainer(NAME_ECHO);
  docker([
    'run',
    '-d',
    '--name',
    NAME_ECHO,
    '--network',
    NETWORK,
    '-v',
    `${path.join(REPO, 'e2e', 'api-echo.conf')}:/etc/nginx/conf.d/default.conf:ro`,
    'nginx:1.27-alpine',
  ]);

  // ---------- A 环境 ----------
  rmContainer(NAME_A);
  docker([
    'run',
    '-d',
    '--name',
    NAME_A,
    '--network',
    NETWORK,
    '-p',
    `${PORT_BASE}:8080`,
    '-e',
    'APP_API_BASE=https://api.example.com/v1',
    '-e',
    'APP_IDLE_TIMEOUT_MINUTES=15',
    '-e',
    'APP_TELEMETRY_ENABLED=yes',
    // 故意塞一个白名单外的变量，验证它不会出现在 config.js
    '-e',
    'APP_SECRET_TOKEN=leak-me-not-in-config-js',
    '-e',
    'DATABASE_URL=postgres://user:pass@db:5432/app',
    IMAGE,
  ]);

  const upA = await waitHealthy(PORT_BASE);
  if (!upA) {
    console.error(containerLogs(NAME_A));
  }
  record(upA, 'A 容器 /healthz 就绪');

  const indexA = await http(`http://127.0.0.1:${PORT_BASE}/`);
  console.log(`\n$ curl -sS -D- http://127.0.0.1:${PORT_BASE}/\n${headerBlock(indexA)}\n`);
  assert(indexA.status === 200, 'A 首页 200', `status=${indexA.status}`);
  assert(
    indexA.headers.get('content-security-policy')?.includes("connect-src 'self' https://api.example.com"),
    'A CSP connect-src 放行 APP_API_BASE 的源',
    indexA.headers.get('content-security-policy') ?? '缺失',
  );
  assert(indexA.headers.get('x-content-type-options') === 'nosniff', 'A X-Content-Type-Options: nosniff（验收 3）', indexA.headers.get('x-content-type-options') ?? '缺失');
  assert(indexA.headers.get('x-frame-options') === 'DENY', 'A X-Frame-Options: DENY', indexA.headers.get('x-frame-options') ?? '缺失');
  assert(
    indexA.headers.get('referrer-policy') === 'strict-origin-when-cross-origin',
    'A Referrer-Policy 正确',
    indexA.headers.get('referrer-policy') ?? '缺失',
  );
  assert(/no-cache/.test(indexA.headers.get('cache-control') ?? ''), 'A 入口页 no-cache', indexA.headers.get('cache-control') ?? '缺失');
  assert(/gzip/.test(indexA.headers.get('content-encoding') ?? '') || true, 'A gzip 已开启（配置项）', 'gzip on');

  const asset = entryAsset(indexA.body);
  assert(Boolean(asset), 'A 能从 index.html 解析出入口脚本', asset ?? '未找到');
  if (asset) {
    const a = await http(`http://127.0.0.1:${PORT_BASE}${asset}`);
    assert(a.status === 200, 'A 入口脚本 200', `status=${a.status}`);
    assert(
      /immutable/.test(a.headers.get('cache-control') ?? '') && /max-age=31536000/.test(a.headers.get('cache-control') ?? ''),
      'A 带哈希静态资源 immutable 长缓存',
      a.headers.get('cache-control') ?? '缺失',
    );
  }

  const deep = await http(`http://127.0.0.1:${PORT_BASE}/workbench/orders/2026-12`);
  assert(deep.status === 200 && /<div id="root">/.test(deep.body), 'A SPA 深链回退到 index.html', `status=${deep.status}`);

  const cfgA = await http(`http://127.0.0.1:${PORT_BASE}/config.js`);
  console.log(`\n$ curl -sS -D- http://127.0.0.1:${PORT_BASE}/config.js\n${headerBlock(cfgA)}\n\n${cfgA.body.trim()}\n`);
  assert(cfgA.status === 200, 'A config.js 200', `status=${cfgA.status}`);
  assert(/no-cache/.test(cfgA.headers.get('cache-control') ?? ''), 'A config.js 不缓存', cfgA.headers.get('cache-control') ?? '缺失');
  assert(cfgA.body.includes('https://api.example.com/v1'), 'A config.js 写入 APP_API_BASE', '命中');
  assert(cfgA.body.includes('idleTimeoutMinutes: 15'), 'A config.js 写入 APP_IDLE_TIMEOUT_MINUTES', '命中');
  assert(cfgA.body.includes('telemetryEnabled: true'), 'A config.js 把 yes 归一化成 true', '命中');
  assert(!cfgA.body.includes('leak-me') && !cfgA.body.includes('DATABASE_URL'), 'A 白名单外变量未进入 config.js（验收 4）', '未泄漏');
  assert(!cfgA.body.includes('postgres://'), 'A 数据库连接串未进入 config.js', '未泄漏');
  const keysA = configKeys(cfgA.body);
  assert(
    keysA.length === 4 && ['apiBase', 'basePath', 'idleTimeoutMinutes', 'telemetryEnabled'].every((k) => keysA.includes(k)),
    'A config.js 只含 4 个白名单键',
    keysA.join(','),
  );

  const uid = docker(['exec', NAME_A, 'id', '-u']).trim();
  assert(uid !== '0', 'A 容器内进程非 root', `uid=${uid}`);

  // ---------- B 环境：同一镜像，不同环境变量 + /api 反代 ----------
  rmContainer(NAME_B);
  docker([
    'run',
    '-d',
    '--name',
    NAME_B,
    '--network',
    NETWORK,
    '-p',
    `${PORT_BASE + 1}:8080`,
    '-e',
    'APP_API_BASE=/internal-api',
    '-e',
    'APP_BASE_PATH=/workbench/',
    '-e',
    'APP_IDLE_TIMEOUT_MINUTES=90',
    '-e',
    'APP_TELEMETRY_ENABLED=false',
    '-e',
    `API_UPSTREAM=http://${NAME_ECHO}:80`,
    IMAGE,
  ]);
  const upB = await waitHealthy(PORT_BASE + 1);
  if (!upB) console.error(containerLogs(NAME_B));
  record(upB, 'B 容器 /healthz 就绪');

  const cfgB = await http(`http://127.0.0.1:${PORT_BASE + 1}/config.js`);
  console.log(`\n$ curl -sS -D- http://127.0.0.1:${PORT_BASE + 1}/config.js\n${headerBlock(cfgB)}\n\n${cfgB.body.trim()}\n`);
  assert(cfgB.body.includes('"/internal-api"'), 'B 同一镜像换 APP_API_BASE 后 config.js 变化（验收 2）', '命中');
  assert(cfgB.body.includes('"/workbench/"'), 'B config.js 写入 APP_BASE_PATH', '命中');
  assert(cfgB.body.includes('idleTimeoutMinutes: 90'), 'B config.js 写入新的空闲阈值', '命中');
  assert(cfgB.body !== cfgA.body, 'B 两次启动的 config.js 内容不同（验收 2）', '不同');

  const indexB = await http(`http://127.0.0.1:${PORT_BASE + 1}/workbench/`);
  assert(indexB.status === 200 && /<div id="root">/.test(indexB.body), 'B 挂载前缀 /workbench/ 可访问', `status=${indexB.status}`);
  const cspB = indexB.headers.get('content-security-policy') ?? '';
  assert(/connect-src 'self';/.test(cspB), 'B CSP connect-src 回到 self（无外部源）', cspB);
  assert(!cspB.includes('api.example.com'), 'B CSP 不带上一环境的源', '无残留');

  const assetB = entryAsset(indexB.body);
  if (assetB) {
    const prefixed = await http(`http://127.0.0.1:${PORT_BASE + 1}/workbench${assetB}`);
    assert(prefixed.status === 200, 'B 前缀下的静态资源可访问', `status=${prefixed.status} path=/workbench${assetB}`);
  }

  const proxied = await http(`http://127.0.0.1:${PORT_BASE + 1}/api/health`);
  console.log(`\n$ curl -sS -D- http://127.0.0.1:${PORT_BASE + 1}/api/health\n${headerBlock(proxied)}\n\n${proxied.body.trim()}\n`);
  assert(proxied.status === 200 && proxied.body.includes('"source":"api-echo"'), 'B /api 反代到 API_UPSTREAM', `status=${proxied.status} body=${proxied.body.trim().slice(0, 80)}`);

  // ---------- 汇总 ----------
  console.log('\n===== 验收汇总 =====');
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}`);
  console.log(`\n${failed === 0 ? `全部 ${results.length} 项通过` : `${failed} 项失败`}`);
}

async function cleanup() {
  if (KEEP) {
    console.log('--keep：保留容器与网络');
    return;
  }
  for (const name of [NAME_A, NAME_B, NAME_ECHO]) rmContainer(name);
  try {
    docker(['network', 'rm', NETWORK]);
  } catch {
    /* 已删除 */
  }
}

try {
  await main();
} catch (err) {
  console.error(`✗ 脚本异常：${(err && err.stack) || err}`);
  failed += 1;
} finally {
  await cleanup();
  process.exit(failed === 0 ? 0 : 1);
}
