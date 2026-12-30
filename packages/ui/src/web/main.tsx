import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../app/App.js';
import { LoadingScreen } from '../components/LoadingScreen.js';
import { initAppearance } from '../app/theme.js';
import { initLocale } from '../i18n/index.js';
import { BrowserStudioApi } from './api.js';
import { registerServiceWorker } from './media.js';
import '../styles/fonts.css';
import '../styles/tokens.css';
import '../styles/chrome.css';
import '../styles/editor.css';
import '../styles/loading.css';
import '../styles/plugins.css';
import '../styles/media-fit.css';
import '../styles/settings.css';

initAppearance();
initLocale();
void registerServiceWorker();

const root = document.getElementById('root');
if (root === null) throw new Error('web.html is missing its #root element.');

const api = new BrowserStudioApi();

createRoot(root).render(
  <StrictMode>
    <LoadingScreen />
    <App client={api} />
  </StrictMode>,
);
