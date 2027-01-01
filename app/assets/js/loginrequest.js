// Probe without credentials. Never submit the password twice or follow a redirect.
exports.loginRequest = async function(client, config, payload) {
    if (typeof payload.username !== 'string' || !/^[a-zA-Z0-9_]{1,16}$/.test(payload.username)) {
        throw new Error('Invalid login')
    }
    const base = new URL(config.AUTH_BASE_URL)
    const options = { prefixUrl: base.origin, followRedirect: false, retry: 0 }
    const response = await client.head('login', {
        ...options,
        timeout: { request: 3000 }
    }).catch(() => null)
    if (response?.statusCode === 200 && response.headers['x-lisyansk-login'] === 'short-v1') {
        return client.post('cabinet/api/authenticate', { ...options, json: payload })
    }

    // Compatibility with the original Yggdrasil endpoint during the server rollout.
    const domain = base.hostname.replace(/^auth\./, '')
    return client.post(config.AUTH_ENDPOINTS.authenticate.replace(/^\//, ''), {
        followRedirect: false,
        retry: 0,
        json: { ...payload, username: payload.username + '@' + domain }
    })
}
