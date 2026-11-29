/*
 * Yakala — DRM hint, runs in the page's MAIN world at document_start.
 *
 * Marks media elements that actually receive DRM MediaKeys (Widevine / PlayReady / FairPlay;
 * Clear Key is not DRM) with data-yakala-eme="<key system>", and <html> the same way, so the
 * in-page menu can say "DRM korumalı" without asking the app.
 *
 * Why setMediaKeys and not requestMediaKeySystemAccess: many sites (YouTube included) only *probe*
 * for Widevine support on ordinary, unprotected videos. Attaching keys to an element is the real
 * signal. Pure observation — arguments, return values and errors pass through untouched.
 */
;(() => {
  const FLAG = '__yakalaEmeHint'
  if (window[FLAG]) return
  try {
    Object.defineProperty(window, FLAG, { value: true })
  } catch {
    return
  }
  const accessProto = window.MediaKeySystemAccess && window.MediaKeySystemAccess.prototype
  const mediaProto = window.HTMLMediaElement && window.HTMLMediaElement.prototype
  if (!accessProto || !mediaProto) return
  const origCreate = accessProto.createMediaKeys
  const origSet = mediaProto.setMediaKeys
  if (typeof origCreate !== 'function' || typeof origSet !== 'function') return

  const keySystems = new WeakMap() // MediaKeys → key system string
  const isDrm = (ks) => typeof ks === 'string' && ks.length > 0 && !/clearkey/i.test(ks)

  function createMediaKeys() {
    let ks
    try {
      ks = this.keySystem
    } catch {
      ks = undefined
    }
    const p = origCreate.apply(this, arguments)
    if (p && typeof p.then === 'function') {
      p.then(
        (mk) => {
          try {
            if (mk && ks) keySystems.set(mk, ks)
          } catch {
            /* ignore */
          }
        },
        () => {}
      )
    }
    return p
  }

  function setMediaKeys(mk) {
    try {
      const ks = mk ? keySystems.get(mk) : undefined
      if (isDrm(ks)) {
        const value = String(ks).slice(0, 80)
        this.setAttribute('data-yakala-eme', value)
        document.documentElement.setAttribute('data-yakala-eme', value)
      }
    } catch {
      /* never interfere with playback */
    }
    return origSet.apply(this, arguments)
  }

  const define = (proto, name, fn) => {
    const desc = Object.getOwnPropertyDescriptor(proto, name)
    if (!desc || !desc.configurable) return
    Object.defineProperty(proto, name, { ...desc, value: fn })
  }
  define(accessProto, 'createMediaKeys', createMediaKeys)
  define(mediaProto, 'setMediaKeys', setMediaKeys)
})()
