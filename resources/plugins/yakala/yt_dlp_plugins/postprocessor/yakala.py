# Part of Yakala, a yt-dlp plugin. GPL-3.0-or-later.
"""
What a page calls a video, a cover or subtitles can be a list that names other files. ffmpeg and ffprobe go by what is in a file,
whatever it is called, and open what a DASH manifest names: also \\\\server\\share, where Windows signs in with the person's name
and password hash, and files of this computer. yt-dlp hands them every file as soon as it is there, so it has to be looked at in
between. No media file has such words in its first bytes.

Yakala passes --plugin-dirs and --use-postprocessor YakalaCheck:when=before_dl (src/main/engine/ytdlp/args.ts).
"""
import os
import time

from yt_dlp.postprocessor.common import PostProcessor
from yt_dlp.utils import DownloadCancelled

__all__ = ['YakalaCheckPP']

# ffmpeg decides by the first MiB what a file is.
LOOKED_AT = 2 << 20

# What it goes by, in small letters: the first word and one of the others. DASH, HLS, IMF and its own list of files.
SIGNS = (
    (b'<mpd', (b'dash:profile', b'profile:dash')),
    (b'#extm3u', (b'#ext-x-',)),
    (b'<compositionplaylist', (b'contenttitle',)),
    (b'ffconcat version', (b'file',)),
)


def names_others(path):
    for tries_left in range(9, -1, -1):
        try:
            with open(path, 'rb') as f:
                head = f.read(LOOKED_AT).lower()
            break
        except FileNotFoundError:
            return False
        except OSError:
            # Another program has it open (a virus scanner). What cannot be read here is not handed on.
            if not tries_left:
                raise
            time.sleep(0.3)
    return any(first in head and any(word in head for word in others) for first, others in SIGNS)


class YakalaCheckPP(PostProcessor):
    _hooked = False

    def run(self, info):
        # The cover and the subtitles are there by now. The video comes without them.
        for what in (*(info.get('thumbnails') or ()), *(info.get('requested_subtitles') or {}).values()):
            path = what.get('filepath')
            if path and names_others(path):
                self.report_warning(f'left out, it names other files: {os.path.basename(path)}')
                os.remove(path)
                del what['filepath']
        # A video that is there from before: yt-dlp does not fetch it again, and the hook is not called.
        if info.get('_filename'):
            self.finished({'status': 'finished', 'filename': info['_filename']})
        # The files of the video: each is looked at when it has come, before ffmpeg and ffprobe get it.
        if not self._hooked:
            self._hooked = True
            self._downloader.add_progress_hook(self.finished)
        return [], info

    def finished(self, status):
        path = status.get('filename')
        if status.get('status') != 'finished' or not path or not names_others(path):
            return
        os.remove(path)
        self._downloader.to_stderr(f'ERROR: [YakalaCheck] No video, but a list that names other files: {os.path.basename(path)}')
        raise DownloadCancelled('YakalaCheck')
