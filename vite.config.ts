import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 构建期常量：版本号与构建时间进页脚。
// 版本号来自 package.json / APP_VERSION 构建参数；构建时间来自 SOURCE_DATE_EPOCH 或当前 UTC 时间。
const pkgVersion = process.env.APP_VERSION ?? process.env.npm_package_version ?? '0.0.0';
const buildTime = process.env.BUILD_TIME ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
const buildCommit = (process.env.APP_COMMIT ?? '').slice(0, 12);

export default defineConfig({
  plugins: [react()],
  // 相对路径产物：入口页用 ./assets/ 引用，配合运行时 <base href> 支持任意挂载前缀
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkgVersion),
    __BUILD_TIME__: JSON.stringify(buildTime),
    __APP_COMMIT__: JSON.stringify(buildCommit),
  },
  build: {
    target: 'es2020',
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    // 体积闸门由 scripts/check-bundle-size.mjs 负责（首屏 JS gzip ≤ 350 KB）
    reportCompressedSize: false,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom'],
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
