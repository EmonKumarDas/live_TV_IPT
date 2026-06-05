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

const sources = await db.all('SELECT * FROM m3u_sources');
console.log('Sources found:', sources.map(s => ({ id: s.id, name: s.name })));

for (const source of sources) {
  console.log(`Checking source: ${source.name} (ID: ${source.id})`);
  try {
    const url = decryptSecret(source.url);
    console.log(`URL: ${url}`);
  } catch (e) {
    console.error('Failed to decrypt or read URL', e);
  }
}
