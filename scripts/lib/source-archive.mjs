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

/** Entries of the archive (top folder `prefix`) that must never be published. */
export function forbiddenEntries(names, prefix) {
  return names.filter((name) => {
    const rel = (name.startsWith(prefix) ? name.slice(prefix.length) : name).replace(/\\/g, '/')
    return /^(keys|\.r|resources\/bin)(\/|$)/i.test(rel) || /\.pem$/i.test(rel)
  })
}
