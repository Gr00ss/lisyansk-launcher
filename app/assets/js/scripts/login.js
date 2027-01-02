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

const factorBox = document.getElementById('loginChallenge')
const factorInput = document.getElementById('loginFactor')
const factorBack = document.getElementById('loginBack')
const factorError = document.getElementById('loginFactorError')
let challenge = null
let challengeTimeout

function nextStep(next){
    clearTimeout(challengeTimeout)
    challenge = next
    const game = next?.step === 'gamePassword'
    factorInput.value = ''
    factorBox.hidden = !next
    loginForm.classList.toggle('second-step', !!next)
    factorInput.type = game ? 'password' : 'text'
    factorInput.maxLength = game ? 1024 : 64
    factorInput.autocomplete = game ? 'current-password' : 'one-time-code'
    document.getElementById('loginSubheader').textContent = next ?
        Lang.queryJS('login.' + next.step) : Lang.queryEJS('login.loginSubheader')
    if(next){
        if(game) loginPassword.value = ''
        document.getElementById('loginFactorLabel').textContent = Lang.queryJS('login.' + next.step + 'Label')
        document.getElementById('loginFactorHint').textContent = Lang.queryJS('login.' + next.step + 'Hint')
        challengeTimeout = setTimeout(() => {
            if(!submitting) factorBack.click()
        }, 300000)
    }
    setLoginError(factorInput, factorError, next?.retry ? Lang.queryJS('login.error.retryCode') : '')
    formDisabled(false)
    setLoginState(next ? 'confirm' : 'login')
    if(next) factorInput.focus()
}
factorBack.onclick = () => {
    loginPassword.value = ''
    nextStep(null)
    loginPassword.focus()
}
factorInput.addEventListener('input', () => {
    setLoginError(factorInput, factorError, '')
    updateLoginButton()
})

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
    loginButton.disabled = submitting || !isUsernameValid() || !(challenge ? factorInput.value.trim() : loginPassword.value)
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
    factorInput.disabled = factorBack.disabled = v
    loginUsername.disabled = v || !!challenge
    loginPassword.disabled = v || !!challenge
    loginRememberOption.disabled = v
    updateLoginButton()
}

function resetLoginFields(){
    nextStep(null)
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
    if(submitting || !isUsernameValid() || !(challenge ? factorInput.value.trim() : loginPassword.value)){
        return
    }
    formDisabled(true)
    setLoginState('loggingIn')

    const game = challenge?.step === 'gamePassword'
    const proof = challenge ? { challenge: challenge.challenge, code: game ? undefined : factorInput.value.trim() } : undefined
    AuthManager.addLisyanskAccount(loginUsername.value.trim(), game ? factorInput.value : loginPassword.value,
        proof, loginRememberOption.checked).then((value) => {
        if(value.challenge) return nextStep(value)
        clearTimeout(challengeTimeout)
        factorInput.value = loginPassword.value = ''
        challenge = null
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
        loginPassword.value = ''
        nextStep(null)
        formDisabled(true)

        const isDisplayable = displayableError
            && displayableError.displayable === true
            && typeof displayableError.title === 'string'

        let actualDisplayableError
        if(isDisplayable) {
            actualDisplayableError = displayableError
        } else {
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
