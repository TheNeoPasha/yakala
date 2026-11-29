/*
 * Yakala — the project's own facts the extension shows: its licence and where its source code is.
 *
 * The same address is in package.json, src/shared/constants.ts (SOURCE_URL) and the licence notes,
 * so it can be replaced in one go (tests/build/project.test.ts keeps them equal). With the OWNER
 * placeholder there instead of an account, the popup offers no source link.
 *
 * A classic script like lib/i18n.js: no exports, it attaches itself to globalThis.
 */
;(() => {
  const SOURCE_URL = 'https://github.com/TheNeoPasha/yakala'

  globalThis.YakalaProject = Object.freeze({
    LICENSE: 'GPL-3.0-or-later',
    SOURCE_URL,
    sourcePublished: !/^https:\/\/github\.com\/OWNER\//.test(SOURCE_URL)
  })
})()
