import { StrictMode, Component, ErrorInfo, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { bootstrapDynamicManifestFromCache } from './utils/dynamicManifest';

const CHUNK_RECOVERY_KEY = 'abf_chunk_recovery_once_v1';

async function clearStaleCachesAndUnregisterSW(): Promise<void> {
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {}
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
  } catch {}
}

function isChunkLoadFailure(input: unknown): boolean {
  const msg =
    typeof input === 'string'
      ? input
      : input && typeof input === 'object' && 'message' in input
        ? String((input as { message?: unknown }).message || '')
        : String(input || '');
  const name =
    input && typeof input === 'object' && 'name' in input
      ? String((input as { name?: unknown }).name || '')
      : '';

  return (
    name === 'ChunkLoadError' ||
    /ChunkLoadError|Loading chunk \d+ failed|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Cannot read properties of null \(reading 'useState'\)|Invalid hook call/i.test(
      msg
    )
  );
}

/**
 * One-shot Auto-Recovery when a new deployment invalidates cached JS chunks (ChunkLoadError).
 * Runs at most ONCE per session to prevent any reload loops.
 */
function triggerOneShotChunkRecovery(): void {
  if (typeof window === 'undefined') return;
  try {
    if (sessionStorage.getItem(CHUNK_RECOVERY_KEY) === '1') {
      return;
    }
    sessionStorage.setItem(CHUNK_RECOVERY_KEY, '1');
  } catch {
    return;
  }

  clearStaleCachesAndUnregisterSW().finally(() => {
    window.location.reload();
  });
}

if (typeof window !== 'undefined') {
  // Vite native preload error event for dynamic import failures
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    triggerOneShotChunkRecovery();
  });

  window.addEventListener('error', (event) => {
    if (isChunkLoadFailure(event.error || event.message)) {
      triggerOneShotChunkRecovery();
    }
  });

  window.addEventListener('unhandledrejection', (event) => {
    if (isChunkLoadFailure(event.reason)) {
      triggerOneShotChunkRecovery();
    }
  });

  // Clear one-shot guard after a healthy 15-second run so future deploys can auto-recover
  window.setTimeout(() => {
    try {
      sessionStorage.removeItem(CHUNK_RECOVERY_KEY);
    } catch {}
  }, 15_000);
}

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends Component<Props, State> {
  props: Props;

  constructor(props: Props) {
    super(props);
    this.props = props;
  }

  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo);
    if (isChunkLoadFailure(error)) {
      triggerOneShotChunkRecovery();
    }
  }

  public handleReset = async () => {
    try {
      localStorage.clear();
      sessionStorage.clear();
      await clearStaleCachesAndUnregisterSW();
      window.location.reload();
    } catch (e) {
      console.error(e);
      window.location.reload();
    }
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div
          dir="rtl"
          style={{
            minHeight: '100vh',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: '#FAF7F2',
            color: '#0B192C',
            fontFamily: 'sans-serif',
            padding: '24px',
            boxSizing: 'border-box',
          }}
        >
          <div
            style={{
              maxWidth: '560px',
              width: '100%',
              backgroundColor: '#ffffff',
              borderRadius: '24px',
              padding: '32px',
              boxShadow: '0 10px 25px -5px rgba(11, 25, 44, 0.1)',
              border: '1px solid #E6DFD1',
              textAlign: 'center',
            }}
          >
            <h1
              style={{
                fontSize: '22px',
                fontWeight: 900,
                color: '#0B192C',
                marginBottom: '10px',
              }}
            >
              حدث خطأ غير متوقع في التطبيق
            </h1>
            <p
              style={{
                color: '#475569',
                fontSize: '14px',
                lineHeight: '1.7',
                marginBottom: '20px',
              }}
            >
              قد يكون السبب تحديثاً جديداً في ملفات التطبيق أو تعارضاً في الذاكرة المؤقتة على الجهاز. اضغط إعادة التحميل أو مسح الكاش للتعافي فوراً.
            </p>
            <div
              style={{
                backgroundColor: '#FAF7F2',
                borderRadius: '14px',
                padding: '12px',
                textAlign: 'left',
                direction: 'ltr',
                overflow: 'auto',
                maxHeight: '120px',
                fontSize: '12px',
                fontFamily: 'monospace',
                color: '#334155',
                border: '1px solid #E6DFD1',
                marginBottom: '20px',
              }}
            >
              {this.state.error?.toString()}
            </div>
            <div
              style={{
                display: 'flex',
                gap: '10px',
                justifyContent: 'center',
                flexWrap: 'wrap',
              }}
            >
              <button
                onClick={() => window.location.reload()}
                style={{
                  padding: '11px 22px',
                  backgroundColor: '#0B192C',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '12px',
                  fontWeight: 'bold',
                  cursor: 'pointer',
                  fontSize: '13px',
                }}
              >
                إعادة تحميل الصفحة
              </button>
              <button
                onClick={this.handleReset}
                style={{
                  padding: '11px 22px',
                  backgroundColor: '#991B1B',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '12px',
                  fontWeight: 'bold',
                  cursor: 'pointer',
                  fontSize: '13px',
                }}
              >
                مسح الكاش وإعادة التشغيل
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

// Inject cached Dynamic Blob Manifest immediately (non-blocking) before beforeinstallprompt
bootstrapDynamicManifestFromCache();

// Mount React immediately (non-blocking)
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);

// Non-blocking Service Worker registration & silent auto-update after initial paint
function initServiceWorkerNonBlocking(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

  if (!import.meta.env.PROD) {
    // Ensure leftover dev-sw.js workers never serve stale Vite pre-bundled dependency chunks
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) =>
        Promise.all(
          regs
            .filter((r) => r.active?.scriptURL.includes('dev-sw') || r.installing?.scriptURL.includes('dev-sw') || r.waiting?.scriptURL.includes('dev-sw'))
            .map((r) => r.unregister())
        )
      )
      .catch(() => {});
    return;
  }

  let lastUpdateCheckMs = Date.now();

  const updateSW = registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;

      // Silent background update check every 30 minutes
      window.setInterval(() => {
        registration.update().catch(() => {});
      }, 30 * 60 * 1000);

      // Check for new version when returning to the mobile PWA from background (throttled 5 min)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && Date.now() - lastUpdateCheckMs > 5 * 60 * 1000) {
          lastUpdateCheckMs = Date.now();
          registration.update().catch(() => {});
        }
      });
    },
    onNeedRefresh() {
      // Auto-activate the updated SW smoothly without blocking the user
      updateSW(true).catch(() => {});
    },
    onRegisterError() {
      // Never block or crash the app if SW registration fails (e.g., private browsing)
    },
  });
}

if (typeof window !== 'undefined') {
  if (document.readyState === 'complete') {
    window.setTimeout(initServiceWorkerNonBlocking, 0);
  } else {
    window.addEventListener('load', () => {
      window.setTimeout(initServiceWorkerNonBlocking, 0);
    }, { once: true });
  }
}
