export {};

declare global {
  interface AppRuntimeConfig {
    apiBase?: unknown;
    basePath?: unknown;
    idleTimeoutMinutes?: unknown;
    telemetryEnabled?: unknown;
  }

  interface Window {
    __APP_CONFIG__?: AppRuntimeConfig;
  }
}
