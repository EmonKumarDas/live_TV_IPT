import { open } from 'sqlite';
import sqlite3 from 'sqlite3';
import 'dotenv/config';
import crypto from 'node:crypto';

const dbPath = './livetv.sqlite';
const db = await open({ filename: dbPath, driver: sqlite3.Database });

const encryptedPrefix = 'enc:v1:';
const encryptionKey = getEncryptionKey();

function getEncryptionKey() {
  const rawKey = process.env.APP_ENCRYPTION_KEY;
  if (!rawKey) throw new Error('No APP_ENCRYPTION_KEY');
  return Buffer.from(rawKey, 'base64');
}

function decryptSecret(value) {
  const text = String(value || '');
  if (!text || !text.startsWith(encryptedPrefix)) return text;

  const payload = text.slice(encryptedPrefix.length);
  const parts = payload.includes(':') ? payload.split(':') : [payload.slice(0, 16), payload.slice(16, 40), payload.slice(40)];
  const [ivText, tagText, encryptedText] = parts;
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey, Buffer.from(ivText, 'base64'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(encryptedText, 'base64')),
    decipher.final(),
  ]).toString('utf8');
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

const sources = await db.all('SELECT * FROM m3u_sources');
const q = 't sports';
const limit = 30;

const sourceResults = await Promise.all(sources.map(async (source) => {
  try {
    const url = decryptSecret(source.url);
    const response = await fetch(url, { headers: { 'user-agent': 'LiveTV/1.0' } });
    const text = await response.text();
    const channels = parseM3u(text, source.id);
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
    console.warn(`Skipped source ${result.source.name}: ${result.error.message}`);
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

allMatches.sort((a, b) => {
  if (b.score !== a.score) return b.score - a.score;
  return (a.name || '').length - (b.name || '').length;
});

const results = allMatches.slice(0, limit);
console.log(`Top ${limit} results:`);
results.forEach((r, idx) => {
  console.log(`${idx + 1}. [Score: ${r.score}] ${r.name} (${r.sourceName})`);
});
