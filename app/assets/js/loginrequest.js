// Password and second factor only go to the gateway. Never downgrade to password-only Yggdrasil.
exports.loginRequest = async function(client, config, payload) {
    if (typeof payload.username !== 'string' || !/^[a-zA-Z0-9_]{1,16}$/.test(payload.username)) {
        throw new Error('Invalid login')
    }
    const base = new URL(config.AUTH_BASE_URL)
    if(base.protocol !== 'https:' || base.username || base.password) throw new Error('Invalid origin')
    return client.post('cabinet/api/authenticate', {
        prefixUrl: base.origin, followRedirect: false, retry: 0, json: payload
    })
}
