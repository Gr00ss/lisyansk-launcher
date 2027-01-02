const test = require('node:test')
const assert = require('node:assert/strict')
const got = require('got')
const Lang = require('../app/assets/js/langloader')

test('save only a complete game session after the second factor', async t => {
    Lang.setupLanguage()
    const calls = []
    const challenge = 'c'.repeat(64)
    const config = {
        getClientToken: () => 'client',
        rememberLogin: value => calls.push(value),
        addLisyanskAuthAccount: (id, token) => ({ id, token }),
        setClientToken: value => calls.push(value),
        save: () => calls.push('save')
    }
    const key = require.resolve('../app/assets/js/configmanager')
    const previous = require.cache[key]
    require.cache[key] = { loaded: true, exports: config }
    t.after(() => {
        if(previous) require.cache[key] = previous
        else delete require.cache[key]
        for(const name of ['authmanager', 'minecrauth']) delete require.cache[require.resolve('../app/assets/js/' + name)]
    })
    t.mock.method(got, 'extend', () => ({
        async post(path, {json}) {
            assert.equal(path, 'cabinet/api/authenticate')
            assert.equal(json.clientToken, 'client')
            if(!json.challenge) return {
                statusCode: 401, body: { error: 'LauncherChallenge', challenge, step: 'totp' }
            }
            assert.equal(json.challenge, challenge)
            assert.equal(json.code, '001234')
            return { statusCode: 200, body: {
                selectedProfile: { id: 'player', name: 'Raven' }, accessToken: 'synthetic'
            } }
        }
    }))
    const auth = require('../app/assets/js/authmanager')
    const prompt = await auth.addLisyanskAccount('Raven', 'example')
    assert.equal(prompt.step, 'totp')
    assert.deepEqual(calls, [])
    const session = await auth.addLisyanskAccount('Raven', 'example', { challenge: prompt.challenge, code: '001234' }, false)
    assert.equal(session.id, 'player')
    assert.deepEqual(calls, [false, 'client', 'save'])
})
