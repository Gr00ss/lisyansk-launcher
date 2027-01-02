/**
 * Minecrauth (Yggdrasil compatible) REST client.
 *
 * All accounts are authenticated against the project's own minecrauth instance.
 * No Mojang or Microsoft authentication paths exist in this launcher.
 */
const got = require('got')
const { loginRequest } = require('./loginrequest')
const crypto = require('crypto')
const { LoggerUtil } = require('helios-core')
const Config = require('./lisyanskconfig')
const Lang = require('./langloader')

const log = LoggerUtil.getLogger('Minecrauth')

const client = got.extend({
    prefixUrl: Config.AUTH_BASE_URL,
    throwHttpErrors: false,
    retry: 0,
    timeout: { request: 15000 },
    headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': `${Config.APP_NAME.replace(/\s/g, '-')}/1.0`
    }
})

/**
 * Parse a response body which may or may not be JSON.
 */
function parseBody(res) {
    let body = res?.body
    if (typeof body === 'string') {
        try { body = JSON.parse(body) } catch (_err) { return null }
    }
    return body && typeof body === 'object' ? body : null
}

/**
 * Normalise the different error payloads minecrauth implementations return.
 */
function makeError(res) {
    let msg = 'The authentication server returned an error.'
    let code = null

    const body = parseBody(res)
    if (body) {
        code = body.error || null
        msg = body.errorMessage || body.message || msg
    } else if (res?.statusMessage) {
        msg = res.statusMessage
    }

    const specific = res?.statusCode === 429 ? 'limited' :
        code === 'ChallengeExpired' ? 'expired' : code === 'InvalidGamePassword' ? 'gamePassword' : null
    if(specific) return {
        displayable: true, kind: specific,
        title: Lang.queryJS('login.error.' + specific + 'Title'),
        desc: Lang.queryJS('login.error.' + specific + 'Desc')
    }
    const lower = String(msg).toLowerCase()
    if (lower.includes('invalid credential') || lower.includes('invalid username or password') || lower.includes('wrong password')) {
        return {
            displayable: true,
            kind: 'invalidCredentials',
            title: Lang.queryJS('auth.lisyansk.error.invalidCredentialsTitle'),
            desc: Lang.queryJS('auth.lisyansk.error.invalidCredentialsDesc')
        }
    }
    if (lower.includes('not paid') || lower.includes('no profile')) {
        return {
            displayable: true,
            kind: 'noProfile',
            title: Lang.queryJS('auth.lisyansk.error.noProfileTitle'),
            desc: Lang.queryJS('auth.lisyansk.error.noProfileDesc')
        }
    }
    if (lower.includes('migrated') || lower.includes('accountexists')) {
        return {
            displayable: true,
            kind: 'unsupportedAccount',
            title: Lang.queryJS('auth.lisyansk.error.unsupportedAccountTitle'),
            desc: Lang.queryJS('auth.lisyansk.error.unsupportedAccountDesc')
        }
    }

    log.error('Minecrauth error', res?.statusCode)
    return {
        displayable: true,
        kind: 'unknown',
        title: Lang.queryJS('auth.lisyansk.error.unknownTitle'),
        desc: Lang.queryJS('auth.lisyansk.error.unknownDesc')
    }
}

function networkError(err) {
    log.error('Unable to reach minecrauth', err?.code)
    return {
        displayable: true,
        kind: 'unreachable',
        title: Lang.queryJS('auth.lisyansk.error.unreachableTitle'),
        desc: Lang.queryJS('auth.lisyansk.error.unreachableDesc')
    }
}

/**
 * Extract the session from an authenticate/refresh response.
 */
function parseSession(res) {
    const body = parseBody(res)
    if (!body || !body.accessToken || !body.selectedProfile) {
        throw makeError(res)
    }
    return {
        accessToken: body.accessToken,
        clientToken: body.clientToken || null,
        uuid: String(body.selectedProfile.id).replace(/-/g, ''),
        displayName: body.selectedProfile.name
    }
}

exports.newClientToken = function () {
    return crypto.randomUUID()
}

function profileId(uuid) {
    const id = String(uuid ?? '').replaceAll('-', '').toLowerCase()
    if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('Invalid Minecraft profile ID')
    return id
}

exports.getProfileSkin = async function (uuid) {
    const res = await client.get(`sessionserver/session/minecraft/profile/${profileId(uuid)}`, {
        headers: { 'cache-control': 'no-cache' }
    })
    if (res.statusCode === 204 || res.statusCode === 404) return null
    if (res.statusCode !== 200) throw new Error(`Profile request failed (HTTP ${res.statusCode})`)
    const profile = parseBody(res)
    if (!Array.isArray(profile?.properties)) throw new Error('Invalid Minecraft profile response')
    const texturesProperty = profile.properties.find(property => property.name === 'textures')
    if (!texturesProperty) return null

    const skin = JSON.parse(Buffer.from(texturesProperty.value, 'base64').toString('utf8')).textures?.SKIN
    if (!skin?.url) return null
    const url = new URL(skin.url)
    if (url.protocol !== 'https:' || url.origin !== new URL(Config.AUTH_BASE_URL).origin || url.username || url.password) {
        throw new Error('Skin URL does not belong to Lisyansk Auth')
    }
    return { url: url.href, model: skin.metadata?.model === 'slim' ? 'slim' : 'classic' }
}

exports.uploadSkin = async function (uuid, accessToken, png, model) {
    const form = new FormData()
    form.set('model', model === 'slim' ? 'slim' : '')
    form.set('file', new Blob([png], { type: 'image/png' }), 'skin.png')
    const body = new Response(form)
    const res = await client.put(`api/user/profile/${profileId(uuid)}/skin`, {
        followRedirect: false,
        headers: {
            authorization: `Bearer ${accessToken}`,
            'content-type': body.headers.get('content-type')
        },
        body: Buffer.from(await body.arrayBuffer())
    })
    if (res.statusCode === 204) return

    const labels = {
        400: 'invalidImage',
        401: 'sessionExpired',
        403: 'uploadDenied',
        404: 'profileUnavailable'
    }
    const error = new Error(Lang.queryJS(`settings.skin.${labels[res.statusCode] ?? 'uploadFailed'}`))
    error.statusCode = res.statusCode
    throw error
}

/**
 * Authenticate with a username and password.
 *
 * @returns {Promise<{accessToken, clientToken, uuid, displayName}>}
 */
exports.authenticate = async function (username, password, clientToken, proof) {
    try {
        const res = await loginRequest(client, Config, {
            agent: { name: 'Minecraft', version: 1 },
            username,
            password,
            challenge: proof?.challenge,
            code: proof?.code,
            clientToken: clientToken || exports.newClientToken(),
            requestUser: true
        })

        const data = parseBody(res)
        if (res.statusCode === 401 && data?.error === 'LauncherChallenge' &&
            ['totp', 'gamePassword'].includes(data.step) && /^[a-f0-9]{64}$/.test(data.challenge)) {
            return { challenge: data.challenge, step: data.step, retry: !!data.retry }
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
            throw makeError(res)
        }
        return parseSession(res)
    } catch (err) {
        if (err && err.displayable) throw err
        throw networkError(err)
    }
}

/**
 * @returns {Promise<boolean>} true if the token is still valid.
 */
exports.validate = async function (accessToken, clientToken) {
    try {
        const res = await client.post(Config.AUTH_ENDPOINTS.validate.replace(/^\//, ''), {
            json: { accessToken, clientToken }
        })
        if (res.statusCode === 204 || (res.statusCode >= 200 && res.statusCode < 300)) {
            return true
        }
        return false
    } catch (err) {
        // A network problem must not delete a perfectly good account.
        log.warn('Token validation could not be completed:', err.message)
        return true
    }
}

/**
 * Refresh an access token using the client token.
 *
 * @returns {Promise<{accessToken, clientToken, uuid, displayName}>}
 */
exports.refresh = async function (accessToken, clientToken) {
    try {
        const res = await client.post(Config.AUTH_ENDPOINTS.refresh.replace(/^\//, ''), {
            json: { accessToken, clientToken, requestUser: true }
        })
        if (res.statusCode < 200 || res.statusCode >= 300) {
            throw makeError(res)
        }
        return parseSession(res)
    } catch (err) {
        if (err && err.displayable) throw err
        throw networkError(err)
    }
}

/**
 * Invalidate an access token on logout. Failures are intentionally swallowed
 * by the caller so that a user can always log out locally.
 */
exports.invalidate = async function (accessToken, clientToken) {
    const res = await client.post(Config.AUTH_ENDPOINTS.invalidate.replace(/^\//, ''), {
        json: { accessToken, clientToken }
    })
    if (res.statusCode >= 200 && res.statusCode < 300) {
        return true
    }
    throw makeError(res)
}
