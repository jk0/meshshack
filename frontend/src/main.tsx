import './utils/renamedStorage'; // First: moves stored settings before anything reads them.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';
import './styles.css';
import { applyFontScale, getSavedFontScale } from './utils/fontScale';
import { PushSubscriptionProvider } from './contexts/PushSubscriptionContext';
import { DistanceUnitProvider } from './contexts/DistanceUnitContext';
import { PathHopWidthProvider } from './contexts/PathHopWidthContext';
import { RichPayloadProvider } from './contexts/RichPayloadContext';
import { isOffline } from './stores/offlineStore';
import { loadSyncedPreferences } from './utils/syncedStorage';

// Apply the saved font size before first render
applyFontScale(getSavedFontScale());

// A tab opened before a redeploy asks for lazy chunks whose hashed names no
// longer exist. Reload to pick up the new build instead of blanking the app;
// the timestamp guard stops a reload loop if the chunk is truly missing.
window.addEventListener('vite:preloadError', (event) => {
  // Offline, a reload would only bring the same page back.
  if (isOffline()) return;
  const last = Number(sessionStorage.getItem('chunkReloadAt') || 0);
  if (Date.now() - last < 10_000) return;
  event.preventDefault();
  sessionStorage.setItem('chunkReloadAt', String(Date.now()));
  window.location.reload();
});

function render() {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <PushSubscriptionProvider>
        <DistanceUnitProvider>
          <RichPayloadProvider>
            <PathHopWidthProvider>
              <App />
            </PathHopWidthProvider>
          </RichPayloadProvider>
        </DistanceUnitProvider>
      </PushSubscriptionProvider>
    </StrictMode>
  );
}

// Settings live on the server: take them before the first draw (this browser's
// copy is used if the server does not answer quickly), then re-apply the font
// size in case it changed elsewhere.
void loadSyncedPreferences().finally(() => {
  applyFontScale(getSavedFontScale());
  render();
});

// Service worker for Web Push and offline reading (requires secure context)
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js').catch((err) => {
    console.warn('Service worker registration failed:', err);
  });
}
