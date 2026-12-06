import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RUNTIME_CONFIG,
  describeEnvironment,
  joinApiUrl,
  normalizeApiBase,
  normalizeBasePath,
  normalizeIdleMinutes,
  normalizeTelemetry,
  parseRuntimeConfig,
  withBasePath,
} from '../lib/runtime-config';

describe('normalizeBasePath', () => {
  it('保留合法前缀并补齐尾部斜杠', () => {
    expect(normalizeBasePath('/workbench')).toBe('/workbench/');
    expect(normalizeBasePath('/workbench/')).toBe('/workbench/');
    expect(normalizeBasePath('/a/b/')).toBe('/a/b/');
  });

  it('空值、相对值与穿越段回落到根', () => {
    expect(normalizeBasePath('')).toBe('/');
    expect(normalizeBasePath('workbench')).toBe('/');
    expect(normalizeBasePath('/../etc')).toBe('/');
    expect(normalizeBasePath('/a/../b')).toBe('/');
  });

  it('控制字符整体拒绝', () => {
    expect(normalizeBasePath('/a\nb')).toBe('/');
    expect(normalizeBasePath('/a\u0000b')).toBe('/');
  });
});

describe('normalizeApiBase', () => {
  it('接受站内前缀与绝对 https 源', () => {
    expect(normalizeApiBase('/api')).toBe('/api');
    expect(normalizeApiBase('/api/')).toBe('/api');
    expect(normalizeApiBase('https://api.example.com/v1')).toBe('https://api.example.com/v1');
    expect(normalizeApiBase('http://10.0.0.8:8080/api/')).toBe('http://10.0.0.8:8080/api');
  });

  it('拒绝带引号、换行、反斜杠的伪地址', () => {
    expect(normalizeApiBase('https://evil.example.com/"; alert(1)')).toBe('/api');
    expect(normalizeApiBase('/api\n')).toBe('/api');
    expect(normalizeApiBase('//evil.example.com')).toBe('/api');
    expect(normalizeApiBase('javascript:alert(1)')).toBe('/api');
  });
});

describe('normalizeIdleMinutes / normalizeTelemetry', () => {
  it('整数范围 1..1440 之外回落 30', () => {
    expect(normalizeIdleMinutes(45)).toBe(45);
    expect(normalizeIdleMinutes('15')).toBe(15);
    expect(normalizeIdleMinutes(0)).toBe(30);
    expect(normalizeIdleMinutes(1441)).toBe(30);
    expect(normalizeIdleMinutes('abc')).toBe(30);
  });

  it('布尔与常见字符串写法', () => {
    expect(normalizeTelemetry(true)).toBe(true);
    expect(normalizeTelemetry('TRUE')).toBe(true);
    expect(normalizeTelemetry('yes')).toBe(true);
    expect(normalizeTelemetry('0')).toBe(false);
    expect(normalizeTelemetry(undefined)).toBe(false);
  });
});

describe('parseRuntimeConfig', () => {
  it('缺字段时逐项回落而不是整体失败', () => {
    const cfg = parseRuntimeConfig({ apiBase: 'https://api.example.com', telemetryEnabled: 'on' });
    expect(cfg.apiBase).toBe('https://api.example.com');
    expect(cfg.basePath).toBe('/');
    expect(cfg.idleTimeoutMinutes).toBe(30);
    expect(cfg.telemetryEnabled).toBe(true);
  });

  it('非对象输入得到默认配置', () => {
    expect(parseRuntimeConfig(null)).toEqual(DEFAULT_RUNTIME_CONFIG);
    expect(parseRuntimeConfig('oops')).toEqual(DEFAULT_RUNTIME_CONFIG);
  });
});

describe('joinApiUrl / withBasePath / describeEnvironment', () => {
  it('拼接不产生重复斜杠', () => {
    expect(joinApiUrl('/api', 'health')).toBe('/api/health');
    expect(joinApiUrl('/api/', '/health')).toBe('/api/health');
    expect(joinApiUrl('https://api.example.com/v1', 'members')).toBe(
      'https://api.example.com/v1/members',
    );
    expect(joinApiUrl('/api', '')).toBe('/api');
  });

  it('站内链接挂在 base path 之下', () => {
    expect(withBasePath('/', 'members')).toBe('/members');
    expect(withBasePath('/workbench/', '/members')).toBe('/workbench/members');
    expect(withBasePath('/workbench/', '')).toBe('/workbench/');
  });

  it('环境描述区分同源与外部源', () => {
    expect(describeEnvironment({ ...DEFAULT_RUNTIME_CONFIG, apiBase: '/api' })).toContain('同源');
    expect(
      describeEnvironment({ ...DEFAULT_RUNTIME_CONFIG, apiBase: 'https://api.example.com' }),
    ).toContain('外部');
  });
});
