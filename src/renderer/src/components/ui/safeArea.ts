/**
 * Electron draws the native Windows caption buttons (minimise / maximise / close) over the top
 * 40 px of the window (titleBarOverlay). Nothing clickable may end up underneath them, so
 * floating content (menus, selects, popovers, tooltips) keeps clear of that strip.
 */
export const TITLEBAR_HEIGHT = 40

/** Radix `collisionPadding` for anything that floats: never closer than 44 px to the top edge. */
export const FLOATING_COLLISION_PADDING = { top: TITLEBAR_HEIGHT + 4, right: 10, bottom: 10, left: 10 } as const
