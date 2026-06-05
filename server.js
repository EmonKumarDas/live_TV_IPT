import 'dotenv/config';
import express from 'express';
import session from 'express-session';
import multer from 'multer';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { createServer as createViteServer } from 'vite';
import ffmpegPath from 'ffmpeg-static';
import { open } from 'sqlite';
import sqlite3 from 'sqlite3';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isProduction = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT || 4292);
const dbPath = path.join(__dirname, 'livetv.sqlite');
const uploadDir = path.join(__dirname, 'uploads');
const hlsOutputDir = path.join(__dirname, 'local-hls');
const encryptedPrefix = 'enc:v1:';
const passwordPrefix = 'pw:v1:';
const encryptionKey = getEncryptionKey();

fs.mkdirSync(uploadDir, { recursive: true });
fs.mkdirSync(hlsOutputDir, { recursive: true });

const uploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`);
  },
});

const upload = multer({
  storage: uploadStorage,
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (['logo', 'image'].includes(file.fieldname)) {
      cb(null, file.mimetype.startsWith('image/'));
      return;
    }
    if (['mobileApk', 'tvApk'].includes(file.fieldname)) {
      cb(null, ext === '.apk' || file.mimetype === 'application/vnd.android.package-archive');
      return;
    }
    cb(null, false);
  },
  limits: { fileSize: 500 * 1024 * 1024 },
});

function handleUpload(middleware) {
  return (req, res, next) => {
    middleware(req, res, (error) => {
      if (!error) {
        next();
        return;
      }

      const isMulterError = error instanceof multer.MulterError;
      const message = isMulterError && error.code === 'LIMIT_FILE_SIZE'
        ? 'Uploaded file is too large. Maximum APK size is 500 MB.'
        : isMulterError
          ? `Upload failed: ${error.message}`
          : error.message || 'Upload failed.';
      res.status(400).json({ error: message });
    });
  };
}

const db = await open({ filename: dbPath, driver: sqlite3.Database });

await db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS m3u_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    image_url TEXT NOT NULL,
    event_time TEXT,
    sort_order INTEGER DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS event_channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL,
    source_id INTEGER,
    channel_key TEXT NOT NULL,
    channel_name TEXT NOT NULL,
    logo TEXT,
    group_title TEXT,
    channel_position INTEGER DEFAULT 0,
    stream_url TEXT NOT NULL,
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
    FOREIGN KEY (source_id) REFERENCES m3u_sources(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS upcoming_channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id INTEGER,
    channel_key TEXT NOT NULL,
    channel_name TEXT NOT NULL,
    logo TEXT,
    group_title TEXT,
    channel_position INTEGER DEFAULT 0,
    stream_url TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (source_id) REFERENCES m3u_sources(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS admin_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username_encrypted TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS site_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
`);

const eventColumns = await db.all('PRAGMA table_info(events)');
if (!eventColumns.some((column) => column.name === 'sort_order')) {
  await db.exec('ALTER TABLE events ADD COLUMN sort_order INTEGER DEFAULT 0');
}

await migrateEventChannelSourceNullable();
await migrateEventChannelPosition();
await migratePlaintextSecrets();
await seedAdminUser();
await seedSiteSettings();

const channelCache = new Map();
const channelCacheTtlMs = 10 * 60 * 1000;
const playlistFetchTimeoutMs = 12 * 1000;
const streamTokens = new Map();
const localHlsStreams = new Map();

function getEncryptionKey() {
  const rawKey = process.env.APP_ENCRYPTION_KEY;
  if (!rawKey) {
    throw new Error('APP_ENCRYPTION_KEY is required. Generate a 32-byte base64 key and store it in .env.');
  }

  const base64Key = Buffer.from(rawKey, 'base64');
  if (base64Key.length === 32) return base64Key;

  const hexKey = Buffer.from(rawKey, 'hex');
  if (hexKey.length === 32) return hexKey;

  return crypto.createHash('sha256').update(rawKey).digest();
}

function encryptSecret(value, force = false) {
  const text = String(value || '');
  if (!text || (!force && text.startsWith(encryptedPrefix))) return text;

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${encryptedPrefix}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptSecret(value) {
  const text = String(value || '');
  if (!text || !text.startsWith(encryptedPrefix)) return text;

  const payload = text.slice(encryptedPrefix.length);
  const parts = payload.includes(':')
    ? payload.split(':')
    : [payload.slice(0, 16), payload.slice(16, 40), payload.slice(40)];
  const [ivText, tagText, encryptedText] = parts;
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey, Buffer.from(ivText, 'base64'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(encryptedText, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('base64');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('base64');
  return `${passwordPrefix}${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  const text = String(storedHash || '');
  if (!text.startsWith(passwordPrefix)) return false;

  const [salt, expectedText] = text.slice(passwordPrefix.length).split(':');
  const actual = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(expectedText, 'base64');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

async function seedAdminUser() {
  const existing = await db.get('SELECT id FROM admin_users LIMIT 1');
  if (existing) return;

  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  if (!username || !password) {
    throw new Error('No admin user exists. Set ADMIN_USERNAME and ADMIN_PASSWORD once to bootstrap the database.');
  }

  await db.run(
    'INSERT INTO admin_users (username_encrypted, password_hash) VALUES (?, ?)',
    encryptSecret(username),
    hashPassword(password),
  );
}

async function findAdminUser(username) {
  const admins = await db.all('SELECT * FROM admin_users');
  return admins.find((admin) => safeEqual(decryptSecret(admin.username_encrypted), username)) || null;
}

async function seedSiteSettings() {
  const defaults = {
    siteName: 'LiveTV',
    siteTagline: 'M3U streaming desk',
    logoUrl: '',
    showAllChannels: 'true',
    mobileApkUrl: '',
    mobileApkName: '',
    tvApkUrl: '',
    tvApkName: '',
  };

  for (const [key, value] of Object.entries(defaults)) {
    const existing = await db.get('SELECT key FROM site_settings WHERE key = ?', key);
    if (!existing) {
      await db.run('INSERT INTO site_settings (key, value) VALUES (?, ?)', key, value);
    }
  }
}

async function getSiteSettings() {
  const rows = await db.all('SELECT key, value FROM site_settings');
  const settings = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  return {
    siteName: settings.siteName || 'LiveTV',
    siteTagline: settings.siteTagline || 'M3U streaming desk',
    logoUrl: settings.logoUrl || '',
    showAllChannels: settings.showAllChannels !== 'false',
    mobileApkUrl: settings.mobileApkUrl || '',
    mobileApkName: settings.mobileApkName || '',
    tvApkUrl: settings.tvApkUrl || '',
    tvApkName: settings.tvApkName || '',
  };
}

async function setSiteSetting(key, value) {
  await db.run(
    `INSERT INTO site_settings (key, value, updated_at)
     VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
    key,
    String(value || ''),
  );
}

async function migratePlaintextSecrets() {
  const sources = await db.all('SELECT id, url FROM m3u_sources');
  for (const source of sources) {
    const url = String(source.url || '');
    if (!url.startsWith(encryptedPrefix) || !url.slice(encryptedPrefix.length).includes(':')) {
      await db.run('UPDATE m3u_sources SET url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', encryptSecret(decryptSecret(url), true), source.id);
    }
  }

  const eventChannels = await db.all('SELECT id, stream_url AS streamUrl FROM event_channels');
  for (const channel of eventChannels) {
    const streamUrl = String(channel.streamUrl || '');
    if (!streamUrl.startsWith(encryptedPrefix) || !streamUrl.slice(encryptedPrefix.length).includes(':')) {
      await db.run('UPDATE event_channels SET stream_url = ? WHERE id = ?', encryptSecret(decryptSecret(streamUrl), true), channel.id);
    }
  }

  const upcomingChannels = await db.all('SELECT id, stream_url AS streamUrl FROM upcoming_channels');
  for (const channel of upcomingChannels) {
    const streamUrl = String(channel.streamUrl || '');
    if (!streamUrl.startsWith(encryptedPrefix) || !streamUrl.slice(encryptedPrefix.length).includes(':')) {
      await db.run('UPDATE upcoming_channels SET stream_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', encryptSecret(decryptSecret(streamUrl), true), channel.id);
    }
  }

  const admins = await db.all('SELECT id, username_encrypted AS usernameEncrypted FROM admin_users');
  for (const admin of admins) {
    const username = String(admin.usernameEncrypted || '');
    if (!username.startsWith(encryptedPrefix) || !username.slice(encryptedPrefix.length).includes(':')) {
      await db.run('UPDATE admin_users SET username_encrypted = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', encryptSecret(decryptSecret(username), true), admin.id);
    }
  }
}

async function migrateEventChannelSourceNullable() {
  const columns = await db.all('PRAGMA table_info(event_channels)');
  const sourceColumn = columns.find((column) => column.name === 'source_id');
  if (!sourceColumn?.notnull) return;

  await db.exec(`
    PRAGMA foreign_keys = OFF;
    ALTER TABLE event_channels RENAME TO event_channels_old;
    CREATE TABLE event_channels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL,
      source_id INTEGER,
      channel_key TEXT NOT NULL,
      channel_name TEXT NOT NULL,
      logo TEXT,
      group_title TEXT,
      channel_position INTEGER DEFAULT 0,
      stream_url TEXT NOT NULL,
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
      FOREIGN KEY (source_id) REFERENCES m3u_sources(id) ON DELETE CASCADE
    );
    INSERT INTO event_channels
      (id, event_id, source_id, channel_key, channel_name, logo, group_title, channel_position, stream_url)
    SELECT id, event_id, source_id, channel_key, channel_name, logo, group_title, id, stream_url
    FROM event_channels_old;
    DROP TABLE event_channels_old;
    PRAGMA foreign_keys = ON;
  `);
}

async function migrateEventChannelPosition() {
  const columns = await db.all('PRAGMA table_info(event_channels)');
  if (columns.some((column) => column.name === 'channel_position')) return;

  await db.exec('ALTER TABLE event_channels ADD COLUMN channel_position INTEGER DEFAULT 0');
  const channels = await db.all(
    'SELECT id, event_id AS eventId FROM event_channels ORDER BY event_id ASC, id ASC',
  );
  const counters = new Map();
  for (const channel of channels) {
    const nextPosition = (counters.get(channel.eventId) || 0) + 1;
    counters.set(channel.eventId, nextPosition);
    await db.run('UPDATE event_channels SET channel_position = ? WHERE id = ?', nextPosition, channel.id);
  }
}

function parseAttributes(input) {
  const attrs = {};
  const pattern = /([A-Za-z0-9_-]+)="([^"]*)"/g;
  let match;
  while ((match = pattern.exec(input)) !== null) {
    attrs[match[1]] = match[2];
  }
  return attrs;
}

function parseM3u(text, sourceId) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const channels = [];
  let pending = null;

  for (const line of lines) {
    if (line.startsWith('#EXTINF')) {
      const attrs = parseAttributes(line);
      const commaIndex = line.indexOf(',');
      pending = {
        name: commaIndex >= 0 ? line.slice(commaIndex + 1).trim() : attrs['tvg-name'] || 'Untitled Channel',
        logo: attrs['tvg-logo'] || '',
        groupTitle: attrs['group-title'] || 'Live TV',
      };
    } else if (!line.startsWith('#') && pending) {
      const index = channels.length;
      channels.push({
        id: `${sourceId}-${index}`,
        key: String(index),
        sourceId,
        name: pending.name || `Channel ${index + 1}`,
        logo: pending.logo,
        groupTitle: pending.groupTitle,
        streamUrl: line,
        searchText: `${pending.name || `Channel ${index + 1}`} ${pending.groupTitle}`.toLowerCase(),
      });
      pending = null;
    }
  }

  return channels;
}

async function getSourceChannels(source) {
  const cached = channelCache.get(source.id);
  if (cached?.channels && Date.now() - cached.loadedAt < channelCacheTtlMs) {
    return cached.channels;
  }
  if (cached?.promise) return cached.promise;

  const promise = (async () => {
    const response = await fetch(decryptSecret(source.url), {
      headers: { 'user-agent': 'LiveTV/1.0' },
      signal: AbortSignal.timeout(playlistFetchTimeoutMs),
    });
    if (!response.ok) {
      throw new Error(`M3U source returned ${response.status}`);
    }
    return parseM3u(await response.text(), source.id);
  })();

  channelCache.set(source.id, { loadedAt: Date.now(), promise });

  try {
    const channels = await promise;
    channelCache.set(source.id, { loadedAt: Date.now(), channels });
    return channels;
  } catch (error) {
    if (channelCache.get(source.id)?.promise === promise) channelCache.delete(source.id);
    throw error;
  }
}

function normalizeSearch(value) {
  return String(value || '').trim().toLowerCase();
}

function parseXtreamBlock(input) {
  const text = String(input || '');
  const read = (label) => {
    const pattern = new RegExp(`${label}\\s*:\\s*(.+)`, 'i');
    return text.match(pattern)?.[1]?.trim() || '';
  };
  return {
    name: text.split(/\r?\n/).map((line) => line.trim()).find((line) => line && !/^(host|username|password)\s*:/i.test(line)) || '',
    host: read('Host'),
    username: read('Username'),
    password: read('Password'),
  };
}

function buildXtreamPlaylistUrl({ host, username, password, output = 'ts' }) {
  const cleanHost = String(host || '').trim().replace(/\/+$/, '');
  const cleanUsername = String(username || '').trim();
  const cleanPassword = String(password || '').trim();
  const cleanOutput = String(output || 'ts').trim().toLowerCase() === 'm3u8' ? 'm3u8' : 'ts';

  if (!cleanHost || !cleanUsername || !cleanPassword) {
    throw new Error('Host, username, and password are required.');
  }

  let base;
  try {
    base = new URL(cleanHost);
  } catch {
    throw new Error('Host must be a valid URL, for example http://bosstv.click:8080.');
  }

  if (!['http:', 'https:'].includes(base.protocol)) {
    throw new Error('Host must start with http:// or https://.');
  }

  const playlist = new URL('/get.php', base);
  playlist.searchParams.set('username', cleanUsername);
  playlist.searchParams.set('password', cleanPassword);
  playlist.searchParams.set('type', 'm3u_plus');
  playlist.searchParams.set('output', cleanOutput);
  return playlist.toString();
}

function matchesChannelQuery(channel, q) {
  if (!q) return true;
  const searchText = channel.searchText || `${channel.name} ${channel.groupTitle}`.toLowerCase();
  return q.split(/\s+/).every((term) => searchText.includes(term));
}

function scoreChannelMatch(channel, q) {
  const name = (channel.name || '').toLowerCase();
  const query = q.toLowerCase();

  if (name === query) return 100;
  if (name.startsWith(query)) return 80;
  if (name.includes(query)) return 60;

  const terms = query.split(/\s+/).filter(Boolean);
  if (terms.length === 0) return 0;

  const nameMatchesAll = terms.every((term) => name.includes(term));
  if (nameMatchesAll) return 40;

  const searchText = channel.searchText || `${channel.name} ${channel.groupTitle}`.toLowerCase();
  const searchMatchesAll = terms.every((term) => searchText.includes(term));
  if (searchMatchesAll) return 20;

  return 0;
}

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(String(left));
  const rightBuffer = Buffer.from(String(right));
  if (leftBuffer.length !== rightBuffer.length) return false;
  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function detectPlaybackType(url) {
  const text = String(url || '').toLowerCase();
  if (text.includes('.m3u8')) return 'hls';
  if (/\.(mp4|m4v|mov|webm|ogv|ogg|ts|m2ts|mpegts)(?:$|[?#])/.test(text)) return 'native';
  return 'hls';
}

function publicChannel(channel, extra = {}) {
  const streamUrl = decryptSecret(channel.streamUrl);
  return {
    id: channel.id,
    key: channel.key ?? channel.channelKey,
    sourceId: channel.sourceId,
    sourceName: channel.sourceName || (channel.sourceId == null ? 'Direct Link' : undefined),
    eventChannelId: channel.eventChannelId,
    upcomingChannelId: channel.upcomingChannelId,
    playbackType: detectPlaybackType(streamUrl),
    name: channel.name,
    logo: channel.logo,
    groupTitle: channel.groupTitle,
    position: channel.position ?? channel.channelPosition,
    ...extra,
  };
}

async function resolveChannel(sourceId, key) {
  const source = await db.get('SELECT * FROM m3u_sources WHERE id = ?', Number(sourceId));
  if (!source) return null;
  const channels = await getSourceChannels(source);
  return channels.find((channel) => String(channel.key) === String(key)) || null;
}

function createMediaToken(url) {
  const token = crypto.randomUUID();
  streamTokens.set(token, {
    url,
    expiresAt: Date.now() + 15 * 60 * 1000,
  });
  return `/api/media/${token}`;
}

function readMediaToken(token) {
  const entry = streamTokens.get(token);
  if (!entry || entry.expiresAt < Date.now()) {
    streamTokens.delete(token);
    return null;
  }
  return entry.url;
}

function copyStreamHeader(response, res, name) {
  const value = response.headers.get(name);
  if (value) res.setHeader(name, value);
}

function cleanHlsDirectory(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const file of fs.readdirSync(dir)) {
    fs.rmSync(path.join(dir, file), { force: true, recursive: true });
  }
}

function waitForFile(filePath, timeoutMs = 12000) {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const check = () => {
      fs.stat(filePath, (error, stats) => {
        if (!error && stats.size > 0) {
          resolve(true);
          return;
        }
        if (Date.now() - startedAt >= timeoutMs) {
          resolve(false);
          return;
        }
        setTimeout(check, 300);
      });
    };
    check();
  });
}

function startLocalHlsStream(sourceUrl) {
  if (!ffmpegPath) {
    throw new Error('FFmpeg binary is not available.');
  }

  const id = crypto.createHash('sha256').update(sourceUrl).digest('hex').slice(0, 24);
  const existing = localHlsStreams.get(id);
  if (existing) {
    existing.lastAccessedAt = Date.now();
    return existing;
  }

  const outputDir = path.join(hlsOutputDir, id);
  const outputPath = path.join(outputDir, 'output.m3u8');
  cleanHlsDirectory(outputDir);

  const stream = {
    id,
    sourceUrl,
    outputDir,
    outputPath,
    publicPath: `/local-hls/${id}/output.m3u8`,
    process: null,
    restartTimer: null,
    lastAccessedAt: Date.now(),
  };

  const launch = () => {
    stream.restartTimer = null;
    const args = [
      '-hide_banner',
      '-loglevel', 'warning',
      '-reconnect', '1',
      '-reconnect_streamed', '1',
      '-reconnect_on_network_error', '1',
      '-reconnect_delay_max', '10',
      '-i', sourceUrl,
      '-c', 'copy',
      '-f', 'hls',
      '-hls_time', '6',
      '-hls_list_size', '30',
      '-hls_flags', 'delete_segments',
      outputPath,
    ];
    const child = spawn(ffmpegPath, args, { windowsHide: true });
    stream.process = child;

    child.once('error', (error) => {
      console.warn(`[ffmpeg:${id}] failed to start: ${error.message}`);
    });

    child.stderr.on('data', (chunk) => {
      const message = chunk.toString().trim();
      if (message) console.warn(`[ffmpeg:${id}] ${message}`);
    });

    child.once('exit', (code, signal) => {
      if (localHlsStreams.get(id) !== stream) return;
      stream.process = null;
      console.warn(`[ffmpeg:${id}] exited with code ${code ?? 'none'} signal ${signal ?? 'none'}; restarting in 3s.`);
      stream.restartTimer = setTimeout(launch, 3000);
    });
  };

  localHlsStreams.set(id, stream);
  launch();
  return stream;
}

async function redirectToLocalHls(url, res) {
  const stream = startLocalHlsStream(url);
  const ready = await waitForFile(stream.outputPath);
  if (!ready) {
    res.status(503).send('Local HLS stream is still warming up. Try again shortly.');
    return;
  }
  res.redirect(302, `${stream.publicPath}?v=${Date.now()}`);
}

async function redirectToPlayableUrl(url, res) {
  const text = String(url || '').toLowerCase();
  if (text.includes('.m3u8')) {
    res.redirect(302, createMediaToken(url));
    return;
  }
  await redirectToLocalHls(url, res);
}

async function proxyStreamUrl(url, req, res) {
  const headers = { 'user-agent': 'LiveTV/1.0' };
  if (req.headers.range) headers.range = req.headers.range;
  const response = await fetch(url, { headers, redirect: 'follow' });
  if (!response.ok || !response.body) {
    res.status(response.status || 502).send('Unable to load stream.');
    return;
  }

  const contentType = response.headers.get('content-type') || 'application/octet-stream';
  res.status(response.status);
  res.setHeader('content-type', contentType);
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('access-control-allow-origin', '*');
  copyStreamHeader(response, res, 'accept-ranges');
  copyStreamHeader(response, res, 'content-range');

  if (url.includes('.m3u8') || contentType.includes('mpegurl')) {
    let text = await response.text();
    const base = new URL(url);
    text = text.replace(/^(?!#)(.+)$/gm, (line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('data:')) return line;
      const absolute = new URL(trimmed, base).toString();
      return createMediaToken(absolute);
    });
    res.send(text);
    return;
  }

  copyStreamHeader(response, res, 'content-length');
  Readable.fromWeb(response.body).pipe(res);
}

const app = express();
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
}));
app.use(cors({
  origin: true,
  credentials: true,
}));
app.use((_req, res, next) => {
  res.setHeader('cache-control', 'no-store');
  next();
});
app.use(session({
  name: 'livetv.sid',
  secret: process.env.SESSION_SECRET || (() => {
    throw new Error('SESSION_SECRET is required. Store a long random value in .env.');
  })(),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: false,
    maxAge: 12 * 60 * 60 * 1000,
  },
}));
app.use(express.json({ limit: '1mb' }));
app.use('/uploads', express.static(uploadDir, {
  etag: false,
  lastModified: false,
  setHeaders(res) {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('cross-origin-resource-policy', 'cross-origin');
  },
}));
app.use('/local-hls', express.static(hlsOutputDir, {
  etag: false,
  lastModified: false,
  setHeaders(res) {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('access-control-allow-origin', '*');
  },
}));

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
});

function requireAdmin(req, res, next) {
  if (req.session?.isAdmin) {
    next();
    return;
  }
  res.status(401).json({ error: 'Admin login required.' });
}

app.get('/api/auth/me', (req, res) => {
  res.json({ authenticated: Boolean(req.session?.isAdmin) });
});

app.post('/api/auth/login', loginLimiter, async (req, res) => {
  const username = String(req.body.username || '');
  const password = String(req.body.password || '');
  const admin = await findAdminUser(username);
  if (admin && verifyPassword(password, admin.password_hash)) {
    req.session.isAdmin = true;
    res.json({ authenticated: true });
    return;
  }
  res.status(401).json({ error: 'Invalid username or password.' });
});

app.post('/api/auth/logout', requireAdmin, (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('livetv.sid');
    res.status(204).end();
  });
});

app.get('/api/settings', async (_req, res) => {
  res.json(await getSiteSettings());
});

app.put('/api/settings', requireAdmin, handleUpload(upload.fields([
  { name: 'logo', maxCount: 1 },
  { name: 'mobileApk', maxCount: 1 },
  { name: 'tvApk', maxCount: 1 },
])), async (req, res) => {
  const siteName = String(req.body.siteName || '').trim();
  const siteTagline = String(req.body.siteTagline || '').trim();
  const existing = await getSiteSettings();
  const files = req.files || {};
  const logo = Array.isArray(files.logo) ? files.logo[0] : null;
  const mobileApk = Array.isArray(files.mobileApk) ? files.mobileApk[0] : null;
  const tvApk = Array.isArray(files.tvApk) ? files.tvApk[0] : null;
  const logoUrl = logo ? `/uploads/${logo.filename}` : existing.logoUrl;
  const mobileApkUrl = mobileApk ? `/uploads/${mobileApk.filename}` : existing.mobileApkUrl;
  const mobileApkName = mobileApk ? mobileApk.originalname : existing.mobileApkName;
  const tvApkUrl = tvApk ? `/uploads/${tvApk.filename}` : existing.tvApkUrl;
  const tvApkName = tvApk ? tvApk.originalname : existing.tvApkName;
  const showAllChannels = req.body.showAllChannels === 'on' || req.body.showAllChannels === 'true';

  if (!siteName) {
    res.status(400).json({ error: 'Website name is required.' });
    return;
  }

  await setSiteSetting('siteName', siteName);
  await setSiteSetting('siteTagline', siteTagline);
  await setSiteSetting('logoUrl', logoUrl);
  await setSiteSetting('showAllChannels', showAllChannels ? 'true' : 'false');
  await setSiteSetting('mobileApkUrl', mobileApkUrl);
  await setSiteSetting('mobileApkName', mobileApkName);
  await setSiteSetting('tvApkUrl', tvApkUrl);
  await setSiteSetting('tvApkName', tvApkName);
  res.json(await getSiteSettings());
});

app.get('/api/download/:target', async (req, res) => {
  const settings = await getSiteSettings();
  const target = String(req.params.target || '');
  const isMobile = target === 'mobile-apk';
  const url = isMobile ? settings.mobileApkUrl : target === 'tv-apk' ? settings.tvApkUrl : '';
  const fallbackName = isMobile ? 'LiveTV-Mobile.apk' : 'LiveTV-AndroidTV.apk';
  const displayName = (isMobile ? settings.mobileApkName : settings.tvApkName) || fallbackName;

  if (!url || !url.startsWith('/uploads/')) {
    res.status(404).send('APK file is not available yet.');
    return;
  }

  const filename = path.basename(url);
  const fullPath = path.join(uploadDir, filename);
  if (!fullPath.startsWith(uploadDir) || !fs.existsSync(fullPath)) {
    res.status(404).send('APK file is not available yet.');
    return;
  }

  res.download(fullPath, displayName);
});

app.get('/api/sources', async (req, res) => {
  const rows = await db.all('SELECT id, name, url, updated_at AS updatedAt FROM m3u_sources ORDER BY id');
  const sources = rows.map((source) => ({
    id: source.id,
    name: source.name,
    ...(req.session?.isAdmin ? { url: decryptSecret(source.url) } : {}),
    updatedAt: source.updatedAt,
    hasUrl: Boolean(source.url),
  }));
  res.json(sources);
});

app.post('/api/sources', requireAdmin, async (req, res) => {
  const name = String(req.body.name || '').trim();
  const url = String(req.body.url || '').trim();
  if (!name || !url) {
    res.status(400).json({ error: 'Source name and M3U URL are required.' });
    return;
  }
  const result = await db.run('INSERT INTO m3u_sources (name, url) VALUES (?, ?)', name, encryptSecret(url));
  const source = await db.get('SELECT id, name, updated_at AS updatedAt FROM m3u_sources WHERE id = ?', result.lastID);
  res.status(201).json({ ...source, hasUrl: true });
});

app.post('/api/sources/xtream', requireAdmin, async (req, res) => {
  try {
    const parsed = parseXtreamBlock(req.body.serverText);
    const name = String(req.body.name || parsed.name || '').trim();
    const url = buildXtreamPlaylistUrl({
      host: req.body.host || parsed.host,
      username: req.body.username || parsed.username,
      password: req.body.password || parsed.password,
      output: req.body.output,
    });

    if (!name) {
      res.status(400).json({ error: 'Server name is required.' });
      return;
    }

    const result = await db.run('INSERT INTO m3u_sources (name, url) VALUES (?, ?)', name, encryptSecret(url));
    const source = await db.get('SELECT id, name, updated_at AS updatedAt FROM m3u_sources WHERE id = ?', result.lastID);
    res.status(201).json({ ...source, hasUrl: true });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Unable to add Xtream server.' });
  }
});

app.put('/api/sources/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const name = String(req.body.name || '').trim();
  const url = String(req.body.url || '').trim();
  if (!name) {
    res.status(400).json({ error: 'Source name is required.' });
    return;
  }
  const existing = await db.get('SELECT id FROM m3u_sources WHERE id = ?', id);
  if (!existing) {
    res.status(404).json({ error: 'Source not found.' });
    return;
  }
  if (url) {
    await db.run('UPDATE m3u_sources SET name = ?, url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', name, encryptSecret(url), id);
  } else {
    await db.run('UPDATE m3u_sources SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', name, id);
  }
  channelCache.delete(id);
  const source = await db.get('SELECT id, name, updated_at AS updatedAt FROM m3u_sources WHERE id = ?', id);
  res.json({ ...source, hasUrl: true });
});

app.delete('/api/sources/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  await db.run('DELETE FROM m3u_sources WHERE id = ?', id);
  channelCache.delete(id);
  res.status(204).end();
});

app.get('/api/sources/:id/channels', async (req, res) => {
  try {
    const source = await db.get('SELECT * FROM m3u_sources WHERE id = ?', Number(req.params.id));
    if (!source) {
      res.status(404).json({ error: 'Source not found.' });
      return;
    }
    const limit = Math.min(Number(req.query.limit || 10), 50);
    const offset = Math.max(Number(req.query.offset || 0), 0);
    const q = normalizeSearch(req.query.q);
    const channels = await getSourceChannels(source);
    const filtered = q
      ? channels.filter((channel) => matchesChannelQuery(channel, q))
      : channels;

    res.json({
      source: { id: source.id, name: source.name },
      total: filtered.length,
      channels: filtered.slice(offset, offset + limit).map(publicChannel),
    });
  } catch (error) {
    res.status(502).json({ error: error.message });
  }
});

app.get('/api/channels/search', async (req, res) => {
  try {
    const q = normalizeSearch(req.query.q);
    const sourceId = req.query.sourceId ? Number(req.query.sourceId) : null;
    const limit = Math.min(Number(req.query.limit || 30), 100);
    const sources = sourceId
      ? await db.all('SELECT * FROM m3u_sources WHERE id = ?', sourceId)
      : await db.all('SELECT * FROM m3u_sources ORDER BY id');
    const failedSources = [];

    const sourceResults = await Promise.all(sources.map(async (source) => {
      try {
        const channels = await getSourceChannels(source);
        return {
          source,
          channels: channels
            .map((channel) => ({
              channel,
              score: scoreChannelMatch(channel, q),
            }))
            .filter((item) => item.score > 0),
        };
      } catch (error) {
        return { source, error };
      }
    }));

    const allMatches = [];
    for (const result of sourceResults) {
      if (result.error) {
        failedSources.push(result.source.name);
        console.warn(`[channels/search] skipped source "${result.source.name}": ${result.error.message}`);
        continue;
      }
      for (const item of result.channels) {
        allMatches.push({
          ...item.channel,
          sourceName: result.source.name,
          score: item.score,
        });
      }
    }

    // Sort by match score descending, then by name length ascending to favor shorter matching names
    allMatches.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.name || '').length - (b.name || '').length;
    });

    const results = allMatches.slice(0, limit).map((c) => publicChannel(c));

    if (!results.length && failedSources.length === sources.length && sources.length) {
      res.status(502).json({ error: 'No M3U sources could be loaded. Check the source links and try again.' });
      return;
    }

    if (failedSources.length) res.setHeader('x-skipped-sources', String(failedSources.length));
    res.json(results);
  } catch (error) {
    res.status(502).json({ error: error.message });
  }
});

async function getEvents() {
  const rows = await db.all('SELECT * FROM events ORDER BY sort_order ASC, id DESC');
  const events = [];
  for (const row of rows) {
    const channels = await db.all(
      `SELECT id AS eventChannelId, source_id AS sourceId, channel_key AS channelKey, channel_key AS key,
              channel_name AS name,
              logo, group_title AS groupTitle, channel_position AS channelPosition, stream_url AS streamUrl
       FROM event_channels
       WHERE event_id = ?
       ORDER BY channel_position ASC, id ASC`,
      row.id,
    );
    events.push({
      id: row.id,
      name: row.name,
      imageUrl: row.image_url,
      sortOrder: row.sort_order || 0,
      channels: channels.map((channel) => publicChannel(channel)),
    });
  }
  return events;
}

function parseEventChannels(value) {
  try {
    const channels = JSON.parse(value || '[]');
    return Array.isArray(channels) ? channels : [];
  } catch {
    return [];
  }
}

function normalizeChannelPosition(value, fallbackPosition) {
  const position = Number(value);
  if (Number.isFinite(position) && position > 0) return Math.floor(position);
  return fallbackPosition;
}

async function insertEventChannel(eventId, channel, fallbackPosition = 1) {
  const position = normalizeChannelPosition(channel.position, fallbackPosition);
  const directStreamUrl = String(channel.directStreamUrl || '').trim();
  if (directStreamUrl) {
    const name = String(channel.name || '').trim();
    if (!name) return null;
    return db.run(
      `INSERT INTO event_channels
       (event_id, source_id, channel_key, channel_name, logo, group_title, channel_position, stream_url)
       VALUES (?, NULL, ?, ?, ?, ?, ?, ?)`,
      eventId,
      `direct:${crypto.randomUUID()}`,
      name,
      String(channel.logo || '').trim(),
      String(channel.groupTitle || 'Direct Link').trim(),
      position,
      encryptSecret(directStreamUrl),
    );
  }

  const key = String(channel.key ?? channel.channelKey ?? '');
  const sourceId = Number(channel.sourceId);
  const resolved = await resolveChannel(sourceId, key);
  if (!resolved) {
    throw new Error(`Selected channel "${channel.name || key}" could not be found in its M3U source. Search and add it again.`);
  }
  return db.run(
    `INSERT INTO event_channels
     (event_id, source_id, channel_key, channel_name, logo, group_title, channel_position, stream_url)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    eventId,
    sourceId,
    key,
    String(resolved.name || channel.name),
    resolved.logo || channel.logo || '',
    resolved.groupTitle || channel.groupTitle || '',
    position,
    encryptSecret(resolved.streamUrl),
  );
}

async function replaceEventChannels(eventId, channels) {
  const existingChannels = await db.all('SELECT id, source_id AS sourceId, stream_url AS streamUrl FROM event_channels WHERE event_id = ?', eventId);
  const existingById = new Map(existingChannels.map((channel) => [Number(channel.id), channel]));
  await db.run('DELETE FROM event_channels WHERE event_id = ?', eventId);
  let savedCount = 0;
  for (const [index, channel] of channels.entries()) {
    const existing = existingById.get(Number(channel.eventChannelId));
    const directStreamUrl = String(channel.directStreamUrl || (existing && existing.sourceId == null ? decryptSecret(existing.streamUrl) : '')).trim();
    const result = await insertEventChannel(eventId, {
      ...channel,
      directStreamUrl,
      position: normalizeChannelPosition(channel.position, index + 1),
    }, index + 1);
    if (result) savedCount += 1;
  }
  if (!savedCount) throw new Error('No event channels could be saved. Add at least one valid channel.');
}

async function getUpcomingChannels() {
  const rows = await db.all(
    `SELECT id AS upcomingChannelId, source_id AS sourceId, channel_key AS channelKey, channel_key AS key,
            channel_name AS name,
            logo, group_title AS groupTitle, channel_position AS channelPosition, stream_url AS streamUrl
     FROM upcoming_channels
     ORDER BY channel_position ASC, id ASC`,
  );
  return rows.map((channel) => publicChannel(channel));
}

async function insertUpcomingChannel(channel, fallbackPosition = 1) {
  const position = normalizeChannelPosition(channel.position, fallbackPosition);
  const key = String(channel.key ?? channel.channelKey ?? '');
  const sourceId = Number(channel.sourceId);
  const resolved = await resolveChannel(sourceId, key);
  if (!resolved) {
    throw new Error(`Selected channel "${channel.name || key}" could not be found in its M3U source. Search and add it again.`);
  }

  return db.run(
    `INSERT INTO upcoming_channels
     (source_id, channel_key, channel_name, logo, group_title, channel_position, stream_url)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    sourceId,
    key,
    String(resolved.name || channel.name),
    resolved.logo || channel.logo || '',
    resolved.groupTitle || channel.groupTitle || '',
    position,
    encryptSecret(resolved.streamUrl),
  );
}

async function moveUpcomingChannel(id, nextPosition) {
  const existing = await db.get('SELECT channel_position AS position FROM upcoming_channels WHERE id = ?', id);
  if (!existing) return false;
  const currentPosition = normalizeChannelPosition(existing.position, 1);
  const position = normalizeChannelPosition(nextPosition, currentPosition);
  if (position === currentPosition) return true;

  if (position < currentPosition) {
    await db.run(
      `UPDATE upcoming_channels
       SET channel_position = channel_position + 1
       WHERE id != ? AND channel_position >= ? AND channel_position < ?`,
      id,
      position,
      currentPosition,
    );
  } else {
    await db.run(
      `UPDATE upcoming_channels
       SET channel_position = channel_position - 1
       WHERE id != ? AND channel_position <= ? AND channel_position > ?`,
      id,
      position,
      currentPosition,
    );
  }
  await db.run('UPDATE upcoming_channels SET channel_position = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', position, id);
  return true;
}

app.get('/api/events', async (_req, res) => {
  const events = await getEvents();
  res.json(events);
});

app.get('/api/upcoming-channels', async (_req, res) => {
  const channels = await getUpcomingChannels();
  res.json(channels);
});

app.post('/api/upcoming-channels', requireAdmin, async (req, res) => {
  try {
    const channel = req.body.channel;
    if (!channel || typeof channel !== 'object') {
      res.status(400).json({ error: 'Select a channel to add.' });
      return;
    }

    const count = await db.get('SELECT COUNT(*) AS count FROM upcoming_channels');
    const position = normalizeChannelPosition(req.body.position, Number(count?.count || 0) + 1);
    const key = String(channel.key ?? channel.channelKey ?? '');
    const sourceId = Number(channel.sourceId);
    const duplicate = await db.get(
      'SELECT id FROM upcoming_channels WHERE source_id = ? AND channel_key = ?',
      sourceId,
      key,
    );
    if (duplicate) {
      res.status(409).json({ error: 'This channel is already added to Upcoming.' });
      return;
    }

    await db.run(
      'UPDATE upcoming_channels SET channel_position = channel_position + 1 WHERE channel_position >= ?',
      position,
    );
    const result = await insertUpcomingChannel({ ...channel, position }, position);
    res.status(201).json({ id: result.lastID });
  } catch (error) {
    console.error('[upcoming-channels/create]', error);
    res.status(400).json({ error: error.message || 'Unable to add channel.' });
  }
});

app.put('/api/upcoming-channels/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const existing = await db.get('SELECT * FROM upcoming_channels WHERE id = ?', id);
    if (!existing) {
      res.status(404).json({ error: 'Channel not found.' });
      return;
    }

    const name = String(req.body.name || existing.channel_name).trim();
    const logo = String(req.body.logo ?? existing.logo ?? '').trim();
    const groupTitle = String(req.body.groupTitle ?? existing.group_title ?? '').trim();
    const position = normalizeChannelPosition(req.body.position, existing.channel_position || 1);
    if (!name) {
      res.status(400).json({ error: 'Channel name is required.' });
      return;
    }

    await moveUpcomingChannel(id, position);
    await db.run(
      `UPDATE upcoming_channels
       SET channel_name = ?, logo = ?, group_title = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      name,
      logo,
      groupTitle,
      id,
    );
    res.json({ id });
  } catch (error) {
    console.error('[upcoming-channels/update]', error);
    res.status(400).json({ error: error.message || 'Unable to update channel.' });
  }
});

app.delete('/api/upcoming-channels/:id', requireAdmin, async (req, res) => {
  await db.run('DELETE FROM upcoming_channels WHERE id = ?', Number(req.params.id));
  res.status(204).end();
});

app.post('/api/events', requireAdmin, handleUpload(upload.single('image')), async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const sortOrder = Number(req.body.sortOrder || 0);
    const imageUrl = req.file ? `/uploads/${req.file.filename}` : '';
    const channels = parseEventChannels(req.body.channels);
    if (!name || !imageUrl || channels.length === 0) {
      res.status(400).json({ error: 'Event name, poster image, and at least one channel are required.' });
      return;
    }

    const result = await db.run(
      'INSERT INTO events (name, image_url, sort_order) VALUES (?, ?, ?)',
      name,
      imageUrl,
      sortOrder,
    );
    try {
      await replaceEventChannels(result.lastID, channels);
    } catch (error) {
      await db.run('DELETE FROM events WHERE id = ?', result.lastID);
      throw error;
    }
    res.status(201).json({ id: result.lastID });
  } catch (error) {
    console.error('[events/create]', error);
    res.status(400).json({ error: error.message || 'Unable to save event.' });
  }
});

app.put('/api/events/:id', requireAdmin, handleUpload(upload.single('image')), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const existing = await db.get('SELECT * FROM events WHERE id = ?', id);
    if (!existing) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }
    const name = String(req.body.name || '').trim();
    const sortOrder = Number(req.body.sortOrder || 0);
    const channels = parseEventChannels(req.body.channels);
    const imageUrl = req.file ? `/uploads/${req.file.filename}` : existing.image_url;
    if (!name || !imageUrl || channels.length === 0) {
      res.status(400).json({ error: 'Event name, poster image, and at least one channel are required.' });
      return;
    }

    await db.run(
      'UPDATE events SET name = ?, image_url = ?, sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      name,
      imageUrl,
      sortOrder,
      id,
    );
    await replaceEventChannels(id, channels);
    res.json({ id });
  } catch (error) {
    console.error('[events/update]', error);
    res.status(400).json({ error: error.message || 'Unable to update event.' });
  }
});

app.post('/api/events/:id/channels', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const existing = await db.get('SELECT id FROM events WHERE id = ?', id);
    if (!existing) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }

    const channel = req.body.channel;
    if (!channel || typeof channel !== 'object') {
      res.status(400).json({ error: 'Select a channel to add.' });
      return;
    }

    const existingCount = await db.get('SELECT COUNT(*) AS count FROM event_channels WHERE event_id = ?', id);
    const position = normalizeChannelPosition(req.body.position, Number(existingCount?.count || 0) + 1);
    const key = String(channel.key ?? channel.channelKey ?? '');
    const sourceId = Number(channel.sourceId);
    const duplicate = await db.get(
      'SELECT id FROM event_channels WHERE event_id = ? AND source_id = ? AND channel_key = ?',
      id,
      sourceId,
      key,
    );
    if (duplicate) {
      res.status(409).json({ error: 'This channel is already added to the selected event.' });
      return;
    }

    await db.run(
      'UPDATE event_channels SET channel_position = channel_position + 1 WHERE event_id = ? AND channel_position >= ?',
      id,
      position,
    );
    const result = await insertEventChannel(id, { ...channel, position }, position);
    if (!result) {
      res.status(400).json({ error: 'Unable to add the selected channel.' });
      return;
    }
    res.status(201).json({ id: result.lastID });
  } catch (error) {
    console.error('[events/add-channel]', error);
    res.status(400).json({ error: error.message || 'Unable to add channel to event.' });
  }
});

app.delete('/api/events/:id', requireAdmin, async (req, res) => {
  await db.run('DELETE FROM events WHERE id = ?', Number(req.params.id));
  res.status(204).end();
});

app.get('/api/play/channel/:sourceId/:key', async (req, res) => {
  try {
    const channel = await resolveChannel(req.params.sourceId, req.params.key);
    if (!channel) {
      res.status(404).send('Channel not found.');
      return;
    }
    await redirectToPlayableUrl(channel.streamUrl, res);
  } catch (error) {
    res.status(502).send(error.message);
  }
});

app.get('/api/play/event-channel/:id', async (req, res) => {
  try {
    const channel = await db.get('SELECT stream_url AS streamUrl FROM event_channels WHERE id = ?', Number(req.params.id));
    if (!channel) {
      res.status(404).send('Channel not found.');
      return;
    }
    await redirectToPlayableUrl(decryptSecret(channel.streamUrl), res);
  } catch (error) {
    res.status(502).send(error.message);
  }
});

app.get('/api/play/upcoming-channel/:id', async (req, res) => {
  try {
    const channel = await db.get('SELECT stream_url AS streamUrl FROM upcoming_channels WHERE id = ?', Number(req.params.id));
    if (!channel) {
      res.status(404).send('Channel not found.');
      return;
    }
    await redirectToPlayableUrl(decryptSecret(channel.streamUrl), res);
  } catch (error) {
    res.status(502).send(error.message);
  }
});

app.get('/api/media/:token', async (req, res) => {
  try {
    const url = readMediaToken(req.params.token);
    if (!url) {
      res.status(404).send('Media token expired.');
      return;
    }
    await proxyStreamUrl(url, req, res);
  } catch (error) {
    res.status(502).send(error.message);
  }
});

app.use((error, _req, res, next) => {
  if (!error) {
    next();
    return;
  }
  console.error('[server]', error);
  if (res.headersSent) {
    next(error);
    return;
  }
  res.status(error.status || 500).json({ error: error.message || 'Server error.' });
});

if (isProduction) {
  app.use(express.static(path.join(__dirname, 'dist')));
  app.get('/mobile', (_req, res) => res.sendFile(path.join(__dirname, 'dist', 'mobile.html')));
  app.get('/tv', (_req, res) => res.sendFile(path.join(__dirname, 'dist', 'tv.html')));
  app.get(/.*/, (_req, res) => res.sendFile(path.join(__dirname, 'dist', 'index.html')));
} else {
  const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
}

app.listen(port, '0.0.0.0', () => {
  console.log(`LiveTV running at http://0.0.0.0:${port}`);
});
