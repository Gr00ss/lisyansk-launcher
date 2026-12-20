/**
 * ClientImage — delta synchronisation of the Minecraft client build.
 *
 * The complete client is hosted on the project's own server. A manifest lists
 * every managed file with its SHA-256. On each launch the launcher compares the
 * manifest against a local state file and downloads/changes only files whose
 * hash differs. Managed configs are applied inside the selected instance.
 *
 * Manifest format (served at Config.CLIENT_MANIFEST_URL):
 * {
 *   "version": "1.0.0",
 *   "baseUrl": "https://packs.lisyansk.xyz/client/releases/mc-1.21.1-r1/",
 *   "files": [
 *     { "path": "common/versions/1.21.1/1.21.1.jar", "sha256": "...", "size": 123 }
 *   ],
 *   "delete": ["common/versions/old/old.jar"]
 * }
 */
const crypto        = require('crypto')
const fs            = require('fs-extra')
const got           = require('got')
const path          = require('path')
const { Transform } = require('stream')
const { pipeline }  = require('stream/promises')
const { LoggerUtil } = require('helios-core')

const ConfigManager = require('./configmanager')
const Config        = require('./lisyanskconfig')
const Lang          = require('./langloader')
const PackImage     = require('./packimage')

const log = LoggerUtil.getLogger('ClientImage')
const STATE_FILE = 'client-state.json'
const PARALLEL_DOWNLOADS = 12
const MANAGED = ['common/', 'distribution.json']

function pinnedDirectory(server) {
    return path.join(dataDirectory(), '.pack-distribution', server.id)
}

function dataDirectory() {
    return ConfigManager.getDataDirectory()
}

function statePath() {
    return path.join(dataDirectory(), STATE_FILE)
}

function displayable(text) {
    const err = new Error(text)
    err.displayable = text
    return err
}

async function readState() {
    const p = statePath()
    if (!await fs.pathExists(p)) return null
    try {
        const state = await fs.readJson(p)
        if (!state || typeof state.files !== 'object' || state.files == null) return null
        return state
    } catch (err) {
        log.warn('Malformed client state, will rebuild from the bundled image.', err)
        return null
    }
}

async function writeState(state) {
    await fs.ensureDir(dataDirectory())
    const p = statePath()
    const tmp = `${p}.${crypto.randomUUID()}.tmp`
    try {
        await fs.writeJson(tmp, state, { spaces: 2 })
        await fs.rename(tmp, p)
    } finally {
        await fs.remove(tmp).catch(() => {})
    }
}

async function sha256(file) {
    const hash = crypto.createHash('sha256')
    await new Promise((resolve, reject) => {
        const input = fs.createReadStream(file)
        input.on('data', chunk => hash.update(chunk))
        input.on('end', resolve)
        input.on('error', reject)
    })
    return hash.digest('hex').toLowerCase()
}

/**
 * Resolve a manifest-relative path safely inside the data directory.
 */
function safeResolve(rel) {
    if (typeof rel !== 'string' || !rel) {
        throw displayable(Lang.queryJS('landing.clientImage.badEntry'))
    }
    const normalised = path.normalize(rel).replace(/^[/\\]+/, '')
    if (path.isAbsolute(normalised) || normalised.startsWith('..') || normalised.includes('..' + path.sep)) {
        throw displayable(Lang.queryJS('landing.clientImage.badEntry'))
    }
    const root = path.resolve(dataDirectory())
    const dest = path.resolve(root, normalised)
    if (dest !== root && !dest.startsWith(root + path.sep)) {
        throw displayable(Lang.queryJS('landing.clientImage.badEntry'))
    }
    const key = normalised.split(path.sep).join('/')
    if (!MANAGED.some(prefix => key === prefix || key.startsWith(prefix))) {
        throw displayable(Lang.queryJS('landing.clientImage.badEntry'))
    }
    return { key, dest }
}

/**
 * Hash every managed file on disk (used once when seeding from the installer).
 */
async function hashLocalFiles() {
    const files = {}
    const common = path.join(dataDirectory(), 'common')
    const walk = async (dir, prefix) => {
        if (!await fs.pathExists(dir)) return
        for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
            const rel = `${prefix}${entry.name}`
            const full = path.join(dir, entry.name)
            if (entry.isDirectory()) {
                await walk(full, `${rel}/`)
            } else if (entry.isFile()) {
                files[rel] = await sha256(full)
            }
        }
    }
    await walk(common, 'common/')
    const distro = path.join(dataDirectory(), 'distribution.json')
    if (await fs.pathExists(distro)) {
        files['distribution.json'] = await sha256(distro)
    }
    return files
}

/**
 * Copy the image shipped inside the installer into the data directory and
 * build the initial state from the actual files.
 */
async function seedBundled() {
    const bundled = Config.BUNDLED_CLIENT_DIR
    if (!await fs.pathExists(bundled)) {
        log.warn('No bundled client image found at', bundled)
        await writeState({ version: 'local', files: await hashLocalFiles() })
        return
    }

    const commonSrc = path.join(bundled, 'common')
    if (await fs.pathExists(commonSrc)) {
        await fs.copy(commonSrc, path.join(dataDirectory(), 'common'), { overwrite: false })
    }
    const distroSrc = path.join(bundled, 'distribution.json')
    if (await fs.pathExists(distroSrc)) {
        await fs.copy(distroSrc, path.join(dataDirectory(), 'distribution.json'), { overwrite: false })
    }

    let version = 'bundled'
    for (const candidate of ['client-version.json', 'manifest.json']) {
        const p = path.join(bundled, candidate)
        if (await fs.pathExists(p)) {
            try {
                const parsed = await fs.readJson(p)
                if (parsed.version) {
                    version = parsed.version
                    break
                }
            } catch (_err) { /* ignore */ }
        }
    }

    await writeState({ version, files: await hashLocalFiles() })
    log.info('Seeded bundled client image', version)
}

/**
 * Fetch the delta manifest from the project server.
 */
async function fetchManifest() {
    try {
        const res = await got.get(Config.CLIENT_MANIFEST_URL, {
            responseType: 'json',
            timeout: { request: 8000 },
            retry: 1
        })
        const manifest = res.body
        if (!manifest || !Array.isArray(manifest.files)) {
            throw new Error('Manifest has no files array')
        }
        return manifest
    } catch (err) {
        log.warn('Client manifest unavailable.', err.message)
        return null
    }
}

async function downloadFile(url, destination, expectedSize, onBytes = () => {}) {
    const stream = got.stream(url, {
        timeout: { connect: 10000, response: 15000, socket: 30000 },
        retry: 1,
        headers: { 'User-Agent': 'Lisyansk-Launcher-ClientSync/1.0' },
        followRedirect: false
    })
    const hash = crypto.createHash('sha256')
    let size = 0
    const checksum = new Transform({
        transform(chunk, _encoding, callback) {
            size += chunk.length
            if (expectedSize !== undefined && size > expectedSize) return callback(new Error('Unexpected download size'))
            hash.update(chunk)
            onBytes(size)
            callback(null, chunk)
        }
    })
    await pipeline(stream, checksum, fs.createWriteStream(destination))
    if (expectedSize !== undefined && size !== expectedSize) throw new Error('Incomplete download')
    return hash.digest('hex')
}

function getReleaseBase(manifest) {
    const root = new URL(Config.CLIENT_BASE_URL.replace(/\/?$/, '/'))
    const base = new URL(manifest.baseUrl || root)
    if (base.origin !== root.origin || !base.pathname.startsWith(root.pathname)
        || !base.pathname.endsWith('/') || base.search || base.hash || base.username || base.password) {
        throw new Error('Unexpected client release URL')
    }
    return base
}

function artifactUrl(base, relative) {
    return new URL(PackImage.segments(relative).map(encodeURIComponent).join('/'), base).href
}

async function bootstrap(pack, state, base, temporary, onProgress) {
    if (!pack || pack.base === state.base || !pack.shared.length) return new Set()
    const missing = pack.shared.filter(entry => state.files[entry.path] !== entry.sha256).length
    if (missing !== pack.shared.length && missing < Math.max(100, pack.shared.length * 0.6)) return new Set()

    const archive = path.join(temporary, 'base.zip')
    const extracted = path.join(temporary, 'base')
    try {
        const checksum = await downloadFile(artifactUrl(base, pack.archive.path), archive, pack.archive.size,
            done => onProgress(Lang.queryJS('landing.clientImage.downloadingBase'), Math.floor(done / pack.archive.size * 100)))
        if (checksum !== pack.archive.sha256) throw new Error('Base ZIP checksum mismatch')
        onProgress(Lang.queryJS('landing.clientImage.unpackingBase'), 0)
        await PackImage.extractArchive(archive, extracted, pack.shared)
    } catch (error) {
        log.warn('Base ZIP unavailable, falling back to individual files.', error.message)
        await fs.remove(extracted)
        return new Set()
    } finally { await fs.remove(archive) }

    for (const entry of pack.shared) {
        const parts = PackImage.segments(entry.path)
        const parent = await PackImage.safeDirectory(dataDirectory(), parts.slice(0, -1))
        const dest = path.join(parent, parts.at(-1))
        await PackImage.fileStat(dest)
        await fs.move(PackImage.directoryPath(extracted, entry.path), dest, { overwrite: true })
    }
    return new Set(pack.shared.map(entry => entry.path))
}

/**
 * Apply the manifest: fetch only changed files, verify, then commit state.
 */
async function applyDelta(manifest, state, onProgress, pack) {
    const base = getReleaseBase(manifest)
    const nextFiles = Object.assign(Object.create(null), pack ? state.files : {})
    const destinations = new Set()
    const common = new Set(pack?.shared.map(entry => entry.path) ?? [])
    const entries = (pack?.files ?? manifest.files).map(entry => {
        const { key, dest } = safeResolve(entry?.path)
        const expected = String(entry.sha256 || '').toLowerCase()
        const destinationKey = process.platform === 'win32' ? dest.toLowerCase() : dest
        if (!/^[0-9a-f]{64}$/.test(expected) || destinations.has(destinationKey)) {
            throw displayable(Lang.queryJS('landing.clientImage.badEntry'))
        }
        destinations.add(destinationKey)
        nextFiles[key] = expected
        return { key, dest, expected, size: entry.size }
    })
    const tmp = await fs.mkdtemp(path.join(dataDirectory(), '.client-sync-'))
    let cursor = 0
    let done = 0
    let lastPercent = -1
    let failure
    let installed

    const checkedParents = new Map()
    function checkParent(key) {
        const parts = PackImage.segments(key).slice(0, -1)
        const parent = parts.join('/')
        if (!checkedParents.has(parent)) checkedParents.set(parent, PackImage.safeDirectory(dataDirectory(), parts))
        return checkedParents.get(parent)
    }

    async function worker() {
        while (!failure && cursor < entries.length) {
            const index = cursor++
            const { key, dest, expected, size } = entries[index]
            try {
                // A failed sync can leave verified files on disk before the version is committed.
                let current = installed.has(key) || (!state.updating && pack?.base === state.base && common.has(key))
                if (!current) {
                    await checkParent(key)
                    current = await PackImage.fileStat(dest)
                        && ((!state.updating && key !== 'distribution.json' && state.files[key] === expected) || await sha256(dest) === expected)
                }
                if (!current) {
                    const part = path.join(tmp, `${index}.part`)
                    const actual = await downloadFile(artifactUrl(base, key), part, size)
                    if (actual !== expected) {
                        throw displayable(Lang.queryJS('landing.clientImage.badHash'))
                    }
                    await fs.move(part, dest, { overwrite: true })
                }
                done++
                const percent = Math.floor(done / entries.length * 100)
                if (percent !== lastPercent) {
                    lastPercent = percent
                    onProgress(Lang.queryJS('landing.clientImage.syncingFiles', { done, total: entries.length }), percent)
                }
            } catch (error) {
                failure ??= error
            }
        }
    }

    try {
        await writeState({ ...state, updating: true })
        installed = await bootstrap(pack, state, base, tmp, onProgress)
        // Let in-flight workers finish before removing their temporary directory.
        await Promise.all(Array.from({ length: Math.min(PARALLEL_DOWNLOADS, entries.length) }, worker))
        if (failure) throw failure

        // Remove files that are no longer part of the build. Only managed
        // paths are considered, so player configs/saves are never deleted.
        if (!pack) {
            const removeList = new Set(Array.isArray(manifest.delete) ? manifest.delete : [])
            for (const key of Object.keys(state.files)) {
                if (!(key in nextFiles)) removeList.add(key)
            }
            for (const rel of removeList) {
                const { key, dest } = safeResolve(rel)
                const parts = PackImage.segments(key)
                try { await PackImage.safeDirectory(dataDirectory(), parts.slice(0, -1), false) }
                catch (error) { if (error.code === 'ENOENT') continue; throw error }
                if (await PackImage.fileStat(dest)) {
                    await fs.unlink(dest)
                    log.info('Removed stale client file', key)
                }
            }
        }

        const nextState = { version: manifest.version || 'synced', files: nextFiles }
        if (pack) {
            await PackImage.safeDirectory(dataDirectory(), ['.pack-distribution', pack.id])
            const pinned = path.join(pinnedDirectory(pack), 'distribution.json')
            const part = path.join(tmp, 'distribution.part')
            await fs.copyFile(safeResolve('distribution.json').dest, part)
            await fs.move(part, pinned, { overwrite: true })
            nextState.base = pack.base
            nextState.profiles = { ...state.profiles, [pack.id]: {
                id: pack.id, version: pack.version, release: manifest.version,
                digest: pack.distribution.sha256, configs: pack.configs, defaults: pack.defaults
            } }
        }
        await writeState(nextState)
        log.info('Client build synced to version', manifest.version)
    } finally {
        await fs.remove(tmp).catch(() => {})
    }
}

async function prepareProfile(profile) {
    const parent = await PackImage.safeDirectory(dataDirectory(), ['.pack-distribution', profile.id], false)
    const pinned = path.join(parent, 'distribution.json')
    if (!await PackImage.fileStat(pinned) || await sha256(pinned) !== profile.digest) throw new Error('Pinned distribution is corrupt')
    const instances = ConfigManager.getInstanceDirectory()
    await fs.ensureDir(instances)
    const instance = await PackImage.safeDirectory(instances, [profile.id])
    await PackImage.syncConfigs(instance, { ...profile, dataRoot: dataDirectory() }, sha256)
    return { serverId: profile.id, defaults: profile.defaults, launcherDirectory: parent, distribution: await fs.readJson(pinned) }
}

/**
 * Ensure the local client build matches the server manifest.
 *
 * When the server is unavailable, the launcher can use a complete local build.
 *
 * @param {function} onProgress Called with (message, percent).
 */
exports.ensureCurrent = async function (onProgress = () => {}, serverId = ConfigManager.getSelectedServer(), allowPack = true) {
    await fs.ensureDir(dataDirectory())

    let state = await readState()
    if (!state) {
        onProgress(Lang.queryJS('landing.clientImage.seeding'), 0)
        await seedBundled()
        state = await readState()
    }

    try {
        const manifest = await fetchManifest()
        const server = Config.getServer(serverId) || Config.SERVERS[0]
        const profile = state.profiles?.[server.id]
        if (!manifest) {
            if (state.updating || state.profiles && !profile) throw new Error('Selected pack is not installed')
            return allowPack && profile ? await prepareProfile(profile) : null
        }
        const pack = allowPack ? PackImage.selectPack(manifest, server) : null
        if (pack && !state.updating && profile?.release === manifest.version && profile.version === pack.version
            && state.base === pack.base) {
            try { return await prepareProfile(profile) }
            catch (error) {
                log.warn('Retrying sync after a local pack error.', error.message)
                // Force file hashes when recovering a damaged local cache.
                await applyDelta(manifest, { ...state, updating: true }, onProgress, pack)
                return await prepareProfile((await readState()).profiles[server.id])
            }
        }
        if (!pack && !state.updating && !state.profiles && manifest.version && manifest.version === state.version) return null
        onProgress(Lang.queryJS('landing.clientImage.checking'), 0)
        await applyDelta(manifest, state, onProgress, pack)
        return pack ? await prepareProfile((await readState()).profiles[server.id]) : null
    } catch (err) {
        if (err && err.displayable) throw err
        log.error('Delta sync failed', err)
        throw displayable(Lang.queryJS('landing.clientImage.syncFailed'))
    }
}

exports.getCurrentVersion = async function () {
    const state = await readState()
    return state ? state.version : null
}
