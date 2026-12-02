import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App.js';
import { initTheme } from './app/theme.js';
import type {} from './bridge.js';
import './styles/tokens.css';
import './styles/chrome.css';
import './styles/editor.css';
import './styles/plugins.css';
import './styles/media-fit.css';

// The desktop shell draws its own window controls inside the title bar.
if (window.mintdit?.platform !== undefined) document.documentElement.dataset.shell = 'desktop';

initTheme();

const root = document.getElementById('root');
if (root === null) throw new Error('index.html is missing its #root element.');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
