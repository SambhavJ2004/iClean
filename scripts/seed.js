/**
 * Generates synthetic issue data for load testing and baseline measurement.
 *
 * Writes documents in the CURRENT (v1) shape so the existing app can read them.
 * The phase 1 migration will reshape these and add geohashes.
 *
 * Usage:
 *   node scripts/seed.js              generate 5000 issues
 *   node scripts/seed.js --count 500  generate a specific number
 *   node scripts/seed.js --clear      delete all seeded data
 */

import { initializeApp, cert } from 'firebase-admin/app'
import { getFirestore, Timestamp } from 'firebase-admin/firestore'
import { readFileSync } from 'fs'

const serviceAccount = JSON.parse(
  readFileSync(new URL('../serviceAccountKey.json', import.meta.url))
)

initializeApp({ credential: cert(serviceAccount) })
const db = getFirestore()

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const CATEGORIES = [
  'Pothole',
  'Broken Streetlight',
  'Garbage/Waste',
  'Water Leakage',
  'Damaged Road',
  'Encroachment',
  'Sewage',
  'Other',
]

const STATUSES = ['reported', 'verified', 'in_progress', 'resolved']

// share = rough proportion of total issues. Delhi is weighted higher because
// real apps grow city by city rather than uniformly.
const CITIES = [
  { name: 'Delhi',     lat: 28.6139, lng: 77.2090, share: 0.40 },
  { name: 'Mumbai',    lat: 19.0760, lng: 72.8777, share: 0.20 },
  { name: 'Bangalore', lat: 12.9716, lng: 77.5946, share: 0.18 },
  { name: 'Chennai',   lat: 13.0827, lng: 80.2707, share: 0.12 },
  { name: 'Kolkata',   lat: 22.5726, lng: 88.3639, share: 0.10 },
]

const SPREAD_KM = 18       // how far from city centre issues are scattered
const DAYS_BACK = 240      // oldest issue age
const USER_COUNT = 60
const SEED_TAG = 'seed'    // marks generated docs so --clear can find them

const TITLES = {
  'Pothole': ['Deep pothole near bus stop', 'Large pothole on main road', 'Pothole causing traffic'],
  'Broken Streetlight': ['Streetlight not working', 'Dark stretch near park', 'Flickering streetlight'],
  'Garbage/Waste': ['Garbage pile not collected', 'Overflowing bin', 'Waste dumped on roadside'],
  'Water Leakage': ['Pipeline leaking', 'Water wastage near tap', 'Burst pipe flooding road'],
  'Damaged Road': ['Road surface broken', 'Cracked road near junction', 'Road caved in after rain'],
  'Encroachment': ['Footpath blocked by stalls', 'Illegal parking on pavement', 'Shop extended onto road'],
  'Sewage': ['Sewage overflow on street', 'Blocked drain', 'Manhole left open'],
  'Other': ['Damaged public bench', 'Broken signboard', 'Stray construction debris'],
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)]
const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min

function scatter(lat, lng, maxKm) {
  const r = Math.sqrt(Math.random()) * maxKm   // sqrt = even spread over area
  const angle = Math.random() * 2 * Math.PI
  const dLat = (r / 111) * Math.cos(angle)
  const dLng = (r / (111 * Math.cos(lat * Math.PI / 180))) * Math.sin(angle)
  return { lat: lat + dLat, lng: lng + dLng }
}

function weightedCity() {
  let r = Math.random()
  for (const c of CITIES) {
    if (r < c.share) return c
    r -= c.share
  }
  return CITIES[0]
}

function makeUsers() {
  const first = ['Aarav','Diya','Rohan','Ananya','Kabir','Meera','Arjun','Ishita','Vivaan','Sara']
  const last  = ['Sharma','Verma','Patel','Reddy','Nair','Gupta','Singh','Iyer','Bose','Khan']
  return Array.from({ length: USER_COUNT }, (_, i) => ({
    uid: `seed_user_${i}`,
    name: `${pick(first)} ${pick(last)}`,
    photoURL: `https://i.pravatar.cc/150?img=${(i % 70) + 1}`,
  }))
}

function makeIssue(users, index) {
  const city = weightedCity()
  const { lat, lng } = scatter(city.lat, city.lng, SPREAD_KM)
  const category = pick(CATEGORIES)
  const severity = randInt(1, 5)

  const ageDays = Math.floor(Math.pow(Math.random(), 1.6) * DAYS_BACK)
  const createdAt = Timestamp.fromDate(
    new Date(Date.now() - ageDays * 86400000 - randInt(0, 86399) * 1000)
  )

  const reporter = pick(users)

  // older issues are more likely to have progressed
  let status = 'reported'
  const roll = Math.random()
  if (ageDays > 90)      status = roll < 0.55 ? 'resolved' : roll < 0.75 ? 'in_progress' : 'verified'
  else if (ageDays > 30) status = roll < 0.25 ? 'resolved' : roll < 0.55 ? 'verified' : 'reported'
  else if (ageDays > 7)  status = roll < 0.35 ? 'verified' : 'reported'

  const verificationCount =
    status === 'reported' ? randInt(0, 2) : randInt(3, 12)

  const verifiedBy = Array.from(
    { length: verificationCount },
    () => pick(users).uid
  ).filter((v, i, a) => a.indexOf(v) === i)

  const verifications = {}
  verifiedBy.forEach((uid) => {
    verifications[uid] = {
      isNearby: Math.random() < 0.9,
      verifiedAt: new Date(createdAt.toDate().getTime() + randInt(1, 72) * 3600000).toISOString(),
    }
  })

  return {
    title: pick(TITLES[category]),
    description: `${pick(TITLES[category])} reported in ${city.name}. Needs attention from the concerned department.`,
    category,
    severity,
    status,
    imageUrl: `https://picsum.photos/seed/iclean${index}/800/600`,
    location: {
      lat,
      lng,
      address: `Sector ${randInt(1, 90)}, ${city.name}`,
      city: city.name,
    },
    reportedBy: reporter,
    verifiedBy,
    verificationCount: verifiedBy.length,
    verifications,
    aiGenerated: { category, severity, title: pick(TITLES[category]) },
    createdAt,
    updatedAt: createdAt,
    _seed: SEED_TAG,
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

async function seed(count) {
  const users = makeUsers()
  console.log(`Generating ${count} issues...`)

  let written = 0
  while (written < count) {
    const batch = db.batch()
    const size = Math.min(500, count - written)

    for (let i = 0; i < size; i++) {
      batch.set(db.collection('issues').doc(), makeIssue(users, written + i))
    }

    await batch.commit()
    written += size
    process.stdout.write(`\r  ${written}/${count}`)
  }

  console.log('\nDone.')
  printDistribution(count)
}

function printDistribution(count) {
  console.log('\nApproximate distribution:')
  CITIES.forEach((c) => {
    console.log(`  ${c.name.padEnd(10)} ~${Math.round(count * c.share)}`)
  })
}

async function clear() {
  console.log('Deleting seeded issues...')
  let total = 0

  while (true) {
    const snap = await db.collection('issues')
      .where('_seed', '==', SEED_TAG)
      .limit(500)
      .get()

    if (snap.empty) break

    const batch = db.batch()
    snap.docs.forEach((d) => batch.delete(d.ref))
    await batch.commit()

    total += snap.size
    process.stdout.write(`\r  ${total}`)
  }

  console.log(`\nDeleted ${total} documents.`)
}

// ---------------------------------------------------------------------------

const args = process.argv.slice(2)

if (args.includes('--clear')) {
  await clear()
} else {
  const idx = args.indexOf('--count')
  const count = idx !== -1 ? parseInt(args[idx + 1], 10) : 5000
  await seed(count)
}

process.exit(0)
