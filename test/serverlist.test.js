const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const Config = require('../app/assets/js/lisyanskconfig')
const { ensureServerListed } = require('../app/assets/js/serverlist')

async function fixture(t) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lisyansk-servers-'))
    t.after(() => fs.rm(root, { force: true, recursive: true }))
    return root
}

test('clean instances get only their selected server, with no duplicate on the next launch', async t => {
    const root = await fixture(t)
    const { read } = await import('nbtify')
    for (const [id, name, ip] of [['lisyansk', 'Lisyansk', 'lisyansk.xyz'], ['lisyansk-test', 'LisyanskTEST', 'lisyansk.xyz:25566']]) {
        const dir = path.join(root, id)
        const file = path.join(dir, 'servers.dat')
        assert.equal(await ensureServerListed(dir, Config.getServer(id)), true)
        const bytes = await fs.readFile(file)
        assert.deepEqual((await read(bytes)).data.servers, [{ name, ip }])
        assert.equal(await ensureServerListed(dir, Config.getServer(id)), false)
        assert.deepEqual(await fs.readFile(file), bytes)
    }
})

test('an existing main address is normalized and the rest of the player list is preserved', async t => {
    const dir = await fixture(t)
    const file = path.join(dir, 'servers.dat')
    const { Int8, read, write } = await import('nbtify')
    const playerServer = { name: 'Мой сервер ⛏️ 🌲', ip: 'example.com', acceptTextures: new Int8(0) }
    await fs.writeFile(file, await write({ servers: [
        playerServer, { name: 'Мой Lisyansk', ip: 'LISYANSK.XYZ:25565', hidden: new Int8(1), acceptTextures: new Int8(1) }
    ] }))
    await ensureServerListed(dir, Config.getServer('lisyansk'))
    assert.deepEqual((await read(await fs.readFile(file))).data.servers, [
        playerServer, { name: 'Мой Lisyansk', ip: 'lisyansk.xyz', acceptTextures: new Int8(1) }
    ])
})

test('an unreadable server list is left intact', async t => {
    const dir = await fixture(t)
    const file = path.join(dir, 'servers.dat')
    const bytes = Buffer.from('not an NBT file')
    await fs.writeFile(file, bytes)
    await assert.rejects(ensureServerListed(dir, Config.getServer('lisyansk-test')))
    assert.deepEqual(await fs.readFile(file), bytes)
})
