import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const PORT = parseInt(process.env.PORT || '3000', 10);
const CACHE_DIR = path.join(os.tmpdir(), 'vienna-yt-cache');
const COOKIES_WORK_PATH = path.join(os.tmpdir(), 'vienna-yt-cookies.txt');
const RENDER_SECRET_COOKIES = '/etc/secrets/cookies.txt';

// Optional PC-relay proxy configuration (set YT_UPSTREAM_URL on Render to point to your PC tunnel)
const UPSTREAM_URL = (process.env.YT_UPSTREAM_URL || '').trim().replace(/\/+$/, '');
const UPSTREAM_SECRET = (process.env.YT_UPSTREAM_SECRET || '').trim();
// Optional auth guard when running THIS server on your PC as a relay host
const RELAY_SECRET = (process.env.YT_RELAY_SECRET || '').trim();

const inFlightDownloads = new Map();
const lastErrors = new Map();
let cachedRunner = null;
let cachedRunnerVersion = null;
let cachedHasFfmpeg = null;
let runnerProbeInFlight = null;
let cookiesInitialized = false;
let activeCookieSource = 'none';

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

function getUpstreamHeaders() {
  const headers = {
    'user-agent': 'Vienna-Relay/1.0',
    // Bypass ngrok free-tier HTML interstitial warning when relaying through ngrok
    'ngrok-skip-browser-warning': '1',
  };
  if (UPSTREAM_SECRET) headers['x-vienna-secret'] = UPSTREAM_SECRET;
  return headers;
}

function isAuthorizedRelayRequest(req) {
  if (!RELAY_SECRET) return true;
  const supplied = String(req.headers['x-vienna-secret'] || '').trim();
  return supplied === RELAY_SECRET;
}

/**
 * Load YouTube cookies for cloud datacenter IPs (optional fallback when not using YT_UPSTREAM_URL).
 */
function getCookieArgs() {
  try {
    if (!cookiesInitialized) {
      cookiesInitialized = true;
      const customPath = (process.env.YT_COOKIES_PATH || '').trim();
      const b64 = (process.env.YT_COOKIES_B64 || '').replace(/\s+/g, '');
      const raw = process.env.YT_COOKIES || '';

      if (fs.existsSync(RENDER_SECRET_COOKIES)) {
        fs.copyFileSync(RENDER_SECRET_COOKIES, COOKIES_WORK_PATH);
        activeCookieSource = RENDER_SECRET_COOKIES;
      } else if (customPath && fs.existsSync(customPath)) {
        fs.copyFileSync(customPath, COOKIES_WORK_PATH);
        activeCookieSource = customPath;
      } else if (b64) {
        const content = Buffer.from(b64, 'base64').toString('utf-8');
        if (content.trim()) {
          fs.writeFileSync(COOKIES_WORK_PATH, content, 'utf-8');
          activeCookieSource = 'YT_COOKIES_B64';
        }
      } else if (raw.trim()) {
        fs.writeFileSync(COOKIES_WORK_PATH, raw, 'utf-8');
        activeCookieSource = 'YT_COOKIES';
      }
      if (!UPSTREAM_URL) {
        console.log(`[vienna-yt] cookies source: ${activeCookieSource}`);
      }
    }

    if (activeCookieSource !== 'none' && fs.existsSync(COOKIES_WORK_PATH)) {
      return ['--cookies', COOKIES_WORK_PATH];
    }
    return [];
  } catch (err) {
    console.error('[vienna-yt] cookie init error:', err instanceof Error ? err.message : err);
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
        cachedRunnerVersion = res.stdout.trim();
        console.log(`[vienna-yt] runner ready: ${c.cmd} ${c.baseArgs.join(' ')} (${cachedRunnerVersion})`);
        break;
      }
    }
    const ffRes = await runCommand('ffmpeg', ['-version'], 6000);
    cachedHasFfmpeg = ffRes.code === 0;
    return cachedRunner;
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

function summarizeYtError(stderr) {
  const lines = String(stderr || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const errLine = [...lines].reverse().find((l) => l.startsWith('ERROR:')) || lines[lines.length - 1] || '';
  if (/sign in to confirm|not a bot|cookies/i.test(stderr)) {
    return 'YouTube blocked this cloud server IP. Connect your PC relay (YT_UPSTREAM_URL) or valid cookies.';
  }
  return errLine.replace(/^ERROR:\s*/, '') || 'Failed to download YouTube video.';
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

function findCachedVideoFile(videoId) {
  ensureCacheDir();
  for (const ext of ['.mp4', '.webm']) {
    const p = path.join(CACHE_DIR, `${videoId}${ext}`);
    if (fs.existsSync(p) && fs.statSync(p).size > 10000) {
      return { filePath: p, contentType: ext === '.webm' ? 'video/webm' : 'video/mp4' };
    }
  }
  return null;
}

/**
 * Fetch the video from the user's home PC relay (YT_UPSTREAM_URL) and cache it
 * locally on Render's /tmp disk so subsequent plays & seeks are served directly by Render.
 */
async function fetchVideoFromUpstream(videoId) {
  ensureCacheDir();
  const url = `${UPSTREAM_URL}/api/yt/stream?id=${encodeURIComponent(videoId)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);

  const tmpPath = path.join(CACHE_DIR, `${videoId}.relay.part`);
  try {
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
  } catch {
    // ignore
  }

  try {
    const upRes = await fetch(url, {
      headers: getUpstreamHeaders(),
      signal: ctrl.signal,
    });

    if (!upRes.ok || !upRes.body) {
      let detail = `Upstream PC relay returned HTTP ${upRes.status}`;
      try {
        const errJson = await upRes.json();
        if (errJson?.error) detail = errJson.error;
      } catch {
        // ignore
      }
      throw new Error(detail);
    }

    const ct = (upRes.headers.get('content-type') || 'video/mp4').toLowerCase();
    const ext = ct.includes('webm') ? '.webm' : '.mp4';
    const finalPath = path.join(CACHE_DIR, `${videoId}${ext}`);

    await pipeline(Readable.fromWeb(upRes.body), fs.createWriteStream(tmpPath));
    if (!fs.existsSync(tmpPath) || fs.statSync(tmpPath).size < 10000) {
      throw new Error('Upstream PC relay returned an empty video file.');
    }

    fs.renameSync(tmpPath, finalPath);
    lastErrors.delete(videoId);
    console.log(`[vienna-yt] cached ${videoId}${ext} from PC relay (${fs.statSync(finalPath).size} bytes)`);
    return {
      filePath: finalPath,
      contentType: ext === '.webm' ? 'video/webm' : 'video/mp4',
    };
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    const friendly =
      rawMsg.includes('fetch failed') || rawMsg.includes('abort') || rawMsg.includes('ECONNREFUSED')
        ? 'PC video relay is offline — start your local Vienna PC relay to stream YouTube tracks.'
        : rawMsg;
    lastErrors.set(videoId, friendly);
    throw new Error(friendly);
  } finally {
    clearTimeout(timer);
  }
}

async function ensureVideoCached(runner, videoId) {
  const cached = findCachedVideoFile(videoId);
  if (cached) return cached;

  const existing = inFlightDownloads.get(videoId);
  if (existing) return existing;

  const job = (async () => {
    // Primary path on Render when YT_UPSTREAM_URL is configured: fetch from home PC relay!
    if (UPSTREAM_URL) {
      return await fetchVideoFromUpstream(videoId);
    }

    if (!runner) {
      throw new Error('yt-dlp is not available in this container.');
    }

    const cookieArgs = getCookieArgs();
    const url = `https://www.youtube.com/watch?v=${videoId}`;
    const formatSel =
      '18/best[ext=mp4][acodec!=none][vcodec!=none][height<=480]/bestvideo[height<=480][ext=mp4]+bestaudio[ext=m4a]/best[acodec!=none][vcodec!=none][height<=480]/best[acodec!=none][vcodec!=none]/best';

    const attempts = cookieArgs.length > 0
      ? [
          { label: 'cookies-default', extra: [] },
          { label: 'cookies-tv-web', extra: ['--extractor-args', 'youtube:player_client=tv,web'] },
        ]
      : [
          { label: 'default', extra: [] },
          { label: 'tv-mweb', extra: ['--extractor-args', 'youtube:player_client=tv,mweb,web'] },
          { label: 'android-ios', extra: ['--extractor-args', 'youtube:player_client=android_vr,ios,web_embedded'] },
        ];

    let lastStderr = '';

    for (const attempt of attempts) {
      const partPrefix = `${videoId}.part`;
      for (const f of fs.readdirSync(CACHE_DIR)) {
        if (f.startsWith(partPrefix)) {
          try {
            fs.unlinkSync(path.join(CACHE_DIR, f));
          } catch {
            // ignore
          }
        }
      }

      const outTemplate = path.join(CACHE_DIR, `${partPrefix}.%(ext)s`);
      const args = [
        ...runner.baseArgs,
        '--js-runtimes',
        'node',
        '--force-ipv4',
        ...cookieArgs,
        ...attempt.extra,
        '--no-playlist',
        '--no-warnings',
        '-f',
        formatSel,
        ...(cachedHasFfmpeg ? ['--merge-output-format', 'mp4'] : []),
        '-o',
        outTemplate,
        url,
      ];

      const res = await runCommand(runner.cmd, args, 120000);
      const produced = fs
        .readdirSync(CACHE_DIR)
        .filter((f) => f.startsWith(`${partPrefix}.`) && !f.endsWith('.part') && !f.endsWith('.ytdl'))
        .map((f) => path.join(CACHE_DIR, f))
        .find((p) => fs.existsSync(p) && fs.statSync(p).size > 10000);

      if (res.code === 0 && produced) {
        const ext = path.extname(produced).toLowerCase() === '.webm' ? '.webm' : '.mp4';
        const finalPath = path.join(CACHE_DIR, `${videoId}${ext}`);
        fs.renameSync(produced, finalPath);
        lastErrors.delete(videoId);
        return {
          filePath: finalPath,
          contentType: ext === '.webm' ? 'video/webm' : 'video/mp4',
        };
      }

      lastStderr = res.stderr || res.stdout || 'Unknown yt-dlp failure';
      console.error(`[vienna-yt] attempt(${attempt.label}) failed for ${videoId}:`, lastStderr.trim().slice(-400));
    }

    const friendly = summarizeYtError(lastStderr);
    lastErrors.set(videoId, friendly);
    throw new Error(friendly);
  })();

  inFlightDownloads.set(videoId, job);
  try {
    return await job;
  } finally {
    inFlightDownloads.delete(videoId);
  }
}

async function probeUpstreamHealth() {
  if (!UPSTREAM_URL) return { reachable: false, info: null };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4500);
  try {
    const res = await fetch(`${UPSTREAM_URL}/api/yt/health`, {
      headers: getUpstreamHeaders(),
      signal: ctrl.signal,
    });
    if (!res.ok) return { reachable: false, info: null };
    const info = await res.json();
    return { reachable: Boolean(info?.available), info };
  } catch {
    return { reachable: false, info: null };
  } finally {
    clearTimeout(timer);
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
    if (UPSTREAM_URL) {
      const up = await probeUpstreamHealth();
      sendJson(res, 200, {
        available: up.reachable,
        mode: 'upstream-relay',
        upstreamConfigured: true,
        upstreamReachable: up.reachable,
        upstreamRunner: up.info?.runner ?? null,
        upstreamVersion: up.info?.version ?? null,
      });
      return true;
    }

    const runner = await detectRunner();
    const hasCookies = getCookieArgs().length > 0;
    sendJson(res, 200, {
      available: Boolean(runner),
      mode: RELAY_SECRET ? 'pc-relay-host' : 'local',
      runner: runner ? `${runner.cmd} ${runner.baseArgs.join(' ')}`.trim() : null,
      version: cachedRunnerVersion,
      ffmpeg: Boolean(cachedHasFfmpeg),
      cookies: hasCookies,
      cookieSource: activeCookieSource,
    });
    return true;
  }

  if (route === '/api/yt/last-error') {
    const id = extractVideoId(parsed.searchParams.get('id') || '');
    sendJson(res, 200, {
      id,
      error: id ? lastErrors.get(id) || null : null,
      mode: UPSTREAM_URL ? 'upstream-relay' : 'local',
      cookies: getCookieArgs().length > 0,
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

  // Guard protected yt-dlp routes when running as a PC relay host with YT_RELAY_SECRET set
  if (!isAuthorizedRelayRequest(req)) {
    sendJson(res, 401, { error: 'Unauthorized relay request (missing or invalid x-vienna-secret).' });
    return true;
  }

  const videoId = extractVideoId(parsed.searchParams.get('url') || parsed.searchParams.get('id') || '');
  if (!videoId) {
    sendJson(res, 400, { error: 'Please provide a valid YouTube video URL.' });
    return true;
  }

  // ── /api/yt/info ──────────────────────────────────────────
  if (route === '/api/yt/info') {
    if (UPSTREAM_URL) {
      try {
        const upRes = await fetch(
          `${UPSTREAM_URL}/api/yt/info?id=${encodeURIComponent(videoId)}`,
          { headers: getUpstreamHeaders() }
        );
        const body = await upRes.text();
        res.statusCode = upRes.status;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(body);
      } catch {
        sendJson(res, 502, {
          error: 'PC video relay is offline — start your local Vienna PC relay to inspect YouTube links.',
        });
      }
      return true;
    }

    const runner = await detectRunner();
    if (!runner) {
      sendJson(res, 503, { error: 'yt-dlp is not available in this container.' });
      return true;
    }

    const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const result = await runCommand(
      runner.cmd,
      [
        ...runner.baseArgs,
        '--js-runtimes',
        'node',
        '--force-ipv4',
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
      const friendly = summarizeYtError(result.stderr);
      console.error(`[vienna-yt] info failed for ${videoId}:`, result.stderr.trim().slice(-400));
      sendJson(res, 422, { error: friendly });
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

  // ── /api/yt/stream ────────────────────────────────────────
  if (route === '/api/yt/stream') {
    const runner = UPSTREAM_URL ? null : await detectRunner();
    try {
      const { filePath, contentType } = await ensureVideoCached(runner, videoId);
      streamFileWithRanges(req, res, filePath, contentType);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to prepare YouTube video stream.';
      console.error(`[vienna-yt] stream error for ${videoId}:`, message);
      sendJson(res, 500, { error: message });
    }
    return true;
  }

  // ── /api/yt/captions ──────────────────────────────────────
  if (route === '/api/yt/captions') {
    ensureCacheDir();
    const subPrefix = path.join(CACHE_DIR, `${videoId}_sub`);
    const findVtt = () =>
      fs.readdirSync(CACHE_DIR).find((f) => f.startsWith(`${videoId}_sub`) && f.endsWith('.vtt'));

    let vttFile = findVtt();
    if (!vttFile && UPSTREAM_URL) {
      try {
        const upRes = await fetch(
          `${UPSTREAM_URL}/api/yt/captions?id=${encodeURIComponent(videoId)}`,
          { headers: getUpstreamHeaders() }
        );
        if (upRes.ok) {
          const vttText = await upRes.text();
          if (vttText.trim()) {
            const outPath = path.join(CACHE_DIR, `${videoId}_sub.en.vtt`);
            fs.writeFileSync(outPath, vttText, 'utf-8');
            vttFile = `${videoId}_sub.en.vtt`;
          }
        }
      } catch {
        // ignore captions failure
      }
    } else if (!vttFile) {
      const runner = await detectRunner();
      if (runner) {
        const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;
        await runCommand(
          runner.cmd,
          [
            ...runner.baseArgs,
            '--js-runtimes',
            'node',
            '--force-ipv4',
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

if (UPSTREAM_URL) {
  console.log(`[vienna-yt] running in PC-relay proxy mode -> ${UPSTREAM_URL}`);
} else {
  void detectRunner();
  getCookieArgs();
  if (RELAY_SECRET) {
    console.log('[vienna-yt] running in protected PC-relay host mode (YT_RELAY_SECRET enabled)');
  }
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Vienna production server listening on http://0.0.0.0:${PORT}`);
});
