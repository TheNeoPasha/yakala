/** English texts of Yakala's own updates. Must mirror update.tr.ts. */
import type { updateTr } from './update.tr'

export const updateEn: typeof updateTr = {
  whatsNew: 'What’s new',
  update: 'Update',
  updateNow: 'Update now',
  updateWhenDone: 'Update when downloads finish',
  later: 'Later',
  stop: 'Cancel',
  releasePage: 'Release page',
  restart: 'Restart Yakala',
  ok: 'OK',

  banner: {
    offer: (v) => `Yakala ${v} is out`,
    offerHint: 'See what’s new, or update right away. Your settings and download list stay as they are.',
    downloading: (v) => `Downloading Yakala ${v}`,
    downloadingHint: (done, total) => `${done} of ${total} · You can keep using Yakala meanwhile.`,
    verifying: 'Checking the installer',
    verifyingHint: 'Making sure that the file is complete and really comes from Yakala.',
    waiting: (v) => `Yakala ${v} is ready to install`,
    waitingHint: 'When your downloads finish, Yakala closes, updates and opens again.'
  },

  dialog: {
    title: (v) => `Yakala ${v}`,
    list: 'What’s new',
    what: 'Yakala closes, installs the new version and opens again. This usually takes a minute or two. Your settings and download list stay as they are.',
    running: (n) =>
      n === 1
        ? 'One download is running. You can wait until it finishes. If you update now, it is paused and goes on by itself once Yakala is open again. Videos that use your browser’s sign-in may not be able to go on where they left off; download those again in the browser with the extension.'
        : `${n} downloads are running. You can wait until they finish. If you update now, they are paused and go on by themselves once Yakala is open again. Videos that use your browser’s sign-in may not be able to go on where they left off; download those again in the browser with the extension.`,
    ai: 'After the update, restart the AI app you have open: its connection to Yakala may close during the installation.'
  },

  countdown: {
    title: (s) => `Yakala closes and updates in ${s} seconds`,
    hint: 'It opens by itself when the installation is done.'
  },

  installing: {
    title: 'Updating Yakala',
    hint: 'Yakala is about to close, and opens by itself when the installation is done.',
    slow: 'Windows is checking the installer. This can take a moment.'
  },

  news: {
    title: (v) => `Yakala ${v} is installed`,
    hint: 'Your settings and download list are where you left them.'
  },

  about: {
    title: 'Updates',
    upToDate: 'Yakala is up to date',
    checking: 'Checking…',
    never: 'Not checked yet',
    lastCheck: (rel) => `Last check: ${rel}`,
    check: 'Check for updates',
    auto: 'Look for new versions automatically',
    autoHint:
      'When it starts and once a day, Yakala looks for a new version on GitHub, the site it is published on. It sends nothing about you; GitHub sees your IP address, as any site you visit does. Nothing is downloaded or installed until you press “Update”.',
    off: {
      development: 'A development build does not update itself.',
      test: 'Yakala started with a test profile does not update itself.',
      'not-installed': 'This Yakala runs without having been installed, so it cannot update itself.',
      'no-key': 'This Yakala does not update itself.'
    }
  },

  blocked: {
    windows: (v, need) => ({
      title: `Yakala ${v} needs a newer Windows`,
      hint: `This version needs Windows ${need} or newer. The Yakala you have keeps working.`
    }),
    byHand: (v) => ({
      title: `Yakala ${v} has to be installed by hand`,
      hint: 'To move to this version, download the installer from the release page once and run it. Your settings and download list are kept.'
    })
  },

  problems: {
    offline: { title: 'No internet connection', hint: 'Check your connection and try again.' },
    unreachable: { title: 'GitHub could not be reached', hint: 'This site, where new versions are published, does not answer, or your network blocks it. Try again a little later.' },
    'not-found': { title: 'No update found', hint: 'The files of the new version may not have been uploaded yet, or were removed. Try again later.' },
    unreadable: { title: 'The update information could not be read', hint: 'On a hotel or café network you may have to sign in to that network first. Then try again.' },
    untrusted: { title: 'The update information could not be verified', hint: 'It is not certain that it comes from Yakala, so it was not used and nothing was downloaded. If this goes on for weeks, see whether Yakala’s GitHub page says why.' },
    mismatch: { title: 'The installer could not be verified', hint: 'The downloaded file is not the one Yakala published: it may have been damaged on the way, or changed. It was deleted without being run. You can try again.' },
    'disk-full': { title: 'Not enough disk space', hint: 'The update needs more free space for a while. Make some room and try again.' },
    'cannot-write': { title: 'The installer could not be saved', hint: 'Yakala could not write to its own folder; your antivirus may be blocking it. Try again, or download the new version from the release page and install it yourself.' },
    gone: { title: 'The installer has disappeared', hint: 'Your antivirus may have quarantined it. Try again, or download the new version from the release page and install it yourself.' },
    'start-failed': { title: 'The installer could not be started', hint: 'Windows or your antivirus may have blocked it. You can download the new version from the release page and install it yourself.' },
    'install-failed': { title: 'The update did not finish', hint: 'Yakala still runs the old version and nothing was lost. Try again, or download the new version from the release page and install it yourself.' },
    'inside-package': { title: 'Yakala cannot update from here', hint: 'You need to restart Yakala. Press the button next to this text, then update again.' }
  },
  diskNeeds: (bytes) => `The update needs about ${bytes} of free space for a while; most of it is free again afterwards. Make some room and try again.`,

  extensionOld: (browser, version) =>
    `${browser} runs an old version of the extension (${version}). Close and open the browser once. If that does not help, restart the computer or press Yakala’s reload button on the browser’s extensions page.`
}
