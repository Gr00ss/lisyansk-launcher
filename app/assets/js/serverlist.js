const { randomUUID } = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')

const format = { endian: 'big', compression: null, bedrockLevel: false }
const maxBytes = 8 * 1024 * 1024

function withoutDefaultPort(address) {
    return address.trim().replace(/:25565$/, '')
}

async function readFile(file) {
    let stat
    try { stat = await fs.lstat(file) }
    catch (error) {
        if (error.code === 'ENOENT') return null
        throw error
    }
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('Unsupported servers.dat file')
    return fs.readFile(file)
}

async function ensureServerListed(gameDir, server) {
    const file = path.join(gameDir, 'servers.dat')
    const input = await readFile(file)
    const { read, write, NBTData } = require('nbtify')
    const nbt = input ? await read(input, { ...format, rootName: true }) : new NBTData({ servers: [] }, format)
    const list = nbt.data.servers
    if (!Array.isArray(list)) throw new Error('Invalid servers.dat list')

    const address = withoutDefaultPort(server.address)
    const matching = list.filter(item => typeof item?.ip === 'string'
        && withoutDefaultPort(item.ip).toLowerCase() === address.toLowerCase())
    const visible = matching.find(item => !Number(item.hidden))
    if (visible?.ip === address) return false

    const existing = visible ?? matching[0]
    if (existing) {
        existing.ip = address
        if (Number(existing.hidden)) delete existing.hidden
    } else {
        list.unshift({ name: server.name, ip: address })
    }

    await fs.mkdir(gameDir, { recursive: true })
    const staging = path.join(gameDir, `.servers-${randomUUID()}.tmp`)
    try {
        await fs.writeFile(staging, await write(nbt), { flag: 'wx' })
        const latest = await readFile(file)
        if (input ? !latest || !input.equals(latest) : latest !== null) {
            throw new Error('servers.dat changed before save')
        }
        await fs.rename(staging, file)
        return true
    } finally { await fs.rm(staging, { force: true }) }
}

module.exports = { ensureServerListed }
