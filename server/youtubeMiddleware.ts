import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

interface YtRunner {
  cmd: string;
  baseArgs: string[];
}

const CACHE_DIR = path.join(os.tmpdir(), 'vienna-yt-cache');
const inFlightDownloads = new Map<string, Promise<string>>();
let cachedRunner: YtRunner | null = null;
let runnerProbeInFlight: Promise<YtRunner | null> | null = null;

function ensureCacheDir(): void {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
}

function runCommand(
  cmd: string,
  args: string[],
  timeoutMs = 30000
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;

    const proc = spawn(cmd, args, { windowsHide: true });
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          proc.kill();
        } catch {
          // ignore
        }
        resolve({ code: -1, stdout, stderr: stderr || 'Command timed out' });
      }
    }, timeoutMs);

    proc.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    proc.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    proc.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ code: -1, stdout, stderr: err.message });
      }
    });
    proc.on('close', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ code: code ?? -1, stdout, stderr });
      }
    });
  });
}

async function detectRunner(): Promise<YtRunner | null> {
  if (cachedRunner) return cachedRunner;
  if (runnerProbeInFlight) return runnerProbeInFlight;

  runnerProbeInFlight = (async () => {
    const candidates: YtRunner[] = [
      { cmd: 'python', baseArgs: ['-m', 'yt_dlp'] },
      { cmd: 'C:\\Python313\\python.exe', baseArgs: ['-m', 'yt_dlp'] },
      { cmd: 'py', baseArgs: ['-m', 'yt_dlp'] },
      { cmd: 'yt-dlp', baseArgs: [] },
    ];
    for (const c of candidates) {
      const res = await runCommand(c.cmd, [...c.baseArgs, '--version'], 15000);
      if (res.code === 0 && res.stdout.trim()) {
        cachedRunner = c;
        return c;
      }
    }
    // Never permanently cache null — retry on next request if CPU was temporarily busy
    return null;
  })();

  try {
    return await runnerProbeInFlight;
  } finally {
    runnerProbeInFlight = null;
  }
}

function extractVideoId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com'
    ) {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = u.pathname.split('/').filter(Boolean);
      if (
        (parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') &&
        parts[1] &&
        /^[a-zA-Z0-9_-]{11}$/.test(parts[1])
      ) {
        return parts[1];
      }
    }
  } catch {
    // Allow raw 11-char ID
    if (/^[a-zA-Z0-9_-]{11}$/.test(rawUrl.trim())) return rawUrl.trim();
  }
  return null;
}

/**
 * Cleans YouTube music video titles into { title, artist } for accurate LRCLIB matching.
 */
function parseCleanTrackMeta(
  rawTitle: string,
  uploader: string
): { cleanTitle: string; artist: string } {
  let cleaned = rawTitle
    .replace(/\[[^\]]*(official|video|audio|lyric|hd|4k|remaster|mv|m\/v|live|visualizer)[^\]]*\]/gi, '')
    .replace(/\([^)]*(official|video|audio|lyric|hd|4k|remaster|mv|m\/v|live|visualizer)[^)]*\)/gi, '')
    .replace(/\|.*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  let artist = uploader
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/VEVO$/i, '')
    .replace(/Official$/i, '')
    .trim();

  // Split "Artist - Track" if present
  const dashMatch = cleaned.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dashMatch) {
    artist = dashMatch[1].trim();
    cleaned = dashMatch[2].trim();
  }

  // Strip trailing quotes or feat. parentheses from title for cleaner lyrics lookup
  cleaned = cleaned.replace(/^["'“]|["'”]$/g, '').trim();
  return { cleanTitle: cleaned || rawTitle, artist: artist || 'YouTube' };
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

async function ensureVideoCached(runner: YtRunner, videoId: string): Promise<string> {
  ensureCacheDir();
  const target = path.join(CACHE_DIR, `${videoId}.mp4`);
  if (fs.existsSync(target) && fs.statSync(target).size > 10000) {
    return target;
  }

  const existing = inFlightDownloads.get(videoId);
  if (existing) return existing;

  const job = (async () => {
    const tmpTarget = path.join(CACHE_DIR, `${videoId}.part.mp4`);
    try {
      if (fs.existsSync(tmpTarget)) fs.unlinkSync(tmpTarget);
    } catch {
      // ignore
    }

    const url = `https://www.youtube.com/watch?v=${videoId}`;
    // Progressive 360p/480p MP4 with audio (format 18 works without ffmpeg when --js-runtimes node + yt-dlp-ejs are present)
    const args = [
      ...runner.baseArgs,
      '--js-runtimes',
      'node',
      '--no-playlist',
      '--no-warnings',
      '-f',
      '18/best[ext=mp4][acodec!=none][vcodec!=none][height<=480]/best[acodec!=none][vcodec!=none]/best',
      '-o',
      tmpTarget,
      url,
    ];

    const res = await runCommand(runner.cmd, args, 120000);
    if (res.code !== 0 || !fs.existsSync(tmpTarget)) {
      throw new Error(res.stderr.trim() || 'Failed to download YouTube video');
    }
    fs.renameSync(tmpTarget, target);
    return target;
  })();

  inFlightDownloads.set(videoId, job);
  try {
    return await job;
  } finally {
    inFlightDownloads.delete(videoId);
  }
}

function streamFileWithRanges(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string
): void {
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const range = req.headers.range;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Cache-Control', 'public, max-age=3600');

  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? Math.min(total - 1, parseInt(parts[1], 10)) : total - 1;
    if (Number.isNaN(start) || start >= total || end < start) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${total}`);
      res.end();
      return;
    }
    const chunkSize = end - start + 1;
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', String(chunkSize));
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.statusCode = 200;
    res.setHeader('Content-Length', String(total));
    fs.createReadStream(filePath).pipe(res);
  }
}

function attachYouTubeRoutes(
  middlewares: { use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void }
): void {
  middlewares.use((req, res, next) => {
    const rawUrl = req.url || '';
    if (rawUrl === '/api/time' || rawUrl.startsWith('/api/time?')) {
      const now = new Date();
      sendJson(res, 200, {
        iso: now.toISOString(),
        hour: now.getHours(),
        minute: now.getMinutes(),
        source: 'server',
      });
      return;
    }
    if (!rawUrl.startsWith('/api/yt/')) {
      next();
      return;
    }

    void (async () => {
      const parsed = new URL(rawUrl, 'http://localhost');
      const route = parsed.pathname;

      if (route === '/api/yt/health') {
        const runner = await detectRunner();
        sendJson(res, 200, {
          available: Boolean(runner),
          runner: runner ? `${runner.cmd} ${runner.baseArgs.join(' ')}`.trim() : null,
        });
        return;
      }

      if (route === '/api/yt/thumb') {
        const id = extractVideoId(parsed.searchParams.get('id') || parsed.searchParams.get('url') || '');
        if (!id) {
          sendJson(res, 400, { error: 'Invalid YouTube video ID' });
          return;
        }
        try {
          const thumbRes = await fetch(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`);
          if (!thumbRes.ok) {
            sendJson(res, 404, { error: 'Thumbnail not found' });
            return;
          }
          const buf = Buffer.from(await thumbRes.arrayBuffer());
          res.statusCode = 200;
          res.setHeader('Content-Type', 'image/jpeg');
          res.setHeader('Cache-Control', 'public, max-age=86400');
          res.end(buf);
        } catch {
          sendJson(res, 502, { error: 'Failed to fetch thumbnail' });
        }
        return;
      }

      if (route === '/api/yt/cover') {
        const title = (parsed.searchParams.get('title') || '').trim();
        const artist = (parsed.searchParams.get('artist') || '').trim();
        const id = extractVideoId(parsed.searchParams.get('id') || '');
        const query = [artist, title].filter(Boolean).join(' ').trim();

        const serveImageUrl = async (imgUrl: string): Promise<boolean> => {
          try {
            const imgRes = await fetch(imgUrl);
            if (!imgRes.ok) return false;
            const buf = Buffer.from(await imgRes.arrayBuffer());
            if (buf.length < 1000) return false;
            res.statusCode = 200;
            res.setHeader('Content-Type', imgRes.headers.get('content-type') || 'image/jpeg');
            res.setHeader('Cache-Control', 'public, max-age=86400');
            res.end(buf);
            return true;
          } catch {
            return false;
          }
        };

        // 1. Try iTunes Search API for crisp square 600x600 official album artwork
        if (query) {
          try {
            const itunesUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=5`;
            const itRes = await fetch(itunesUrl);
            if (itRes.ok) {
              const data = (await itRes.json()) as {
                results?: Array<{
                  artworkUrl100?: string;
                  trackName?: string;
                  artistName?: string;
                }>;
              };
              const hit = data.results?.find((r) => Boolean(r.artworkUrl100));
              if (hit?.artworkUrl100) {
                const hiRes = hit.artworkUrl100.replace(/100x100bb/i, '600x600bb');
                if (await serveImageUrl(hiRes)) return;
              }
            }
          } catch {
            // fall through to YouTube thumbnail fallback
          }
        }

        // 2. Fallback to YouTube video thumbnail if album art wasn't found
        if (id) {
          if (await serveImageUrl(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`)) return;
        }

        sendJson(res, 404, { error: 'Album cover not found' });
        return;
      }

      const runner = await detectRunner();
      if (!runner) {
        sendJson(res, 503, {
          error:
            'yt-dlp is not installed on this machine. Run `python -m pip install yt-dlp` and restart the server, or upload a local MP4 video file.',
        });
        return;
      }

      const videoId = extractVideoId(parsed.searchParams.get('url') || parsed.searchParams.get('id') || '');
      if (!videoId) {
        sendJson(res, 400, { error: 'Please provide a valid YouTube video URL.' });
        return;
      }

      if (route === '/api/yt/info') {
        const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;
        const result = await runCommand(
          runner.cmd,
          [
            ...runner.baseArgs,
            '--js-runtimes',
            'node',
            '--dump-single-json',
            '--no-playlist',
            '--no-warnings',
            '--skip-download',
            ytUrl,
          ],
          25000
        );
        if (result.code !== 0) {
          sendJson(res, 422, {
            error: result.stderr.split('\n').pop() || 'Could not inspect YouTube video.',
          });
          return;
        }
        try {
          const info = JSON.parse(result.stdout) as {
            title?: string;
            uploader?: string;
            channel?: string;
            artist?: string;
            track?: string;
            duration?: number;
            upload_date?: string;
          };
          const rawTitle = info.title || 'YouTube Video';
          const uploader = info.artist || info.channel || info.uploader || 'YouTube';
          const parsedMeta = parseCleanTrackMeta(rawTitle, uploader);
          const title = info.track || parsedMeta.cleanTitle;
          const artist = info.artist || parsedMeta.artist;
          const year = info.upload_date ? info.upload_date.slice(0, 4) : undefined;

          sendJson(res, 200, {
            videoId,
            rawTitle,
            title,
            artist,
            duration: info.duration ?? 0,
            year,
            thumbnailUrl: `/api/yt/thumb?id=${videoId}`,
            streamUrl: `/api/yt/stream?id=${videoId}`,
          });
        } catch {
          sendJson(res, 500, { error: 'Failed to parse YouTube metadata.' });
        }
        return;
      }

      if (route === '/api/yt/stream') {
        try {
          const filePath = await ensureVideoCached(runner, videoId);
          streamFileWithRanges(req, res, filePath);
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'Failed to prepare YouTube video stream.',
          });
        }
        return;
      }

      if (route === '/api/yt/captions') {
        ensureCacheDir();
        const subPrefix = path.join(CACHE_DIR, `${videoId}_sub`);
        const findVtt = () =>
          fs
            .readdirSync(CACHE_DIR)
            .find((f) => f.startsWith(`${videoId}_sub`) && f.endsWith('.vtt'));

        let vttFile = findVtt();
        if (!vttFile) {
          const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;
          await runCommand(
            runner.cmd,
            [
              ...runner.baseArgs,
              '--js-runtimes',
              'node',
              '--no-playlist',
              '--no-warnings',
              '--skip-download',
              '--write-subs',
              '--write-auto-subs',
              '--sub-langs',
              'en.*,en',
              '--sub-format',
              'vtt',
              '-o',
              subPrefix,
              ytUrl,
            ],
            25000
          );
          vttFile = findVtt();
        }

        if (vttFile) {
          const content = fs.readFileSync(path.join(CACHE_DIR, vttFile), 'utf-8');
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
          res.end(content);
        } else {
          res.statusCode = 404;
          res.end('');
        }
        return;
      }

      next();
    })();
  });
}

export function youtubeCompanionPlugin(): Plugin {
  return {
    name: 'vienna-youtube-companion',
    configureServer(server) {
      void detectRunner();
      attachYouTubeRoutes(server.middlewares);
    },
    configurePreviewServer(server) {
      void detectRunner();
      attachYouTubeRoutes(server.middlewares);
    },
  };
}
