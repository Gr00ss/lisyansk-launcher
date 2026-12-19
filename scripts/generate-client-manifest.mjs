/**
 * Generate the delta manifest for the client build hosted on the Lisyansk server.
 *
 * Usage:
 *   node scripts/generate-client-manifest.mjs [version]
 *
 * Env:
 *   CLIENT_BASE_URL — URL of the directory that holds the versioned files.
 *
 * The CLI writes client-manifest.generated.json. The launcher reads the
 * published manifest at the URL configured as Config.CLIENT_MANIFEST_URL.
 */
import crypto from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

async function sha256(file) {
    const hash = crypto.createHash('sha256')
    for await (const chunk of createReadStream(file)) hash.update(chunk)
    return hash.digest('hex')
}

async function walk(dir, prefix, files) {
    let entries
    try {
        entries = await fs.readdir(dir, { withFileTypes: true })
    } catch (error) {
        if (error.code === 'ENOENT' && prefix === 'common/') return
        throw error
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        const full = path.join(dir, entry.name)
        const rel = `${prefix}${entry.name}`
        if (entry.isDirectory()) {
            await walk(full, `${rel}/`, files)
        } else if (entry.isFile()) {
            const stat = await fs.stat(full)
            files.push({ path: rel, sha256: await sha256(full), size: stat.size })
        }
    }
}

export async function generateClientManifest(root, version, baseUrl) {
    const files = []
    await walk(path.join(root, 'common'), 'common/', files)
    const distro = path.join(root, 'distribution.json')
    try {
        const stat = await fs.stat(distro)
        files.push({ path: 'distribution.json', sha256: await sha256(distro), size: stat.size })
    } catch (error) {
        if (error.code !== 'ENOENT') throw error
    }
    return { version, baseUrl, files, delete: [] }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const root = path.resolve('client')
    let version = process.argv[2]
    if (!version) {
        try {
            version = JSON.parse(await fs.readFile(path.join(root, 'client-version.json'), 'utf8')).version
        } catch {
            version = '1.0.0'
        }
    }
    const baseUrl = process.env.CLIENT_BASE_URL || `https://packs.lisyansk.xyz/client/releases/${version}/`
    const manifest = await generateClientManifest(root, version, baseUrl)
    await fs.writeFile('client-manifest.generated.json', JSON.stringify(manifest, null, 2) + '\n')
    console.log(`Generated client-manifest.generated.json: ${manifest.files.length} files, version ${version}, baseUrl ${baseUrl}`)
}
