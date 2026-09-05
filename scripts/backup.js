/**
 * Full JSON backup of the issues, users and inviteCodes collections.
 *
 * Run this before any migration. Managed Firestore export needs the Blaze
 * plan, so this is a script.
 *
 * The dump is written OUTSIDE the repository by default. It contains user
 * email addresses and home coordinates, and every JSON path inside the repo is
 * committable — .gitignore only excludes markdown. Keeping it out of the tree
 * means no single `git add -f` can publish it.
 *
 * Resumable on purpose. The Spark plan allows 50k document reads per day and a
 * full dump of this project costs over 5000, so a backup can run out of quota
 * partway. --resume continues into an existing directory and skips collections
 * already written, rather than re-spending reads on work already done.
 *
 * Usage:
 *   node scripts/backup.js
 *   node scripts/backup.js --out <directory>
 *   node scripts/backup.js --resume <backup directory>
 *
 * Exits non-zero when the backup is incomplete, so a migration can gate on it.
 */

import { initializeApp, cert } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'fs'
import { resolve, relative, isAbsolute, dirname } from 'path'
import { fileURLToPath } from 'url'

const serviceAccount = JSON.parse(
  readFileSync(new URL('../serviceAccountKey.json', import.meta.url))
)

initializeApp({ credential: cert(serviceAccount) })
const db = getFirestore()

const DEFAULT_OUT = 'C:/Users/samak/Desktop/QRS/iclean-backups'
const COLLECTIONS = ['issues', 'users', 'inviteCodes']

const args = process.argv.slice(2)
const outIdx = args.indexOf('--out')
const resumeIdx = args.indexOf('--resume')
const resumeDir = resumeIdx !== -1 ? args[resumeIdx + 1] : null
const outDir = outIdx !== -1 ? args[outIdx + 1] : DEFAULT_OUT

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const target = resumeDir ?? `${outDir}/${stamp}`

// Refuse to write a dump containing personal data inside the repository.
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const rel = relative(repoRoot, resolve(target))
if (rel && !rel.startsWith('..') && !isAbsolute(rel)) {
  console.error(
    `Refusing to write a backup inside the repository (${target}).\n` +
      'The dump contains user emails and coordinates, and JSON files here are ' +
      'committable. Pass --out with a path outside the repo.'
  )
  process.exit(1)
}

/** Serializes Firestore values to JSON, preserving Timestamps losslessly. */
function encode(value) {
  if (value === null || value === undefined) return value
  if (typeof value.toDate === 'function') {
    return {
      __type: 'timestamp',
      seconds: value.seconds,
      nanoseconds: value.nanoseconds,
    }
  }
  if (Array.isArray(value)) return value.map(encode)
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encode(v)]))
  }
  return value
}

mkdirSync(target, { recursive: true })

const manifestPath = `${target}/manifest.json`
const manifest = existsSync(manifestPath)
  ? JSON.parse(readFileSync(manifestPath, 'utf8'))
  : {
      takenAt: new Date().toISOString(),
      project: serviceAccount.project_id,
      collections: {},
    }

let complete = true

for (const name of COLLECTIONS) {
  const file = `${target}/${name}.json`

  if (existsSync(file)) {
    const n = JSON.parse(readFileSync(file, 'utf8')).length
    manifest.collections[name] = n
    console.log(`  ${name.padEnd(12)} ${String(n).padStart(5)}  (already present, skipped)`)
    continue
  }

  try {
    const snap = await db.collection(name).get()
    const docs = snap.docs.map((d) => ({ id: d.id, data: encode(d.data()) }))
    writeFileSync(file, JSON.stringify(docs, null, 2) + '\n')
    manifest.collections[name] = docs.length
    console.log(`  ${name.padEnd(12)} ${String(docs.length).padStart(5)}`)
  } catch (err) {
    complete = false
    if (err.code === 8) {
      console.error(
        `\nDaily read quota exhausted before "${name}" could be dumped.\n` +
          'Quota resets daily. Finish this backup with:\n' +
          `  node scripts/backup.js --resume ${target}\n`
      )
      break
    }
    console.error(`\nFailed to dump "${name}": ${err.message}`)
    break
  }
}

manifest.complete = complete
manifest.missing = COLLECTIONS.filter((c) => manifest.collections[c] === undefined)
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')

console.log(`\nBackup directory: ${target}`)
console.log(
  complete
    ? 'Backup complete.'
    : `Backup INCOMPLETE (missing: ${manifest.missing.join(', ')}) — do not migrate until it finishes.`
)
process.exit(complete ? 0 : 1)
