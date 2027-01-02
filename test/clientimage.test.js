const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { once } = require('node:events')
const fs = require('node:fs/promises')
const { createServer } = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const AdmZip = require('adm-zip')

const hash = data => createHash('sha256').update(data).digest('hex')
const entry = (path, data) => ({ path, sha256: hash(data), size: Buffer.byteLength(data) })

test('clean sync uses one base ZIP, then a server switch only fetches its own missing files', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lisyansk-sync-'))
    t.after(() => fs.rm(root, { force: true, recursive: true }))
    const data = path.join(root, 'data')
    const instances = path.join(data, 'instances')
    const servers = [{ id: 'lisyansk', distroId: 'lisyansk-main' }, { id: 'lisyansk-test', distroId: 'lisyansk-test-main' }]
    const requests = []
    const publicFiles = new Map()
    const http = createServer((req, res) => {
        requests.push(req.url)
        const content = publicFiles.get(req.url)
        if (!content) {
            res.statusCode = 404
            return res.end()
        }
        res.end(content)
    })
    http.listen(0, '127.0.0.1')
    await once(http, 'listening')
    t.after(() => new Promise(resolve => http.close(resolve)))
    const base = `http://127.0.0.1:${http.address().port}/client`
    const js = '../app/assets/js/'
    const mocks = {
        configmanager: { getDataDirectory: () => data, getInstanceDirectory: () => instances },
        langloader: { queryJS: x => x },
        lisyanskconfig: { CLIENT_BASE_URL: base, CLIENT_MANIFEST_URL: base + '/manifest.json',
            BUNDLED_CLIENT_DIR: path.join(root, 'empty-bundle'), SERVERS: servers, getServer: id => servers.find(server => server.id === id) }
    }
    for (const [name, exports] of Object.entries(mocks)) {
        const key = require.resolve(js + name)
        const previous = require.cache[key]
        require.cache[key] = { exports }
        t.after(() => {
            if(previous) require.cache[key] = previous
            else delete require.cache[key]
        })
    }
    const client = require('../app/assets/js/clientimage')
    const archive = new AdmZip()
    const shared = entry('common/assets/objects/44/sample', 'shared')
    archive.addFile(shared.path, Buffer.from('shared'))
    const zip = archive.toBuffer()
    let release = 'first'
    function serve(configText, version) {
        const distribution = JSON.stringify({ version: release })
        const main = entry('common/modstore/main.jar', 'main')
        const testMod = entry('common/modstore/test.jar', 'test')
        const mainConfig = { name: 'fixture.toml', ...entry('common/pack-config/lisyansk-main/fixture.toml', configText) }
        const testConfig = { name: 'fixture.toml', ...entry('common/pack-config/lisyansk-test-main/fixture.toml', 'test config') }
        const prefix = '/client/releases/' + release + '/'
        const files = [shared, main, testMod, entry('distribution.json', distribution)]
        for (const [name, body] of Object.entries({
            [shared.path]: 'shared', [main.path]: 'main', [testMod.path]: 'test',
            [mainConfig.path]: configText, [testConfig.path]: 'test config', 'distribution.json': distribution,
            'base.zip': zip
        })) publicFiles.set(prefix + name, body)
        publicFiles.set('/client/manifest.json', JSON.stringify({
            version: release, baseUrl: base + '/releases/' + release + '/', files,
            packs: { schema: 1, base: hash('common profile'), archive: entry('base.zip', zip), defaults: [],
                servers: {
                    'lisyansk-main': { version, mods: [main.path], configs: [mainConfig] },
                    'lisyansk-test-main': { version: 'test-1', mods: [testMod.path], configs: [testConfig] }
                } }
        }))
    }
    serve('main config', 'main-1')
    const main = await client.ensureCurrent(() => {}, 'lisyansk')
    assert.equal(main.distribution.version, 'first')
    assert.ok(requests.some(url => url.endsWith('/base.zip')))
    assert.ok(!requests.some(url => url.endsWith('/objects/44/sample') || url.endsWith('/test.jar')))
    assert.equal(await fs.readFile(path.join(instances, 'lisyansk/config/fixture.toml'), 'utf8'), 'main config')
    requests.length = 0
    await client.ensureCurrent(() => {}, 'lisyansk-test')
    assert.ok(requests.some(url => url.endsWith('/test.jar')))
    assert.ok(!requests.some(url => url.endsWith('/base.zip') || url.endsWith('/main.jar')))
    await fs.writeFile(path.join(instances, 'lisyansk/config/fixture.toml'), 'user edit')
    release = 'second'
    serve('new config', 'main-2')
    requests.length = 0
    await client.ensureCurrent(() => {}, 'lisyansk')
    assert.ok(!requests.some(url => url.endsWith('/base.zip') || url.endsWith('.jar') || url.endsWith('/objects/44/sample')))
    assert.equal(await fs.readFile(path.join(instances, 'lisyansk-test/config/fixture.toml'), 'utf8'), 'test config')
    assert.equal(await fs.readFile(path.join(instances, 'lisyansk/config/fixture.toml'), 'utf8'), 'new config')
    assert.equal(await fs.readFile(path.join(instances, 'lisyansk/.lisyansk-config-backups', `fixture.toml.${hash('user edit').slice(0, 16)}.bak`), 'utf8'), 'user edit')
    publicFiles.delete('/client/manifest.json')
    assert.equal((await client.ensureCurrent(() => {}, 'lisyansk-test')).distribution.version, 'first')
})
