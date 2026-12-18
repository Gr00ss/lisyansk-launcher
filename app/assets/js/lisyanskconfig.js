/**
 * Central configuration for the Lisyansk Launcher.
 *
 * Everything that points at project infrastructure lives here so it can be
 * changed in one place. See docs/DEPLOYMENT.md.
 */
const path = require('path')

exports.APP_NAME = 'Lisyansk Launcher'

/* ------------------------------------------------------------------ Server */

/** The single server this launcher connects to. Format: "host" or "host:port". */
exports.SERVER_ADDRESS = 'lisyansk.xyz:25565'

exports.getServerAddress = function () {
    const raw = exports.SERVER_ADDRESS
    if (!raw) return null
    const idx = raw.lastIndexOf(':')
    if (idx > -1) {
        const port = Number.parseInt(raw.substring(idx + 1), 10)
        return { hostname: raw.substring(0, idx), port: Number.isInteger(port) ? port : 25565 }
    }
    return { hostname: raw, port: 25565 }
}

/* ------------------------------------------------------------ Auth server */

/** authlib-injector / minecrauth metadata endpoint. */
exports.AUTH_BASE_URL = 'https://auth.lisyansk.xyz/authlib-injector'
exports.AUTH_REGISTER_URL = 'https://auth.lisyansk.xyz/login'

/** Yggdrasil endpoints, relative to AUTH_BASE_URL (authlib-injector default). */
exports.AUTH_ENDPOINTS = {
    authenticate: '/authserver/authenticate',
    validate: '/authserver/validate',
    refresh: '/authserver/refresh',
    invalidate: '/authserver/invalidate'
}

/**
 * authlib-injector agent. The Minecraft client must be launched with
 *   -javaagent:<jar>=<metadata-url>
 * so the game validates the token against our auth server instead of Mojang.
 */
exports.AUTHLIB_INJECTOR_METADATA_URL = exports.AUTH_BASE_URL
exports.AUTHLIB_INJECTOR_JAR_URL = 'https://github.com/yushijinhun/authlib-injector/releases/download/v1.2.8/authlib-injector-1.2.8.jar'
exports.AUTHLIB_INJECTOR_JAR_SHA256 = '9c7f4343e6c82034958ffb48c14a2cb0c85928be7283103ce17da00c6d5a7b10'

/* --------------------------------------------------- Distribution / image */

/** GitHub is used only for the launcher binary/autoupdates. */
exports.GITHUB_REPO = 'Gr00ss/lisyansk-launcher'

/**
 * The client build is hosted on the project's own server. Files are listed in
 * a delta manifest: the launcher downloads only entries whose hash changed.
 */
exports.CLIENT_BASE_URL = 'https://lisyansk.xyz/client'

exports.CLIENT_MANIFEST_URL = `${exports.CLIENT_BASE_URL}/manifest.json`
exports.DISTRO_URL = `${exports.CLIENT_BASE_URL}/distribution.json`

/**
 * Directory with the client image bundled into the installer (extraResources).
 * In development it resolves to <repo>/client.
 */
exports.BUNDLED_CLIENT_DIR = process.resourcesPath
    ? path.join(process.resourcesPath, 'client')
    : path.join(__dirname, '..', '..', '..', 'client')
