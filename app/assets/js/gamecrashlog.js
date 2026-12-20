const fs = require('fs-extra')
const path = require('path')
const { LoggerUtil } = require('helios-core')

const logger = LoggerUtil.getLogger('GameCrashLog')
const outputLimit = 32 * 1024

function trackGameCrash(child, { gameDir, serverId, minecraftVersion, launcherVersion, accessToken, uuid }){
    let stdout = ''
    let stderr = ''
    let spawnError
    const started = Date.now()

    child.stdout.on('data', data => { stdout = (stdout + data).slice(-outputLimit) })
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-outputLimit) })
    child.on('error', error => { spawnError = error })
    child.once('close', (code, signal) => {
        if(code === 0 && !signal && !spawnError) return

        const now = new Date()
        const reportPath = path.join(gameDir, 'crash-reports',
            `launcher-crash-${now.toISOString().replaceAll(':', '-')}-${child.pid ?? 'spawn'}.log`)
        let report = [
            'Lisyansk Launcher — Minecraft crash',
            `Time (UTC): ${now.toISOString()}`,
            `Instance: ${serverId}`,
            `Minecraft: ${minecraftVersion}`,
            `Launcher: ${launcherVersion}`,
            `Runtime: ${Math.round((now - started) / 1000)} s`,
            `Exit code: ${code ?? 'unavailable'}`,
            `Signal: ${signal ?? 'none'}`,
            spawnError ? `Process error: ${spawnError.message}` : '',
            '',
            'Recent Minecraft stdout:',
            stdout,
            'Recent Minecraft stderr:',
            stderr
        ].join('\n')

        for(const secret of new Set([accessToken, uuid, uuid?.replaceAll('-', '')])){
            if(secret) report = report.replaceAll(secret, '[redacted]')
        }
        report = report.replace(/\bBearer\s+[^\s,;"']+/gi, 'Bearer [redacted]')

        try {
            fs.outputFileSync(reportPath, report)
        } catch(error) {
            logger.warn('Could not write Minecraft crash report.', error)
            return
        }
        logger.info('Minecraft crash report:', reportPath)
        child.emit('launcher-crash-report', reportPath)
    })
}

module.exports = trackGameCrash
