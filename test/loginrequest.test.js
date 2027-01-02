const test = require('node:test')
const assert = require('node:assert/strict')
const { loginRequest } = require('../app/assets/js/loginrequest')

const config = {
    AUTH_BASE_URL: 'https://auth.example.test/authlib-injector',
    AUTH_ENDPOINTS: { authenticate: '/authserver/authenticate' }
}
const payload = Object.freeze({ username: 'Test_User', password: 'synthetic', clientToken: 'test' })
for (const mode of ['password', 'totp', 'timeout', 'redirect']) {
    test('login request: ' + mode, async () => {
        let count = 0
        const data = mode === 'totp' ? { ...payload, challenge: 'a'.repeat(64), code: '000123' } : payload
        const client = {
            async post(path, opts) {
                count++
                assert.equal(opts.prefixUrl, 'https://auth.example.test')
                assert.equal(opts.followRedirect, false)
                assert.equal(opts.retry, 0)
                assert.equal(path, 'cabinet/api/authenticate')
                assert.deepEqual(opts.json, data)
                if(mode === 'timeout') throw Error('timeout')
                return { statusCode: mode === 'redirect' ? 302 : 401 }
            }
        }
        const attempt = loginRequest(client, config, data)
        if(mode === 'timeout') await assert.rejects(attempt, /timeout/)
        else assert.equal((await attempt).statusCode, mode === 'redirect' ? 302 : 401)
        assert.equal(count, 1)
    })
}
test('reject insecure endpoints', async () => {
    await assert.rejects(loginRequest({}, { AUTH_BASE_URL: 'http://example.test' }, payload), /Invalid origin/)
})
test('reject invalid logins before any network request', async () => {
    for (const username of ['', 'Name@example.test', 'Name Name', 'A'.repeat(17)]) {
        await assert.rejects(loginRequest({}, config, { username }), /Invalid login/)
    }
})
