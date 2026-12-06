// 运行时配置：来自容器启动脚本生成的 /config.js（window.__APP_CONFIG__）。
// 浏览器侧必须做一次防御性解析：config.js 是运维可见的文件，不能被当成本地可信输入。

export interface RuntimeConfig {
  readonly apiBase: string;
  readonly basePath: string;
  readonly idleTimeoutMinutes: number;
  readonly telemetryEnabled: boolean;
}

export const DEFAULT_RUNTIME_CONFIG: RuntimeConfig = Object.freeze({
  apiBase: '/api',
  basePath: '/',
  idleTimeoutMinutes: 30,
  telemetryEnabled: false,
});

const MAX_IDLE_MINUTES = 1440;

/** 归一化 base path：必须以 / 开头、以 / 结尾，不允许控制字符与 .. 段。 */
export function normalizeBasePath(value: string): string {
  const trimmed = value.trim();
  if (trimmed === '' || !trimmed.startsWith('/')) return '/';
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return '/';
  const segments = trimmed.split('/').filter((s) => s !== '' && s !== '.');
  if (segments.some((s) => s === '..')) return '/';
  if (segments.length === 0) return '/';
  return `/${segments.join('/')}/`;
}

/** 只接受绝对 http(s) 地址或站内路径；其余回落到 /api。 */
export function normalizeApiBase(value: string): string {
  const trimmed = value.trim();
  if (trimmed === '') return DEFAULT_RUNTIME_CONFIG.apiBase;
  if (/[\u0000-\u001f\u007f"'<>\\]/.test(trimmed)) return DEFAULT_RUNTIME_CONFIG.apiBase;
  if (/^https?:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[^\s]*)?$/.test(trimmed)) return trimmed.replace(/\/+$/, '');
  // 协议相对地址（//host）会被浏览器当成外部源，直接拒绝
  if (trimmed.startsWith('//')) return DEFAULT_RUNTIME_CONFIG.apiBase;
  if (trimmed.startsWith('/')) return trimmed.replace(/\/+$/, '');
  return DEFAULT_RUNTIME_CONFIG.apiBase;
}

export function normalizeIdleMinutes(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return DEFAULT_RUNTIME_CONFIG.idleTimeoutMinutes;
  const rounded = Math.trunc(n);
  if (rounded < 1 || rounded > MAX_IDLE_MINUTES) return DEFAULT_RUNTIME_CONFIG.idleTimeoutMinutes;
  return rounded;
}

export function normalizeTelemetry(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return /^(1|true|yes|on)$/i.test(value.trim());
  return false;
}

/** 把 config.js 里的任意值收敛成 RuntimeConfig，任何异常字段单独回落，不整体失败。 */
export function parseRuntimeConfig(raw: unknown): RuntimeConfig {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    apiBase: normalizeApiBase(typeof source.apiBase === 'string' ? source.apiBase : ''),
    basePath: normalizeBasePath(typeof source.basePath === 'string' ? source.basePath : '/'),
    idleTimeoutMinutes: normalizeIdleMinutes(source.idleTimeoutMinutes),
    telemetryEnabled: normalizeTelemetry(source.telemetryEnabled),
  };
}

/** 拼接 API 地址：apiBase 可以是站内前缀（/api）或绝对源（https://api.<域名>/api）。 */
export function joinApiUrl(apiBase: string, path: string): string {
  const base = normalizeApiBase(apiBase);
  const suffix = path.trim().replace(/^\/+/, '');
  if (suffix === '') return base;
  return `${base}/${suffix}`;
}

/** 站内链接：basePath 已归一化，避免出现 //a 与 /a//b。 */
export function withBasePath(basePath: string, path: string): string {
  const base = normalizeBasePath(basePath);
  const suffix = path.trim().replace(/^\/+/, '');
  return suffix === '' ? base : `${base}${suffix}`;
}

export function describeEnvironment(config: RuntimeConfig): string {
  if (/^https?:\/\//.test(config.apiBase)) return `外部 API 源 · ${config.apiBase}`;
  return `同源反代 · ${config.apiBase}`;
}
