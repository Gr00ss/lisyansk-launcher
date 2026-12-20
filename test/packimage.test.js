const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const AdmZip = require('adm-zip')
const { extractArchive, selectPack, syncConfigs } = require('../app/assets/js/packimage')

const hash = value => createHash('sha256').update(value).digest('hex')
const digest = async file => hash(await fs.readFile(file))
const entry = (path, data) => ({ path, size: Buffer.byteLength(data), sha256: hash(data) })

async function fixture(t) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lisyansk-pack-'))
    t.after(() => fs.rm(root, { force: true, recursive: true }))
    return root
}

test('selected manifest uses common files plus only the chosen server artifacts', () => {
    const asset = entry('common/assets/objects/44/sample', 'shared')
    const distro = entry('distribution.json', '{}')
    const main = entry('common/modstore/main.jar', 'main')
    const other = entry('common/modstore/test.jar', 'test')
    const config = entry('common/pack-config/lisyansk-main/fixture.toml', 'enabled = true')
    const manifest = { files: [asset, distro, main, other], packs: {
        schema: 1, base: hash('base'), archive: entry('base.zip', 'zip'), defaults: [],
        servers: { 'lisyansk-main': { version: 'one', mods: [main.path], configs: [{ ...config, name: 'fixture.toml' }] } }
    } }
    const selected = selectPack(manifest, { id: 'lisyansk', distroId: 'lisyansk-main' })
    assert.deepEqual(selected.files.map(item => item.path), [asset.path, distro.path, main.path, config.path])
    assert.equal(selectPack({ files: manifest.files }, { id: 'lisyansk', distroId: 'lisyansk-main' }), null)
})

test('bootstrap ZIP verifies each member against the base manifest', async t => {
    const root = await fixture(t)
    const files = [entry('common/assets/objects/44/sample', 'asset'), entry('common/versions/game.json', '{}')]
    const archive = path.join(root, 'fixture.zip')
    const zip = new AdmZip()
    zip.addFile(files[0].path, Buffer.from('asset'))
    zip.addFile(files[1].path, Buffer.from('{}'))
    await zip.writeZipPromise(archive)
    const output = path.join(root, 'out')
    await extractArchive(archive, output, files)
    assert.equal(await fs.readFile(path.join(output, files[0].path), 'utf8'), 'asset')
    await assert.rejects(extractArchive(archive, path.join(root, 'bad'),
        [{ ...files[0], sha256: hash('wrong') }, files[1]]), /checksum mismatch/)
})

test('managed configs preserve player changes until an update, back them up, and stay isolated by instance', async t => {
    const root = await fixture(t)
    const dataRoot = path.join(root, 'data')
    const main = path.join(root, 'main')
    const testGame = path.join(root, 'test')
    const config = { ...entry('common/pack-config/lisyansk-main/sample.toml', 'official'), name: 'sample.toml' }
    await fs.mkdir(path.join(main, 'config'), { recursive: true })
    await fs.mkdir(path.join(testGame, 'config'), { recursive: true })
    await fs.mkdir(path.dirname(path.join(dataRoot, config.path)), { recursive: true })
    await fs.writeFile(path.join(dataRoot, config.path), 'official')
    await fs.writeFile(path.join(main, 'config/sample.toml'), 'local')
    await fs.writeFile(path.join(testGame, 'config/sample.toml'), 'test')
    const profile = { dataRoot, defaults: [], configs: [config] }
    await syncConfigs(main, profile, digest)
    assert.equal(await fs.readFile(path.join(main, 'config/sample.toml'), 'utf8'), 'official')
    assert.equal(await fs.readFile(path.join(main, '.lisyansk-config-backups', `sample.toml.${hash('local').slice(0, 16)}.bak`), 'utf8'), 'local')
    await fs.writeFile(path.join(main, 'config/sample.toml'), 'local change')
    await fs.writeFile(path.join(main, 'config/personal.toml'), 'personal')
    await syncConfigs(main, profile, digest)
    assert.equal(await fs.readFile(path.join(main, 'config/sample.toml'), 'utf8'), 'local change')
    await syncConfigs(main, { ...profile, configs: [] }, digest)
    await assert.rejects(fs.stat(path.join(main, 'config/sample.toml')), { code: 'ENOENT' })
    assert.equal(await fs.readFile(path.join(main, '.lisyansk-config-backups', `sample.toml.${hash('local change').slice(0, 16)}.bak`), 'utf8'), 'local change')
    assert.equal(await fs.readFile(path.join(main, 'config/personal.toml'), 'utf8'), 'personal')
    assert.equal(await fs.readFile(path.join(testGame, 'config/sample.toml'), 'utf8'), 'test')
})
