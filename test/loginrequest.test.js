const test = require('node:test')
const assert = require('node:assert/strict')
const { loginRequest } = require('../app/assets/js/loginrequest')

const config = {
    AUTH_BASE_URL: 'https://auth.example.test/authlib-injector',
    AUTH_ENDPOINTS: { authenticate: '/authserver/authenticate' }
}
const payload = Object.freeze({ username: 'Test_User', password: 'synthetic', clientToken: 'test' })
for (const mode of ['current', 'legacy', 'timeout', 'redirect']) {
    test('login request: ' + mode, async () => {
        let count = 0
        const client = {
            async head(path, opts) {
                assert.equal(path, 'login')
                assert.equal(opts.json, undefined)
                assert.equal(opts.prefixUrl, 'https://auth.example.test')
                assert.equal(opts.followRedirect, false)
                if (mode === 'timeout') throw Error('timeout')
                return {
                    statusCode: mode === 'redirect' ? 302 : 200,
                    headers: mode === 'legacy' ? {} : { 'x-lisyansk-login': 'short-v1' }
                }
            },
            async post(path, opts) {
                count++
                assert.equal(opts.followRedirect, false)
                assert.equal(opts.retry, 0)
                assert.equal(path, mode === 'current' ? 'cabinet/api/authenticate' : 'authserver/authenticate')
                assert.equal(opts.json.username, mode === 'current' ? 'Test_User' : 'Test_User@example.test')
                assert.equal(opts.json.clientToken, payload.clientToken)
                return { statusCode: 403 }
            }
        }
        assert.equal((await loginRequest(client, config, payload)).statusCode, 403)
        assert.equal(count, 1)
    })
}
test('reject invalid logins before any network request', async () => {
    for (const username of ['', 'Name@example.test', 'Name Name', 'A'.repeat(17)]) {
        await assert.rejects(loginRequest({}, config, { username }), /Invalid login/)
    }
})
