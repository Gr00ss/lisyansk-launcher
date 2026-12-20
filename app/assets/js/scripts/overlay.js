/**
 * Script for overlay.ejs
 */

/* Overlay Wrapper Functions */

const OverlayConfig = require('./assets/js/lisyanskconfig')

/**
 * Check to see if the overlay is visible.
 * 
 * @returns {boolean} Whether or not the overlay is visible.
 */
function isOverlayVisible(){
    return document.getElementById('main').hasAttribute('overlay')
}

let overlayHandlerContent
let overlayDismissable = false

/**
 * Keep keyboard navigation in the active dialog.
 * 
 * @param {KeyboardEvent} e The keydown event.
 */
function overlayKeyHandler (e){
    const dialog = document.getElementById(overlayHandlerContent)
    if(e.key === 'Tab'){
        const controls = Array.from(dialog.querySelectorAll('button:not(:disabled), a[href]'))
            .filter(control => !control.closest('[inert]') && control.getClientRects().length > 0)
        const nextBoundary = e.shiftKey ? controls.at(-1) : controls[0]
        const currentBoundary = e.shiftKey ? controls[0] : controls.at(-1)
        if(e.target === currentBoundary || !controls.includes(e.target)){
            e.preventDefault()
            nextBoundary?.focus()
        }
        return
    }
    if(e.key === 'Enter' && !e.target.closest?.('button, a[href]')){
        dialog.querySelector('.overlayKeybindEnter')?.click()
    } else if(e.key === 'Escape'){
        e.preventDefault()
        dialog.querySelector(overlayDismissable ? '.overlayKeybindEsc' : '.overlayKeybindEnter')?.click()
    }
}

/**
 * Bind overlay keydown listeners for escape and exit.
 * 
 * @param {boolean} state Whether or not to add new event listeners.
 * @param {string} content The overlay content which will be shown.
 * @param {boolean} dismissable Whether or not the overlay is dismissable 
 */
function bindOverlayKeys(state, content, dismissable){
    overlayHandlerContent = content
    overlayDismissable = dismissable
    document.removeEventListener('keydown', overlayKeyHandler)
    if(state){
        document.addEventListener('keydown', overlayKeyHandler)
    }
}

/**
 * Toggle the visibility of the overlay.
 * 
 * @param {boolean} toggleState True to display, false to hide.
 * @param {boolean} dismissable Optional. True to show the dismiss option, otherwise false.
 * @param {string} content Optional. The content div to be shown.
 */
function toggleOverlay(toggleState, dismissable = false, content = 'overlayContent'){
    if(toggleState == null){
        toggleState = !document.getElementById('main').hasAttribute('overlay')
    }
    if(typeof dismissable === 'string'){
        content = dismissable
        dismissable = false
    }
    bindOverlayKeys(toggleState, content, dismissable)
    const main = document.getElementById('main')
    main.inert = toggleState
    main.toggleAttribute('overlay', toggleState)
    if(toggleState){
        $('#' + content).parent().children().hide()
        $('#' + content).show()
        if(dismissable){
            $('#overlayDismiss').show()
        } else {
            $('#overlayDismiss').hide()
        }
        $('#overlayContainer').stop(true, true).fadeIn(250)
        const dialog = document.getElementById(content)
        const initialFocus = dialog.querySelector('button[selected]') ?? dialog.querySelector('.overlayKeybindEnter')
        initialFocus?.focus({ preventScroll: true })
    } else {
        $('#overlayContainer').stop(true, true).fadeOut(250, maybePromptLauncherUpdate)
    }
}

let serverSelectionTrigger
async function toggleServerSelection(toggleState, trigger = document.activeElement){
    if(settingsSaveInProgress){
        return
    }
    await prepareServerSelectionList()
    serverSelectionTrigger = trigger
    toggleOverlay(toggleState, true, 'serverSelectContent')
}

function closeServerSelection(){
    toggleOverlay(false)
    serverSelectionTrigger?.focus()
    serverSelectionTrigger = null
}

/**
 * Set the content of the overlay.
 * 
 * @param {string} title Overlay title text.
 * @param {string} description Overlay description text.
 * @param {string} acknowledge Acknowledge button text.
 * @param {string} dismiss Dismiss button text.
 */
function setOverlayContent(title, description, acknowledge, dismiss = Lang.queryJS('overlay.dismiss')){
    document.getElementById('overlayTitle').innerHTML = title
    document.getElementById('overlayDesc').innerHTML = description
    document.getElementById('overlayAcknowledge').innerHTML = acknowledge
    document.getElementById('overlayDismiss').innerHTML = dismiss
}

/**
 * Set the onclick handler of the overlay acknowledge button.
 * If the handler is null, a default handler will be added.
 * 
 * @param {function} handler 
 */
function setOverlayHandler(handler){
    if(handler == null){
        document.getElementById('overlayAcknowledge').onclick = () => {
            toggleOverlay(false)
        }
    } else {
        document.getElementById('overlayAcknowledge').onclick = handler
    }
}

/**
 * Set the onclick handler of the overlay dismiss button.
 * If the handler is null, a default handler will be added.
 * 
 * @param {function} handler 
 */
function setDismissHandler(handler){
    if(handler == null){
        document.getElementById('overlayDismiss').onclick = () => {
            toggleOverlay(false)
        }
    } else {
        document.getElementById('overlayDismiss').onclick = handler
    }
}

/* Server Select View */

const serverSelectConfirm = document.getElementById('serverSelectConfirm')
const serverSelectCancel = document.getElementById('serverSelectCancel')
const serverSelectList = document.getElementById('serverSelectListScrollable')

serverSelectConfirm.addEventListener('click', async () => {
    const listing = document.querySelector('#serverSelectListScrollable .serverListing[selected]')
    const selected = OverlayConfig.getServer(listing?.getAttribute('servid'))
    const previous = OverlayConfig.getServer(ConfigManager.getSelectedServer())
    if(selected == null || selected.id === previous?.id){
        closeServerSelection()
        return
    }

    const fromSettings = getCurrentView() === VIEWS.settings
    serverSelectConfirm.disabled = true
    serverSelectCancel.disabled = true
    serverSelectList.inert = true
    try {
        if(fromSettings){
            await fullSettingsSave()
        }
        updateSelectedServer(selected)
        if(fromSettings){
            await prepareSettings()
        }
        refreshServerStatus()
        closeServerSelection()
    } catch (error) {
        if(ConfigManager.getSelectedServer() !== previous?.id){
            try {
                updateSelectedServer(previous)
                if(fromSettings){
                    await prepareSettings()
                }
                refreshServerStatus()
            } catch (rollbackError) {
                settingsLogger.error('Unable to restore the previous server settings.', rollbackError)
            }
        }
        serverSelectionTrigger = null
        showSettingsSaveError(error, 'settings.saveError.serverTitle')
    } finally {
        serverSelectConfirm.disabled = false
        serverSelectCancel.disabled = false
        serverSelectList.inert = false
    }
})

// Bind server select cancel button.
serverSelectCancel.addEventListener('click', () => {
    closeServerSelection()
})

function setServerListingHandlers(){
    const listings = Array.from(document.getElementsByClassName('serverListing'))
    listings.map((val) => {
        val.onclick = e => {
            if(val.hasAttribute('selected')){
                return
            }
            const cListings = document.getElementsByClassName('serverListing')
            for(let i=0; i<cListings.length; i++){
                if(cListings[i].hasAttribute('selected')){
                    cListings[i].removeAttribute('selected')
                    cListings[i].setAttribute('aria-pressed', 'false')
                }
            }
            val.setAttribute('selected', '')
            val.setAttribute('aria-pressed', 'true')
        }
    })
}

async function populateServerListings(){
    const giaSel = ConfigManager.getSelectedServer()
    let htmlString = ''
    for(const serv of OverlayConfig.SERVERS){
        const selected = serv.id === giaSel
        htmlString += `<button type="button" class="serverListing" servid="${serv.id}" aria-pressed="${selected}" ${selected ? 'selected' : ''}>
            <div class="serverListingDetails">
                <span class="serverListingName">${serv.name}</span>
                <span class="serverListingDescription">${serv.address}</span>
            </div>
        </button>`
    }
    document.getElementById('serverSelectListScrollable').innerHTML = htmlString
}

async function prepareServerSelectionList(){
    await populateServerListings()
    setServerListingHandlers()
}
