import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App.js';
import { LoadingScreen } from './components/LoadingScreen.js';
import { initAppearance } from './app/theme.js';
import { initLocale } from './i18n/index.js';
import type {} from './bridge.js';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/chrome.css';
import './styles/editor.css';
import './styles/loading.css';
import './styles/plugins.css';
import './styles/media-fit.css';
import './styles/settings.css';

// The desktop shell draws its own window controls inside the title bar.
if (window.xuemint?.platform !== undefined) document.documentElement.dataset.shell = 'desktop';

initAppearance();
initLocale();

const root = document.getElementById('root');
if (root === null) throw new Error('index.html is missing its #root element.');

createRoot(root).render(
  <StrictMode>
    <LoadingScreen />
    <App />
  </StrictMode>,
);
