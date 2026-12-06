// 构建信息：版本号与构建时间在构建期注入（vite define），与运行时环境变量无关。
// 同一份镜像的版本号恒定，方便运维在页脚直接核对线上跑的是哪个构建。

declare const __APP_VERSION__: string;
declare const __BUILD_TIME__: string;
declare const __APP_COMMIT__: string;

export interface BuildInfo {
  readonly version: string;
  readonly builtAtIso: string;
  readonly builtAtDisplay: string;
  readonly commit: string;
}

const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export function formatBuildTime(iso: string): string {
  if (!ISO_PATTERN.test(iso)) return '构建时间未知';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '构建时间未知';
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`
  );
}

export function formatFooterLabel(info: BuildInfo): string {
  return `${info.version} · ${info.builtAtDisplay}`.trim();
}

export function normalizeVersion(value: string | undefined): string {
  const v = (value ?? '').trim();
  if (v === '' || v.length > 40 || /[\u0000-\u001f\u007f<>]/.test(v)) return '0.0.0';
  return v;
}

export function readBuildInfo(): BuildInfo {
  // 用 typeof 判断：未走 vite define 的纯 node 环境下不会抛 ReferenceError。
  const version = normalizeVersion(typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '');
  const builtAtIso =
    typeof __BUILD_TIME__ === 'string' && ISO_PATTERN.test(__BUILD_TIME__) ? __BUILD_TIME__ : '';
  const commit =
    typeof __APP_COMMIT__ === 'string' ? __APP_COMMIT__.trim().slice(0, 12) : '';
  return {
    version,
    builtAtIso,
    builtAtDisplay: builtAtIso ? formatBuildTime(builtAtIso) : '构建时间未知',
    commit,
  };
}
