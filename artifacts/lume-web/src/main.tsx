import { createRoot } from 'react-dom/client';

import App from './App';
import { ErrorBoundary } from '@/components/error-boundary';
import { captureLuaVariantFromUrl } from './lib/lua-variant';
import { registerServiceWorker } from '@/lib/lua-push';

import './index.css';

// Experimento conversacional (decisão 006): ?lua=B / ?lua=C / ?lua=A, honrado só para a conta dona.
captureLuaVariantFromUrl();

createRoot(document.getElementById('root')!, {
  // Keeps caught errors off reportError(), which would raise the dev overlay.
  onCaughtError: (error, errorInfo) => {
    console.error(error, errorInfo.componentStack);
  },
}).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);

// Only for the Lua's notices: the service worker shows them and opens the Central; it caches nothing.
registerServiceWorker();
