// 空闲登出：APP_IDLE_TIMEOUT_MINUTES 是运行时配置，前端必须真的用起来，
// 否则「同一镜像部署到任意环境」只是配置文件里的摆设。

export interface IdleState {
  readonly expiresAtMs: number;
  readonly remainingMs: number;
  readonly expired: boolean;
}

export const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

export function computeIdleState(
  lastActivityMs: number,
  nowMs: number,
  timeoutMinutes: number,
): IdleState {
  const minutes = Number.isFinite(timeoutMinutes) && timeoutMinutes > 0 ? timeoutMinutes : 30;
  const expiresAtMs = lastActivityMs + minutes * 60_000;
  const remainingMs = expiresAtMs - nowMs;
  return { expiresAtMs, remainingMs: Math.max(remainingMs, 0), expired: remainingMs <= 0 };
}

export function formatRemaining(remainingMs: number): string {
  const totalSeconds = Math.max(Math.ceil(remainingMs / 1000), 0);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** 遥测开关只影响本地计数，不向任何外部地址发送数据（合规要求）。 */
export function shouldRecordTelemetry(enabled: boolean, eventName: string): boolean {
  if (!enabled) return false;
  return /^[a-z][a-z0-9_.-]{2,63}$/.test(eventName);
}
