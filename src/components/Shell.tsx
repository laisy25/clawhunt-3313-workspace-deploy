import { useCallback, useEffect, useMemo, useState } from 'react';
import { ACTIVITY_EVENTS, computeIdleState, formatRemaining, shouldRecordTelemetry } from '../lib/idle';
import type { RuntimeConfig } from '../lib/runtime-config';
import { describeEnvironment, joinApiUrl, withBasePath } from '../lib/runtime-config';
import { MODULES, statusLabel } from '../lib/modules';
import type { WorkbenchModule } from '../lib/modules';
import { Footer } from './Footer';

export interface ShellProps {
  readonly config: RuntimeConfig;
}

export function Shell({ config }: ShellProps) {
  const [activeId, setActiveId] = useState<string>(MODULES[0]?.id ?? '');
  const [lastActivityMs, setLastActivityMs] = useState<number>(() => Date.now());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [apiState, setApiState] = useState<'idle' | 'probing' | 'ok' | 'error'>('idle');
  const [apiDetail, setApiDetail] = useState<string>('');

  const active = useMemo<WorkbenchModule | undefined>(
    () => MODULES.find((m) => m.id === activeId) ?? MODULES[0],
    [activeId],
  );

  const idle = useMemo(
    () => computeIdleState(lastActivityMs, nowMs, config.idleTimeoutMinutes),
    [lastActivityMs, nowMs, config.idleTimeoutMinutes],
  );

  const markActivity = useCallback(() => setLastActivityMs(Date.now()), []);

  useEffect(() => {
    for (const name of ACTIVITY_EVENTS) {
      window.addEventListener(name, markActivity, { passive: true });
    }
    return () => {
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, markActivity);
    };
  }, [markActivity]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const probeApi = useCallback(async () => {
    setApiState('probing');
    if (shouldRecordTelemetry(config.telemetryEnabled, 'shell.api_probe')) {
      // 遥测默认关闭；开启时也只写本地计数，不发起任何外部请求。
      console.info('[telemetry] shell.api_probe');
    }
    try {
      const url = joinApiUrl(config.apiBase, 'health');
      const res = await fetch(url, { headers: { accept: 'application/json' } });
      setApiState(res.ok ? 'ok' : 'error');
      setApiDetail(`${res.status} ${res.statusText} · ${url}`);
    } catch (err) {
      setApiState('error');
      setApiDetail(`${(err as Error).name} · ${joinApiUrl(config.apiBase, 'health')}`);
    }
  }, [config.apiBase, config.telemetryEnabled]);

  return (
    <div className="shell">
      <header className="shell__header">
        <div className="shell__brand">
          <span className="shell__logo" aria-hidden="true" />
          <div>
            <h1>会员空间工作台</h1>
            <p>产业资源连接平台 · 内网私有化部署</p>
          </div>
        </div>
        <div className="shell__meta">
          <span className={`badge badge--${config.telemetryEnabled ? 'on' : 'off'}`}>
            遥测 {config.telemetryEnabled ? '已开启（仅本地计数）' : '关闭'}
          </span>
          <span className="badge">空闲 {config.idleTimeoutMinutes} 分钟登出</span>
          <span className="badge badge--mono">{describeEnvironment(config)}</span>
        </div>
      </header>

      <div className="shell__body">
        <nav className="shell__nav" aria-label="工作台模块">
          {MODULES.map((mod) => (
            <a
              key={mod.id}
              className={`navlink${mod.id === activeId ? ' navlink--active' : ''}`}
              href={withBasePath(config.basePath, mod.route)}
              onClick={(event) => {
                event.preventDefault();
                setActiveId(mod.id);
              }}
            >
              <span className="navlink__title">{mod.title}</span>
              <span className={`pill pill--${mod.status}`}>{statusLabel(mod.status)}</span>
            </a>
          ))}
        </nav>

        <main className="shell__main">
          <section className="panel">
            <h2>{active?.title ?? '工作台'}</h2>
            <p className="panel__summary">{active?.summary ?? '请选择左侧模块。'}</p>
            <dl className="kv">
              <div>
                <dt>责任组</dt>
                <dd>{active?.owner ?? '-'}</dd>
              </div>
              <div>
                <dt>路由</dt>
                <dd className="mono">{withBasePath(config.basePath, active?.route ?? '/')}</dd>
              </div>
              <div>
                <dt>状态</dt>
                <dd>{active ? statusLabel(active.status) : '-'}</dd>
              </div>
            </dl>
          </section>

          <section className="panel">
            <h2>部署自检</h2>
            <p className="panel__summary">
              当前页面由同一镜像渲染，运行时配置来自容器启动脚本生成的 <code>config.js</code>。
            </p>
            <div className="row">
              <button type="button" onClick={probeApi} disabled={apiState === 'probing'}>
                {apiState === 'probing' ? '探测中…' : '探测 API 连通性'}
              </button>
              <span className={`result result--${apiState}`}>{apiDetail || '尚未探测'}</span>
            </div>
            <p className="hint">
              空闲倒计时：<strong>{formatRemaining(idle.remainingMs)}</strong>
              {idle.expired ? ' · 已达登出阈值（示例壳不强制跳转）' : ''}
            </p>
            <p className="hint">
              API 基址：<code>{config.apiBase}</code> · 站点基路径：<code>{config.basePath}</code>
            </p>
          </section>
        </main>
      </div>

      <Footer />
    </div>
  );
}
