const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { listLocalMods, setLocalModEnabled } = require('../app/assets/js/localmods')

async function fixture(t){
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lisyansk-local-mods-'))
    t.after(() => fs.rm(root, { force: true, recursive: true }))
    return root
}

test('discovers installed and disabled jars in only the selected server folder', async t => {
    const root = await fixture(t)
    const main = path.join(root, 'lisyansk', 'mods')
    const testing = path.join(root, 'lisyansk-test', 'mods')
    assert.deepEqual(await listLocalMods(main), [])
    for(const dir of [main, testing]) await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(main, 'Axiom.jar'), 'first')
    await fs.writeFile(path.join(main, 'connector.JAR.disabled'), 'second')
    await fs.writeFile(path.join(main, 'download.jar.tmp'), 'ignored')
    await fs.mkdir(path.join(main, 'folder.jar'))
    await fs.writeFile(path.join(testing, 'Test.jar'), 'test')

    assert.deepEqual(await listLocalMods(main), [
        { filename: 'Axiom.jar', name: 'Axiom.jar', enabled: true },
        { filename: 'connector.JAR.disabled', name: 'connector.JAR', enabled: false }
    ])
    assert.deepEqual((await listLocalMods(testing)).map(mod => mod.name), ['Test.jar'])
})

test('toggles a local mod without changing its bytes or overwriting another version', async t => {
    const root = await fixture(t)
    const filename = 'example.disabled-in-name.jar'
    const original = path.join(root, filename)
    const disabled = original + '.disabled'
    await fs.writeFile(original, 'original')

    const [mod] = await listLocalMods(root)
    const off = await setLocalModEnabled(root, mod, false)
    assert.deepEqual(await listLocalMods(root), [off])
    assert.equal(off.enabled, false)
    assert.equal(await fs.readFile(disabled, 'utf8'), 'original')
    await assert.rejects(fs.stat(original), { code: 'ENOENT' })

    await fs.writeFile(original, 'another copy')
    await assert.rejects(setLocalModEnabled(root, off, true))
    assert.equal(await fs.readFile(original, 'utf8'), 'another copy')
    assert.equal(await fs.readFile(disabled, 'utf8'), 'original')

    await fs.unlink(original)
    const on = await setLocalModEnabled(root, off, true)
    assert.deepEqual(on, mod)
    assert.equal(await fs.readFile(original, 'utf8'), 'original')
    await assert.rejects(fs.stat(disabled), { code: 'ENOENT' })
})
