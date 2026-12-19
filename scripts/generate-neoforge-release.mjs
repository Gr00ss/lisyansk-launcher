import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { generateClientManifest } from './generate-client-manifest.mjs'

const { values } = parseArgs({
    options: {
        release: { type: 'string' },
        common: { type: 'string' },
        mods: { type: 'string' },
        libraries: { type: 'string' },
        out: { type: 'string' }
    }
})

const { release } = values
if (!release || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(release) || !values.common || !values.mods || !values.out) {
    throw new Error('Usage: node scripts/generate-neoforge-release.mjs --release ID --common DIR --mods DIR --out NEW_DIR [--libraries XMCL_LIBRARIES]')
}

const source = path.resolve(values.common)
const modsSource = path.resolve(values.mods)
const librariesSource = path.resolve(values.libraries ?? path.join(source, 'libraries'))
const output = path.resolve(values.out)
for (const input of [source, modsSource, librariesSource]) {
    const relative = path.relative(input, output)
    if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`))) {
        throw new Error('The output directory must be outside the input directories.')
    }
}
const url = new URL(process.env.CLIENT_BASE_URL || `https://packs.lisyansk.xyz/client/releases/${release}/`)
if (url.protocol !== 'https:' || !url.pathname.endsWith('/') || url.search || url.hash) {
    throw new Error('CLIENT_BASE_URL must be an HTTPS release directory ending in /.')
}

const template = JSON.parse(await fs.readFile(new URL('../client/distribution.json', import.meta.url), 'utf8'))
const versions = await fs.readdir(path.join(source, 'versions'), { withFileTypes: true })
const loaders = versions.filter(entry => entry.isDirectory() && /^neoforge-\d+(?:\.\d+){2}$/.test(entry.name))
if (loaders.length !== 1) {
    throw new Error('common/versions must contain exactly one NeoForge client profile.')
}
const loaderId = loaders[0].name
const loaderVersion = loaderId.slice('neoforge-'.length)
const loaderManifestPath = `common/versions/${loaderId}/${loaderId}.json`
const loaderManifest = JSON.parse(await fs.readFile(path.join(source, 'versions', loaderId, loaderId + '.json'), 'utf8'))
const minecraft = loaderManifest.inheritsFrom
const gameArgs = loaderManifest.arguments?.game ?? []
const jvmArgs = loaderManifest.arguments?.jvm ?? []
const neoForm = gameArgs[gameArgs.indexOf('--fml.neoFormVersion') + 1]
if (loaderManifest.id !== loaderId || !/^1\.\d+(?:\.\d+)?$/.test(minecraft)
    || !gameArgs.includes('--fml.neoForgeVersion') || !/^\d+\.\d+$/.test(neoForm)
    || !Array.isArray(loaderManifest.libraries) || loaderManifest.libraries.length === 0) {
    throw new Error('The NeoForge version JSON is missing its client profile or its libraries.')
}
const modulePathArgument = jvmArgs[jvmArgs.indexOf('-p') + 1] ?? ''
const modulePath = new Set(modulePathArgument.split('${classpath_separator}')
    .map(entry => entry.replace(/^\$\{library_directory\}\//, '')))

await assertAbsent(output)
await assertRegularTree(source)

const parent = path.dirname(output)
await fs.mkdir(parent, { recursive: true })
const stage = await fs.mkdtemp(path.join(parent, '.neoforge-'))

try {
    await fs.cp(source, path.join(stage, 'common'), { recursive: true })
    await validateAssets(path.join(stage, 'common'), minecraft)
    await fs.rm(path.join(stage, 'common/modstore/xyz/lisyansk/pack'), { recursive: true, force: true })
    for (const ext of ['json', 'jar']) {
        await requireFile(path.join(stage, 'common', 'versions', minecraft, `${minecraft}.${ext}`))
    }
    const libraryModules = []
    for (const library of loaderManifest.libraries) {
        const relative = library.downloads?.artifact?.path
        if (!relative || library.rules?.length) {
            throw new Error(`Unsupported loader library in client profile: ${library.name}`)
        }
        await stageLibrary(relative)
        libraryModules.push(await moduleFor(library.name, library.name, 'Library', `common/libraries/${relative}`, {
            classpath: !modulePath.has(relative)
        }))
    }
    const clientVersion = `${minecraft}-${neoForm}`
    for (const variant of ['srg', 'extra']) {
        const relative = `net/minecraft/client/${clientVersion}/client-${clientVersion}-${variant}.jar`
        await stageLibrary(relative)
        libraryModules.push(await moduleFor(`net.minecraft:client:${clientVersion}:${variant}`,
            `Minecraft ${variant}`, 'Library', `common/libraries/${relative}`, { classpath: false }))
    }
    const patchedClient = `net/neoforged/neoforge/${loaderVersion}/neoforge-${loaderVersion}-client.jar`
    await stageLibrary(patchedClient)
    libraryModules.push(await moduleFor(`net.neoforged:neoforge:${loaderVersion}:client`,
        'Patched NeoForge client', 'Library', `common/libraries/${patchedClient}`, { classpath: false }))
    const universal = `common/libraries/net/neoforged/neoforge/${loaderVersion}/neoforge-${loaderVersion}-universal.jar`
    await stageLibrary(universal.slice('common/libraries/'.length))
    const loader = await moduleFor(`net.neoforged:neoforge:${loaderVersion}:universal`, 'NeoForge', 'ForgeHosted', universal, {
        classpath: false,
        subModules: [await moduleFor(loaderId, 'NeoForge version manifest', 'VersionManifest', loaderManifestPath), ...libraryModules]
    })

    const entries = (await fs.readdir(modsSource, { withFileTypes: true }))
        .filter(entry => entry.name.toLowerCase().endsWith('.jar')).sort((a, b) => a.name.localeCompare(b.name))
    if (!entries.length) {
        throw new Error('The mods input contains no JARs.')
    }
    const mods = []
    for (const entry of entries) {
        if (!entry.isFile()) {
            throw new Error(`Mod must be a regular file: ${entry.name}`)
        }
        // Keep the installed path stable when a JAR is replaced without renaming it.
        const label = entry.name.slice(0, -4).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'mod'
        const suffix = createHash('sha256').update(entry.name).digest('hex').slice(0, 16)
        const artifact = `${label}-${suffix}`
        const relative = `common/modstore/xyz/lisyansk/pack/${artifact}/1/${artifact}-1.jar`
        const to = path.join(stage, relative)
        await fs.mkdir(path.dirname(to), { recursive: true })
        await fs.copyFile(path.join(modsSource, entry.name), to)
        mods.push(await moduleFor(`xyz.lisyansk.pack:${artifact}:1`, entry.name.slice(0, -4), 'ForgeMod', relative))
    }
    const distribution = {
        ...template,
        version: release,
        servers: template.servers.map(server => ({
            ...server,
            version: release,
            minecraftVersion: minecraft,
            modules: [loader, ...mods]
        }))
    }
    await fs.writeFile(path.join(stage, 'distribution.json'), JSON.stringify(distribution, null, 2) + '\n')
    const manifest = await generateClientManifest(stage, release, url.href)
    await fs.writeFile(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
    await assertAbsent(output)
    await fs.rename(stage, output)
    console.log(`Minecraft ${minecraft}, NeoForge ${loaderVersion}: ${mods.length} shared mods, ${manifest.files.length} files -> ${output}`)
} finally {
    await fs.rm(stage, { recursive: true, force: true })
}

async function assertAbsent(target) {
    try {
        await fs.lstat(target)
    } catch (error) {
        if (error.code === 'ENOENT') return
        throw error
    }
    throw new Error(`Release output already exists: ${target}`)
}

async function assertRegularTree(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name)
        if (entry.isDirectory()) await assertRegularTree(file)
        else if (!entry.isFile()) throw new Error(`Client input must be a regular file or directory: ${file}`)
    }
}

async function validateAssets(common, minecraftVersion) {
    const vanilla = JSON.parse(await fs.readFile(path.join(common, 'versions', minecraftVersion, `${minecraftVersion}.json`), 'utf8'))
    const assetIndex = vanilla.assetIndex
    if (!assetIndex || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(assetIndex.id)) {
        throw new Error('The Minecraft version JSON is missing a valid asset index.')
    }
    const indexPath = `assets/indexes/${assetIndex.id}.json`
    let bytes
    try {
        bytes = await fs.readFile(path.join(common, indexPath))
    } catch (error) {
        if (error.code !== 'ENOENT') throw error
        throw new Error(`Missing common/${indexPath}. Finish uploading the entire common/assets directory before publishing.`)
    }
    if (createHash('sha1').update(bytes).digest('hex') !== assetIndex.sha1) {
        throw new Error(`common/${indexPath} differs from the Minecraft version JSON. Re-upload it before publishing.`)
    }
    const index = JSON.parse(bytes.toString('utf8'))
    const assets = new Map(Object.values(index.objects).map(({ hash, size }) => [hash, size]))
    const broken = []
    for (const [hash, size] of assets) {
        if (!/^[0-9a-f]{40}$/.test(hash)) throw new Error(`Invalid asset hash in common/${indexPath}`)
        const file = `assets/objects/${hash.slice(0, 2)}/${hash}`
        let contents
        try {
            contents = await fs.readFile(path.join(common, file))
        } catch (error) {
            if (error.code !== 'ENOENT') throw error
        }
        if (!contents || contents.length !== size || createHash('sha1').update(contents).digest('hex') !== hash) {
            broken.push(file)
        }
    }
    if (broken.length) {
        throw new Error(`Incomplete Minecraft assets: ${broken.length} missing or damaged file(s) in common/assets. Examples: ${broken.slice(0, 4).join(', ')}. Finish uploading common/assets before publishing.`)
    }
}

async function requireFile(file) {
    if (!(await fs.lstat(file)).isFile()) throw new Error(`Expected a regular file: ${file}`)
}

async function stageLibrary(relative) {
    if (!/^[\w.+-]+(?:\/[\w.+-]+)*$/.test(relative) || relative.split('/').some(part => part === '.' || part === '..')) {
        throw new Error(`Invalid loader library path: ${relative}`)
    }
    const from = path.join(librariesSource, relative)
    const to = path.join(stage, 'common', 'libraries', relative)
    await requireFile(from)
    if (librariesSource !== path.join(source, 'libraries')) {
        await fs.mkdir(path.dirname(to), { recursive: true })
        await fs.copyFile(from, to)
    }
}

async function moduleFor(id, name, type, relative, extra = {}) {
    const file = path.join(stage, relative)
    const checksum = createHash('md5')
    for await (const chunk of createReadStream(file)) checksum.update(chunk)
    return {
        id, name, type,
        artifact: {
            size: (await fs.stat(file)).size,
            MD5: checksum.digest('hex'),
            url: new URL(relative, url).href
        },
        ...extra
    }
}
