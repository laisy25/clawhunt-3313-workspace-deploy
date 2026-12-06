import { describe, expect, it } from 'vitest';
import { ACTIVITY_EVENTS, computeIdleState, formatRemaining, shouldRecordTelemetry } from '../lib/idle';
import { MODULES, findModule, readyModules, statusLabel } from '../lib/modules';

describe('computeIdleState', () => {
  const now = Date.UTC(2026, 11, 6, 2, 0, 0);

  it('按时长算出到期时间与剩余毫秒', () => {
    const state = computeIdleState(now - 60_000, now, 30);
    expect(state.expired).toBe(false);
    expect(state.remainingMs).toBe(29 * 60_000);
    expect(new Date(state.expiresAtMs).toISOString()).toBe('2026-12-06T02:29:00.000Z');
  });

  it('超时后剩余归零且标记过期', () => {
    const state = computeIdleState(now - 31 * 60_000, now, 30);
    expect(state.expired).toBe(true);
    expect(state.remainingMs).toBe(0);
  });

  it('非法时长回落到 30 分钟', () => {
    expect(computeIdleState(now, now, 0).remainingMs).toBe(30 * 60_000);
    expect(computeIdleState(now, now, Number.NaN).remainingMs).toBe(30 * 60_000);
  });
});

describe('formatRemaining', () => {
  it('输出 mm:ss 且负值归零', () => {
    expect(formatRemaining(65_000)).toBe('01:05');
    expect(formatRemaining(0)).toBe('00:00');
    expect(formatRemaining(-500)).toBe('00:00');
  });
});

describe('shouldRecordTelemetry', () => {
  it('关闭时一律不记录，开启时只接受规范事件名', () => {
    expect(shouldRecordTelemetry(false, 'shell.api_probe')).toBe(false);
    expect(shouldRecordTelemetry(true, 'shell.api_probe')).toBe(true);
    expect(shouldRecordTelemetry(true, 'bad event')).toBe(false);
    expect(shouldRecordTelemetry(true, 'x')).toBe(false);
  });
});

describe('modules 导航模型', () => {
  it('模块 id 唯一且路由以 / 开头', () => {
    const ids = MODULES.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const mod of MODULES) expect(mod.route.startsWith('/')).toBe(true);
  });

  it('能按 id 查找并筛出可用模块', () => {
    expect(findModule('crm')?.title).toBe('会员数据中台');
    expect(findModule('nope')).toBeUndefined();
    expect(readyModules().length).toBeGreaterThanOrEqual(2);
  });

  it('状态文案固定为中文标签', () => {
    expect(statusLabel('ready')).toBe('可用');
    expect(statusLabel('stub')).toBe('接口桩');
    expect(statusLabel('planned')).toBe('规划中');
  });

  it('参与空闲计时的事件覆盖指针与键盘', () => {
    expect(ACTIVITY_EVENTS).toContain('keydown');
    expect(ACTIVITY_EVENTS).toContain('pointerdown');
  });
});
