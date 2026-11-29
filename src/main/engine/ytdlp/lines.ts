/**
 * Splits a byte stream into text lines. UTF-8 sequences split across chunks are decoded correctly
 * (streaming TextDecoder); '\n', '\r\n' and bare '\r' all end a line.
 */
export class LineSplitter {
  private readonly decoder = new TextDecoder('utf-8', { fatal: false })
  private buf = ''
  private lastWasCR = false

  constructor(
    private readonly onLine: (line: string) => void,
    /** Lines longer than this are cut (protects against a runaway stream without newlines). */
    private readonly maxLine = 4 * 1024 * 1024
  ) {}

  push(chunk: Uint8Array | string): void {
    const text = typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true })
    this.feed(text)
  }

  /** Flushes the decoder and emits a trailing partial line. */
  end(): void {
    this.feed(this.decoder.decode())
    if (this.buf) {
      const line = this.buf
      this.buf = ''
      this.onLine(line)
    }
  }

  private feed(text: string): void {
    let start = 0
    for (let i = 0; i < text.length; i++) {
      const ch = text.charCodeAt(i)
      if (ch === 10 /* \n */) {
        if (this.lastWasCR && i === start && this.buf === '') {
          // second half of a CRLF whose CR ended the previous line
          start = i + 1
          this.lastWasCR = false
          continue
        }
        this.emit(text.slice(start, i))
        start = i + 1
        this.lastWasCR = false
      } else if (ch === 13 /* \r */) {
        this.emit(text.slice(start, i))
        start = i + 1
        this.lastWasCR = true
      } else if (this.lastWasCR) {
        this.lastWasCR = false
      }
    }
    if (start < text.length) {
      this.buf += text.slice(start)
      this.lastWasCR = false
      if (this.buf.length > this.maxLine) {
        const line = this.buf
        this.buf = ''
        this.onLine(line)
      }
    }
  }

  private emit(tail: string): void {
    const line = this.buf + tail
    this.buf = ''
    this.onLine(line)
  }
}

/** Fixed-size ring of the last N lines (stderr tail for error messages / details). */
export class RingBuffer {
  private readonly items: string[] = []
  constructor(private readonly size: number) {}
  push(line: string): void {
    this.items.push(line)
    if (this.items.length > this.size) this.items.shift()
  }
  toArray(): string[] {
    return [...this.items]
  }
}
