/**
 * authlib-injector integration.
 *
 * Minecraft normally validates sessions against Mojang. To use our own
 * minecrauth server the game must be started with the authlib-injector Java
 * agent pointing at our metadata URL. This module keeps a cached copy of the
 * agent jar in the launcher directory (outside the replaceable client image)
 * and exposes the JVM argument.
 */
const crypto        = require('crypto')
const fs            = require('fs-extra')
const got           = require('got')
const path          = require('path')
const { LoggerUtil } = require('helios-core')

const ConfigManager = require('./configmanager')
const Config        = require('./lisyanskconfig')
const Lang          = require('./langloader')

const log = LoggerUtil.getLogger('AuthlibInjector')

function jarDirectory() {
    return path.join(ConfigManager.getLauncherDirectory(), 'authlib-injector')
}

function jarPath() {
    const name = path.basename(new URL(Config.AUTHLIB_INJECTOR_JAR_URL).pathname)
    return path.join(jarDirectory(), name)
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

function displayable(text) {
    const err = new Error(text)
    err.displayable = text
    return err
}

/**
 * Return the path to a usable authlib-injector jar.
 * Download failures are fatal for launch: without the agent the game cannot
 * use our session tokens.
 */
exports.ensureJar = async function () {
    await fs.ensureDir(jarDirectory())
    const target = jarPath()
    const expected = Config.AUTHLIB_INJECTOR_JAR_SHA256?.toLowerCase()

    if (await fs.pathExists(target)) {
        if (!expected || await sha256(target) === expected) {
            return target
        }
        log.warn('Cached authlib-injector jar has a wrong hash, re-downloading.')
        await fs.remove(target)
    }

    // An installer-bundled agent is preferable to a runtime download.
    const bundled = path.join(Config.BUNDLED_CLIENT_DIR, 'authlib-injector.jar')
    if (await fs.pathExists(bundled)) {
        log.info('Using bundled authlib-injector jar.')
        await fs.copy(bundled, target, { overwrite: true })
        if (expected && await sha256(target) !== expected) {
            log.warn('Bundled jar hash mismatch, falling back to download.')
            await fs.remove(target)
        } else {
            return target
        }
    }

    log.info('Downloading authlib-injector jar..')
    try {
        await new Promise((resolve, reject) => {
            const stream = got.stream(Config.AUTHLIB_INJECTOR_JAR_URL, {
                timeout: { request: 30000 },
                retry: 1,
                headers: { 'User-Agent': 'Lisyansk-Launcher/1.0' }
            })
            const out = fs.createWriteStream(target)
            stream.on('error', reject)
            out.on('error', reject)
            out.on('finish', resolve)
            stream.pipe(out)
        })
    } catch (err) {
        await fs.remove(target).catch(() => {})
        log.error('Unable to download authlib-injector', err)
        throw displayable(Lang.queryJS('landing.authlibInjector.downloadFailed'))
    }

    if (expected && await sha256(target) !== expected) {
        await fs.remove(target).catch(() => {})
        log.error('authlib-injector hash mismatch')
        throw displayable(Lang.queryJS('landing.authlibInjector.badHash'))
    }

    return target
}

/**
 * Build the -javaagent argument for the JVM.
 */
exports.agentArgument = function (jar) {
    return `-javaagent:${jar}=${Config.AUTHLIB_INJECTOR_METADATA_URL}`
}
