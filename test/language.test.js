const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const toml = require('toml')
const Lang = require('../app/assets/js/langloader')

test('Russian messages preserve all dynamic fields and cover the base language', () => {
    const read = locale => toml.parse(fs.readFileSync(path.join(__dirname, '../app/assets/lang', locale + '.toml'), 'utf8'))
    const fields = value => (value.match(/\{[a-zA-Z0-9_]+\}/g) || []).sort()
    function verify(base, translated, prefix) {
        for(const [key, value] of Object.entries(base)){
            const id = prefix + key
            if(typeof value === 'string'){
                assert.ok(translated[key]?.trim(), id)
                assert.deepEqual(fields(translated[key]), fields(value), id)
            } else verify(value, translated[key], id + '.')
        }
    }
    verify(read('en_US'), read('ru_RU'), '')
    Lang.setupLanguage()
    assert.equal(Lang.queryEJS('login.loginButtonText'), 'Войти')
    assert.match(Lang.queryJS('login.totpHint'), /резервный код/)
})
