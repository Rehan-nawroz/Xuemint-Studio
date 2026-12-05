import { app, BrowserWindow, dialog, Menu, shell, type MenuItemConstructorOptions, type MessageBoxOptions } from 'electron';
import { checkForUpdates } from './updater.js';

function about(): void {
  const window = BrowserWindow.getFocusedWindow();
  const options: MessageBoxOptions = {
    type: 'info',
    title: 'About Mintdit Studio',
    message: 'Mintdit Studio',
    detail: ['Version ' + app.getVersion(), 'A quiet, local editing room for films, cuts and captions.'].join('\n'),
  };
  if (window === null) void dialog.showMessageBox(options);
  else void dialog.showMessageBox(window, options);
}

export function installMenu(studioDir: string): void {
  const mac = process.platform === 'darwin';
  const template: MenuItemConstructorOptions[] = [];

  if (mac) {
    template.push({
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    });
  }

  const file: MenuItemConstructorOptions[] = [
    { label: 'Open project folder', click: () => { void shell.openPath(studioDir); } },
    { type: 'separator' },
    { role: 'close' },
  ];
  if (!mac) file.push({ role: 'quit' });

  const view: MenuItemConstructorOptions[] = [
    { role: 'resetZoom' },
    { role: 'zoomIn' },
    { role: 'zoomOut' },
    { type: 'separator' },
    { role: 'togglefullscreen' },
  ];
  if (!app.isPackaged) {
    view.push({ type: 'separator' }, { role: 'toggleDevTools' });
  }

  const help: MenuItemConstructorOptions[] = [];
  if (app.isPackaged) help.push({ label: 'Check for updates…', click: () => checkForUpdates() });
  help.push({ label: 'About Mintdit Studio', click: about });

  template.push(
    { label: 'File', submenu: file },
    {
      label: 'Edit',
      submenu: [
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    { label: 'View', submenu: view },
    { label: 'Help', submenu: help },
  );

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
