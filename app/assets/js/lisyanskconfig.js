/**
 * Central configuration for the Lisyansk Launcher.
 *
 * Project infrastructure endpoints and their configuration live here.
 */
const path = require('path')
const isDev = require('./isdev')

exports.APP_NAME = 'Lisyansk Launcher'
exports.DISCORD_APPLICATION_ID = process.env.LISYANSK_DISCORD_APPLICATION_ID
exports.DISCORD_LOGO_KEY = 'lisyansk'

/* ------------------------------------------------------------------ Server */

/**
 * Servers offered in the launcher. Each entry can later have its own client
 * build (distroId points at the corresponding server in distribution.json).
 */
exports.SERVERS = [
    { id: 'lisyansk', name: 'Lisyansk', address: 'lisyansk.xyz:25565', distroId: 'lisyansk-main' },
    { id: 'lisyansk-test', name: 'LisyanskTEST', address: 'lisyansk.xyz:25566', distroId: 'lisyansk-test-main' }
]

exports.DEFAULT_SERVER_ID = exports.SERVERS[0].id
exports.DEFAULT_MINECRAFT_VERSION = '1.21.1'

exports.getServer = function (id) {
    return exports.SERVERS.find(server => server.id === id) || null
}

exports.getServerAddress = function (id) {
    const server = exports.getServer(id) || exports.SERVERS[0]
    const raw = server.address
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
exports.CLIENT_BASE_URL = 'https://packs.lisyansk.xyz/client'

exports.CLIENT_MANIFEST_URL = `${exports.CLIENT_BASE_URL}/manifest.json`
exports.DISTRO_URL = `${exports.CLIENT_BASE_URL}/distribution.json`

/**
 * Directory with the client image bundled into the installer (extraResources).
 * In development it resolves to <repo>/client.
 */
exports.BUNDLED_CLIENT_DIR = !isDev && process.resourcesPath
    ? path.join(process.resourcesPath, 'client')
    : path.join(__dirname, '..', '..', '..', 'client')
