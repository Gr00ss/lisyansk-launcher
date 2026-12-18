/**
 * Generate the delta manifest for the client build hosted on the Lisyansk server.
 *
 * Usage:
 *   node scripts/generate-client-manifest.mjs [version]
 *
 * Env:
 *   CLIENT_BASE_URL — URL of the directory that holds the versioned files.
 *
 * The resulting manifest.json goes to <CLIENT_BASE_URL>/../manifest.json,
 * i.e. the URL configured as Config.CLIENT_MANIFEST_URL.
 */
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

const root = path.resolve('client')
const versionFile = path.join(root, 'client-version.json')
let version = process.argv[2]
if (!version) {
    try {
        version = JSON.parse(await fs.readFile(versionFile, 'utf8')).version
    } catch {
        version = '1.0.0'
    }
}

const baseUrl = process.env.CLIENT_BASE_URL || `https://lisyansk.xyz/client/${version}/`
const files = []

async function sha256(file) {
    const hash = crypto.createHash('sha256')
    const input = await fs.open(file, 'r')
    try {
        const buffer = Buffer.allocUnsafe(1024 * 1024)
        let bytes
        while ((bytes = await input.read(buffer, 0, buffer.length, null)) > 0) {
            hash.update(buffer.subarray(0, bytes))
        }
    } finally {
        await input.close()
    }
    return hash.digest('hex')
}

async function walk(dir, prefix) {
    let entries
    try {
        entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
        return
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        const full = path.join(dir, entry.name)
        const rel = `${prefix}${entry.name}`
        if (entry.isDirectory()) {
            await walk(full, `${rel}/`)
        } else if (entry.isFile()) {
            const stat = await fs.stat(full)
            files.push({ path: rel, sha256: await sha256(full), size: stat.size })
        }
    }
}

await walk(path.join(root, 'common'), 'common/')
const distro = path.join(root, 'distribution.json')
try {
    await fs.access(distro)
    const stat = await fs.stat(distro)
    files.push({ path: 'distribution.json', sha256: await sha256(distro), size: stat.size })
} catch { /* no index yet */ }

const manifest = {
    version,
    baseUrl,
    files,
    delete: []
}

await fs.writeFile('client-manifest.generated.json', `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
console.log(`Generated client-manifest.generated.json: ${files.length} files, version ${version}, baseUrl ${baseUrl}`)
