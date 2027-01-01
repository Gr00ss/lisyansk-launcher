/**
 * Script for login.ejs
 *
 * Single authentication path: Lisyansk minecrauth.
 */
const validUsername = /^[a-zA-Z0-9_]{1,16}$/

// Login Elements
const loginCancelContainer  = document.getElementById('loginCancelContainer')
const loginCancelButton     = document.getElementById('loginCancelButton')
const loginNameError       = document.getElementById('loginNameError')
const loginUsername         = document.getElementById('loginUsername')
const loginPasswordError    = document.getElementById('loginPasswordError')
const loginPassword         = document.getElementById('loginPassword')
const loginRememberOption   = document.getElementById('loginRememberOption')
const loginButton           = document.getElementById('loginButton')
const loginButtonLabel      = document.getElementById('loginButtonLabel')
const loginForm             = document.getElementById('loginForm')

const loginLogger = LoggerUtil.getLogger('Lisyansk Login')

// Control variables.
let submitting = false

/**
 * Show a login error.
 */
function setLoginError(input, element, message){
    element.textContent = message
    input.setAttribute('aria-invalid', String(Boolean(message)))
}

/**
 * Validate that the username field is neither empty nor invalid.
 */
function isUsernameValid(){
    const value = loginUsername.value.trim()
    return validUsername.test(value)
}

function updateLoginButton(){
    loginButton.disabled = submitting || !isUsernameValid() || !loginPassword.value
}

function validateLoginUsername(){
    const errorKey = loginUsername.value.trim() ? 'login.error.invalidValue' : 'login.error.requiredValue'
    setLoginError(loginUsername, loginNameError, isUsernameValid() ? '' : Lang.queryJS(errorKey))
    updateLoginButton()
}

loginUsername.addEventListener('focusout', validateLoginUsername)
loginPassword.addEventListener('focusout', () => {
    setLoginError(loginPassword, loginPasswordError, loginPassword.value ? '' : Lang.queryJS('login.error.requiredValue'))
    updateLoginButton()
})

loginUsername.addEventListener('input', () => {
    if(isUsernameValid()){
        setLoginError(loginUsername, loginNameError, '')
    }
    updateLoginButton()
})
loginPassword.addEventListener('input', () => {
    if(loginPassword.value){
        setLoginError(loginPassword, loginPasswordError, '')
    }
    updateLoginButton()
})

function setLoginState(state){
    loginButton.toggleAttribute('loading', state === 'loggingIn')
    loginButtonLabel.textContent = Lang.queryJS(`login.${state}`)
}

function formDisabled(v){
    submitting = v
    loginCancelButton.disabled = v
    loginUsername.disabled = v
    loginPassword.disabled = v
    loginRememberOption.disabled = v
    updateLoginButton()
}

function resetLoginFields(){
    loginUsername.value = ''
    loginPassword.value = ''
    setLoginError(loginUsername, loginNameError, '')
    setLoginError(loginPassword, loginPasswordError, '')
    updateLoginButton()
}

let loginViewOnSuccess = VIEWS.landing
let loginViewOnCancel = VIEWS.login
let loginViewCancelHandler

function loginCancelEnabled(val){
    if(val){
        $(loginCancelContainer).show()
    } else {
        $(loginCancelContainer).hide()
    }
}

loginCancelButton.onclick = () => {
    switchView(getCurrentView(), loginViewOnCancel, 500, 500, () => {
        resetLoginFields()
        loginCancelEnabled(false)
        if(loginViewCancelHandler != null){
            loginViewCancelHandler()
            loginViewCancelHandler = null
        }
    })
}

loginForm.addEventListener('submit', event => {
    event.preventDefault()
    if(submitting || !isUsernameValid() || !loginPassword.value){
        return
    }
    formDisabled(true)
    setLoginState('loggingIn')

    AuthManager.addLisyanskAccount(loginUsername.value.trim(), loginPassword.value).then((value) => {
        updateSelectedAccount(value)
        setLoginState('success')
        setTimeout(() => {
            switchView(VIEWS.login, loginViewOnSuccess, 500, 500, async () => {
                if(loginViewOnSuccess === VIEWS.settings){
                    await prepareSettings()
                }
                loginViewOnSuccess = VIEWS.landing
                loginCancelEnabled(false)
                loginViewCancelHandler = null
                resetLoginFields()
                setLoginState('login')
                formDisabled(false)
            })
        }, 1000)
    }).catch((displayableError) => {
        setLoginState('login')

        const isDisplayable = displayableError
            && displayableError.displayable === true
            && typeof displayableError.title === 'string'

        let actualDisplayableError
        if(isDisplayable) {
            loginLogger.error('Error while logging in.', displayableError)
            actualDisplayableError = displayableError
        } else {
            loginLogger.error('Unhandled error during login.', displayableError)
            actualDisplayableError = Lang.queryJS('login.error.unknown')
        }

        setOverlayContent(actualDisplayableError.title, actualDisplayableError.desc, Lang.queryJS('login.tryAgain'))
        setOverlayHandler(() => {
            formDisabled(false)
            toggleOverlay(false)
            loginPassword.focus()
        })
        toggleOverlay(true)
    })

})
