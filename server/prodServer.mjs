import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const PORT = parseInt(process.env.PORT || '3000', 10);
const CACHE_DIR = path.join(os.tmpdir(), 'vienna-yt-cache');
const COOKIES_PATH = path.join(os.tmpdir(), 'vienna-yt-cookies.txt');

const inFlightDownloads = new Map();
let cachedRunner = null;
let runnerProbeInFlight = null;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8',
  '.lrc': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
  '.woff2': 'font/woff2',
};

function ensureCacheDir() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
}

/**
 * Optional YouTube cookies support for cloud datacenter IPs (set YT_COOKIES_B64 or YT_COOKIES env var on Render).
 */
function getCookieArgs() {
  try {
    const b64 = process.env.YT_COOKIES_B64;
    const raw = process.env.YT_COOKIES;
    if (!b64 && !raw) return [];
    if (!fs.existsSync(COOKIES_PATH)) {
      const content = b64 ? Buffer.from(b64, 'base64').toString('utf-8') : raw;
      fs.writeFileSync(COOKIES_PATH, content, 'utf-8');
    }
    return ['--cookies', COOKIES_PATH];
  } catch {
    return [];
  }
}

function runCommand(cmd, args, timeoutMs = 30000) {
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

async function detectRunner() {
  if (cachedRunner) return cachedRunner;
  if (runnerProbeInFlight) return runnerProbeInFlight;

  runnerProbeInFlight = (async () => {
    const candidates = [
      { cmd: 'python3', baseArgs: ['-m', 'yt_dlp'] },
      { cmd: 'python', baseArgs: ['-m', 'yt_dlp'] },
      { cmd: 'yt-dlp', baseArgs: [] },
    ];
    for (const c of candidates) {
      const res = await runCommand(c.cmd, [...c.baseArgs, '--version'], 15000);
      if (res.code === 0 && res.stdout.trim()) {
        cachedRunner = c;
        return c;
      }
    }
    return null;
  })();

  try {
    return await runnerProbeInFlight;
  } finally {
    runnerProbeInFlight = null;
  }
}

function extractVideoId(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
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
    const s = String(rawUrl || '').trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  }
  return null;
}

function parseCleanTrackMeta(rawTitle, uploader) {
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

  const dashMatch = cleaned.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dashMatch) {
    artist = dashMatch[1].trim();
    cleaned = dashMatch[2].trim();
  }
  cleaned = cleaned.replace(/^["'“]|["'”]$/g, '').trim();
  return { cleanTitle: cleaned || rawTitle, artist: artist || 'YouTube' };
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function streamFileWithRanges(req, res, filePath, contentType) {
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const range = req.headers.range;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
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
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.statusCode = 200;
    res.setHeader('Content-Length', String(total));
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  }
}

async function ensureVideoCached(runner, videoId) {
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
    const args = [
      ...runner.baseArgs,
      '--js-runtimes',
      'node',
      ...getCookieArgs(),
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

async function handleApi(req, res, parsed) {
  const route = parsed.pathname;

  if (route === '/api/time') {
    const now = new Date();
    sendJson(res, 200, {
      iso: now.toISOString(),
      hour: now.getHours(),
      minute: now.getMinutes(),
      source: 'server',
    });
    return true;
  }

  if (!route.startsWith('/api/yt/')) return false;

  if (route === '/api/yt/health') {
    const runner = await detectRunner();
    sendJson(res, 200, {
      available: Boolean(runner),
      runner: runner ? `${runner.cmd} ${runner.baseArgs.join(' ')}`.trim() : null,
    });
    return true;
  }

  if (route === '/api/yt/thumb') {
    const id = extractVideoId(parsed.searchParams.get('id') || parsed.searchParams.get('url') || '');
    if (!id) {
      sendJson(res, 400, { error: 'Invalid YouTube video ID' });
      return true;
    }
    try {
      const thumbRes = await fetch(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`);
      if (!thumbRes.ok) {
        sendJson(res, 404, { error: 'Thumbnail not found' });
        return true;
      }
      const buf = Buffer.from(await thumbRes.arrayBuffer());
      res.statusCode = 200;
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.end(buf);
    } catch {
      sendJson(res, 502, { error: 'Failed to fetch thumbnail' });
    }
    return true;
  }

  if (route === '/api/yt/cover') {
    const title = (parsed.searchParams.get('title') || '').trim();
    const artist = (parsed.searchParams.get('artist') || '').trim();
    const id = extractVideoId(parsed.searchParams.get('id') || '');
    const query = [artist, title].filter(Boolean).join(' ').trim();

    const serveImageUrl = async (imgUrl) => {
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

    if (query) {
      try {
        const itunesUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=5`;
        const itRes = await fetch(itunesUrl);
        if (itRes.ok) {
          const data = await itRes.json();
          const hit = data.results?.find((r) => Boolean(r.artworkUrl100));
          if (hit?.artworkUrl100) {
            const hiRes = hit.artworkUrl100.replace(/100x100bb/i, '600x600bb');
            if (await serveImageUrl(hiRes)) return true;
          }
        }
      } catch {
        // fallback to YouTube thumb
      }
    }

    if (id && (await serveImageUrl(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`))) {
      return true;
    }

    sendJson(res, 404, { error: 'Album cover not found' });
    return true;
  }

  const runner = await detectRunner();
  if (!runner) {
    sendJson(res, 503, { error: 'yt-dlp is not available in this container.' });
    return true;
  }

  const videoId = extractVideoId(parsed.searchParams.get('url') || parsed.searchParams.get('id') || '');
  if (!videoId) {
    sendJson(res, 400, { error: 'Please provide a valid YouTube video URL.' });
    return true;
  }

  if (route === '/api/yt/info') {
    const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const result = await runCommand(
      runner.cmd,
      [
        ...runner.baseArgs,
        '--js-runtimes',
        'node',
        ...getCookieArgs(),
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
      return true;
    }
    try {
      const info = JSON.parse(result.stdout);
      const rawTitle = info.title || 'YouTube Video';
      const uploader = info.artist || info.channel || info.uploader || 'YouTube';
      const parsedMeta = parseCleanTrackMeta(rawTitle, uploader);
      sendJson(res, 200, {
        videoId,
        rawTitle,
        title: info.track || parsedMeta.cleanTitle,
        artist: info.artist || parsedMeta.artist,
        duration: info.duration ?? 0,
        year: info.upload_date ? info.upload_date.slice(0, 4) : undefined,
        thumbnailUrl: `/api/yt/thumb?id=${videoId}`,
        streamUrl: `/api/yt/stream?id=${videoId}`,
      });
    } catch {
      sendJson(res, 500, { error: 'Failed to parse YouTube metadata.' });
    }
    return true;
  }

  if (route === '/api/yt/stream') {
    try {
      const filePath = await ensureVideoCached(runner, videoId);
      streamFileWithRanges(req, res, filePath, 'video/mp4');
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Failed to prepare YouTube video stream.',
      });
    }
    return true;
  }

  if (route === '/api/yt/captions') {
    ensureCacheDir();
    const subPrefix = path.join(CACHE_DIR, `${videoId}_sub`);
    const findVtt = () =>
      fs.readdirSync(CACHE_DIR).find((f) => f.startsWith(`${videoId}_sub`) && f.endsWith('.vtt'));

    let vttFile = findVtt();
    if (!vttFile) {
      const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;
      await runCommand(
        runner.cmd,
        [
          ...runner.baseArgs,
          '--js-runtimes',
          'node',
          ...getCookieArgs(),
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
    return true;
  }

  return false;
}

function serveStatic(req, res, parsed) {
  let reqPath = decodeURIComponent(parsed.pathname);
  if (reqPath === '/') reqPath = '/index.html';

  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(DIST_DIR, safePath);

  if (!filePath.startsWith(DIST_DIR)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    // Only fall back to index.html for navigation routes, not missing static assets
    if (!path.extname(safePath)) {
      filePath = path.join(DIST_DIR, 'index.html');
    } else {
      res.statusCode = 404;
      res.end('Not found');
      return;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const ct = MIME_TYPES[ext] || 'application/octet-stream';
  streamFileWithRanges(req, res, filePath, ct);
}

const server = http.createServer((req, res) => {
  const parsed = new URL(req.url || '/', `http://localhost:${PORT}`);
  void (async () => {
    try {
      const handled = await handleApi(req, res, parsed);
      if (!handled) serveStatic(req, res, parsed);
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : 'Internal server error' });
      }
    }
  })();
});

void detectRunner();
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Vienna production server listening on http://0.0.0.0:${PORT}`);
});
