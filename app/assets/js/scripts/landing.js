/**
 * Script for landing.ejs
 */
// Requirements
const { getServerStatus }     = require('helios-core/mojang')
const { validateLocalFile }   = require('helios-core/common')
const {
    FullRepair,
    DistributionIndexProcessor,
    MojangIndexProcessor,
    downloadFile
}                             = require('helios-core/dl')
const {
    validateSelectedJvm,
    ensureJavaDirIsRoot,
    javaExecFromRoot,
    discoverBestJvmInstallation,
    latestOpenJDK,
    extractJdk
}                             = require('helios-core/java')

// Internal Requirements
const DiscordWrapper          = require('./assets/js/discordwrapper')
const ProcessBuilder          = require('./assets/js/processbuilder')
const ClientImage             = require('./assets/js/clientimage')
const LandingConfig                   = require('./assets/js/lisyanskconfig')
const AuthlibInjector          = require('./assets/js/authlibinjector')
const { ensureServerListed }   = require('./assets/js/serverlist')

// Launch Elements
const launch_content          = document.getElementById('launch_content')
const launch_details          = document.getElementById('launch_details')
const launch_progress         = document.getElementById('launch_progress')
const launch_progress_label   = document.getElementById('launch_progress_label')
const launch_details_text     = document.getElementById('launch_details_text')
const server_selection_button = document.getElementById('server_selection_button')
const landing_server_name     = document.getElementById('landingServerName')
const landing_server_address  = document.getElementById('landingServerAddress')
const user_text               = document.getElementById('user_text')
const account_button          = document.getElementById('landingAccountButton')
const account_initial         = document.getElementById('landingAccountInitial')
const player_count            = document.getElementById('player_count')
const server_online_details   = document.getElementById('serverOnlineDetails')
const server_status_wrapper   = document.getElementById('server_status_wrapper')

const loggerLanding = LoggerUtil.getLogger('Landing')
const runningMinecraft = new Set()

function isLauncherGameActive(){
    return runningMinecraft.size > 0 || !launch_details.hidden
}

/* Launch Progress Wrapper Functions */

/**
 * Show/hide the loading area.
 * 
 * @param {boolean} loading True if the loading area should be shown, otherwise false.
 */
function toggleLaunchArea(loading){
    launch_details.hidden = !loading
    launch_content.hidden = loading
    setLaunchEnabled(ConfigManager.getSelectedServer() != null)
    if(launcherUpdateState.phase === 'ready') prepareUpdateTab()
}

/**
 * Set the details text of the loading area.
 * 
 * @param {string} details The new text for the loading details.
 */
function setLaunchDetails(details){
    launch_details_text.innerHTML = details
}

/**
 * Set the value of the loading progress bar and display that value.
 * 
 * @param {number} percent Percentage (0-100)
 */
function setLaunchPercentage(percent){
    launch_progress.setAttribute('max', 100)
    launch_progress.setAttribute('value', percent)
    launch_progress_label.innerHTML = percent + '%'
}

/**
 * Set the value of the OS progress bar and display that on the UI.
 * 
 * @param {number} percent Percentage (0-100)
 */
function setDownloadPercentage(percent){
    remote.getCurrentWindow().setProgressBar(percent/100)
    setLaunchPercentage(percent)
}

/**
 * Enable or disable the launch button.
 * 
 * @param {boolean} val True to enable, false to disable.
 */
function setLaunchEnabled(val){
    document.getElementById('launch_button').disabled = !val || !launch_details.hidden
    server_selection_button.disabled = !launch_details.hidden
}

// Bind launch button
document.getElementById('launch_button').addEventListener('click', async () => {
    loggerLanding.info('Launching game..')
    setLaunchDetails(Lang.queryJS('landing.launch.pleaseWait'))
    setLaunchPercentage(0)
    toggleLaunchArea(true)
    try {
        const server = resolveDistroServer(await DistroAPI.getDistribution())
        const jExe = ConfigManager.getJavaExecutable(ConfigManager.getSelectedServer())
        if(jExe == null){
            await asyncSystemScan(server.effectiveJavaOptions)
        } else {

            const details = await validateSelectedJvm(ensureJavaDirIsRoot(jExe), server.effectiveJavaOptions.supported)
            if(details != null){
                loggerLanding.info('Jvm Details', details)
                await dlAsync()

            } else {
                await asyncSystemScan(server.effectiveJavaOptions)
            }
        }
    } catch(err) {
        loggerLanding.error('Unhandled error in during launch process.', err)
        showLaunchFailure(Lang.queryJS('landing.launch.failureTitle'), Lang.queryJS('landing.launch.failureText'))
    }
})

document.getElementById('settingsMediaButton').onclick = async () => {
    await prepareSettings()
    switchView(getCurrentView(), VIEWS.settings)
}

// The nickname opens the account tab directly.
account_button.onclick = async () => {
    await prepareSettings()
    switchView(getCurrentView(), VIEWS.settings, 500, 500, () => {
        settingsNavItemListener(document.getElementById('settingsNavAccount'), false)
    })
}

// Bind selected account
function updateSelectedAccount(authUser){
    let username = Lang.queryJS('landing.selectedAccount.noAccountSelected')
    if(authUser != null && authUser.displayName != null){
        username = authUser.displayName
    }
    user_text.textContent = username
    account_button.setAttribute('aria-label', Lang.queryJS('landing.selectedAccount.openSettings', { username }))
    account_initial.textContent = Array.from(username.trim())[0]?.toLocaleUpperCase() || '·'
}
updateSelectedAccount(ConfigManager.getSelectedAccount())

// Bind selected server
function updateSelectedServer(serv){
    const serverId = serv?.id ?? null
    if(ConfigManager.getSelectedServer() !== serverId){
        player_count.textContent = '—'
        server_online_details.textContent = Lang.queryJS('landing.serverStatus.checking')
        server_status_wrapper.dataset.state = 'checking'
    }
    ConfigManager.setSelectedServer(serverId)
    ConfigManager.save()
    landing_server_name.textContent = serv?.name ?? Lang.queryJS('landing.selectedServer.noSelection')
    landing_server_address.textContent = serv?.address ?? ''
    setLaunchEnabled(serv != null)
}
// Real text is set in uibinder.js on distributionIndexDone.
server_selection_button.onclick = async () => {
    await toggleServerSelection(true, server_selection_button)
}

/** Refresh the player count and connection status for the selected server. */
const reportedMinecraftVersions = new Map()
let currentStatusRequest
const refreshServerStatus = async () => {
    loggerLanding.info('Refreshing Lisyansk server status')
    const serverId = ConfigManager.getSelectedServer()
    const request = Symbol()
    currentStatusRequest = request

    let playerCount = '—'
    let state = 'unavailable'
    let reportedVersion

    try {
        const address = LandingConfig.getServerAddress(serverId)
        const servStat = await getServerStatus(47, address.hostname, address.port)
        const versionName = servStat.version?.name ?? ''
        const versions = new Set(versionName.replace(/§./g, '').match(/\b1\.\d+(?:\.\d+)?(?![\w.+])/g))
        if(versions.size === 1){
            reportedVersion = versions.values().next().value
        }
        playerCount = String(servStat.players.online)
        state = 'online'
    } catch (err) {
        loggerLanding.warn('Unable to refresh server status.')
        loggerLanding.debug(err)
    }

    if(currentStatusRequest !== request || ConfigManager.getSelectedServer() !== serverId){
        return
    }

    player_count.textContent = playerCount
    server_online_details.textContent = Lang.queryJS(`landing.serverStatus.${state}`)
    server_status_wrapper.dataset.state = state
    if(state === 'online'){
        if(reportedVersion){
            reportedMinecraftVersions.set(serverId, reportedVersion)
        } else {
            reportedMinecraftVersions.delete(serverId)
        }
        updateSettingsMinecraftVersion(serverId)
    }
}

// Server Status is refreshed in uibinder.js on distributionIndexDone.
// Set refresh rate to once every 5 minutes.
setInterval(refreshServerStatus, 300000)

/**
 * Shows an error overlay, toggles off the launch area.
 * 
 * @param {string} title The overlay title.
 * @param {string} desc The overlay description.
 */
function showLaunchFailure(title, desc){
    setOverlayContent(
        title,
        desc,
        Lang.queryJS('landing.launch.okay')
    )
    setOverlayHandler(null)
    toggleOverlay(true)
    toggleLaunchArea(false)
}

/* System (Java) Scan */

/**
 * Asynchronously scan the system for valid Java installations.
 * 
 * @param {boolean} launchAfter Whether we should begin to launch after scanning. 
 */
async function asyncSystemScan(effectiveJavaOptions, launchAfter = true){

    setLaunchDetails(Lang.queryJS('landing.systemScan.checking'))
    toggleLaunchArea(true)
    setLaunchPercentage(0, 100)

    const jvmDetails = await discoverBestJvmInstallation(
        ConfigManager.getDataDirectory(),
        effectiveJavaOptions.supported
    )

    if(jvmDetails == null) {
        // If the result is null, no valid Java installation was found.
        // Show this information to the user.
        setOverlayContent(
            Lang.queryJS('landing.systemScan.noCompatibleJava'),
            Lang.queryJS('landing.systemScan.installJavaMessage', { 'major': effectiveJavaOptions.suggestedMajor }),
            Lang.queryJS('landing.systemScan.installJava'),
            Lang.queryJS('landing.systemScan.installJavaManually')
        )
        setOverlayHandler(() => {
            setLaunchDetails(Lang.queryJS('landing.systemScan.javaDownloadPrepare'))
            toggleOverlay(false)
            
            try {
                downloadJava(effectiveJavaOptions, launchAfter)
            } catch(err) {
                loggerLanding.error('Unhandled error in Java Download', err)
                showLaunchFailure(Lang.queryJS('landing.systemScan.javaDownloadFailureTitle'), Lang.queryJS('landing.systemScan.javaDownloadFailureText'))
            }
        })
        setDismissHandler(() => {
            $('#overlayContent').fadeOut(250, () => {
                //$('#overlayDismiss').toggle(false)
                setOverlayContent(
                    Lang.queryJS('landing.systemScan.javaRequired', { 'major': effectiveJavaOptions.suggestedMajor }),
                    Lang.queryJS('landing.systemScan.javaRequiredMessage', { 'major': effectiveJavaOptions.suggestedMajor }),
                    Lang.queryJS('landing.systemScan.javaRequiredDismiss'),
                    Lang.queryJS('landing.systemScan.javaRequiredCancel')
                )
                setOverlayHandler(() => {
                    toggleLaunchArea(false)
                    toggleOverlay(false)
                })
                setDismissHandler(() => {
                    toggleOverlay(false, true)

                    asyncSystemScan(effectiveJavaOptions, launchAfter)
                })
                $('#overlayContent').fadeIn(250)
            })
        })
        toggleOverlay(true, true)
    } else {
        // Java installation found, use this to launch the game.
        const javaExec = javaExecFromRoot(jvmDetails.path)
        ConfigManager.setJavaExecutable(ConfigManager.getSelectedServer(), javaExec)
        ConfigManager.save()

        // We need to make sure that the updated value is on the settings UI.
        // Just incase the settings UI is already open.
        settingsJavaExecVal.value = javaExec
        await populateJavaExecDetails(settingsJavaExecVal.value)

        // TODO Callback hell, refactor
        // TODO Move this out, separate concerns.
        if(launchAfter){
            await dlAsync()
        }
    }

}

async function downloadJava(effectiveJavaOptions, launchAfter = true) {

    // TODO Error handling.
    // asset can be null.
    const asset = await latestOpenJDK(
        effectiveJavaOptions.suggestedMajor,
        ConfigManager.getDataDirectory(),
        effectiveJavaOptions.distribution)

    if(asset == null) {
        throw new Error(Lang.queryJS('landing.downloadJava.findJdkFailure'))
    }

    let received = 0
    await downloadFile(asset.url, asset.path, ({ transferred }) => {
        received = transferred
        setDownloadPercentage(Math.trunc((transferred/asset.size)*100))
    })
    setDownloadPercentage(100)

    if(received != asset.size) {
        loggerLanding.warn(`Java Download: Expected ${asset.size} bytes but received ${received}`)
        if(!await validateLocalFile(asset.path, asset.algo, asset.hash)) {
            log.error(`Hashes do not match, ${asset.id} may be corrupted.`)
            // Don't know how this could happen, but report it.
            throw new Error(Lang.queryJS('landing.downloadJava.javaDownloadCorruptedError'))
        }
    }

    // Extract
    // Show installing progress bar.
    remote.getCurrentWindow().setProgressBar(2)

    // Wait for extration to complete.
    const eLStr = Lang.queryJS('landing.downloadJava.extractingJava')
    let dotStr = ''
    setLaunchDetails(eLStr)
    const extractListener = setInterval(() => {
        if(dotStr.length >= 3){
            dotStr = ''
        } else {
            dotStr += '.'
        }
        setLaunchDetails(eLStr + dotStr)
    }, 750)

    const newJavaExec = await extractJdk(asset.path)

    // Extraction complete, remove the loading from the OS progress bar.
    remote.getCurrentWindow().setProgressBar(-1)

    // Extraction completed successfully.
    ConfigManager.setJavaExecutable(ConfigManager.getSelectedServer(), newJavaExec)
    ConfigManager.save()

    clearInterval(extractListener)
    setLaunchDetails(Lang.queryJS('landing.downloadJava.javaInstalled'))

    // TODO Callback hell
    // Refactor the launch functions
    asyncSystemScan(effectiveJavaOptions, launchAfter)

}

const GAME_LAUNCH_REGEX = /^\[.+\]: (?:MinecraftForge .+ Initialized|ModLauncher .+ starting: .+|Loading Minecraft .+ with Fabric Loader .+)$/
const MIN_LINGER = 5000

async function dlAsync(login = true) {

    // Login parameter is temporary for debug purposes. Allows testing the validation/downloads without
    // launching the game.

    const loggerLaunchSuite = LoggerUtil.getLogger('LaunchSuite')

    setLaunchDetails(Lang.queryJS('landing.dlAsync.loadingServerInfo'))

    const selectedServer = ConfigManager.getSelectedServer() || LandingConfig.SERVERS[0].id
    let profile
    try {
        setLaunchDetails(Lang.queryJS('landing.clientImage.checking'))
        profile = await ClientImage.ensureCurrent((text, percent) => {
            setLaunchDetails(text)
            if (typeof percent === 'number') {
                setLaunchPercentage(percent)
            }
        }, selectedServer, !DistroAPI.isDevMode())
    } catch (err) {
        loggerLaunchSuite.error('Unable to prepare the client image.', err)
        showLaunchFailure(
            Lang.queryJS('landing.clientImage.failureTitle'),
            (err && err.displayable) || Lang.queryJS('landing.clientImage.failureText')
        )
        return
    }

    let distro

    try {
        setLaunchDetails(Lang.queryJS('landing.dlAsync.loadingServerInfo'))
        distro = profile ? DistroAPI.pinnedDistribution(profile.distribution) : await DistroAPI.refreshDistributionOrFallback()
        onDistroRefresh(distro)
    } catch(err) {
        loggerLaunchSuite.error('Unable to refresh distribution index.', err)
        showLaunchFailure(Lang.queryJS('landing.dlAsync.fatalError'), Lang.queryJS('landing.dlAsync.unableToLoadDistributionIndex'))
        return
    }

    const serv = resolveDistroServer(distro, selectedServer)

    if(login) {
        if(ConfigManager.getSelectedAccount() == null){
            loggerLanding.error('You must be logged into an account.')
            return
        }
    }

    setLaunchDetails(Lang.queryJS('landing.dlAsync.pleaseWait'))
    toggleLaunchArea(true)
    setLaunchPercentage(0, 100)

    const fullRepairModule = new FullRepair(
        ConfigManager.getCommonDirectory(),
        ConfigManager.getInstanceDirectory(),
        profile?.launcherDirectory || ConfigManager.getLauncherDirectory(),
        serv.rawServer.id,
        DistroAPI.isDevMode()
    )

    fullRepairModule.spawnReceiver()

    fullRepairModule.childProcess.on('error', (err) => {
        loggerLaunchSuite.error('Error during launch', err)
        showLaunchFailure(Lang.queryJS('landing.dlAsync.errorDuringLaunchTitle'), err.message || Lang.queryJS('landing.dlAsync.errorDuringLaunchText'))
    })
    fullRepairModule.childProcess.on('close', (code, _signal) => {
        if(code !== 0){
            loggerLaunchSuite.error(`Full Repair Module exited with code ${code}, assuming error.`)
            showLaunchFailure(Lang.queryJS('landing.dlAsync.errorDuringLaunchTitle'), Lang.queryJS('landing.dlAsync.seeConsoleForDetails'))
        }
    })

    loggerLaunchSuite.info('Validating files.')
    setLaunchDetails(Lang.queryJS('landing.dlAsync.validatingFileIntegrity'))
    let invalidFileCount = 0
    try {
        invalidFileCount = await fullRepairModule.verifyFiles(percent => {
            setLaunchPercentage(percent)
        })
        setLaunchPercentage(100)
    } catch (err) {
        loggerLaunchSuite.error('Error during file validation.')
        showLaunchFailure(Lang.queryJS('landing.dlAsync.errorDuringFileVerificationTitle'), err.displayable || Lang.queryJS('landing.dlAsync.seeConsoleForDetails'))
        return
    }
    

    if(invalidFileCount > 0) {
        loggerLaunchSuite.info('Downloading files.')
        setLaunchDetails(Lang.queryJS('landing.dlAsync.downloadingFiles'))
        setLaunchPercentage(0)
        try {
            await fullRepairModule.download(percent => {
                setDownloadPercentage(percent)
            })
            setDownloadPercentage(100)
        } catch(err) {
            loggerLaunchSuite.error('Error during file download.')
            showLaunchFailure(Lang.queryJS('landing.dlAsync.errorDuringFileDownloadTitle'), err.displayable || Lang.queryJS('landing.dlAsync.seeConsoleForDetails'))
            return
        }
    } else {
        loggerLaunchSuite.info('No invalid files, skipping download.')
    }

    // Remove download bar.
    remote.getCurrentWindow().setProgressBar(-1)

    fullRepairModule.destroyReceiver()

    setLaunchDetails(Lang.queryJS('landing.dlAsync.preparingToLaunch'))

    const mojangIndexProcessor = new MojangIndexProcessor(
        ConfigManager.getCommonDirectory(),
        serv.rawServer.minecraftVersion)
    const distributionIndexProcessor = new DistributionIndexProcessor(
        ConfigManager.getCommonDirectory(),
        distro,
        serv.rawServer.id
    )

    const modLoaderData = await distributionIndexProcessor.loadModLoaderVersionJson(serv)
    const versionData = await mojangIndexProcessor.getVersionJson()

    if(login) {
        const authUser = ConfigManager.getSelectedAccount()
        loggerLaunchSuite.info(`Sending selected account (${authUser.displayName}) to ProcessBuilder.`)

        // The game must use authlib-injector to accept our session token.
        let injectorJar
        try {
            injectorJar = await AuthlibInjector.ensureJar()
        } catch (err) {
            loggerLaunchSuite.error('Unable to prepare authlib-injector.', err)
            showLaunchFailure(
                Lang.queryJS('landing.authlibInjector.failureTitle'),
                (err && err.displayable) || Lang.queryJS('landing.authlibInjector.downloadFailed')
            )
            return
        }

        let pb = new ProcessBuilder(serv, versionData, modLoaderData, authUser, remote.app.getVersion(), injectorJar,
            profile || { serverId: selectedServer })
        setLaunchDetails(Lang.queryJS('landing.dlAsync.launchingGame'))

        let gameProcess
        let gameLoadTimer
        let gameLoading = true

        const onLoadComplete = () => {
            gameLoading = false
            toggleLaunchArea(false)
            gameProcess.stdout.removeListener('data', tempListener)
            gameProcess.stderr.removeListener('data', gameErrorListener)
        }
        const start = Date.now()

        // Attach a temporary listener to the client output.
        // Will wait for a certain bit of text meaning that
        // the client application has started, and we can hide
        // the progress bar stuff.
        const tempListener = function(data){
            if(GAME_LAUNCH_REGEX.test(data.trim())){
                const diff = Date.now()-start
                if(diff < MIN_LINGER) {
                    gameLoadTimer ??= setTimeout(onLoadComplete, MIN_LINGER-diff)
                } else {
                    onLoadComplete()
                }
            }
        }

        const gameErrorListener = function(data){
            data = data.trim()
            if(data.indexOf('Could not find or load main class net.minecraft.launchwrapper.Launch') > -1){
                loggerLaunchSuite.error('Game launch failed, LaunchWrapper was not downloaded properly.')
                showLaunchFailure(Lang.queryJS('landing.dlAsync.errorDuringLaunchTitle'), Lang.queryJS('landing.dlAsync.launchWrapperNotDownloaded'))
            }
        }

        try {
            const listedServer = LandingConfig.getServer(pb.configId)
            if (listedServer) {
                await ensureServerListed(pb.gameDir, listedServer).catch(error => {
                    loggerLaunchSuite.warn('Could not update the Minecraft server list.', error.message)
                })
            }
            // Build Minecraft process.
            gameProcess = pb.build()
            runningMinecraft.add(gameProcess)
            gameProcess.once('launcher-crash-report', report => {
                if(getCurrentView() !== VIEWS.landing || document.getElementById('main').inert) return
                setOverlayContent(
                    Lang.queryJS('landing.crash.title'),
                    Lang.queryJS('landing.crash.message'),
                    Lang.queryJS('landing.crash.openReport')
                )
                setOverlayHandler(() => {
                    shell.showItemInFolder(report)
                    toggleOverlay(false)
                })
                setDismissHandler(null)
                toggleOverlay(true, true)
            })
            gameProcess.once('close', () => {
                clearTimeout(gameLoadTimer)
                runningMinecraft.delete(gameProcess)
                if(gameLoading){
                    onLoadComplete()
                } else if(launcherUpdateState.phase === 'ready'){
                    prepareUpdateTab()
                }
                maybePromptLauncherUpdate()
            })

            // Bind listeners to stdout.
            gameProcess.stdout.on('data', tempListener)
            gameProcess.stderr.on('data', gameErrorListener)

            setLaunchDetails(Lang.queryJS('landing.dlAsync.doneEnjoyServer'))
            DiscordWrapper.trackGame(gameProcess, distro.rawDistribution.discord)

        } catch(err) {

            loggerLaunchSuite.error('Error during launch', err)
            showLaunchFailure(Lang.queryJS('landing.dlAsync.errorDuringLaunchTitle'), Lang.queryJS('landing.dlAsync.checkConsoleForDetails'))

        }
    }

}
