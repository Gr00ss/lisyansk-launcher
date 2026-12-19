const { createInterface } = require('node:readline')
const { Client } = require('discord-rpc-patch')
const { LoggerUtil } = require('helios-core')
const { getServerStatus } = require('helios-core/mojang')
const Config = require('./lisyanskconfig')
const Lang = require('./langloader')

const logger = LoggerUtil.getLogger('DiscordWrapper')
const REFRESH_INTERVAL = 45_000
const LOG_PREFIX = /^(?:\[[^\]]+\]\s*)+:\s*/
const CONNECT = /^Connecting to (\S+), (\d+)$/
const JOINED = /^Loaded \d+ advancements$/
const LEFT = /^(?:Disconnected from server\b|Client disconnected\b|Lost connection to server\b|(?:Failed to|Couldn't) connect to (?:the )?server\b|Starting integrated minecraft server\b|Stopping!$)/i

exports.trackGame = function(game, distributionSettings){
    const applicationId = Config.DISCORD_APPLICATION_ID || distributionSettings?.clientId
    if(typeof applicationId !== 'string' || !/^\d{17,20}$/.test(applicationId)){
        return
    }

    let client
    let ready = false
    let closed = false
    let target
    let session
    let lastActivity
    let timer

    function publish(){
        if(!ready || !session) return
        const activity = {
            details: Lang.queryJS('discord.playing', { server: session.server.name }),
            state: session.online == null
                ? Lang.queryJS('discord.onlineUnavailable')
                : Lang.queryJS(session.max == null ? 'discord.online' : 'discord.onlineWithCapacity', {
                    online: session.online, max: session.max
                }),
            startTimestamp: session.startedAt,
            largeImageKey: Config.DISCORD_LOGO_KEY,
            largeImageText: 'Lisyansk'
        }
        if(activity.details === lastActivity?.details && activity.state === lastActivity.state
            && activity.startTimestamp === lastActivity.startTimestamp) return

        const connectedClient = client
        lastActivity = activity
        connectedClient.setActivity(activity, game.pid).catch(error => {
            if(lastActivity === activity) lastActivity = undefined
            logger.debug('Discord rejected the activity update.', error)
        })
    }

    function connectDiscord(){
        if(client || closed) return
        const connecting = new Client({ transport: 'ipc' })
        client = connecting
        connecting.once('disconnected', () => {
            if(client !== connecting) return
            client = undefined
            ready = false
            lastActivity = undefined
        })
        connecting.login({ clientId: applicationId }).then(() => {
            if(closed || client !== connecting){
                return connecting.destroy()
            }
            ready = true
            publish()
        }).catch(error => {
            if(client === connecting) client = undefined
            logger.debug('Discord IPC is unavailable.', error)
        })
    }

    async function refresh(){
        const current = session
        if(!current) return
        connectDiscord()
        try {
            const { players } = await getServerStatus(47, current.address.hostname, current.address.port)
            current.online = Number.isInteger(players?.online) && players.online >= 0 ? players.online : null
            current.max = Number.isInteger(players?.max) && players.max >= current.online && players.max > 0
                ? players.max : null
        } catch (error) {
            current.online = null
            current.max = null
            logger.debug('Unable to fetch player count for Discord.', error)
        }
        if(session === current) publish()
    }

    function leave(){
        target = undefined
        clearInterval(timer)
        if(session && ready){
            client.clearActivity(game.pid).catch(error => logger.debug('Unable to clear Discord activity.', error))
        }
        session = undefined
        lastActivity = undefined
    }

    const output = createInterface({ input: game.stdout, crlfDelay: Infinity })
    output.on('line', line => {
        const prefix = line.match(LOG_PREFIX)
        if(!prefix) return
        const message = line.slice(prefix[0].length).trim()
        const connection = message.match(CONNECT)
        if(connection){
            leave()
            target = Config.SERVERS.find(server => server.address.toLowerCase() === `${connection[1].toLowerCase()}:${connection[2]}`)
        } else if(LEFT.test(message)){
            leave()
        } else if(target && !session && JOINED.test(message)){
            session = { server: target, address: Config.getServerAddress(target.id), startedAt: Date.now() }
            void refresh()
            timer = setInterval(refresh, REFRESH_INTERVAL)
        }
    })

    game.once('close', () => {
        closed = true
        leave()
        output.close()
        if(ready) client.destroy().catch(error => logger.debug('Unable to close Discord IPC.', error))
    })
}
