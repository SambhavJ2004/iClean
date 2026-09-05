/**
 * Migrates the issues collection from the v1 shape to the v2 schema, in place.
 *
 * Reshapes rather than re-seeds, so real reports survive. The collection holds
 * one document that scripts/seed.js did not write — a genuine hackathon-era
 * report — and it is processed FIRST as a canary, because it is the only
 * record shaped by the v1 app rather than by the generator.
 *
 * Changes per document:
 *   + location.geohash   precision 10, the full hash
 *   + location.geohash5  5km feed queries
 *   + location.geohash4  25km feed queries
 *   + schemaVersion      2, which is what makes re-runs a no-op
 *   - verifications      the per-user map is dropped; verifiedBy is kept
 *   ~ verificationCount  reconciled to the deduplicated verifiedBy length
 *   ~ status             a legacy 'open' becomes 'reported'
 *   ~ resolutionProof.resolvedAt  ISO string becomes a Firestore Timestamp
 *
 * updatedAt is deliberately NOT touched. It is the clock the overdue rule
 * measures from, so stamping it would make every issue in the database look
 * freshly active and silently reset the entire backlog.
 *
 * Idempotent: a document already at schemaVersion 2 is skipped.
 *
 * Usage:
 *   node scripts/migrate-v2.js --dry-run
 *   node scripts/migrate-v2.js --dry-run --limit 20
 *   node scripts/migrate-v2.js --only 1pV5AI9rmiapL2zVxVV5 --dry-run
 *   node scripts/migrate-v2.js --only 1pV5AI9rmiapL2zVxVV5
 *   node scripts/migrate-v2.js
 *
 * Writes are refused unless a complete backup exists. Pass --backup <dir> to
 * point at one; otherwise the newest directory under the default location is
 * used. --dry-run never writes and so never needs a backup.
 */

import { initializeApp, cert } from 'firebase-admin/app'
import { getFirestore, Timestamp, FieldValue } from 'firebase-admin/firestore'
import { readFileSync, existsSync, readdirSync } from 'fs'
import { geohashForLocation } from 'geofire-common'

const serviceAccount = JSON.parse(
  readFileSync(new URL('../serviceAccountKey.json', import.meta.url))
)

initializeApp({ credential: cert(serviceAccount) })
const db = getFirestore()

const SCHEMA_VERSION = 2
const CANARY_ID = '1pV5AI9rmiapL2zVxVV5'
const BACKUP_ROOT = 'C:/Users/samak/Desktop/QRS/iclean-backups'
const VALID_STATUSES = ['reported', 'verified', 'in_progress', 'resolved']
const BATCH_SIZE = 400

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const value = (name) => {
  const i = args.indexOf(name)
  return i !== -1 ? args[i + 1] : null
}

const dryRun = flag('--dry-run')
const only = value('--only')
const limit = value('--limit') ? parseInt(value('--limit'), 10) : null
const backupDir = value('--backup')

// ---------------------------------------------------------------------------
// Backup gate
// ---------------------------------------------------------------------------

/**
 * Newest COMPLETE backup. Picking merely the newest directory would select an
 * empty or half-written one left behind by a run that hit the read quota, and
 * refuse to migrate while a perfectly good backup sat next to it.
 */
function newestBackup() {
  if (!existsSync(BACKUP_ROOT)) return null
  const complete = readdirSync(BACKUP_ROOT)
    .sort()
    .filter((d) => {
      const m = `${BACKUP_ROOT}/${d}/manifest.json`
      if (!existsSync(m)) return false
      try {
        return JSON.parse(readFileSync(m, "utf8")).complete === true
      } catch {
        return false
      }
    })
  return complete.length ? `${BACKUP_ROOT}/${complete[complete.length - 1]}` : null
}

function assertBackup() {
  const dir = backupDir ?? newestBackup()
  if (!dir) {
    console.error(
      'No backup found. Run scripts/backup.js before migrating.\n' +
        'This rewrites every document in place; there is no undo without one.'
    )
    process.exit(1)
  }
  const manifestPath = `${dir}/manifest.json`
  if (!existsSync(manifestPath)) {
    console.error(`No manifest at ${manifestPath}. Backup is not usable.`)
    process.exit(1)
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (!manifest.complete) {
    const missing = (manifest.missing ?? []).join(', ')
    console.error(
      `Backup at ${dir} is INCOMPLETE (missing: ${missing}).\n` +
        `Finish it first:\n  node scripts/backup.js --resume ${dir}`
    )
    process.exit(1)
  }
  return { dir, manifest }
}

// ---------------------------------------------------------------------------
// Transform
// ---------------------------------------------------------------------------

/**
 * Computes the v2 update for one document.
 * @returns {{updates:object, changes:string[]}|null} null when already migrated
 */
function transform(data) {
  if (data.schemaVersion === SCHEMA_VERSION) return null

  const updates = {}
  const changes = []

  // Geohashes
  const lat = data.location?.lat
  const lng = data.location?.lng
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    const gh = geohashForLocation([lat, lng])
    updates['location.geohash'] = gh
    updates['location.geohash5'] = gh.slice(0, 5)
    updates['location.geohash4'] = gh.slice(0, 4)
    changes.push('geohash')
  } else {
    changes.push('NO_COORDS')
  }

  // Drop the per-user verification map
  if (data.verifications !== undefined) {
    updates.verifications = FieldValue.delete()
    changes.push('drop verifications')
  }

  // Reconcile the counter against the array. v1 incremented the counter
  // unconditionally while arrayUnion deduplicated, so a repeated verification
  // could inflate the count above the number of distinct verifiers.
  const verifiedBy = Array.isArray(data.verifiedBy) ? data.verifiedBy : []
  const distinct = [...new Set(verifiedBy)]
  if (distinct.length !== verifiedBy.length) {
    updates.verifiedBy = distinct
    changes.push('dedupe verifiedBy')
  }
  if (data.verificationCount !== distinct.length) {
    updates.verificationCount = distinct.length
    changes.push('reconcile verificationCount')
  }

  // Legacy status default that no list, filter or label ever recognised
  if (data.status === 'open' || data.status === undefined) {
    updates.status = 'reported'
    changes.push('status -> reported')
  } else if (!VALID_STATUSES.includes(data.status)) {
    changes.push(`UNKNOWN_STATUS ${data.status}`)
  }

  // Timestamps must be Firestore Timestamps, never ISO strings
  const resolvedAt = data.resolutionProof?.resolvedAt
  if (typeof resolvedAt === 'string') {
    const d = new Date(resolvedAt)
    if (!Number.isNaN(d.getTime())) {
      updates['resolutionProof.resolvedAt'] = Timestamp.fromDate(d)
      changes.push('resolvedAt -> Timestamp')
    } else {
      changes.push('BAD_RESOLVED_AT')
    }
  }

  updates.schemaVersion = SCHEMA_VERSION
  return { updates, changes }
}

/** Renders a value for the canary diff without dumping a whole document. */
function show(v) {
  if (v === undefined) return '(absent)'
  if (v && typeof v.toDate === 'function') return v.toDate().toISOString()
  if (v && v._methodName) return '(field deleted)'
  if (Array.isArray(v)) return `[${v.length} items]`
  if (v && typeof v === 'object') return JSON.stringify(v).slice(0, 70)
  return JSON.stringify(v)
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

if (!dryRun) {
  const { dir } = assertBackup()
  console.log(`Backup verified: ${dir}\n`)
}

console.log(dryRun ? 'DRY RUN — nothing will be written\n' : 'APPLYING MIGRATION\n')

let docs
if (only) {
  const snap = await db.collection('issues').doc(only).get()
  if (!snap.exists) {
    console.error(`Document ${only} does not exist.`)
    process.exit(1)
  }
  docs = [snap]
} else {
  const snap = await db.collection('issues').get()
  // Canary first: the one document the generator did not write.
  docs = snap.docs.sort((a, b) =>
    a.id === CANARY_ID ? -1 : b.id === CANARY_ID ? 1 : 0
  )
  if (limit) docs = docs.slice(0, limit)
}

const changeCounts = {}
const flagged = []
const pending = []
let skipped = 0

for (const doc of docs) {
  const data = doc.data()
  const result = transform(data)
  if (!result) {
    skipped++
    continue
  }

  for (const c of result.changes) {
    changeCounts[c] = (changeCounts[c] || 0) + 1
    if (/^[A-Z_]{4,}/.test(c)) flagged.push(`${doc.id}: ${c}`)
  }
  pending.push({ ref: doc.ref, id: doc.id, updates: result.updates })

  if (doc.id === CANARY_ID) {
    console.log(`Canary ${CANARY_ID} — the one non-generated document`)
    console.log(`  location.city   ${show(data.location?.city)}`)
    console.log(`  status          ${show(data.status)}`)
    console.log(`  createdAt       ${show(data.createdAt)}   (not touched)`)
    console.log(`  updatedAt       ${show(data.updatedAt)}   (not touched)`)
    console.log('  --- writes ---')
    for (const [k, v] of Object.entries(result.updates)) {
      console.log(`  ${k.padEnd(28)} ${show(v)}`)
    }
    console.log()
  }
}

console.log(`Documents examined : ${docs.length}`)
console.log(`Already at v2      : ${skipped}`)
console.log(`To migrate         : ${pending.length}`)

if (Object.keys(changeCounts).length) {
  console.log('\nChanges by type:')
  Object.entries(changeCounts)
    .sort((a, b) => b[1] - a[1])
    .forEach(([k, n]) => console.log(`  ${String(n).padStart(5)}  ${k}`))
}

if (flagged.length) {
  console.log(`\nNeeds attention (${flagged.length}):`)
  flagged.slice(0, 20).forEach((f) => console.log(`  ${f}`))
  if (flagged.length > 20) console.log(`  ... and ${flagged.length - 20} more`)
}

if (dryRun) {
  console.log('\nDry run complete. Nothing written.')
  process.exit(0)
}

let written = 0
for (let i = 0; i < pending.length; i += BATCH_SIZE) {
  const batch = db.batch()
  const slice = pending.slice(i, i + BATCH_SIZE)
  slice.forEach((p) => batch.update(p.ref, p.updates))
  await batch.commit()
  written += slice.length
  process.stdout.write(`\r  written ${written}/${pending.length}`)
}

console.log(`\n\nMigrated ${written} documents to schemaVersion ${SCHEMA_VERSION}.`)
console.log('Re-run to confirm idempotency: everything should report "Already at v2".')
process.exit(0)
