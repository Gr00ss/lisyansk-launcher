/**
 * Script for welcome.ejs
 */
document.getElementById('welcomeButton').addEventListener('click', e => {
    // There is exactly one authentication method: Lisyansk (minecrauth).
    loginCancelEnabled(false)
    loginViewOnSuccess = VIEWS.landing
    loginViewOnCancel = VIEWS.login
    switchView(VIEWS.welcome, VIEWS.login)
})
