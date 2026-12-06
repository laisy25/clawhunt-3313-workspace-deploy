#!/usr/bin/env node
// 首屏 JS 体积闸门：gzip 后总字节 ≤ 预算（默认 350 KB），超出以退出码 1 结束，CI 直接红。
//
// 口径：index.html 里的入口 module script + 它静态 import 到的 chunk（首屏必需的 JS）。
// 动态 import() 拆分出的懒加载 chunk 不计入首屏预算（它们不在初始请求链上）。
//
// 用法：
//   node scripts/check-bundle-size.mjs [--dist dist] [--budget-kb 350] [--json] [--quiet]
// 退出码：0 通过 / 1 超预算 / 2 输入不合法（缺 dist、找不到入口脚本）

import { readFileSync, statSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';

const MB = 1024;
const args = process.argv.slice(2);

function readFlag(name, fallback) {
  const idx = args.indexOf(`--${name}`);
  if (idx === -1) return fallback;
  const value = args[idx + 1];
  if (value === undefined || value.startsWith('--')) {
    console.error(`参数 --${name} 缺少值`);
    process.exit(2);
  }
  return value;
}

const distDir = path.resolve(readFlag('dist', 'dist'));
const budgetKb = Number(readFlag('budget-kb', '350'));
const asJson = args.includes('--json');
const quiet = args.includes('--quiet');

if (!Number.isFinite(budgetKb) || budgetKb <= 0) {
  console.error(`预算必须是正数，收到：${readFlag('budget-kb', '350')}`);
  process.exit(2);
}
const budgetBytes = Math.round(budgetKb * MB);

const indexPath = path.join(distDir, 'index.html');
if (!existsSync(indexPath)) {
  console.error(`找不到 ${indexPath}：请先执行 npm run build，或用 --dist 指定产物目录`);
  process.exit(2);
}

function resolveLocal(fromFile, spec) {
  if (!spec.startsWith('.') && !spec.startsWith('/')) return null; // 裸模块名不是产物文件
  const base = spec.startsWith('/') ? path.join(distDir, spec) : path.resolve(path.dirname(fromFile), spec);
  const candidates = [base, `${base}.js`, path.join(base, 'index.js')];
  return candidates.find((p) => existsSync(p) && statSync(p).isFile()) ?? null;
}

function gzipSize(buf) {
  return gzipSync(buf, { level: 9 }).length;
}

const html = readFileSync(indexPath, 'utf8');
const entryMatches = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)]
  .filter((m) => /type="module"/.test(m[0]))
  .map((m) => m[1]);

if (entryMatches.length === 0) {
  console.error(`${indexPath} 里没有找到 <script type="module" src="..."> 入口`);
  process.exit(2);
}

const entryFiles = entryMatches
  .map((src) => (src.startsWith('/') ? path.join(distDir, src) : path.resolve(distDir, src)))
  .filter((p) => existsSync(p));

if (entryFiles.length === 0) {
  console.error(`入口脚本在 ${distDir} 里不存在：${entryMatches.join(', ')}`);
  process.exit(2);
}

// BFS 收集静态 import 图
const seen = new Set();
const queue = [...entryFiles];
while (queue.length > 0) {
  const file = queue.shift();
  if (seen.has(file)) continue;
  seen.add(file);
  const code = readFileSync(file, 'utf8');
  const specs = [];
  for (const re of [
    /\bfrom\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
  ]) {
    for (const m of code.matchAll(re)) specs.push(m[1]);
  }
  for (const spec of specs) {
    const resolved = resolveLocal(file, spec);
    if (resolved && !seen.has(resolved)) queue.push(resolved);
  }
}

const rows = [...seen]
  .map((file) => {
    const buf = readFileSync(file);
    return {
      file: path.relative(distDir, file).split(path.sep).join('/'),
      raw: buf.length,
      gzip: gzipSize(buf),
    };
  })
  .sort((a, b) => b.gzip - a.gzip);

const totalRaw = rows.reduce((sum, r) => sum + r.raw, 0);
const totalGzip = rows.reduce((sum, r) => sum + r.gzip, 0);
const over = totalGzip > budgetBytes;
const kb = (n) => (n / MB).toFixed(1);

if (asJson) {
  console.log(
    JSON.stringify(
      {
        dist: path.basename(distDir),
        budget_kb: budgetKb,
        budget_bytes: budgetBytes,
        files: rows.map((r) => ({ ...r, raw_kb: Number(kb(r.raw)), gzip_kb: Number(kb(r.gzip)) })),
        total_raw_kb: Number(kb(totalRaw)),
        total_gzip_kb: Number(kb(totalGzip)),
        total_raw_bytes: totalRaw,
        total_gzip_bytes: totalGzip,
        status: over ? 'FAIL' : 'PASS',
      },
      null,
      2,
    ),
  );
} else if (!quiet) {
  console.log(`首屏 JS 体积检查 · ${distDir}`);
  console.log('');
  console.log('  文件                              原始       gzip');
  for (const r of rows) {
    console.log(`  ${r.file.padEnd(32)} ${`${kb(r.raw)} KB`.padStart(9)} ${`${kb(r.gzip)} KB`.padStart(10)}`);
  }
  console.log('');
  console.log(`  合计：${kb(totalRaw)} KB 原始 / ${kb(totalGzip)} KB gzip`);
  console.log(`  预算：${budgetKb} KB gzip`);
}

if (over) {
  console.error(
    `\n✗ 首屏 JS 体积超预算：${kb(totalGzip)} KB > ${kb(budgetBytes)} KB（超出 ${kb(totalGzip - budgetBytes)} KB）` +
      `\n  下一步：拆分路由级 chunk、检查是否误引入大依赖（图表/日程/富文本编辑器），或复核 manualChunks。`,
  );
  process.exit(1);
}

if (!asJson && !quiet) console.log(`\n✓ 通过：${kb(totalGzip)} KB gzip ≤ ${kb(budgetBytes)} KB`);
process.exit(0);
