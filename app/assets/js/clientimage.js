/**
 * ClientImage — delta synchronisation of the Minecraft client build.
 *
 * The complete client is hosted on the project's own server. A manifest lists
 * every managed file with its SHA-256. On each launch the launcher compares the
 * manifest against a local state file and downloads/changes only files whose
 * hash differs. Nothing else is touched (user saves and configs stay intact).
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
const os            = require('os')
const path          = require('path')
const { LoggerUtil } = require('helios-core')

const ConfigManager = require('./configmanager')
const Config        = require('./lisyanskconfig')
const Lang          = require('./langloader')

const log = LoggerUtil.getLogger('ClientImage')
const STATE_FILE = 'client-state.json'
const TMP_NAME = 'lisyansk-client-sync'
const MANAGED = ['common/', 'distribution.json']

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
    const tmp = `${p}.tmp`
    await fs.writeJson(tmp, state, { spaces: 2 })
    await fs.move(tmp, p, { overwrite: true })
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
        log.warn('Client manifest unavailable; using the local build.', err.message)
        return null
    }
}

async function downloadFile(url, destination, fileSize, onProgress) {
    const stream = got.stream(url, {
        timeout: { request: 30000 },
        retry: 1,
        headers: { 'User-Agent': 'Lisyansk-Launcher-ClientSync/1.0' }
    })
    let total = fileSize || 0
    stream.on('response', res => {
        if (!total) total = Number(res.headers['content-length']) || 0
    })
    stream.on('downloadProgress', ({ transferred, percent }) => {
        const pct = Number.isFinite(percent) ? Math.round(percent * 100) : (total ? Math.round(transferred / total * 100) : 0)
        onProgress(Lang.queryJS('landing.clientImage.downloadingFile'), pct)
    })
    await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(destination)
        stream.on('error', reject)
        out.on('error', reject)
        out.on('finish', resolve)
        stream.pipe(out)
    })
}

/**
 * Apply the manifest: fetch only changed files, verify, then commit state.
 */
async function applyDelta(manifest, state, onProgress) {
    const tmp = path.join(os.tmpdir(), TMP_NAME)
    await fs.emptyDir(tmp)

    const baseUrl = manifest.baseUrl || Config.CLIENT_BASE_URL.replace(/\/?$/, '/')
    const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
    const nextFiles = {}
    const total = manifest.files.length
    let done = 0

    try {
        for (const entry of manifest.files) {
            const { key, dest } = safeResolve(entry.path)
            const expected = String(entry.sha256 || '').toLowerCase()
            if (!/^[0-9a-f]{64}$/.test(expected)) {
                throw displayable(Lang.queryJS('landing.clientImage.badEntry'))
            }

            if (state.files[key] === expected && await fs.pathExists(dest)) {
                nextFiles[key] = expected
                done++
                onProgress(Lang.queryJS('landing.clientImage.checking'), Math.round(done / total * 100))
                continue
            }

            let url
            try {
                url = new URL(key, base).toString()
            } catch (_err) {
                throw displayable(Lang.queryJS('landing.clientImage.badEntry'))
            }

            onProgress(Lang.queryJS('landing.clientImage.downloadingFile', { file: key }), Math.round(done / total * 100))
            const part = path.join(tmp, `${done}.part`)
            await downloadFile(url, part, entry.size, onProgress)

            if (await sha256(part) !== expected) {
                await fs.remove(part).catch(() => {})
                throw displayable(Lang.queryJS('landing.clientImage.badHash'))
            }

            await fs.ensureDir(path.dirname(dest))
            await fs.move(part, dest, { overwrite: true })
            nextFiles[key] = expected
            done++
            onProgress(Lang.queryJS('landing.clientImage.checking'), Math.round(done / total * 100))
        }

        // Remove files that are no longer part of the build. Only managed
        // paths are considered, so player configs/saves are never deleted.
        const removeList = new Set(Array.isArray(manifest.delete) ? manifest.delete : [])
        for (const key of Object.keys(state.files)) {
            if (!(key in nextFiles)) removeList.add(key)
        }
        for (const rel of removeList) {
            const { key, dest } = safeResolve(rel)
            if (await fs.pathExists(dest)) {
                await fs.remove(dest)
                log.info('Removed stale client file', key)
            }
        }

        await writeState({ version: manifest.version || 'synced', files: nextFiles })
        log.info('Client build synced to version', manifest.version)
    } finally {
        await fs.remove(tmp).catch(() => {})
    }
}

/**
 * Ensure the local client build matches the server manifest.
 *
 * Network failures are non-fatal: the launcher continues with the local build.
 *
 * @param {function} onProgress Called with (message, percent).
 */
exports.ensureCurrent = async function (onProgress = () => {}) {
    await fs.ensureDir(dataDirectory())

    let state = await readState()
    if (!state) {
        onProgress(Lang.queryJS('landing.clientImage.seeding'), 0)
        await seedBundled()
        state = await readState()
    }

    const manifest = await fetchManifest()
    if (!manifest) return

    if (manifest.version && manifest.version === state.version) {
        return
    }

    onProgress(Lang.queryJS('landing.clientImage.checking'), 0)
    try {
        await applyDelta(manifest, state, onProgress)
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
