/**
 * Initialize UI functions which depend on internal modules.
 * Loaded after core UI functions are initialized in uicore.js.
 */
// Requirements
const path          = require('path')
const { Type }      = require('helios-distribution-types')

const AuthManager   = require('./assets/js/authmanager')
const ConfigManager = require('./assets/js/configmanager')
const LauncherConfig        = require('./assets/js/lisyanskconfig')
const { DistroAPI } = require('./assets/js/distromanager')

let rscShouldLoad = false
let fatalStartupError = false

// Mapping of each view to their container IDs.
const VIEWS = {
    landing: '#landingContainer',
    login: '#loginContainer',
    settings: '#settingsContainer',
    welcome: '#welcomeContainer'
}

// The currently shown view container.
let currentView
let landingShown = false
let checkingSavedSession = false

function canShowLauncherUpdate(){
    return currentView === VIEWS.landing && landingShown && !checkingSavedSession
        && ConfigManager.getSelectedAccount() != null
}

/**
 * Switch launcher views.
 * 
 * @param {string} current The ID of the current view container. 
 * @param {*} next The ID of the next view container.
 * @param {*} currentFadeTime Optional. The fade out time for the current view.
 * @param {*} nextFadeTime Optional. The fade in time for the next view.
 * @param {*} onCurrentFade Optional. Callback function to execute when the current
 * view fades out.
 * @param {*} onNextFade Optional. Callback function to execute when the next view
 * fades in.
 */
function switchView(current, next, currentFadeTime = 500, nextFadeTime = 500, onCurrentFade = () => {}, onNextFade = () => {}){
    landingShown = false
    currentView = next
    $(`${current}`).fadeOut(currentFadeTime, async () => {
        await onCurrentFade()
        $(`${next}`).fadeIn(nextFadeTime, async () => {
            await onNextFade()
            if(next === VIEWS.landing && currentView === next){
                landingShown = true
                maybePromptLauncherUpdate()
            }
        })
    })
}

/**
 * Get the currently shown view container.
 * 
 * @returns {string} The currently shown view container.
 */
function getCurrentView(){
    return currentView
}

/**
 * Resolve the distribution entry for the currently selected Lisyansk server.
 */
function resolveDistroServer(data, serverId = ConfigManager.getSelectedServer()){
    const selected = LauncherConfig.getServer(serverId) || LauncherConfig.SERVERS[0]
    return data.getServerById(selected.distroId) || data.getMainServer() || data.servers[0] || null
}

async function showMainUI(data){

    await prepareSettings(true)
    updateSelectedServer(LauncherConfig.getServer(ConfigManager.getSelectedServer()) || LauncherConfig.SERVERS[0])
    refreshServerStatus()
    setTimeout(() => {
        $('#main').show()

        const isLoggedIn = ConfigManager.getSelectedAccount() != null

        // If this is enabled in a development environment we'll get ratelimited.
        // The relaunch frequency is usually far too high.
        if(!isDev && isLoggedIn){
            checkingSavedSession = true
            validateSelectedAccount().then(valid => {
                checkingSavedSession = false
                if(valid) maybePromptLauncherUpdate()
            }).catch(error => {
                console.error('Could not validate the saved session.', error)
            })
        }

        if(ConfigManager.isFirstLaunch()){
            currentView = VIEWS.welcome
            $(VIEWS.welcome).fadeIn(1000)
        } else {
            if(isLoggedIn){
                currentView = VIEWS.landing
                $(VIEWS.landing).fadeIn(1000, () => {
                    if(currentView === VIEWS.landing){
                        landingShown = true
                        maybePromptLauncherUpdate()
                    }
                })
            } else {
                // One authentication method: go straight to the login form.
                loginCancelEnabled(false)
                loginViewOnSuccess = VIEWS.landing
                loginViewOnCancel = VIEWS.login
                currentView = VIEWS.login
                $(VIEWS.login).fadeIn(1000)
            }
        }

        setTimeout(() => {
            $('#loadingContainer').fadeOut(500)
        }, 250)
        
    }, 750)
}

function showFatalStartupError(){
    setTimeout(() => {
        $('#loadingContainer').fadeOut(250, () => {
            setOverlayContent(
                Lang.queryJS('uibinder.startup.fatalErrorTitle'),
                Lang.queryJS('uibinder.startup.fatalErrorMessage'),
                Lang.queryJS('uibinder.startup.closeButton')
            )
            setOverlayHandler(() => {
                const window = remote.getCurrentWindow()
                window.close()
            })
            toggleOverlay(true)
        })
    }, 750)
}

/**
 * Common functions to perform after refreshing the distro index.
 * 
 * @param {Object} data The distro index object.
 */
function onDistroRefresh(data){
    updateSelectedServer(LauncherConfig.getServer(ConfigManager.getSelectedServer()) || LauncherConfig.SERVERS[0])
    refreshServerStatus()
    syncModConfigurations(data)
    ensureJavaSettings(data)
}

/**
 * Sync the mod configurations with the distro index.
 * 
 * @param {Object} data The distro index object.
 */
function syncModConfigurations(data){

    const syncedCfgs = []

    for(const { id, distroId } of LauncherConfig.SERVERS){
        const server = resolveDistroServer(data, id)
        const oldConfig = ConfigManager.getModConfiguration(id) ?? ConfigManager.getModConfiguration(distroId)
        const mods = {}

        for(const module of server?.modules ?? []){
            const type = module.rawModule.type
            if(type !== Type.ForgeMod && type !== Type.LiteMod && type !== Type.LiteLoader && type !== Type.FabricMod){
                continue
            }
            const required = module.getRequired().value
            const defaults = scanOptionalSubModules(module.subModules, module)
            if(required && typeof defaults !== 'object'){
                continue
            }
            const moduleId = module.getVersionlessMavenIdentifier()
            const previous = oldConfig?.mods?.[moduleId]
            mods[moduleId] = previous == null ? defaults : mergeModConfiguration(previous, defaults, required)
        }
        syncedCfgs.push({ id, mods })
    }

    ConfigManager.setModConfigurations(syncedCfgs)
    ConfigManager.save()
}

/**
 * Ensure java configurations are present for the available servers.
 * 
 * @param {Object} data The distro index object.
 */
function ensureJavaSettings(data) {

    for(const { id, distroId } of LauncherConfig.SERVERS){
        const server = resolveDistroServer(data, id)
        if(server != null){
            ConfigManager.ensureJavaConfig(id, server.effectiveJavaOptions, server.rawServer.javaOptions?.ram, distroId)
        }
    }

    ConfigManager.save()
}

/**
 * Recursively scan for optional sub modules. If none are found,
 * this function returns a boolean. If optional sub modules do exist,
 * a recursive configuration object is returned.
 * 
 * @returns {boolean | Object} The resolved mod configuration.
 */
function scanOptionalSubModules(mdls, origin){
    if(mdls != null){
        const mods = {}

        for(let mdl of mdls){
            const type = mdl.rawModule.type
            // Optional types.
            if(type === Type.ForgeMod || type === Type.LiteMod || type === Type.LiteLoader || type === Type.FabricMod){
                // It is optional.
                if(!mdl.getRequired().value){
                    mods[mdl.getVersionlessMavenIdentifier()] = scanOptionalSubModules(mdl.subModules, mdl)
                } else {
                    if(mdl.hasSubModules()){
                        const v = scanOptionalSubModules(mdl.subModules, mdl)
                        if(typeof v === 'object'){
                            mods[mdl.getVersionlessMavenIdentifier()] = v
                        }
                    }
                }
            }
        }

        if(Object.keys(mods).length > 0){
            const ret = {
                mods
            }
            if(!origin.getRequired().value){
                ret.value = origin.getRequired().def
            }
            return ret
        }
    }
    return origin.getRequired().def
}

/**
 * Recursively merge an old configuration into a new configuration.
 * 
 * @param {boolean | Object} o The old configuration value.
 * @param {boolean | Object} n The new configuration value.
 * @param {boolean} nReq If the new value is a required mod.
 * 
 * @returns {boolean | Object} The merged configuration.
 */
function mergeModConfiguration(o, n, nReq = false){
    if(typeof o === 'boolean'){
        if(typeof n === 'boolean') return o
        else if(typeof n === 'object'){
            if(!nReq){
                n.value = o
            }
            return n
        }
    } else if(typeof o === 'object'){
        if(typeof n === 'boolean') return typeof o.value !== 'undefined' ? o.value : true
        else if(typeof n === 'object'){
            if(!nReq){
                n.value = typeof o.value !== 'undefined' ? o.value : true
            }

            const newMods = Object.keys(n.mods)
            for(let i=0; i<newMods.length; i++){

                const mod = newMods[i]
                if(o.mods[mod] != null){
                    n.mods[mod] = mergeModConfiguration(o.mods[mod], n.mods[mod])
                }
            }

            return n
        }
    }
    // If for some reason we haven't been able to merge,
    // wipe the old value and use the new one. Just to be safe
    return n
}

async function validateSelectedAccount(){
    const selectedAcc = ConfigManager.getSelectedAccount()
    if(selectedAcc == null){
        return true
    }

    const val = await AuthManager.validateSelected()
    if(val){
        return true
    }

    // The session cannot be refreshed: the user must sign in again.
    ConfigManager.removeAuthAccount(selectedAcc.uuid)
    ConfigManager.save()

    updateSelectedAccount(null)

    setOverlayContent(
        Lang.queryJS('uibinder.validateAccount.failedMessageTitle'),
        Lang.queryJS('uibinder.validateAccount.failedMessage', { 'account': selectedAcc.displayName }),
        Lang.queryJS('uibinder.validateAccount.loginButton')
    )
    setOverlayHandler(() => {
        // Pre-populate only the local part; the domain is added on login.
        const shortName = (selectedAcc.username || '').split('@')[0]
        document.getElementById('loginUsername').value = shortName
        validateLoginUsername()
        loginViewOnSuccess = getCurrentView()
        loginViewOnCancel = getCurrentView()
        loginCancelEnabled(false)
        toggleOverlay(false)
        switchView(getCurrentView(), VIEWS.login)
    })
    toggleOverlay(true)
    return false
}

// Synchronous Listener
document.addEventListener('readystatechange', async () => {

    if (document.readyState === 'interactive' || document.readyState === 'complete'){
        if(rscShouldLoad){
            rscShouldLoad = false
            if(!fatalStartupError){
                const data = await DistroAPI.getDistribution()
                await showMainUI(data)
            } else {
                showFatalStartupError()
            }
        } 
    }

}, false)

// Actions that must be performed after the distribution index is downloaded.
ipcRenderer.on('distributionIndexDone', async (event, res) => {
    if(res) {
        const data = await DistroAPI.getDistribution()
        syncModConfigurations(data)
        ensureJavaSettings(data)
        if(document.readyState === 'interactive' || document.readyState === 'complete'){
            await showMainUI(data)
        } else {
            rscShouldLoad = true
        }
    } else {
        fatalStartupError = true
        if(document.readyState === 'interactive' || document.readyState === 'complete'){
            showFatalStartupError()
        } else {
            rscShouldLoad = true
        }
    }
})

// Util for development
async function devModeToggle() {
    DistroAPI.toggleDevMode(true)
    const data = await DistroAPI.refreshDistributionOrFallback()
    ensureJavaSettings(data)
    updateSelectedServer(LauncherConfig.getServer(ConfigManager.getSelectedServer()) || LauncherConfig.SERVERS[0])
    syncModConfigurations(data)
}
