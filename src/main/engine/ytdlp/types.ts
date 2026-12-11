/**
 * The subset of yt-dlp's JSON (`-J`) we rely on. Every field is optional/nullable because
 * extractors fill them very unevenly; never trust a field to be present.
 */

export interface YtFormat {
  format_id?: string | null
  format_note?: string | null
  format?: string | null
  ext?: string | null
  protocol?: string | null
  url?: string | null
  manifest_url?: string | null
  width?: number | null
  height?: number | null
  resolution?: string | null
  aspect_ratio?: number | null
  fps?: number | null
  vcodec?: string | null
  acodec?: string | null
  dynamic_range?: string | null
  tbr?: number | null
  vbr?: number | null
  abr?: number | null
  asr?: number | null
  audio_channels?: number | null
  filesize?: number | null
  filesize_approx?: number | null
  language?: string | null
  container?: string | null
  /** yt-dlp uses true / false / 'maybe' */
  has_drm?: boolean | string | null
  http_headers?: Record<string, string> | null
  /** DASH manifests: one entry per fragment with its duration (the header has none); YouTube's "dashy" ranges: without. */
  fragments?: Array<{ url?: string | null; path?: string | null; duration?: number | null }> | string | null
  /** A media playlist handed over instead of being fetched (yt-dlp's HLS downloader uses it when present). */
  hls_media_playlist_data?: string | null
  /** YouTube: unix seconds from which its URLs are served (about 5 s after the page was read). */
  available_at?: number | null
  /** Which discontinuity of an HLS playlist this format is. */
  format_index?: number | null
}

export interface YtSubtitleEntry {
  ext?: string | null
  url?: string | null
  name?: string | null
}

export interface YtThumbnail {
  url?: string | null
  width?: number | null
  height?: number | null
  preference?: number | null
}

export interface YtInfo extends YtFormat {
  _type?: string | null
  id?: string | null
  title?: string | null
  fulltitle?: string | null
  display_id?: string | null
  formats?: YtFormat[] | null
  requested_formats?: YtFormat[] | null
  thumbnail?: string | null
  thumbnails?: YtThumbnail[] | null
  duration?: number | null
  uploader?: string | null
  channel?: string | null
  creator?: string | null
  uploader_id?: string | null
  webpage_url?: string | null
  original_url?: string | null
  webpage_url_domain?: string | null
  extractor?: string | null
  extractor_key?: string | null
  ie_key?: string | null
  is_live?: boolean | null
  was_live?: boolean | null
  live_status?: string | null
  availability?: string | null
  subtitles?: Record<string, YtSubtitleEntry[] | null> | null
  automatic_captions?: Record<string, YtSubtitleEntry[] | null> | null
  _has_drm?: boolean | null
  playlist_count?: number | null
  /** Of an entry: its place in the list, as --playlist-items counts. */
  playlist_index?: number | null
  entries?: Array<YtInfo | null> | null
  n_entries?: number | null
  chapters?: Array<{ start_time?: number | null; end_time?: number | null; title?: string | null } | null> | null
}
