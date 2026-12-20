/**
 * Core UI functions are initialized in this file. This prevents
 * unexpected errors from breaking the core features. Specifically,
 * actions in this file should not require the usage of any internal
 * modules, excluding dependencies.
 */
// Requirements
const $                              = require('jquery')
const {ipcRenderer, shell, webFrame} = require('electron')
const remote                         = require('@electron/remote')
const isDev                          = require('./assets/js/isdev')
const { LoggerUtil }                 = require('helios-core')
const Lang                           = require('./assets/js/langloader')

const loggerUICore             = LoggerUtil.getLogger('UICore')
const loggerAutoUpdater        = LoggerUtil.getLogger('AutoUpdater')

// Log deprecation and process warnings.
process.traceProcessWarnings = true
process.traceDeprecation = true

// Disable eval function.
window.eval = global.eval = function () {
    throw new Error('Sorry, this app does not support window.eval().')
}

// Display warning when devtools window is opened.
remote.getCurrentWebContents().on('devtools-opened', () => {
    console.log('%cThe console is dark and full of terrors.', 'color: white; -webkit-text-stroke: 4px #a02d2a; font-size: 60px; font-weight: bold')
    console.log('%cIf you\'ve been told to paste something here, you\'re being scammed.', 'font-size: 16px')
    console.log('%cUnless you know exactly what you\'re doing, close this window.', 'font-size: 16px')
})

// Disable zoom, needed for darwin.
webFrame.setZoomLevel(0)
webFrame.setVisualZoomLevelLimits(1, 1)

let offeredLauncherUpdate
let installAfterDownload

function maybePromptLauncherUpdate(){
    if(isDev || process.env.PORTABLE_EXECUTABLE_FILE || !canShowLauncherUpdate()
        || isOverlayVisible() || isLauncherGameActive()) return

    const { phase, info } = launcherUpdateState
    const dialog = document.getElementById('launcherUpdateDialog')
    if(phase !== 'available' || !info?.version || offeredLauncherUpdate === info.version || dialog.open) return

    offeredLauncherUpdate = info.version
    dialog.returnValue = 'later'
    document.getElementById('launcherUpdatePromptText').textContent =
        Lang.queryJS('settings.updates.promptText', { version: info.version })
    dialog.showModal()
}

function requestLauncherUpdate(info, installWhenReady = false){
    if(process.platform === 'darwin'){
        const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
        shell.openExternal(`https://github.com/${SettingsConfig.GITHUB_REPO}/releases/download/v${info.version}/Lisyansk-Launcher-setup-${info.version}-${arch}.dmg`)
        return
    }

    if(installWhenReady) installAfterDownload = info.version
    ipcRenderer.send('autoUpdateAction', 'downloadUpdate')
}

document.addEventListener('DOMContentLoaded', () => {
    if(isDev || process.env.PORTABLE_EXECUTABLE_FILE) return

    const updateButton = document.getElementById('landingUpdateButton')
    const dialog = document.getElementById('launcherUpdateDialog')
    dialog.addEventListener('close', () => {
        if(dialog.returnValue === 'install' && launcherUpdateState.phase === 'available'
            && launcherUpdateState.info.version === offeredLauncherUpdate && canShowLauncherUpdate()){
            requestLauncherUpdate(launcherUpdateState.info, true)
        }
    })
    updateButton.onclick = () => {
        switchView(getCurrentView(), VIEWS.settings, 500, 500, () => {
            settingsNavItemListener(document.getElementById('settingsNavUpdate'), false)
        })
    }
    ipcRenderer.on('autoUpdateNotification', (_event, state) => {
        if(state.phase === 'error'){
            loggerAutoUpdater.error(state.message)
            installAfterDownload = undefined
        }
        prepareUpdateTab(state)
        updateButton.hidden = !['available', 'downloading', 'ready', 'error'].includes(state.phase)
        if(state.phase === 'ready' && installAfterDownload === state.info.version){
            installAfterDownload = undefined
            if(canShowLauncherUpdate() && !isLauncherGameActive() && !isOverlayVisible()){
                ipcRenderer.send('autoUpdateAction', 'installUpdateNow')
            }
        }
        maybePromptLauncherUpdate()
    })
    ipcRenderer.send('autoUpdateAction', 'initAutoUpdater')
}, { once: true })

/* jQuery Example
$(function(){
    loggerUICore.info('UICore Initialized');
})*/

document.addEventListener('readystatechange', function () {
    if (document.readyState === 'interactive'){
        loggerUICore.info('UICore Initializing..')

        // Bind close button.
        Array.from(document.getElementsByClassName('fCb')).map((val) => {
            val.addEventListener('click', e => {
                const window = remote.getCurrentWindow()
                window.close()
            })
        })

        // Bind restore down button.
        Array.from(document.getElementsByClassName('fRb')).map((val) => {
            val.addEventListener('click', e => {
                const window = remote.getCurrentWindow()
                if(window.isMaximized()){
                    window.unmaximize()
                } else {
                    window.maximize()
                }
                document.activeElement.blur()
            })
        })

        // Bind minimize button.
        Array.from(document.getElementsByClassName('fMb')).map((val) => {
            val.addEventListener('click', e => {
                const window = remote.getCurrentWindow()
                window.minimize()
                document.activeElement.blur()
            })
        })

        // Remove focus from social media buttons once they're clicked.
        Array.from(document.getElementsByClassName('mediaURL')).map(val => {
            val.addEventListener('click', e => {
                document.activeElement.blur()
            })
        })

    }

}, false)

/**
 * Open web links in the user's default browser.
 */
$(document).on('click', 'a[href^="http"]', function(event) {
    event.preventDefault()
    shell.openExternal(this.href)
})

/**
 * Opens DevTools window if you hold (ctrl + shift + i).
 * This will crash the program if you are using multiple
 * DevTools, for example the chrome debugger in VS Code. 
 */
document.addEventListener('keydown', function (e) {
    if((e.key === 'I' || e.key === 'i') && e.ctrlKey && e.shiftKey){
        let window = remote.getCurrentWindow()
        window.toggleDevTools()
    }
})
