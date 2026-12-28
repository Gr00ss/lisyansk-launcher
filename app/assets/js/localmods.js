const fs = require('fs-extra')
const path = require('node:path')

const disabledSuffix = '.disabled'
const modFilename = /^.+\.jar(?:\.disabled)?$/i

async function listLocalMods(directory){
    let entries
    try {
        entries = await fs.readdir(directory, { withFileTypes: true })
    } catch (error) {
        if(error.code === 'ENOENT') return []
        throw error
    }

    return entries.filter(entry => entry.isFile() && modFilename.test(entry.name))
        .map(({ name: filename }) => {
            const enabled = !filename.toLowerCase().endsWith(disabledSuffix)
            return { filename, name: enabled ? filename : filename.slice(0, -disabledSuffix.length), enabled }
        })
        .sort((a, b) => a.name.localeCompare(b.name) || Number(b.enabled) - Number(a.enabled))
}

async function setLocalModEnabled(directory, mod, enabled){
    if(mod.enabled === enabled) return mod

    const source = path.join(directory, mod.filename)
    if(!(await fs.lstat(source)).isFile()) throw new Error('The local mod is no longer a regular file.')

    const filename = enabled ? mod.name : mod.name + disabledSuffix
    await fs.move(source, path.join(directory, filename), { overwrite: false })
    return { ...mod, filename, enabled }
}

module.exports = { listLocalMods, setLocalModEnabled }
