import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// https://vite.dev/config/
/**
 * A production bundle calls the backend at VITE_API_BASE_URL. Without it the
 * deployed site would request /api on its own (static) origin and every page
 * would fail, so a Vercel build stops with a clear message instead. Local
 * builds only warn, so `npm run build` keeps working for checks.
 */
function checkApiBaseUrl(value: string | undefined): void {
  const onVercel = Boolean(process.env.VERCEL);
  let problem: string | null = null;
  if (!value) {
    problem = 'VITE_API_BASE_URL is not set';
  } else {
    let url: URL | null = null;
    try {
      url = new URL(value);
    } catch {
      problem = `VITE_API_BASE_URL "${value}" is not a valid URL`;
    }
    if (url && onVercel && url.protocol !== 'https:') problem = 'VITE_API_BASE_URL must use https';
    if (url && onVercel && /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(url.hostname)) {
      problem = 'VITE_API_BASE_URL points at localhost';
    }
    if (url && url.pathname.replace(/\/+$/, '') !== '') {
      problem = 'VITE_API_BASE_URL must be the backend origin only (no /api or other path)';
    }
  }
  if (!problem) return;
  const message = `${problem}. Set it to the backend's public URL, e.g. https://captains-call-api.onrender.com`;
  if (onVercel) throw new Error(message);
  console.warn(`[captains-call] warning: ${message} (fine for local builds; required on Vercel).`);
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiProxyTarget = env.DEV_API_PROXY_TARGET || 'http://localhost:4000';
  if (command === 'build' && mode === 'production') checkApiBaseUrl(env.VITE_API_BASE_URL);

  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 5173,
      strictPort: true,
      // In development the browser calls same-origin /api/*, and Vite forwards
      // it to the backend. No CORS setup or exposed URLs needed locally.
      proxy: {
        '/api': { target: apiProxyTarget, changeOrigin: true },
      },
    },
    preview: {
      port: 4173,
      strictPort: true,
    },
  };
});
