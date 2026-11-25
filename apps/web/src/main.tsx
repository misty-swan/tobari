import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';

import { App } from './App';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const register = () => {
    registerSW({ immediate: true });
  };
  if (document.readyState === 'complete') {
    register();
  } else {
    window.addEventListener('load', register, { once: true });
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (typeof document !== 'undefined') {
  const enableWebFonts = () => {
    const fontLink = document.getElementById('tobari-google-fonts');
    if (fontLink instanceof HTMLLinkElement && fontLink.media !== 'all') {
      fontLink.media = 'all';
    }
  };
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      window.setTimeout(enableWebFonts, 0);
    });
  } else {
    enableWebFonts();
  }
}
