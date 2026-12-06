import { formatFooterLabel, readBuildInfo } from '../lib/build-info';

export function Footer() {
  const info = readBuildInfo();
  const label = formatFooterLabel(info);
  return (
    <footer className="shell__footer">
      <span>会员空间平台 · 一期工作台外壳</span>
      <span className="shell__build" data-testid="build-label">
        构建 {label}
        {info.commit ? ` · ${info.commit}` : ''}
      </span>
    </footer>
  );
}
