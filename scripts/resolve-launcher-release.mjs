import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import semver from 'semver'

const [releasesFile] = process.argv.slice(2)
const { GITHUB_OUTPUT, GITHUB_SHA } = process.env
const project = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const releases = JSON.parse(readFileSync(releasesFile, 'utf8')).flat()

const stableVersion = tag => /^v?\d+\.\d+\.\d+$/.test(tag) ? semver.valid(tag) : null
if (!stableVersion(project.version)) {
    throw new Error('package.json must specify a stable launcher version.')
}

const gitTags = (...args) => execFileSync('git', ['tag', ...args], { encoding: 'utf8' }).trim().split(/\r?\n/)
const commitTags = new Set(gitTags('--points-at', GITHUB_SHA))
const published = releases.filter(release => !release.draft && !release.prerelease && stableVersion(release.tag_name))
const belongsToCommit = release => commitTags.has(release.tag_name) || release.target_commitish === GITHUB_SHA

const existing = published.find(belongsToCommit)
if (existing) {
    console.log(`Commit already published as ${existing.tag_name}.`)
    appendFileSync(GITHUB_OUTPUT, 'skip=true\n')
} else {
    const newestPublished = published.map(release => stableVersion(release.tag_name)).sort(semver.rcompare)[0]
    const reusableDraft = releases
        .filter(release => release.draft && !release.prerelease && stableVersion(release.tag_name) && belongsToCommit(release))
        .sort((a, b) => semver.rcompare(a.tag_name, b.tag_name))
        .find(release => semver.gte(release.tag_name, project.version)
            && (!newestPublished || semver.gt(release.tag_name, newestPublished)))
    const newestUsed = [...gitTags('--list'), ...releases.map(release => release.tag_name)]
        .map(stableVersion).filter(Boolean).sort(semver.rcompare)[0]
    const version = reusableDraft ? stableVersion(reusableDraft.tag_name)
        : newestUsed && semver.gte(newestUsed, project.version) ? semver.inc(newestUsed, 'patch') : project.version
    const tag = reusableDraft?.tag_name ?? `v${version}`
    console.log(`Preparing ${tag} for ${GITHUB_SHA}.`)
    appendFileSync(GITHUB_OUTPUT, `skip=false\nversion=${version}\ntag=${tag}\ndraft=${Boolean(reusableDraft)}\n`)
}
