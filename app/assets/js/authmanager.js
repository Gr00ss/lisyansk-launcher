/**
 * AuthManager
 *
 * Abstracts every login operation. The launcher has exactly one authentication
 * provider: the project's minecrauth server. All login, validation, refresh and
 * logout flows go through this module.
 *
 * @module authmanager
 */
const ConfigManager = require('./configmanager')
const Minecrauth    = require('./minecrauth')
const { LoggerUtil } = require('helios-core')
const Lang = require('./langloader')

const log = LoggerUtil.getLogger('AuthManager')

const unknownError = () => ({
    displayable: true,
    title: Lang.queryJS('auth.lisyansk.error.unknownTitle'),
    desc: Lang.queryJS('auth.lisyansk.error.unknownDesc')
})

/**
 * Add a Lisyansk (minecrauth) account. Credentials are sent directly to the
 * authentication server and are never stored by the launcher.
 *
 * @param {string} username Account username.
 * @param {string} password Account password.
 * @returns {Promise<Object>} The authenticated account object.
 */
exports.addLisyanskAccount = async function(username, password, proof, remember = true) {
    try {
        let clientToken = ConfigManager.getClientToken()
        if (!clientToken) {
            clientToken = Minecrauth.newClientToken()
            ConfigManager.setClientToken(clientToken)
        }

        const session = await Minecrauth.authenticate(username, password, clientToken, proof)
        if(session.challenge) return session
        ConfigManager.rememberLogin(remember)

        const ret = ConfigManager.addLisyanskAuthAccount(
            session.uuid,
            session.accessToken,
            username,
            session.displayName
        )
        // The server may issue its own client token: keep it for refresh.
        ConfigManager.setClientToken(session.clientToken || clientToken)
        ConfigManager.save()
        return ret
    } catch (err) {
        log.error('Login failed', err?.kind)
        throw (err && err.displayable) ? err : unknownError()
    }
}

/**
 * Remove an account from the local database.
 *
 * @param {string} uuid The UUID of the account to remove.
 */
exports.removeLisyanskAccount = async function(uuid) {
    try {
        const authAcc = ConfigManager.getAuthAccount(uuid)
        if (authAcc?.accessToken && ConfigManager.getClientToken()) {
            await Minecrauth.invalidate(authAcc.accessToken, ConfigManager.getClientToken())
        }
    } catch (err) {
        // Local removal must succeed even if the server cannot be reached.
        log.warn('Remote invalidation failed', err)
    }
    ConfigManager.removeAuthAccount(uuid)
    ConfigManager.save()
}

/**
 * Validate (and refresh when needed) the selected account.
 *
 * @returns {Promise<boolean>} true if the session is usable.
 */
exports.validateSelected = async function() {
    const current = ConfigManager.getSelectedAccount()
    if (current == null) {
        return false
    }

    const valid = await Minecrauth.validate(current.accessToken, ConfigManager.getClientToken())
    if (valid) {
        return true
    }

    try {
        const session = await Minecrauth.refresh(current.accessToken, ConfigManager.getClientToken())
        ConfigManager.updateLisyanskAuthAccount(current.uuid, session.accessToken)
        ConfigManager.setClientToken(session.clientToken || ConfigManager.getClientToken())
        ConfigManager.save()
        return true
    } catch (err) {
        log.error('Could not refresh session', err)
        return false
    }
}

exports.changeSelectedSkin = async function(uuid, png, model) {
    const account = ConfigManager.getSelectedAccount()
    const sessionExpired = () => new Error(Lang.queryJS('settings.skin.sessionExpired'))
    const token = account?.accessToken
    if (account?.uuid !== uuid || !token) throw sessionExpired()

    try {
        await Minecrauth.uploadSkin(uuid, token, png, model)
    } catch (error) {
        if (error.statusCode !== 401) throw error
        if (!await exports.validateSelected()) throw sessionExpired()
        const refreshed = ConfigManager.getSelectedAccount()
        if (refreshed?.uuid !== uuid || !refreshed.accessToken || refreshed.accessToken === token) throw sessionExpired()
        await Minecrauth.uploadSkin(uuid, refreshed.accessToken, png, model)
    }
}
