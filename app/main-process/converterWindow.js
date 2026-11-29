const { BrowserWindow } = require('electron');
const path = require('path');
const { AppMenus } = require('./appmenus.js');
const { defaultIconPath } = require('./appIcon.js');

let converterWindow = null;

function open() {
    if (converterWindow) {
        converterWindow.focus();
        return;
    }

    converterWindow = new BrowserWindow({
        width: 800,
        height: 600,
        minWidth: 600,
        minHeight: 400,
        title: 'Story Converter — eenky',
        icon: defaultIconPath,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
        },
        autoHideMenuBar: true
    });

    converterWindow.setMenu(null);

    const isDev = process.defaultApp || /[\\/]electron-prebuilt[\\/]/.test(process.execPath) || /[\\/]electron[\\/]/.test(process.execPath);
    if (isDev) {
        converterWindow.loadURL('http://localhost:5173/converter.html');
    } else {
        converterWindow.loadFile(path.join(__dirname, '..', 'renderer', 'dist', 'converter.html'));
    }

    converterWindow.webContents.on('did-finish-load', () => {
        converterWindow.webContents.send('change-theme', AppMenus.getTheme());
    });

    converterWindow.on('closed', () => {
        converterWindow = null;
    });
}

function close() {
    if (converterWindow) {
        converterWindow.close();
    }
}

function getBrowserWindow() {
    return converterWindow;
}

function changeTheme(theme) {
    if (converterWindow) {
        converterWindow.webContents.send('change-theme', theme);
    }
}

module.exports = { open, close, getBrowserWindow, changeTheme };
