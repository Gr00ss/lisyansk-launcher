const { DistributionAPI, HeliosDistribution } = require('helios-core/common')
const fs                   = require('fs-extra')
const path                 = require('path')

const ConfigManager        = require('./configmanager')
const Config               = require('./lisyanskconfig')

exports.REMOTE_DISTRO_URL = Config.DISTRO_URL

// The distribution index ships inside the client image. Seed it into the
// launcher directory on first run so the launcher also works fully offline.
const localIndex = path.join(ConfigManager.getLauncherDirectory(), 'distribution.json')
const bundledIndex = path.join(Config.BUNDLED_CLIENT_DIR, 'distribution.json')
try {
    if (!fs.existsSync(localIndex) && fs.existsSync(bundledIndex)) {
        fs.ensureDirSync(path.dirname(localIndex))
        fs.copyFileSync(bundledIndex, localIndex)
    }
} catch (err) {
    console.error('Unable to seed bundled distribution index:', err)
}

function needsGameVersion(server, distribution){
    if(typeof server.minecraftVersion !== 'string' || !server.minecraftVersion.trim()){
        return true
    }

    // The launcher shipped two versions of the development index without game modules.
    // Treat those entries as placeholders while preserving published client configurations.
    return distribution.version === '1.0.0' && server.version === '1.0.0'
        && (server.minecraftVersion === '1.20.1' || server.minecraftVersion === Config.DEFAULT_MINECRAFT_VERSION)
        && server.modules?.length === 0 && server.javaOptions == null
        && Config.SERVERS.some(entry => entry.distroId === server.id && entry.address === server.address)
}

async function resolveGameVersions(distribution){
    if(!distribution?.servers?.some(server => needsGameVersion(server, distribution))){
        return distribution
    }

    const installedPath = path.join(ConfigManager.getDataDirectory(), 'distribution.json')
    const installed = await fs.readJson(installedPath, { throws: false }).catch(() => null)
    const installedServers = Array.isArray(installed?.servers) ? installed.servers : []
    let updated = false
    const servers = distribution.servers.map(server => {
        if(!needsGameVersion(server, distribution)){
            return server
        }
        const installedServer = installedServers.find(entry => entry.id === server.id)
        const minecraftVersion = installedServer && !needsGameVersion(installedServer, installed)
            ? installedServer.minecraftVersion
            : Config.DEFAULT_MINECRAFT_VERSION
        if(minecraftVersion === server.minecraftVersion){
            return server
        }
        updated = true
        return { ...server, minecraftVersion }
    })
    return updated ? { ...distribution, servers } : distribution
}

class LisyanskDistributionAPI extends DistributionAPI {
    pinnedDistribution(distribution){
        return new HeliosDistribution(distribution, this.commonDir, this.instanceDir)
    }

    async pullRemote(){
        const response = await super.pullRemote()
        return { ...response, data: await resolveGameVersions(response.data) }
    }

    async pullLocal(){
        const cached = await super.pullLocal()
        const distribution = await resolveGameVersions(cached)
        if(distribution !== cached && !this.isDevMode()){
            // The repair process reads this same index when resolving the client files.
            await this.writeDistributionToDisk(distribution)
        }
        return distribution
    }
}

const api = new LisyanskDistributionAPI(
    ConfigManager.getLauncherDirectory(),
    null, // Injected forcefully by the preloader.
    null, // Injected forcefully by the preloader.
    exports.REMOTE_DISTRO_URL,
    false
)

exports.DistroAPI = api
