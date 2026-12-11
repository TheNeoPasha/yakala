/**
 * Generated 16:9 thumbnails for the mock (inline SVG data URIs — no network). Each scene is a
 * small illustrated landscape/object so the preview looks like a real library.
 */

export type Scene =
  | 'cappadocia'
  | 'bosphorus'
  | 'sailing'
  | 'code'
  | 'lofi'
  | 'podcast'
  | 'concert'
  | 'archive'
  | 'trailer'
  | 'reel'
  | 'mountains'
  | 'aurora'
  | 'desert'
  | 'forest'

const W = 320
const H = 180

function uri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

function wrap(defs: string, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice"><defs>${defs}</defs>${body}</svg>`
}

/** A fill of one colour (Yakala's pictures have no gradients): the middle one of the colours a picture names. */
function lin(id: string, stops: string[], vertical = true): string {
  const c = stops[Math.floor((stops.length - 1) / 2)]
  return `<linearGradient id="${id}" x1="0" y1="0" x2="${vertical ? 0 : 1}" y2="${vertical ? 1 : 0}"><stop offset="0" stop-color="${c}"/></linearGradient>`
}

/** Deterministic pseudo-random sequence. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return ((s >>> 0) % 10_000) / 10_000
  }
}

function ridge(r: () => number, base: number, amp: number, steps = 7): string {
  let d = `M0 ${H} L0 ${base}`
  for (let i = 1; i <= steps; i++) {
    const x = (W / steps) * i
    const y = base - r() * amp
    const cx = x - W / steps / 2
    d += ` Q${cx.toFixed(1)} ${(y - amp * 0.35).toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`
  }
  return `${d} L${W} ${H} Z`
}

const scenes: Record<Scene, (seed: number) => string> = {
  cappadocia: (seed) => {
    const r = rng(seed)
    const balloons = [
      [70, 52, 15, '#ff4f9a'],
      [212, 38, 19, '#7547ff'],
      [262, 74, 11, '#f59e0b'],
      [132, 30, 9, '#22c55e']
    ]
      .map(
        ([x, y, rad, c]) =>
          `<g><ellipse cx="${x}" cy="${y}" rx="${rad}" ry="${Number(rad) * 1.15}" fill="${c}"/><path d="M${Number(x) - Number(rad) * 0.6} ${Number(y) + Number(rad) * 0.8} L${Number(x) - 3} ${Number(y) + Number(rad) * 1.6} M${Number(x) + Number(rad) * 0.6} ${Number(y) + Number(rad) * 0.8} L${Number(x) + 3} ${Number(y) + Number(rad) * 1.6}" stroke="#3b1f45" stroke-width="1"/><rect x="${Number(x) - 3.5}" y="${Number(y) + Number(rad) * 1.6}" width="7" height="5" rx="1" fill="#5b3a29"/><ellipse cx="${Number(x) - Number(rad) * 0.35}" cy="${Number(y) - Number(rad) * 0.4}" rx="${Number(rad) * 0.25}" ry="${Number(rad) * 0.45}" fill="#fff" opacity=".25"/></g>`
      )
      .join('')
    const chimneys = Array.from({ length: 9 }, (_, i) => {
      const x = 10 + i * 36 + r() * 12
      const h = 34 + r() * 40
      return `<path d="M${x - 14} ${H} Q${x - 9} ${H - h} ${x} ${H - h - 8} Q${x + 9} ${H - h} ${x + 14} ${H} Z" fill="#6b3b4f"/><ellipse cx="${x}" cy="${H - h - 7}" rx="7" ry="3" fill="#4a2638"/>`
    }).join('')
    return wrap(
      lin('sky', ['#ffb36b', '#ff7e8a', '#9b5cf0']) + lin('ground', ['#8a4a5f', '#3d1f33']),
      `<rect width="${W}" height="${H}" fill="url(#sky)"/><circle cx="246" cy="128" r="30" fill="#ffe2a8" opacity=".95"/>${balloons}<path d="${ridge(r, 150, 18)}" fill="#a35a6c" opacity=".7"/>${chimneys}<rect y="168" width="${W}" height="12" fill="url(#ground)"/>`
    )
  },
  bosphorus: (seed) => {
    const r = rng(seed)
    const stars = Array.from({ length: 40 }, () => `<circle cx="${(r() * W).toFixed(1)}" cy="${(r() * 80).toFixed(1)}" r="${(r() * 0.9 + 0.3).toFixed(2)}" fill="#fff" opacity="${(r() * 0.6 + 0.2).toFixed(2)}"/>`).join('')
    let sky = ''
    for (let i = 0; i < 16; i++) {
      const x = i * 21
      const h = 20 + r() * 46
      sky += `<rect x="${x}" y="${132 - h}" width="19" height="${h}" fill="#1c1240"/>`
      for (let k = 0; k < 4; k++) if (r() > 0.45) sky += `<rect x="${x + 3 + r() * 12}" y="${132 - h + 4 + r() * (h - 8)}" width="2.2" height="2.2" fill="#ffd27a" opacity=".85"/>`
    }
    const bridge = `<path d="M40 112 L40 58 M280 112 L280 58" stroke="#ff9ec7" stroke-width="3"/><path d="M0 92 Q40 56 40 58 Q160 118 280 58 Q300 70 320 86" fill="none" stroke="#ff9ec7" stroke-width="1.6"/><path d="M0 112 L320 112" stroke="#ff9ec7" stroke-width="3"/>${Array.from(
      { length: 22 },
      (_, i) => {
        const x = 52 + i * 10.4
        const t = (x - 40) / 240
        const y = 58 + 4 * 60 * t * (1 - t)
        return `<path d="M${x.toFixed(1)} ${y.toFixed(1)} L${x.toFixed(1)} 112" stroke="#ff9ec7" stroke-width=".6" opacity=".7"/>`
      }
    ).join('')}`
    return wrap(
      lin('night', ['#0f1035', '#2b1660', '#57247a']) + lin('water', ['#2a1656', '#0b0b26']),
      `<rect width="${W}" height="${H}" fill="url(#night)"/>${stars}<circle cx="262" cy="30" r="10" fill="#fff4d6"/>${sky}${bridge}<rect y="132" width="${W}" height="48" fill="url(#water)"/><path d="M0 140 H320 M30 150 H290 M60 160 H260" stroke="#ff9ec7" stroke-width=".8" opacity=".35"/>`
    )
  },
  sailing: () =>
    wrap(
      lin('sky', ['#7dd3fc', '#e0f2fe', '#fde68a']) + lin('sea', ['#38bdf8', '#0369a1', '#0c4a6e']),
      `<rect width="${W}" height="${H}" fill="url(#sky)"/><circle cx="244" cy="70" r="20" fill="#fff7d1"/><rect y="104" width="${W}" height="76" fill="url(#sea)"/><path d="M0 116 Q40 110 80 116 T160 116 T240 116 T320 116 M0 134 Q40 128 80 134 T160 134 T240 134 T320 134" fill="none" stroke="#fff" stroke-width="1.2" opacity=".45"/><path d="M128 100 L128 40 L170 98 Z" fill="#fff"/><path d="M124 100 L124 52 L96 98 Z" fill="#f1f5f9"/><path d="M90 102 L176 102 L166 114 L100 114 Z" fill="#1e293b"/><path d="M126 40 L126 104" stroke="#334155" stroke-width="2"/>`
    ),
  code: (seed) => {
    const r = rng(seed)
    const colors = ['#c792ea', '#82aaff', '#c3e88d', '#ffcb6b', '#f78c6c', '#89ddff']
    let lines = ''
    for (let i = 0; i < 9; i++) {
      let x = 28 + (i % 3) * 12
      const y = 40 + i * 14
      for (let k = 0; k < 3; k++) {
        const w = 16 + r() * 44
        lines += `<rect x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="6" rx="3" fill="${colors[Math.floor(r() * colors.length)]}" opacity=".9"/>`
        x += w + 6
      }
    }
    return wrap(
      lin('bg', ['#1e1b4b', '#111827'], false),
      `<rect width="${W}" height="${H}" fill="url(#bg)"/><rect x="14" y="14" width="292" height="152" rx="10" fill="#0f172a" stroke="#334155"/><circle cx="28" cy="26" r="3.5" fill="#ff5f57"/><circle cx="40" cy="26" r="3.5" fill="#febc2e"/><circle cx="52" cy="26" r="3.5" fill="#28c840"/>${lines}<g transform="translate(250 112)" fill="none" stroke="#61dafb" stroke-width="2.2"><ellipse rx="30" ry="11.5"/><ellipse rx="30" ry="11.5" transform="rotate(60)"/><ellipse rx="30" ry="11.5" transform="rotate(120)"/><circle r="4.5" fill="#61dafb"/></g>`
    )
  },
  lofi: () =>
    wrap(
      lin('bg', ['#3b0764', '#7e22ce', '#f472b6']) + lin('desk', ['#1e1033', '#120a20']),
      `<rect width="${W}" height="${H}" fill="url(#bg)"/><rect x="176" y="22" width="112" height="86" rx="6" fill="#1e1b4b" stroke="#c4b5fd" stroke-width="3"/><path d="M232 22 V108 M176 65 H288" stroke="#c4b5fd" stroke-width="2"/><circle cx="256" cy="44" r="10" fill="#fde68a"/><rect y="130" width="${W}" height="50" fill="url(#desk)"/><g transform="translate(92 98)"><circle r="40" fill="#111"/><circle r="32" fill="none" stroke="#333" stroke-width="1"/><circle r="24" fill="none" stroke="#333" stroke-width="1"/><circle r="11" fill="#ff4f9a"/><circle r="2" fill="#111"/></g><path d="M150 130 q6 -26 18 -30 q-2 18 -6 30 z" fill="#22c55e"/><rect x="150" y="122" width="22" height="16" rx="3" fill="#a16207"/>`
    ),
  podcast: () =>
    wrap(
      lin('bg', ['#0f172a', '#312e81', '#7547ff'], false),
      `<rect width="${W}" height="${H}" fill="url(#bg)"/>${Array.from({ length: 26 }, (_, i) => {
        const h = 10 + Math.abs(Math.sin(i * 0.9)) * 60
        return `<rect x="${170 + i * 5.5}" y="${90 - h / 2}" width="3" height="${h.toFixed(1)}" rx="1.5" fill="#ff4f9a" opacity="${(0.5 + Math.abs(Math.cos(i)) * 0.5).toFixed(2)}"/>`
      }).join('')}<g transform="translate(96 90)"><rect x="-17" y="-48" width="34" height="62" rx="17" fill="#e2e8f0"/><path d="M-17 -30 H17 M-17 -20 H17 M-17 -10 H17" stroke="#94a3b8" stroke-width="2"/><path d="M-26 0 a26 26 0 0 0 52 0" fill="none" stroke="#e2e8f0" stroke-width="4"/><path d="M0 26 V44 M-16 46 H16" stroke="#e2e8f0" stroke-width="4" stroke-linecap="round"/></g>`
    ),
  concert: (seed) => {
    const r = rng(seed)
    const crowd = Array.from({ length: 30 }, (_, i) => `<circle cx="${i * 11 + r() * 4}" cy="${158 + r() * 8}" r="${7 + r() * 3}" fill="#0b0b10"/>`).join('')
    return wrap(
      lin('bg', ['#09090b', '#3f0d2e']) + lin('beam', ['#ff4f9a', 'rgba(255,79,154,0)']) + lin('beam2', ['#7547ff', 'rgba(117,71,255,0)']),
      `<rect width="${W}" height="${H}" fill="url(#bg)"/><path d="M60 0 L0 160 L120 160 Z" fill="url(#beam)" opacity=".55"/><path d="M260 0 L200 160 L320 160 Z" fill="url(#beam2)" opacity=".55"/><path d="M160 0 L110 160 L210 160 Z" fill="url(#beam)" opacity=".35"/><rect x="100" y="118" width="120" height="8" rx="2" fill="#1f1f2b"/><circle cx="160" cy="98" r="9" fill="#111"/><path d="M148 118 Q160 102 172 118" fill="#111"/>${crowd}`
    )
  },
  archive: () =>
    wrap(
      lin('bg', ['#d6b98c', '#8a6a44']) + `<radialGradient id="vig" cx=".5" cy=".5" r=".7"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></radialGradient>`,
      `<rect width="${W}" height="${H}" fill="url(#bg)"/><g fill="#4a3624" opacity=".85"><circle cx="108" cy="78" r="20"/><path d="M70 160 Q108 96 146 160 Z"/><circle cx="214" cy="82" r="18"/><path d="M180 160 Q214 102 248 160 Z"/></g><rect x="20" y="124" width="280" height="2" fill="#4a3624" opacity=".25"/><path d="M40 0 V180 M232 0 V180" stroke="#fff" stroke-width=".6" opacity=".25"/><rect width="${W}" height="${H}" fill="url(#vig)"/>`
    ),
  trailer: () =>
    wrap(
      lin('bg', ['#450a0a', '#09090b']),
      `<rect width="${W}" height="${H}" fill="url(#bg)"/><rect y="0" width="${W}" height="22" fill="#000"/><rect y="158" width="${W}" height="22" fill="#000"/><g transform="translate(160 92)"><rect x="-44" y="-22" width="88" height="56" rx="4" fill="#18181b" stroke="#ef4444" stroke-width="2"/><path d="M-44 -22 L-34 -40 L50 -26 L44 -22 Z" fill="#ef4444"/><path d="M-30 -36 L-22 -24 M-12 -33 L-4 -22 M6 -30 L14 -22 M24 -28 L30 -22" stroke="#18181b" stroke-width="5"/><path d="M-8 -6 L-8 18 L14 6 Z" fill="#fca5a5"/></g>`
    ),
  reel: () =>
    wrap(
      lin('bg', ['#f58529', '#dd2a7b', '#8134af', '#515bd4'], false),
      `<rect width="${W}" height="${H}" fill="url(#bg)"/><rect x="128" y="14" width="64" height="152" rx="12" fill="#0b0b10" opacity=".85"/><rect x="134" y="26" width="52" height="128" rx="6" fill="url(#bg)" opacity=".9"/><circle cx="160" cy="90" r="14" fill="#fff" opacity=".9"/><path d="M155 82 L155 98 L168 90 Z" fill="#dd2a7b"/>`
    ),
  mountains: (seed) => {
    const r = rng(seed)
    const palettes = [
      ['#a7f3d0', '#5eead4', '#0f766e', '#134e4a', '#042f2e'],
      ['#fde68a', '#fca5a5', '#9f1239', '#4c0519', '#1c0410'],
      ['#bfdbfe', '#93c5fd', '#1d4ed8', '#1e3a8a', '#0b1437'],
      ['#e9d5ff', '#c4b5fd', '#6d28d9', '#3b0764', '#1a0533']
    ]
    const p = palettes[Math.floor(r() * palettes.length)]
    return wrap(
      lin('sky', [p[0], p[1]]),
      `<rect width="${W}" height="${H}" fill="url(#sky)"/><circle cx="${60 + r() * 200}" cy="${40 + r() * 20}" r="16" fill="#fff" opacity=".8"/><path d="${ridge(r, 110, 50)}" fill="${p[2]}" opacity=".75"/><path d="${ridge(r, 140, 40)}" fill="${p[3]}"/><path d="${ridge(r, 168, 26, 5)}" fill="${p[4]}"/>`
    )
  },
  aurora: (seed) => {
    const r = rng(seed)
    return wrap(
      lin('sky', ['#020617', '#0f172a', '#1e1b4b']) + lin('a1', ['rgba(34,197,94,0)', 'rgba(34,197,94,.85)', 'rgba(56,189,248,0)'], false),
      `<rect width="${W}" height="${H}" fill="url(#sky)"/>${Array.from({ length: 30 }, () => `<circle cx="${(r() * W).toFixed(1)}" cy="${(r() * 90).toFixed(1)}" r="${(r() * 0.8 + 0.3).toFixed(2)}" fill="#fff" opacity=".7"/>`).join('')}<path d="M0 70 Q80 20 160 60 T320 40 L320 90 Q240 70 160 100 T0 110 Z" fill="url(#a1)" opacity=".8"/><path d="${ridge(r, 150, 30)}" fill="#020617"/>`
    )
  },
  desert: (seed) => {
    const r = rng(seed)
    return wrap(
      lin('sky', ['#fef3c7', '#fdba74', '#f97316']),
      `<rect width="${W}" height="${H}" fill="url(#sky)"/><circle cx="${90 + r() * 140}" cy="64" r="22" fill="#fff7ed"/><path d="M0 130 Q80 96 170 128 T320 118 L320 180 L0 180 Z" fill="#c2410c" opacity=".8"/><path d="M0 154 Q100 124 200 152 T320 146 L320 180 L0 180 Z" fill="#7c2d12"/>`
    )
  },
  forest: (seed) => {
    const r = rng(seed)
    const trees = Array.from({ length: 14 }, (_, i) => {
      const x = i * 24 + r() * 10
      const h = 50 + r() * 50
      return `<path d="M${x} ${H} L${x + 12} ${H - h} L${x + 24} ${H} Z" fill="${i % 2 ? '#14532d' : '#166534'}"/>`
    }).join('')
    return wrap(lin('sky', ['#bbf7d0', '#4ade80', '#15803d']), `<rect width="${W}" height="${H}" fill="url(#sky)"/><circle cx="250" cy="44" r="18" fill="#fefce8" opacity=".9"/>${trees}`)
  }
}

export function sceneThumb(scene: Scene, seed = 1): string {
  return uri(scenes[scene](seed))
}
