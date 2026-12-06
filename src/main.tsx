import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Shell } from './components/Shell';
import { parseRuntimeConfig } from './lib/runtime-config';
import './styles.css';

const config = parseRuntimeConfig(window.__APP_CONFIG__);

const container = document.getElementById('root');
if (!container) throw new Error('缺少 #root 容器');

createRoot(container).render(
  <StrictMode>
    <Shell config={config} />
  </StrictMode>,
);
