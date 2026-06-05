import fs from 'node:fs'
import path from 'node:path'

const target = process.argv[2]
const files = {
  mobile: 'capacitor.mobile.config.ts',
  tv: 'capacitor.tv.config.ts',
}

if (!target || !files[target]) {
  console.error('Usage: node scripts/select-capacitor-config.mjs <mobile|tv>')
  process.exit(1)
}

const root = process.cwd()
fs.copyFileSync(path.join(root, files[target]), path.join(root, 'capacitor.config.ts'))
console.log(`Using ${files[target]}`)
