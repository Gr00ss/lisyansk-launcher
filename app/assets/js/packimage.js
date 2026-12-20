const crypto = require('node:crypto')
const path = require('node:path')
const { Transform } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const fs = require('fs-extra')
const yauzl = require('yauzl')

const hashFormat = /^[a-f0-9]{64}$/
const configExtension = /\.(?:toml|cfg|conf|properties|json5?|jsonc|ya?ml|ini|txt|xml|snbt|hocon)$/i
const privateNames = /^(?:accounts?|credentials|secrets?|tokens?|usercache|usernamecache|servers|options|launcher(?:[_-].*)?)(?:\.|$)/i

function segments(relative) {
    if (typeof relative !== 'string' || relative.length > 480) throw new Error('Invalid release path')
    const parts = relative.split('/')
    if (parts.some(part => !part || part === '.' || part === '..' || /[<>:"\\|?*#%\x00-\x1f]|[. ]$/.test(part)
        || /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(part))) throw new Error('Invalid release path')
    return parts
}

function directoryPath(root, relative) {
    return path.join(root, ...segments(relative))
}

async function fileStat(file) {
    let stat
    try { stat = await fs.lstat(file) }
    catch (error) {
        if (error.code === 'ENOENT') return null
        throw error
    }
    if (!stat.isFile()) throw new Error('Expected a regular file: ' + path.basename(file))
    return stat
}

async function safeDirectory(root, parts, create = true) {
    let dir = root
    for (const part of parts.length ? segments(parts.join('/')) : []) {
        dir = path.join(dir, part)
        if (create) {
            try { await fs.mkdir(dir) } catch (error) { if (error.code !== 'EEXIST') throw error }
        }
        if (!(await fs.lstat(dir)).isDirectory()) throw new Error('Expected a regular directory: ' + part)
    }
    return dir
}

function configPath(name) {
    const parts = segments(name)
    if (name.length > 200 || !configExtension.test(name) || parts.some(part => privateNames.test(part))) {
        throw new Error('Invalid managed config path')
    }
    return parts
}

function validEntry(entry) {
    segments(entry.path)
    if (!hashFormat.test(entry.sha256) || !Number.isSafeInteger(entry.size) || entry.size < 0) {
        throw new Error('Invalid release file metadata')
    }
    return entry
}

function selectPack(manifest, server) {
    const packs = manifest.packs
    if (packs?.schema !== 1) return null
    const channel = Object.hasOwn(packs.servers, server.distroId) && packs.servers[server.distroId]
    if (!channel || typeof channel.version !== 'string' || !hashFormat.test(packs.base)
        || !Array.isArray(channel.mods) || !Array.isArray(channel.configs) || !Array.isArray(packs.defaults)) {
        throw new Error('Invalid channel manifest')
    }
    const shared = manifest.files.filter(entry => entry.path.startsWith('common/') && !entry.path.startsWith('common/modstore/'))
    const byPath = new Map(manifest.files.map(entry => [entry.path, entry]))
    const distribution = byPath.get('distribution.json')
    const mods = channel.mods.map(name => {
        if (typeof name !== 'string' || !name.startsWith('common/modstore/') || !byPath.has(name)) throw new Error('Mod is missing from channel manifest')
        return byPath.get(name)
    })
    const names = new Set()
    const configs = channel.configs.map(entry => {
        configPath(entry.name)
        const key = entry.name.normalize('NFC').toLowerCase()
        if (names.has(key) || entry.path !== `common/pack-config/${server.distroId}/${entry.name}` || entry.size > 1024 * 1024) {
            throw new Error('Invalid channel config')
        }
        names.add(key)
        return entry
    })
    const defaults = packs.defaults.map(name => {
        configPath(name)
        const source = byPath.get('common/instance-defaults/config/' + name)
        if (!source) throw new Error('Default config is missing from manifest')
        return { name, sha256: source.sha256 }
    })
    const archive = validEntry(packs.archive)
    if (archive.path !== 'base.zip') throw new Error('Invalid bootstrap archive')
    return {
        id: server.id, distroId: server.distroId, version: channel.version, base: packs.base,
        files: [...shared, distribution, ...mods, ...configs].map(validEntry),
        shared, archive, distribution, configs, defaults
    }
}

async function extractArchive(archivePath, target, files) {
    const expected = new Map(files.map(entry => [entry.path, entry]))
    const archive = await yauzl.openPromise(archivePath, { strictFileNames: true })
    try {
        if (archive.entryCount !== expected.size) throw new Error('Unexpected base ZIP entry count')
        for await (const entry of archive.eachEntry()) {
            const file = expected.get(entry.fileName)
            if (!file || entry.uncompressedSize !== file.size || (entry.externalFileAttributes >>> 16 & 0xf000) === 0xa000) {
                throw new Error('Unexpected base ZIP entry')
            }
            const destination = directoryPath(target, file.path)
            await fs.ensureDir(path.dirname(destination))
            const hash = crypto.createHash('sha256')
            const checksum = new Transform({
                transform(chunk, _encoding, callback) {
                    hash.update(chunk)
                    callback(null, chunk)
                }
            })
            await pipeline(await archive.openReadStreamPromise(entry), checksum, fs.createWriteStream(destination, { flags: 'wx' }))
            if (hash.digest('hex') !== file.sha256) throw new Error('Base ZIP checksum mismatch')
            expected.delete(entry.fileName)
        }
        if (expected.size) throw new Error('Files are missing from the base ZIP')
    } finally { archive.close() }
}

async function syncConfigs(root, profile, digest) {
    const statePath = path.join(root, '.lisyansk-managed-config.json')
    const configRoot = await safeDirectory(root, ['config'])
    const previous = await fileStat(statePath) ? await fs.readJson(statePath, { throws: false }) ?? {} : {}
    const old = new Map()
    for (const entry of [...profile.defaults, ...Object.values(previous)]) {
        configPath(entry.name)
        if (!hashFormat.test(entry.sha256)) throw new Error('Invalid managed config state')
        old.set(entry.name.normalize('NFC').toLowerCase(), entry)
    }
    const next = Object.create(null)
    const temp = await fs.mkdtemp(path.join(root, '.config-sync-'))
    async function backup(parts, from, hash) {
        const dir = await safeDirectory(root, ['.lisyansk-config-backups', ...parts.slice(0, -1)])
        await fs.copy(from, path.join(dir, `${parts.at(-1)}.${hash.slice(0, 16)}.bak`), { overwrite: false })
    }
    try {
        const upcoming = new Map(profile.configs.map(entry => [entry.name.normalize('NFC').toLowerCase(), entry.name]))
        for (const [key, entry] of old) {
            if (upcoming.get(key) === entry.name) continue
            const parts = configPath(entry.name)
            let dir
            try { dir = await safeDirectory(configRoot, parts.slice(0, -1), false) }
            catch (error) { if (error.code === 'ENOENT') continue; throw error }
            const dest = path.join(dir, parts.at(-1))
            if (!await fileStat(dest)) continue
            const current = await digest(dest)
            if (current !== entry.sha256) {
                if (!Object.hasOwn(previous, key)) continue
                await backup(parts, dest, current)
            }
            await fs.unlink(dest)
            for (let folder = dir; folder !== configRoot; folder = path.dirname(folder)) {
                try { await fs.rmdir(folder) } catch (error) {
                    if (['ENOTEMPTY', 'EEXIST'].includes(error.code)) break
                    throw error
                }
            }
        }
        for (const entry of profile.configs) {
            const parts = configPath(entry.name)
            const key = entry.name.normalize('NFC').toLowerCase()
            const dir = await safeDirectory(configRoot, parts.slice(0, -1))
            const dest = path.join(dir, parts.at(-1))
            const stat = await fileStat(dest)
            if (!stat || previous[key]?.sha256 !== entry.sha256) {
                const current = stat ? await digest(dest) : null
                if (current !== entry.sha256) {
                    if (current && current !== old.get(key)?.sha256) await backup(parts, dest, current)
                    const source = await safeDirectory(profile.dataRoot, segments(entry.path).slice(0, -1), false)
                    const sourceFile = path.join(source, parts.at(-1))
                    if (!(await fileStat(sourceFile)) || await digest(sourceFile) !== entry.sha256) {
                        throw new Error('Managed config checksum mismatch')
                    }
                    const staged = path.join(temp, 'config.part')
                    await fs.copyFile(sourceFile, staged)
                    await fs.move(staged, dest, { overwrite: true })
                }
            }
            next[key] = { name: entry.name, sha256: entry.sha256 }
        }
        const pending = path.join(temp, 'state.json')
        await fs.writeJson(pending, next)
        await fs.move(pending, statePath, { overwrite: true })
    } finally { await fs.remove(temp) }
}

module.exports = { directoryPath, extractArchive, fileStat, safeDirectory, segments, selectPack, syncConfigs }
