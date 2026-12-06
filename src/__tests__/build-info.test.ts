import { describe, expect, it } from 'vitest';
import {
  formatBuildTime,
  formatFooterLabel,
  normalizeVersion,
  readBuildInfo,
} from '../lib/build-info';

describe('formatBuildTime', () => {
  it('把 ISO 时间格式化成 UTC 展示串', () => {
    expect(formatBuildTime('2026-12-06T02:11:00Z')).toBe('2026-12-06 02:11 UTC');
    expect(formatBuildTime('2026-01-02T03:04:05.123Z')).toBe('2026-01-02 03:04 UTC');
  });

  it('非法时间不抛异常', () => {
    expect(formatBuildTime('')).toBe('构建时间未知');
    expect(formatBuildTime('2026-12-06 02:11')).toBe('构建时间未知');
    expect(formatBuildTime('yesterday')).toBe('构建时间未知');
  });
});

describe('normalizeVersion', () => {
  it('保留常规语义化版本，拒绝注入字符与超长值', () => {
    expect(normalizeVersion('1.2.3')).toBe('1.2.3');
    expect(normalizeVersion(' 0.9.3-rc.1 ')).toBe('0.9.3-rc.1');
    expect(normalizeVersion('<script>')).toBe('0.0.0');
    expect(normalizeVersion('x'.repeat(41))).toBe('0.0.0');
    expect(normalizeVersion(undefined)).toBe('0.0.0');
  });
});

describe('formatFooterLabel / readBuildInfo', () => {
  it('页脚标签包含版本与构建时间', () => {
    const label = formatFooterLabel({
      version: '0.9.3',
      builtAtIso: '2026-12-06T02:11:00Z',
      builtAtDisplay: '2026-12-06 02:11 UTC',
      commit: 'abc1234',
    });
    expect(label).toBe('0.9.3 · 2026-12-06 02:11 UTC');
  });

  it('未注入构建常量时不抛 ReferenceError', () => {
    const info = readBuildInfo();
    expect(info.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(info.builtAtDisplay.length).toBeGreaterThan(0);
  });
});
