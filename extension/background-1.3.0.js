/*
 * Yakala: what Chromium starts as the background. The code is in background.js; this file exists for its name.
 *
 * Chromium keeps the background of an extension by its file name. After Yakala was updated while the browser was closed,
 * the browser took the new manifest, popup and page scripts from the folder and went on with the old background it had
 * kept (measured, also with a folder loaded by hand). Under a new name it loads the new one. So every version of the
 * extension has a new name here: background-<version>.js, the same in manifest.json (tests/extension/background-name.test.ts).
 */
import './background.js'
