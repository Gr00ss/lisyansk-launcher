const remoteMain = require('@electron/remote/main')
remoteMain.initialize()

// Requirements
const { app, BrowserWindow, ipcMain, Menu } = require('electron')
const autoUpdater                       = require('electron-updater').autoUpdater
const ejse                              = require('ejs-electron')
const isDev                             = require('./app/assets/js/isdev')
const path                              = require('path')
const { pathToFileURL }                 = require('url')
const LangLoader                        = require('./app/assets/js/langloader')
const isPortable                        = process.platform === 'win32' && Boolean(process.env.PORTABLE_EXECUTABLE_FILE)

// Setup Lang
LangLoader.setupLanguage()

const updatesEnabled = !isDev && !isPortable
let autoUpdatesStarted = false
let updateState = { phase: 'idle' }

function sendUpdateState(target = win?.webContents) {
    if(target && !target.isDestroyed()){
        target.send('autoUpdateNotification', updateState)
    }
}

function setUpdateState(phase, details = {}) {
    updateState = { phase, ...details }
    sendUpdateState()
}

function showUpdateError(error) {
    setUpdateState('error', { message: error.message || String(error) })
}

function checkForLauncherUpdate() {
    if(['checking', 'downloading', 'ready'].includes(updateState.phase)) return
    autoUpdater.checkForUpdates().catch(error => {
        if(updateState.phase !== 'error') showUpdateError(error)
    })
}

function startAutoUpdates() {
    if(!updatesEnabled || autoUpdatesStarted) return
    autoUpdatesStarted = true

    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = false
    autoUpdater.allowDowngrade = false
    autoUpdater.disableWebInstaller = true
    autoUpdater.on('checking-for-update', () => setUpdateState('checking'))
    autoUpdater.on('update-available', info => setUpdateState('available', { info }))
    autoUpdater.on('download-progress', ({ percent }) => {
        const progress = Math.floor(percent)
        if(updateState.phase === 'downloading' && progress !== updateState.percent){
            setUpdateState('downloading', { info: updateState.info, percent: progress })
        }
    })
    autoUpdater.on('update-downloaded', (info) => setUpdateState('ready', { info }))
    autoUpdater.on('update-not-available', () => setUpdateState('current'))
    autoUpdater.on('error', showUpdateError)

    checkForLauncherUpdate()
    setInterval(checkForLauncherUpdate, 30 * 60 * 1000).unref()
}

ipcMain.on('autoUpdateAction', (event, arg) => {
    if(!updatesEnabled) return
    switch(arg){
        case 'initAutoUpdater':
            sendUpdateState(event.sender)
            startAutoUpdates()
            break
        case 'checkForUpdate':
            if(autoUpdatesStarted) checkForLauncherUpdate()
            else startAutoUpdates()
            break
        case 'downloadUpdate':
            if(updateState.phase === 'available' && process.platform !== 'darwin'){
                setUpdateState('downloading', { info: updateState.info, percent: 0 })
                autoUpdater.downloadUpdate().catch(error => {
                    if(updateState.phase !== 'error') showUpdateError(error)
                })
            }
            break
        case 'installUpdateNow':
            if(updateState.phase === 'ready') autoUpdater.quitAndInstall()
            break
        default:
            console.log('Unknown argument', arg)
            break
    }
})
// Redirect distribution index event from preloader to renderer.
ipcMain.on('distributionIndexDone', (event, res) => {
    event.sender.send('distributionIndexDone', res)
})

// Disable hardware acceleration.
// https://electronjs.org/docs/tutorial/offscreen-rendering
app.disableHardwareAcceleration()

// Keep a global reference of the window object, if you don't, the window will
// be closed automatically when the JavaScript object is garbage collected.
let win

function createWindow() {

    win = new BrowserWindow({
        width: 980,
        height: 552,
        minWidth: 360,
        minHeight: 320,
        icon: getPlatformIcon('SealCircle'),
        frame: false,
        webPreferences: {
            preload: path.join(__dirname, 'app', 'assets', 'js', 'preloader.js'),
            nodeIntegration: true,
            contextIsolation: false
        },
        backgroundColor: '#191410'
    })
    remoteMain.enable(win.webContents)

    const data = {
        lang: (str, placeHolders) => LangLoader.queryEJS(str, placeHolders)
    }
    Object.entries(data).forEach(([key, val]) => ejse.data(key, val))

    win.loadURL(pathToFileURL(path.join(__dirname, 'app', 'app.ejs')).toString())

    win.removeMenu()

    win.resizable = true

    win.on('closed', () => {
        win = null
    })
}

function createMenu(){
    
    if(process.platform === 'darwin') {

        // Extend default included application menu to continue support for quit keyboard shortcut
        let applicationSubMenu = {
            label: 'Лаунчер',
            submenu: [{
                label: 'О лаунчере',
                selector: 'orderFrontStandardAboutPanel:'
            }, {
                type: 'separator'
            }, {
                label: 'Выйти',
                accelerator: 'Command+Q',
                click: () => {
                    app.quit()
                }
            }]
        }

        // New edit menu adds support for text-editing keyboard shortcuts
        let editSubMenu = {
            label: 'Правка',
            submenu: [{
                label: 'Отменить',
                accelerator: 'CmdOrCtrl+Z',
                selector: 'undo:'
            }, {
                label: 'Повторить',
                accelerator: 'Shift+CmdOrCtrl+Z',
                selector: 'redo:'
            }, {
                type: 'separator'
            }, {
                label: 'Вырезать',
                accelerator: 'CmdOrCtrl+X',
                selector: 'cut:'
            }, {
                label: 'Копировать',
                accelerator: 'CmdOrCtrl+C',
                selector: 'copy:'
            }, {
                label: 'Вставить',
                accelerator: 'CmdOrCtrl+V',
                selector: 'paste:'
            }, {
                label: 'Выделить всё',
                accelerator: 'CmdOrCtrl+A',
                selector: 'selectAll:'
            }]
        }

        // Bundle submenus into a single template and build a menu object with it
        let menuTemplate = [applicationSubMenu, editSubMenu]
        let menuObject = Menu.buildFromTemplate(menuTemplate)

        // Assign it to the application
        Menu.setApplicationMenu(menuObject)

    }

}

function getPlatformIcon(filename){
    let ext
    switch(process.platform) {
        case 'win32':
            ext = 'ico'
            break
        case 'darwin':
        case 'linux':
        default:
            ext = 'png'
            break
    }

    return path.join(__dirname, 'app', 'assets', 'images', `${filename}.${ext}`)
}

// Start even if the renderer cannot load the game distribution.
if(updatesEnabled){
    app.on('ready', () => {
        setTimeout(startAutoUpdates, 5000)
    })
}

app.on('ready', createWindow)
app.on('ready', createMenu)

app.on('window-all-closed', () => {
    // On macOS it is common for applications and their menu bar
    // to stay active until the user quits explicitly with Cmd + Q
    if (process.platform !== 'darwin') {
        app.quit()
    }
})

app.on('activate', () => {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (win === null) {
        createWindow()
    }
})
