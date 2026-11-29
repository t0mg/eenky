const electron = require('electron');
const { template } = require('lodash');
const app = electron.app
const ipc = electron.ipcMain;
const dialog = electron.dialog;
const _ = require("lodash");
const Menu = electron.Menu;
const ProjectWindow = require("./projectWindow.js").ProjectWindow;
const inkSnippets = require("./inkSnippets.js").snippets;
const i18n = require('./i18n/i18n.js');

let recentFiles = [];
let customInkSnippets = [];
let theme = 'system';
let zoom = null;
let autoCompleteDisabled = null; // default on
let showToolbar = true;
let showFileBrowser = true;
let showKnotBrowser = false;
let showPreview = false;
let showAutoPlayer = true;
let lineWrap = true;


let callbacks = {
};

function refresh(appState = { isHome: false }) {

    let themes = [];

    // Create the themes menu, with the correct current theme ticked
    const isSystemTheme = !theme || theme === 'system' || theme === 'os';
    for (const t of ['system', 'light', 'dark']) {
        let label = t.substring(0, 1).toUpperCase() + t.substring(1);
        if (t === 'system') label = 'Match System';

        themes.push({
            label: label,
            type: 'radio',
            checked: t === 'system' ? isSystemTheme : t === theme,
            click: () => {
                theme = t;
                ProjectWindow.all().forEach(window => {
                    window.browserWindow.webContents.send('change-theme', t);
                });
                callbacks.changeTheme(t);
            }
        });
    }

    // Create menus for ink snippets (built in snippets)
    let inkMenu = {
        label: i18n._('&Ink'),
        visible: !appState.isHome,
        submenu: [],
        id: "ink"
    };
    for (var category of inkSnippets) {

        // Category separator?
        if (category.separator) {
            inkMenu.submenu.push({
                type: 'separator'
            });
            continue;
        }

        // Main categories
        var items = category.snippets.map(snippet => {
            if (snippet.separator) {
                return {
                    type: 'separator'
                };
            } else {
                return {
                    label: i18n._(snippet.name),
                    click: (item, focussedWindow) => callbacks.insertSnippet(focussedWindow, snippet.ink)
                }
            }

        });

        inkMenu.submenu.push({
            label: i18n._(category.categoryName),
            submenu: items
        });

        // Custom snippets are added later during a callback after settings has been loaded  
    }

    // Remember how many built in menu items we have so we can
    // remove any custom ones when refreshing them.
    inkMenuOriginalCount = inkMenu.submenu.length;

    // Recursively convert our settings format into the Electron template menu format.
    // Very similar, but we rename things a bit and turn "ink" into a callback.
    if (Array.isArray(customInkSnippets) && customInkSnippets.length > 0) {

        // Add separator between built-in and custom snippets
        inkMenu.submenu.push({ type: "separator" });

        function createSnippetMenuItems(menuItemsArray, parentMenuItem) {

            if (!Array.isArray(menuItemsArray)) return;

            // Create new custom menus
            for (let menuItem of menuItemsArray) {

                let templateMenuItem = {};
                let valid = false;

                if (menuItem.separator) {
                    templateMenuItem.type = "separator";
                    valid = true;
                }

                else if (menuItem.name) {
                    templateMenuItem.label = menuItem.name;

                    if (menuItem.ink) {
                        templateMenuItem.click = (item, focussedWindow) => callbacks.insertSnippet(focussedWindow, menuItem.ink)
                        valid = true;
                        if (menuItem.accelerator)
                            templateMenuItem.accelerator = menuItem.accelerator;
                        else if (menuItem.shortcut)
                            templateMenuItem.accelerator = menuItem.shortcut;
                    }

                    else if (menuItem.submenu && Array.isArray(menuItem.submenu)) {
                        valid = true;
                        templateMenuItem.submenu = [];
                        createSnippetMenuItems(menuItem.submenu, templateMenuItem);
                    }
                }

                if (valid)
                    parentMenuItem.submenu.push(templateMenuItem);
            }

        }

        createSnippetMenuItems(customInkSnippets, inkMenu);
    }

    let recentFilesSubmenu = recentFiles.map((path) => ({
        label: path,
        click: () => ProjectWindow.open(path)
    }));
    let hasRecentFiles = recentFiles.length > 0;
    if (!hasRecentFiles) {
        recentFilesSubmenu.push({
            label: i18n._('None'),
            enabled: false
        });
    }
    if (hasRecentFiles) {
        recentFilesSubmenu.push({ "type": "separator" });
        recentFilesSubmenu.push({
            label: i18n._('Clear'),
            enabled: hasRecentFiles,
            click: callbacks.clearRecent
        });
    }

    // Finally, put everything together into the full menu template
    let menuTemplate = [
        {
            label: i18n._('&File'),
            submenu: [
                {
                    label: i18n._('New Project'),
                    accelerator: 'CmdOrCtrl+N',
                    click: callbacks.new
                },
                {
                    label: i18n._('New Included Ink File'),
                    accelerator: 'CmdOrCtrl+Alt+N',
                    click: callbacks.newInclude
                },
                {
                    type: 'separator'
                },
                {
                    label: i18n._('Open...'),
                    accelerator: 'CmdOrCtrl+O',
                    click: callbacks.open
                },
                {
                    label: i18n._('Open Recent'),
                    id: "recent",
                    submenu: recentFilesSubmenu
                },
                {
                    label: i18n._('Story Converter...'),
                    click: () => {
                        if (callbacks.openStoryConverter) callbacks.openStoryConverter();
                    }
                },
                {
                    type: 'separator'
                },
                {
                    label: i18n._('Save Project'),
                    accelerator: 'CmdOrCtrl+S',
                    enabled: callbacks.isFocusedWindow,
                    click: callbacks.save
                },
                {
                    type: 'separator'
                },
                {
                    label: i18n._('Export to JSON...'),
                    accelerator: 'CmdOrCtrl+Shift+S',
                    enabled: callbacks.isFocusedWindow,
                    click: callbacks.exportJson
                },
                {
                    label: i18n._('Export for web...'),
                    enabled: callbacks.isFocusedWindow,
                    click: callbacks.exportForWeb
                },
                {
                    label: i18n._('Export story.js only...'),
                    accelerator: 'CmdOrCtrl+Alt+S',
                    enabled: callbacks.isFocusedWindow,
                    click: callbacks.exportJSOnly
                },
                {
                    label: i18n._('Compile to .eenk package...'),
                    accelerator: 'CmdOrCtrl+B',
                    click: () => {
                        if (callbacks.compileEenkBin) callbacks.compileEenkBin();
                    }
                },
                {
                    type: 'separator'
                },
                {
                    label: i18n._('Close'),
                    click: (item, focusedWindow) => {
                        if (focusedWindow) focusedWindow.close();
                    }
                }
            ]
        },
        {
            label: i18n._('&Edit'),
            visible: !appState.isHome,
            submenu: [
                {
                    label: i18n._('Undo'),
                    accelerator: 'CmdOrCtrl+Z',
                    role: 'undo'
                },
                {
                    label: i18n._('Redo'),
                    accelerator: 'Shift+CmdOrCtrl+Z',
                    role: 'redo'
                },
                {
                    type: 'separator'
                },
                {
                    label: i18n._('Cut'),
                    accelerator: 'CmdOrCtrl+X',
                    role: 'cut'
                },
                {
                    label: i18n._('Copy'),
                    accelerator: 'CmdOrCtrl+C',
                    role: 'copy'
                },
                {
                    label: i18n._('Paste'),
                    accelerator: 'CmdOrCtrl+V',
                    role: 'paste'
                },
                {
                    label: i18n._('Select All'),
                    accelerator: 'CmdOrCtrl+A',
                    role: 'selectall'
                },
                {
                    type: 'separator'
                },
                {
                    label: i18n._('Find / Replace'),
                    accelerator: 'CmdOrCtrl+F',
                    click: callbacks.find
                }
            ]
        },
        {
            label: i18n._("&View"),
            submenu: [
                {
                    label: i18n._('Toggle Full Screen'),
                    accelerator: process.platform === 'darwin' ? 'Ctrl+Command+F' : 'F11',
                    click(item, focusedWindow) {
                        if (focusedWindow)
                            focusedWindow.setFullScreen(!focusedWindow.isFullScreen());
                    }
                },
                {
                    label: i18n._('Theme'),
                    submenu: themes
                },
                {
                    label: i18n._("Zoom (Increase) "),
                    accelerator: 'CmdOrCtrl+Plus',
                    click: callbacks.zoomIn
                },
                {
                    label: i18n._("Zoom (Decrease) "),
                    accelerator: 'CmdOrCtrl+=',
                    click: callbacks.zoomOut
                },
                {
                    label: i18n._("Reset Zoom"),
                    accelerator: 'CmdOrCtrl+0',
                    click: callbacks.zoomReset
                },
                {
                    label: i18n._("Auto-complete"),
                    type: "checkbox",
                    checked: !autoCompleteDisabled,
                    click: callbacks.toggleAutoComplete
                },
                {
                    label: i18n._("Line Wrap"),
                    type: "checkbox",
                    checked: lineWrap,
                    click: callbacks.toggleLineWrap
                },
                {
                    label: i18n._("Toolbar"),
                    type: "checkbox",
                    checked: showToolbar,
                    click: callbacks.toggleToolbar
                },
                {
                    label: i18n._("File Browser"),
                    type: "checkbox",
                    checked: showFileBrowser,
                    click: callbacks.toggleFileBrowser
                },
                {
                    label: i18n._("Knot Browser"),
                    type: "checkbox",
                    checked: showKnotBrowser,
                    click: callbacks.toggleKnotBrowser
                },
                {
                    label: i18n._("Auto-Player"),
                    type: "checkbox",
                    checked: showAutoPlayer,
                    accelerator: 'CmdOrCtrl+Shift+A',
                    click: callbacks.toggleAutoPlayer
                },
                {
                    label: i18n._("Preview Panel"),
                    type: "checkbox",
                    checked: showPreview,
                    click: callbacks.togglePreview
                }

            ]
        },
        {
            label: i18n._('&Story'),
            visible: !appState.isHome,
            submenu: [
                {
                    label: i18n._('Go to anything...'),
                    accelerator: 'CmdOrCtrl+P',
                    click: callbacks.gotoAnything
                },
                {
                    label: i18n._('Next Issue'),
                    accelerator: 'CmdOrCtrl+.',
                    click: callbacks.nextIssue
                },
                {
                    label: i18n._('Add watch expression...'),
                    accelerator: 'CmdOrCtrl+W',
                    click: callbacks.addWatchExpression
                },
                {
                    label: i18n._('Tags visible'),
                    type: "checkbox",
                    checked: true,
                    click: callbacks.toggleTags
                },
                {
                    label: i18n._('Word count and more'),
                    accelerator: 'CmdOrCtrl+Shift+C',
                    enabled: callbacks.isFocusedWindow,
                    click: callbacks.stats
                }
            ]
        },

        inkMenu,

        {
            label: i18n._('&Device'),
            visible: !appState.isHome,
            submenu: [
                {
                    label: i18n._('Device Management...'),
                    accelerator: 'CmdOrCtrl+D',
                    click: () => {
                        if (callbacks.openDeviceManagement) callbacks.openDeviceManagement();
                    }
                },
                {
                    label: i18n._('Launch Simulator'),
                    accelerator: 'CmdOrCtrl+L',
                    click: () => {
                        if (callbacks.launchSimulator) callbacks.launchSimulator();
                    }
                }
            ]
        },

        {
            label: i18n._('&Window'),
            role: 'window',
            submenu: [
                {
                    label: i18n._('Minimize'),
                    accelerator: 'CmdOrCtrl+M',
                    role: 'minimize'
                },
                {
                    label: i18n._('Close'),
                    click: (item, focusedWindow) => {
                        if (focusedWindow) focusedWindow.close();
                    }
                },
                {
                    label: i18n._('Developer'),
                    submenu: [
                        {
                            label: i18n._('Reload web view'),
                            accelerator: 'CmdOrCtrl+R',
                            click(item, focusedWindow) {
                                if (!focusedWindow) return;
                                dialog.showMessageBox(focusedWindow, {
                                    type: 'question',
                                    buttons: [i18n._('Yes'), i18n._('Cancel')],
                                    title: i18n._('Reload?'),
                                    message: i18n._('Are you sure you want to reload the current window? Any unsaved changes will be lost.')
                                }).then(result => {
                                    let clickedOkay = result.response == 0;
                                    if (clickedOkay) {
                                        focusedWindow.reload();
                                    }
                                })

                            }
                        },
                        {
                            label: i18n._('Toggle Developer Tools'),
                            accelerator: process.platform === 'darwin' ? 'Alt+Command+I' : 'Ctrl+Shift+I',
                            click(item, focusedWindow) {
                                if (focusedWindow)
                                    focusedWindow.webContents.toggleDevTools();
                            }
                        },
                    ]
                },
            ]
        },
        {
            label: i18n._('&Help'),
            role: 'help',
            submenu: [
                {
                    label: i18n._('Open Ink Documentation'),
                    accelerator: 'F1',
                    click: callbacks.showDocs
                },
                {
                    label: i18n._('Keyboard Shortcuts'),
                    accelerator: 'CmdOrCtrl+K',
                    enabled: callbacks.isFocusedWindow,
                    click: callbacks.keyboardShortcuts
                },
                {
                    type: 'separator'
                },
                {
                    label: i18n._('Check for Updates...'),
                    click: callbacks.checkForUpdates
                }
            ]
        },
    ];

    // Customise menus for the specific platform
    const name = app.getName();
    const aboutWindowLabel = i18n._('About ') + name;
    // Mac specific menus
    if (process.platform === 'darwin') {
        menuTemplate.unshift({
            label: name,
            submenu: [
                {
                    label: aboutWindowLabel,
                    click: callbacks.showAbout
                    // role: 'about'
                },
                {
                    label: i18n._('Check for Updates...'),
                    click: callbacks.checkForUpdates
                },
                {
                    type: 'separator'
                },
                {
                    label: i18n._('Services'),
                    role: 'services',
                    submenu: []
                },
                {
                    type: 'separator'
                },
                {
                    label: i18n._('Hide ') + name,
                    accelerator: 'Command+H',
                    role: 'hide'
                },
                {
                    label: i18n._('Hide Others'),
                    accelerator: 'Command+Alt+H',
                    role: 'hideothers'
                },
                {
                    label: i18n._('Show All'),
                    role: 'unhide'
                },
                {
                    type: 'separator'
                },
                {
                    label: i18n._('Quit'),
                    accelerator: 'Command+Q',
                    click() { app.quit(); }
                },
            ]
        });

        var windowMenu = _.find(menuTemplate, menu => menu.role == "window");
        windowMenu.submenu.push(
            {
                type: 'separator'
            },
            {
                label: i18n._('Bring All to Front'),
                role: 'front'
            }
        );
    }
    else {
        // Windows specific menu items
        menuTemplate.find(x => x.role === 'help').submenu.push(
            {
                label: aboutWindowLabel,
                click: callbacks.showAbout
            }
        );
    }


    const menu = Menu.buildFromTemplate(menuTemplate);
    Menu.setApplicationMenu(menu);
}

exports.AppMenus = {

    setCallbacks: (c) => { callbacks = c },
    setRecentFiles: (files) => { recentFiles = files },
    setTheme: (t) => theme = t,
    getTheme: () => theme,
    setZoom: (z) => zoom = z,
    setAutoCompleteDisabled: (e) => autoCompleteDisabled = e,
    setShowToolbar: (e) => showToolbar = e,
    setShowFileBrowser: (e) => showFileBrowser = e,
    setShowKnotBrowser: (e) => showKnotBrowser = e,
    setShowPreview: (e) => showPreview = e,
    setShowAutoPlayer: (e) => showAutoPlayer = e,
    setLineWrap: (e) => lineWrap = e,
    setCustomSnippetMenus: (snippets) => { customInkSnippets = snippets },
    refresh: refresh
}
