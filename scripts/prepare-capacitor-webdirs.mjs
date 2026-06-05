import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const dist = path.join(root, 'dist')

prepare('mobile.html', 'dist-mobile')
prepare('tv.html', 'dist-tv')

function prepare(entryFile, targetDirName) {
  const target = path.join(root, targetDirName)
  fs.rmSync(target, { recursive: true, force: true })
  fs.cpSync(dist, target, { recursive: true })
  fs.copyFileSync(path.join(dist, entryFile), path.join(target, 'index.html'))
}
