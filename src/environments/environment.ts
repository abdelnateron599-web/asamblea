declare global {
  interface Window {
    __ASAMBLEA_CONFIG__?: {
      supabaseUrl: string;
      supabaseAnonKey: string;
      summaryPollIntervalMs?: number;
    };
  }
}

const runtimeConfig = typeof window === 'undefined' ? undefined : window.__ASAMBLEA_CONFIG__;

export const environment = {
  production: true,
  supabaseUrl: runtimeConfig?.supabaseUrl ?? '',
  supabaseAnonKey: runtimeConfig?.supabaseAnonKey ?? '',
  summaryPollIntervalMs: runtimeConfig?.summaryPollIntervalMs ?? 2_000,
};
