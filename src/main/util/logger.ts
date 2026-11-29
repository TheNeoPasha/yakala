/**
 * Tiny logger: console + optional rotating file (<userData>/logs/yakala.log, 2 × 5 MB).
 * Pure Node — usable from tests: createLogger() without a file just prints.
 */
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Logger } from '../contracts'

const MAX_BYTES = 5 * 1024 * 1024

function fmt(arg: unknown): string {
  if (arg instanceof Error) return arg.stack || `${arg.name}: ${arg.message}`
  if (typeof arg === 'string') return arg
  try {
    return JSON.stringify(arg)
  } catch {
    return String(arg)
  }
}

export function createLogger(opts: { filePath?: string; debug?: boolean; console?: boolean } = {}): Logger {
  const { filePath, debug = false, console: toConsole = true } = opts
  if (filePath) {
    try {
      mkdirSync(dirname(filePath), { recursive: true })
    } catch {
      /* ignore */
    }
  }

  const write = (level: string, scope: string, args: unknown[]): void => {
    const line = `${new Date().toISOString()} ${level.padEnd(5)} ${scope ? `[${scope}] ` : ''}${args.map(fmt).join(' ')}`
    if (toConsole) {
      const fn = level === 'ERROR' ? console.error : level === 'WARN' ? console.warn : console.log
      fn(line)
    }
    if (filePath) {
      try {
        if (existsSync(filePath) && statSync(filePath).size > MAX_BYTES) renameSync(filePath, filePath + '.1')
        appendFileSync(filePath, line + '\n')
      } catch {
        /* never let logging crash the app */
      }
    }
  }

  const make = (scope: string): Logger => ({
    debug: (...a) => {
      if (debug) write('DEBUG', scope, a)
    },
    info: (...a) => write('INFO', scope, a),
    warn: (...a) => write('WARN', scope, a),
    error: (...a) => write('ERROR', scope, a),
    child: (s) => make(scope ? `${scope}:${s}` : s)
  })
  return make('')
}

/** Silent logger for tests. */
export const nullLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => nullLogger
}
