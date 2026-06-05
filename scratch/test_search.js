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

const source = await db.get('SELECT * FROM m3u_sources WHERE id = 20');
console.log('Source:', source.name);
const url = decryptSecret(source.url);
console.log('URL:', url);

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

try {
  const response = await fetch(url, { headers: { 'user-agent': 'LiveTV/1.0' } });
  const text = await response.text();
  const channels = parseM3u(text, source.id);
  console.log('Total channels parsed:', channels.length);
  
  const searchQ = 't sports';
  const matched = channels.filter(c => {
    const searchText = c.searchText;
    return searchQ.split(/\s+/).every(term => searchText.includes(term));
  });
  console.log(`Matched channels for '${searchQ}':`, matched.map(m => ({ name: m.name, key: m.key })));
} catch (err) {
  console.error('Error fetching playlist:', err);
}
