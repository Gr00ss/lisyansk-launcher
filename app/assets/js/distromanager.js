const { DistributionAPI } = require('helios-core/common')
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

const api = new DistributionAPI(
    ConfigManager.getLauncherDirectory(),
    null, // Injected forcefully by the preloader.
    null, // Injected forcefully by the preloader.
    exports.REMOTE_DISTRO_URL,
    false
)

exports.DistroAPI = api
