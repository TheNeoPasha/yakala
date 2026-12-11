// Yakala's own source for the share package (scripts/make-packages.mjs): `git archive` of the release
// tag v<version>. GPL-3.0 §6 asks that whoever gets the installer can get the source it was built
// from, so the archive is made only from a clean tree whose HEAD is that tag, and is refused when it
// holds anything that must never be published (keys, run folders, engine binaries).
import { execFileSync } from 'node:child_process'

/** Runs git with these arguments in `cwd` and returns what it printed, trimmed; throws when git fails. */
export const gitIn = (cwd) => (args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** Why this checkout cannot be archived as v<version>, or null when it can. */
export function sourceTreeProblem(git, version) {
  const tag = `v${version}`
  let head
  try {
    head = git(['rev-parse', 'HEAD'])
  } catch {
    return 'this folder is not a git checkout with a commit: Yakala\'s source archive is made with git archive'
  }
  if (git(['status', '--porcelain'])) {
    return `the working tree has uncommitted or untracked files (git status): commit them, tag the release as ${tag} and run npm run dist again`
  }
  let tagged
  try {
    tagged = git(['rev-parse', '--verify', '--quiet', `${tag}^{commit}`])
  } catch {
    tagged = ''
  }
  if (!tagged) return `there is no tag ${tag}: tag the commit the installer was built from (git tag ${tag})`
  if (tagged !== head) return `HEAD is not ${tag}: check out ${tag} (or tag this commit) and run npm run dist again`
  return null
}

/** What an installer was built from (scripts/dist.mjs writes it to dist/build.json). `clean`: nothing was changed beside that commit. */
export function buildStamp(git, version) {
  try {
    return { version, commit: git(['rev-parse', 'HEAD']), clean: !git(['status', '--porcelain']) }
  } catch {
    return { version, commit: null, clean: false } // not a git checkout: npm run paket refuses that anyway
  }
}

/** Why the installer in dist\ is not the one of this checkout's commit, or null when it is. `stamp`: dist/build.json, when it is there. */
export function installerProblem(git, stamp) {
  const again = 'run `npm run dist` again'
  if (!stamp?.commit) return `dist\\build.json does not say which commit the installer was built from: ${again}`
  if (stamp.commit !== git(['rev-parse', 'HEAD'])) return `the installer was built from commit ${String(stamp.commit).slice(0, 7)}, not from this one: ${again}`
  return stamp.clean === true ? null : `the installer was built while files were changed and not committed: ${again}`
}

/**
 * The extension's files changed since the last release, but not its version. Browsers then keep the old
 * ones: the extension loads itself anew only when the app ships a higher version (extension/lib/self-update.js).
 */
export function extensionVersionProblem(git, version) {
  const now = `v${version}`
  let last
  try {
    last = git(['describe', '--tags', '--abbrev=0', '--match', 'v*', `${now}^`])
  } catch {
    return null // the first release
  }
  if (!git(['diff', '--name-only', last, now, '--', 'extension'])) return null
  const at = (ref) => JSON.parse(git(['show', `${ref}:extension/manifest.json`])).version
  return at(last) === at(now) ? `extension/ changed since ${last}, but extension/manifest.json still says ${at(now)}: raise its version, or browsers go on with the old files` : null
}

/** Entries of the archive (top folder `prefix`) that must never be published. */
export function forbiddenEntries(names, prefix) {
  return names.filter((name) => {
    const rel = (name.startsWith(prefix) ? name.slice(prefix.length) : name).replace(/\\/g, '/')
    return /^(keys|\.r|resources\/bin)(\/|$)/i.test(rel) || /\.pem$/i.test(rel)
  })
}
