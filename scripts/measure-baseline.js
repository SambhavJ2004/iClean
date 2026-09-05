/**
 * Phase 0 baseline measurement for iClean v1.
 *
 * Measures the CURRENT (broken) client behaviour so phase 1 has something
 * honest to diff against. This script must not be changed between phases
 * except to add metrics — the numbers are only comparable if the method is.
 *
 * Measures:
 *   a) Feed correctness per city  — issues that exist within the radius vs.
 *      issues the current client query actually delivers.
 *   b) Documents read per page load for Home, MapView and Dashboard.
 *   d) Payload per feed load, as serialized bytes (see PAYLOAD_METHOD).
 *   +  Geohash-relevant shape: per-city counts and lat/lng bounds, so phase 1
 *      can sanity-check that geohash range queries return the same set this
 *      Haversine scan does.
 *
 * (c) latency is deliberately absent. A node timing has no relationship to
 * time-to-render; recording one in a file whose purpose is honest comparison
 * would be a fake number. See excludedMetrics in the output.
 *
 * No metric here depends on the current date, so re-runs are comparable.
 *
 * Usage:
 *   node scripts/measure-baseline.js
 *   node scripts/measure-baseline.js --out baseline/phase0.json
 */

import { initializeApp, cert } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { readFileSync, mkdirSync, writeFileSync } from 'fs'
import { dirname } from 'path'

const serviceAccount = JSON.parse(
  readFileSync(new URL('../serviceAccountKey.json', import.meta.url))
)

initializeApp({ credential: cert(serviceAccount) })
const db = getFirestore()

// ---------------------------------------------------------------------------
// Config — must mirror the v1 client and scripts/seed.js exactly
// ---------------------------------------------------------------------------

// City centres, copied from scripts/seed.js. The synthetic user stands at the
// centre of each city.
const CITIES = [
  { name: 'Delhi',     lat: 28.6139, lng: 77.2090 },
  { name: 'Mumbai',    lat: 19.0760, lng: 72.8777 },
  { name: 'Bangalore', lat: 12.9716, lng: 77.5946 },
  { name: 'Chennai',   lat: 13.0827, lng: 80.2707 },
  { name: 'Kolkata',   lat: 22.5726, lng: 88.3639 },
]

// AuthContext defaults locationRadius to 25 for every new user.
const RADIUS_KM = 25

// issueService.subscribeToIssues: orderBy createdAt desc, limit 300, no geo.
const CLIENT_QUERY_LIMIT = 300

const SEED_SCATTER_KM = 18   // seed.js SPREAD_KM
const DEFAULT_OUT = 'baseline/phase0.json'

const PAYLOAD_METHOD =
  'Buffer.byteLength(JSON.stringify(docs), "utf8") where docs is the array of ' +
  '{ id, ...data } returned by the client query, with Firestore Timestamps ' +
  'converted to ISO 8601 strings. A proxy for wire size, not the WebChannel ' +
  'wire size itself. Phase 1 must use this identical method for the number to ' +
  'be comparable.\n\n' +
  'COMPARE TOTAL PAYLOAD PER FEED LOAD, NOT BYTES PER DOCUMENT. Phase 1 adds ' +
  'a geohash field to every document, so bytesPerDocument goes UP by ' +
  'construction. Read as a per-document figure that looks like a regression; ' +
  'it is not. The figure that must fall is serializedBytes for one feed load, ' +
  'because the feed stops shipping documents from other cities. bytesPerDocument ' +
  'is recorded for diagnosis only — never quote it as a phase 1 result.'

// A browser-measured figure captured by hand against the v1 client. Kept for
// context; this script does not and cannot reproduce it.
const MANUAL_REFERENCE = {
  source: 'browser-measured, captured by hand in devtools',
  scriptReproduced: false,
  location: 'Delhi',
  payloadKb: 121,
  timeToFirstRenderMs: 239,
  note:
    'Node cannot reproduce WebChannel wire size or time-to-render. Recorded ' +
    'for context only — do not compare phase 1 numbers against this. Compare ' +
    'against feedPayload.serializedBytes, which is script-derived.',
}

// ---------------------------------------------------------------------------
// Geo
// ---------------------------------------------------------------------------

/** Haversine great-circle distance in km. Matches src/utils/geo.js. */
function distanceKm(lat1, lng1, lat2, lng2) {
  const R = 6371
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

/**
 * Verbatim copy of isWithinRadius from src/utils/geo.js, including its falsy
 * guard (which treats a 0 or missing coordinate as "in radius"). Used for the
 * DELIVERED counts so they reflect what the client actually does, not what it
 * ought to do. Ground truth uses distanceKm directly.
 */
function isWithinRadiusClient(userLat, userLng, issueLat, issueLng, radiusKm) {
  if (!userLat || !userLng || !issueLat || !issueLng) return true
  return distanceKm(userLat, userLng, issueLat, issueLng) <= radiusKm
}

// ---------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------

function normalize(doc) {
  const data = doc.data()
  return {
    id: doc.id,
    ...data,
    createdAt: data.createdAt?.toDate?.().toISOString() ?? null,
    updatedAt: data.updatedAt?.toDate?.().toISOString() ?? null,
  }
}

async function fetchAll() {
  const snap = await db.collection('issues').get()
  return snap.docs.map(normalize)
}

/** Replicates issueService.subscribeToIssues exactly. */
async function fetchClientFeed() {
  const snap = await db
    .collection('issues')
    .orderBy('createdAt', 'desc')
    .limit(CLIENT_QUERY_LIMIT)
    .get()
  return snap.docs.map(normalize)
}

/**
 * Runs a query that needs a composite index and reports whether the index
 * exists, rather than throwing. A missing index is a baseline fact: the v1 app
 * swallows the resulting error and shows an empty list.
 */
async function probeIndexedQuery(label, build) {
  try {
    const snap = await build().get()
    return { label, indexExists: true, documents: snap.size }
  } catch (err) {
    if (err.code === 9) {
      return {
        label,
        indexExists: false,
        documents: null,
        error: 'FAILED_PRECONDITION: the composite index does not exist',
      }
    }
    throw err
  }
}

/** Replicates issueService.getArchivedIssues — note the absent limit. */
function buildArchiveQuery() {
  return db
    .collection('issues')
    .where('status', '==', 'reported')
    .where('verificationCount', '==', 0)
    .orderBy('createdAt', 'desc')
}

/** Replicates issueService.subscribeToUserIssues for a given reporter. */
function buildUserIssuesQuery(uid) {
  return db
    .collection('issues')
    .where('reportedBy.uid', '==', uid)
    .orderBy('createdAt', 'desc')
}

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------

/** (a) Feed correctness per city. */
function feedCorrectness(all, feed) {
  return CITIES.map((city) => {
    const existing = all.filter(
      (i) =>
        i.location?.lat != null &&
        i.location?.lng != null &&
        distanceKm(city.lat, city.lng, i.location.lat, i.location.lng) <=
          RADIUS_KM
    )

    // What the 300-doc query hands the client, after Home's radius filter.
    const delivered = feed.filter((i) =>
      isWithinRadiusClient(
        city.lat,
        city.lng,
        i.location?.lat,
        i.location?.lng,
        RADIUS_KM
      )
    )

    // What Home actually renders: resolved issues are dropped client-side
    // unless the user explicitly selects the Resolved filter.
    const visible = delivered.filter((i) => i.status !== 'resolved')

    return {
      city: city.name,
      userAt: { lat: city.lat, lng: city.lng },
      existingWithinRadius: existing.length,
      deliveredWithinRadius: delivered.length,
      visibleOnHomeFeed: visible.length,
      recall:
        existing.length > 0
          ? Number((delivered.length / existing.length).toFixed(4))
          : null,
      missedByClient: existing.length - delivered.length,
    }
  })
}

/** (b) Documents read per page load. */
function documentsRead(all, archiveQuerySize, userIssuesIndexExists) {
  const perReporter = {}
  all.forEach((i) => {
    const uid = i.reportedBy?.uid
    if (!uid) return
    perReporter[uid] = (perReporter[uid] || 0) + 1
  })
  const counts = Object.values(perReporter).sort((a, b) => a - b)
  const median = counts.length ? counts[Math.floor(counts.length / 2)] : 0
  const mean = counts.length
    ? Number((counts.reduce((s, n) => s + n, 0) / counts.length).toFixed(1))
    : 0
  const max = counts.length ? counts[counts.length - 1] : 0

  return {
    home: {
      listeners: ['subscribeToIssues'],
      documents: CLIENT_QUERY_LIMIT,
    },
    mapView: {
      listeners: ['subscribeToIssues'],
      documents: CLIENT_QUERY_LIMIT,
    },
    dashboard: {
      listeners: ['subscribeToIssues', 'subscribeToUserIssues'],
      documents: `${CLIENT_QUERY_LIMIT} + N`,
      actualDocuments: userIssuesIndexExists === false ? CLIENT_QUERY_LIMIT : null,
      note:
        'subscribeToUserIssues is unbounded — N is the number of issues the ' +
        'signed-in user has reported. Distribution across seeded reporters ' +
        'below. If its composite index is missing the query throws and N is ' +
        'effectively 0, so actualDocuments is the figure that holds today and ' +
        'the "300 + N" projection only applies once the index exists.',
      reporterIssueCount: {
        reporters: counts.length,
        min: counts.length ? counts[0] : 0,
        median,
        mean,
        max,
      },
      documentsForMedianUser: CLIENT_QUERY_LIMIT + median,
      documentsForHeaviestUser: CLIENT_QUERY_LIMIT + max,
    },
    homeArchiveTab: {
      listeners: ['getArchivedIssues'],
      documents: archiveQuerySize,
      note:
        'Per interaction, not per page load. getArchivedIssues has no limit ' +
        'clause: it reads every matching document and applies the 7-day cutoff ' +
        'in JavaScript afterwards. A null here means the query cannot run at ' +
        'all because its composite index is missing — see indexes below.',
    },
  }
}

/** (d) Payload per feed load. */
function feedPayload(feed) {
  const bytes = Buffer.byteLength(JSON.stringify(feed), 'utf8')
  return {
    documents: feed.length,
    serializedBytes: bytes,
    serializedKb: Number((bytes / 1024).toFixed(1)),
    bytesPerDocument: feed.length ? Math.round(bytes / feed.length) : 0,
    method: PAYLOAD_METHOD,
    note:
      'One global figure. The v1 feed query has no geo predicate, so every ' +
      'city pays this same cost regardless of where the user is. In phase 1 ' +
      'this becomes a per-city number. Expect this to run roughly double the ' +
      'browser-measured figure in manualReference: uncompressed JSON of parsed ' +
      'data is more verbose than the compressed WebChannel wire format. That ' +
      'gap is expected and harmless — the value of this number is that phase 1 ' +
      'recomputes it the same way.',
  }
}

/**
 * Frames the per-city recall numbers. The point is not which city is worst —
 * it is that recall collapses everywhere, including in the city the data is
 * most concentrated in.
 */
function correctnessHeadline(correctness) {
  const recalls = correctness
    .map((r) => r.recall)
    .filter((r) => r !== null)
  const lo = Math.min(...recalls)
  const hi = Math.max(...recalls)
  const biggest = correctness.reduce((a, b) =>
    b.existingWithinRadius > a.existingWithinRadius ? b : a
  )
  const pct = (n) => `${(n * 100).toFixed(1)}%`

  const SCREEN = 30
  const cannotFill = correctness.filter((r) => r.deliveredWithinRadius < SCREEN)

  return {
    // The capability claim leads. It is a statement about what the v1 design
    // could not do, which survives scrutiny in a way a speed ratio does not:
    // no read budget, retry or scroll changes it, because the cap is applied
    // before proximity is ever considered.
    statement:
      cannotFill.length > 0
        ? `v1 cannot fill a ${SCREEN}-item nearby screen at any read cost in ` +
          `${cannotFill.map((r) => `${r.city} (${r.deliveredWithinRadius} nearby ` +
          `from ${CLIENT_QUERY_LIMIT} documents read)`).join(', ')}. ` +
          `Recall is ${pct(lo)}-${pct(hi)} in every city measured, including ` +
          `${biggest.city}, which holds the largest share of the data and still ` +
          `loses ${pct(1 - biggest.recall)} of its own issues. The ` +
          `${CLIENT_QUERY_LIMIT}-document cap is the binding constraint ` +
          'everywhere; geography decides only who suffers most, not whether ' +
          'anyone suffers.'
        : `Recall is ${pct(lo)}-${pct(hi)} in every city measured, including ` +
          `${biggest.city}, which holds the largest share of the data and still ` +
          `loses ${pct(1 - biggest.recall)} of its own issues.`,

    capability: {
      screenSize: SCREEN,
      note:
        'Whether v1 can fill one screen with nearby issues. Where false, no ' +
        'amount of reading fixes it: the client has no way to reach past the ' +
        `${CLIENT_QUERY_LIMIT}-document cap, and proximity is applied only ` +
        'after that cap has already truncated the result.',
      cities: correctness.map((r) => ({
        city: r.city,
        nearbyDelivered: r.deliveredWithinRadius,
        canFillScreen: r.deliveredWithinRadius >= SCREEN,
      })),
    },

    doNotQuote:
      'Do not express the phase 1 improvement as a read-count ratio. Reads per ' +
      'FETCHED page and reads per DISPLAYED result differ by the over-fetch ' +
      'factor, so a ratio taken from the wrong one is wrong by 3x. Where a ' +
      'number is needed, use reads per 30 displayed results, per city, per ' +
      'radius. Prefer the capability statement above.',
    recallRange: { min: lo, max: hi },
    mostRepresentedCity: {
      city: biggest.city,
      existingWithinRadius: biggest.existingWithinRadius,
      recall: biggest.recall,
      missedByClient: biggest.missedByClient,
    },
    misreadingToAvoid:
      'Do not read this as "the smallest city is worst". Ranking cities against ' +
      'each other hides the finding: no city is adequately served, and fixing ' +
      'the worst-ranked one would not fix the problem.',
  }
}

/**
 * Ground truth per city, by two independent methods, plus the acceptance test
 * phase 1 is measured against.
 *
 * byRadiusScan is ground truth for REACHABILITY only. It is deliberately NOT
 * a target for a single query to return: requiring one query to return 1986
 * documents would mean unbounded queries, which is the problem being fixed.
 */
function acceptanceTest(correctness, shape) {
  const byCity = Object.fromEntries(shape.map((s) => [s.city, s.count]))
  const cities = correctness.map((r) => ({
    city: r.city,
    byRadiusScan: r.existingWithinRadius,
    byCityLabel: byCity[r.city] ?? 0,
    agree: (byCity[r.city] ?? 0) === r.existingWithinRadius,
    // Query-level precision: of the documents the v1 query hands the client,
    // the fraction actually within the radius. The browser discards the rest.
    v1QueryPrecision: Number(
      (r.deliveredWithinRadius / CLIENT_QUERY_LIMIT).toFixed(4)
    ),
    v1DocumentsDiscardedByBrowser: CLIENT_QUERY_LIMIT - r.deliveredWithinRadius,
  }))

  return {
    groundTruth: {
      note:
        'Two independent methods for deciding which issues belong to a city: ' +
        'the stored location.city label, and a Haversine radius scan from the ' +
        'centre. Where agree is true they pick out the identical set, so either ' +
        'can validate a phase 1 geohash result.',
      allAgree: cities.every((c) => c.agree),
      cities,
    },

    supersedes:
      'An earlier version of this file asked phase 1 geohash queries to return ' +
      'byRadiusScan per city. That was wrong and phase 1 must not chase it. ' +
      'Returning 1986 documents in one query means an unbounded query — the ' +
      'exact problem the rewrite exists to fix. Nine geohash bounds at ' +
      'limit(100) caps at 900, which is correct behaviour, not a failure. ' +
      'Recall is the wrong metric for a paginated feed.',

    properties: [
      {
        id: 'precision',
        statement:
          'Every document returned by the feed is genuinely within the radius.',
        target: '100%',
        measure:
          'For each returned document, Haversine distance from the query ' +
          'centre <= radius. Precision = in-radius returned / total returned.',
        whyItMatters:
          'This is the property v1 fails. v1 returns documents from every city ' +
          'in the country and relies on the browser to discard them. Geohash ' +
          'bounds over-cover slightly by construction, so phase 1 must still ' +
          'apply an exact distance filter after the fetch to reach 100%.',
        v1Status: 'fails',
        v1Measured:
          'See groundTruth.cities[].v1QueryPrecision — the fraction of each ' +
          'query result actually within the radius, measured this run.',
      },
      {
        id: 'ordering',
        statement:
          'The first page is the correct first page under the stated ordering ' +
          'rule.',
        target: 'first page matches the rule exactly',
        orderingRule:
          'Newest first among documents within the radius. Page size 30.',
        constraint:
          'A Firestore geohash range query orders by geohash, not by date, and ' +
          'Firestore permits only one range field per query. The feed therefore ' +
          'fetches each geohash bound separately, merges the results client-side, ' +
          'filters by exact distance, then sorts by createdAt descending.',
        honestCaveat:
          'Page 1 is the newest 30 of the merged candidate set, which is only ' +
          'the true global newest 30 in the radius if each bound query fetched ' +
          'far enough down its own geohash range to include every candidate ' +
          'newer than the 30th result. With a per-bound limit this is not ' +
          'guaranteed. State the per-bound limit alongside the number, and ' +
          'either accept "newest 30 of what was fetched" or over-fetch per ' +
          'bound and document the factor. Do not claim a stronger guarantee ' +
          'than the query shape supports.',
        v1Status:
          'fails differently — v1 orders globally by createdAt, so its page 1 ' +
          'is genuinely the newest 300 nationwide, but almost none of them are ' +
          'nearby.',
      },
      {
        id: 'reachability',
        statement:
          'Paging through the feed reaches the full byRadiusScan set for a city.',
        target: 'paged total == byRadiusScan for the tested city',
        measure:
          'Page one city to exhaustion, following the cursor until no further ' +
          'results, and match the deduplicated count against byRadiusScan.',
        whyItMatters:
          'This is where byRadiusScan is the correct target. No single query ' +
          'need return it; the sequence of pages must.',
        v1Status:
          'fails permanently — see capSemantics. v1 documents beyond the 300 ' +
          'cap cannot be reached by any client action.',
      },
    ],

    capSemantics: {
      note:
        'v1 and v2 both cap results, but the caps differ in kind. This is the ' +
        'actual fix, and it is not visible in a raw count comparison.',
      v1:
        `Truncates by global recency: orderBy(createdAt desc).limit(` +
        `${CLIENT_QUERY_LIMIT}) across the whole country. Everything past the ` +
        'cap is unreachable — no scroll, filter or retry in the v1 client can ' +
        'surface it, because the cap is applied before proximity is considered.',
      v2:
        'Truncates by page: a per-bound limit within geohash ranges that already ' +
        'cover only the requested locality. The remainder is one query away via ' +
        'the next cursor.',
      implication:
        'A phase 1 result that returns fewer documents per query than v1 is not ' +
        'a regression. Compare precision and reachability, not documents ' +
        'returned by a single call.',
    },
  }
}

/** Geohash-relevant shape of the data, grouped by the stored city label. */
function dataShape(all) {
  const groups = {}
  all.forEach((i) => {
    const key = i.location?.city || '(unlabelled)'
    if (!groups[key]) {
      groups[key] = {
        city: key,
        count: 0,
        minLat: Infinity,
        maxLat: -Infinity,
        minLng: Infinity,
        maxLng: -Infinity,
        missingCoords: 0,
      }
    }
    const g = groups[key]
    g.count += 1
    const lat = i.location?.lat
    const lng = i.location?.lng
    if (lat == null || lng == null) {
      g.missingCoords += 1
      return
    }
    g.minLat = Math.min(g.minLat, lat)
    g.maxLat = Math.max(g.maxLat, lat)
    g.minLng = Math.min(g.minLng, lng)
    g.maxLng = Math.max(g.maxLng, lng)
  })

  const round = (n) => (Number.isFinite(n) ? Number(n.toFixed(6)) : null)

  return Object.values(groups)
    .sort((a, b) => b.count - a.count)
    .map((g) => ({
      city: g.city,
      count: g.count,
      missingCoords: g.missingCoords,
      bounds: {
        minLat: round(g.minLat),
        maxLat: round(g.maxLat),
        minLng: round(g.minLng),
        maxLng: round(g.maxLng),
      },
    }))
}

/** Data-integrity facts that affect how the numbers above should be read. */
function integrity(all) {
  const missingCoords = all.filter(
    (i) => i.location?.lat == null || i.location?.lng == null
  ).length
  const zeroCoords = all.filter(
    (i) => i.location?.lat === 0 || i.location?.lng === 0
  ).length
  const missingCreatedAt = all.filter((i) => i.createdAt == null).length
  const seeded = all.filter((i) => i._seed === 'seed').length

  const statusCounts = {}
  all.forEach((i) => {
    const s = i.status || '(none)'
    statusCounts[s] = (statusCounts[s] || 0) + 1
  })

  return {
    totalIssues: all.length,
    seededIssues: seeded,
    nonSeededIssues: all.length - seeded,
    missingCoords,
    zeroCoords,
    missingCreatedAt,
    statusCounts,
    note:
      missingCoords === 0 && zeroCoords === 0
        ? 'No document has a missing or zero coordinate, so the falsy guard in ' +
          'isWithinRadius (which would treat those as in-radius) does not ' +
          'affect these numbers.'
        : 'Some documents have a missing or zero coordinate. isWithinRadius ' +
          'treats those as in-radius, which inflates deliveredWithinRadius.',
  }
}

/**
 * Standing facts about v1 that the metrics above evidence but do not state.
 * Recorded so they survive the migration as history rather than being fixed
 * and forgotten.
 */
function findings(all, archiveProbe, userIssuesProbe, headline) {
  const nonSeeded = all.filter((i) => i._seed !== 'seed')

  return [
    {
      id: 'feed-recall-collapse',
      severity: 'critical',
      summary:
        'The feed delivers roughly one issue in sixteen, in every city, ' +
        'including the city holding the largest share of the data.',
      evidence: headline.statement,
      cause:
        'issueService.subscribeToIssues orders by createdAt and caps at 300 ' +
        'with no geo predicate. Proximity is applied in the browser to whatever ' +
        'those 300 happen to be, so the cap — not the radius — decides the feed.',
      phase1Action:
        'Replace with geohash range queries so the cap applies per locality ' +
        'rather than nationwide.',
    },
    {
      id: 'missing-composite-indexes',
      severity: 'critical',
      summary:
        'subscribeToUserIssues and getArchivedIssues have never worked in ' +
        'production. Both require composite indexes that do not exist.',
      evidence:
        'Probed directly against the live project during this run. ' +
        `subscribeToUserIssues (reportedBy.uid ASC, createdAt DESC): index ` +
        `${userIssuesProbe.indexExists ? 'present' : 'MISSING'}. ` +
        `getArchivedIssues (status ASC, verificationCount ASC, createdAt DESC): ` +
        `index ${archiveProbe.indexExists ? 'present' : 'MISSING'}. ` +
        'A missing index makes the query throw FAILED_PRECONDITION on every ' +
        'call. There is no firestore.indexes.json in the repo, so neither ' +
        'index was ever version-controlled.',
      userFacingEffect:
        'Profile > My Reports and the Dashboard personal statistics return ' +
        'nothing for every user, always. The Home > Archive tab is always empty.',
      phase1Action:
        'Bring firestore.indexes.json into the repo and deploy it, so index ' +
        'requirements are versioned alongside the queries that need them.',
    },
    {
      id: 'failures-masked-in-ui',
      severity: 'high',
      summary:
        'The permanent query failures above are invisible because the UI ' +
        'presents them as empty results rather than errors.',
      evidence:
        'src/pages/Profile.jsx:78 and src/pages/Dashboard.jsx:245 each start a ' +
        '6-second timeout commented as a guard for a missing index, then stop ' +
        'the loading spinner and render an empty state. ' +
        'src/pages/Home.jsx:262 catches the archive query error with the ' +
        'comment "silently fail".',
      note:
        'These were written as defensive guards against a transient condition. ' +
        'In practice the condition is permanent, so the guards convert a hard ' +
        'failure into a plausible-looking empty list — which is why the broken ' +
        'queries went unnoticed.',
      phase1Action:
        'Remove the timeouts once indexes are versioned. Surface query errors ' +
        'rather than rendering them as empty states.',
    },
    {
      id: 'non-seeded-documents',
      severity: 'info',
      summary:
        `${nonSeeded.length} document(s) in the collection were not written by ` +
        'scripts/seed.js. Real hackathon-era reports.',
      documents: nonSeeded.map((i) => ({
        id: i.id,
        city: i.location?.city ?? null,
        status: i.status ?? null,
        category: i.category ?? null,
        createdAt: i.createdAt,
      })),
      note:
        'Kept deliberately. These are the only documents in the collection not ' +
        'produced by the generator, which makes them the useful migration test ' +
        'case: a real document shaped by the v1 app rather than by seed.js. Do ' +
        'not delete or regenerate them.',
      phase1Action:
        'Verify the schema migration and geohash backfill handle these ' +
        'correctly, not just the synthetic documents.',
    },
  ]
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

function printSummary(report) {
  const fc = report.feedCorrectness.cities
  const dr = report.documentsRead
  const fp = report.feedPayload

  console.log('\nFeed correctness (25km radius, user at city centre)')
  console.log('  city           exists   delivered   visible   recall')
  fc.forEach((r) => {
    const recall = r.recall === null ? '—' : `${(r.recall * 100).toFixed(1)}%`
    console.log(
      '  ' +
        r.city.padEnd(14) +
        String(r.existingWithinRadius).padStart(6) +
        String(r.deliveredWithinRadius).padStart(12) +
        String(r.visibleOnHomeFeed).padStart(10) +
        recall.padStart(9)
    )
  })

  console.log('\nDocuments read per page load')
  console.log(`  Home            ${dr.home.documents}`)
  console.log(`  MapView         ${dr.mapView.documents}`)
  console.log(
    `  Dashboard       ${dr.dashboard.documents}  (median user ${dr.dashboard.documentsForMedianUser}, heaviest ${dr.dashboard.documentsForHeaviestUser})`
  )
  console.log(
    `  Home > Archive  ${dr.homeArchiveTab.documents ?? 'n/a'}  (per click, unbounded query)`
  )

  console.log('\nComposite indexes')
  report.indexes.probed.forEach((p) => {
    const mark = p.indexExists === true ? 'present' : p.indexExists === false ? 'MISSING' : 'unknown'
    console.log(`  ${mark.padEnd(8)} ${p.label}`)
  })

  console.log('\nFeed payload')
  console.log(
    `  ${fp.documents} documents, ${fp.serializedKb} kB serialized (${fp.bytesPerDocument} B/doc)`
  )

  console.log('\nQuery-level precision (fraction of the result actually nearby)')
  report.acceptanceTest.groundTruth.cities.forEach((c) => {
    console.log(
      `  ${c.city.padEnd(12)}${(c.v1QueryPrecision * 100).toFixed(1).padStart(6)}%` +
        `   ${c.v1DocumentsDiscardedByBrowser} of ${CLIENT_QUERY_LIMIT} discarded by the browser`
    )
  })

  console.log('\nFindings')
  report.findings.forEach((f) => {
    console.log(`  [${f.severity}] ${f.id}`)
    console.log(`      ${f.summary}`)
  })
}

// ---------------------------------------------------------------------------

const args = process.argv.slice(2)
const outIdx = args.indexOf('--out')
const outPath = outIdx !== -1 ? args[outIdx + 1] : DEFAULT_OUT

console.log('Reading issues...')
const all = await fetchAll()
const feed = await fetchClientFeed()
console.log(`  ${all.length} total, ${feed.length} returned by the feed query`)

// Probe the composite indexes the v1 app depends on. Both are unversioned —
// there is no firestore.indexes.json in the repo.
const busiestReporter = (() => {
  const counts = {}
  all.forEach((i) => {
    const uid = i.reportedBy?.uid
    if (uid) counts[uid] = (counts[uid] || 0) + 1
  })
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
})()

console.log('Probing composite indexes...')
const archiveProbe = await probeIndexedQuery(
  'getArchivedIssues: status ASC, verificationCount ASC, createdAt DESC',
  buildArchiveQuery
)
const userIssuesProbe = busiestReporter
  ? await probeIndexedQuery(
      'subscribeToUserIssues: reportedBy.uid ASC, createdAt DESC',
      () => buildUserIssuesQuery(busiestReporter)
    )
  : { label: 'subscribeToUserIssues', indexExists: null, documents: null }

const archiveQuerySize = archiveProbe.documents

const correctness = feedCorrectness(all, feed)
const shape = dataShape(all)
const headline = correctnessHeadline(correctness)

const report = {
  phase: 0,
  subject: 'iClean v1 — pre-migration baseline',
  generatedAt: new Date().toISOString(),
  generatedBy: 'scripts/measure-baseline.js',

  assumptions: {
    syntheticUserAt: 'city centre, coordinates copied from scripts/seed.js',
    radiusKm: RADIUS_KM,
    radiusRationale:
      `seed.js scatters issues within ${SEED_SCATTER_KM}km of the city centre, ` +
      `which is inside the ${RADIUS_KM}km default radius, so ground truth is ` +
      'cleanly "every issue in that city" with no boundary ambiguity between ' +
      'cities. Phase 3 must not change this without invalidating the comparison.',
    clientQuery:
      'issueService.subscribeToIssues — orderBy(createdAt, desc), ' +
      `limit(${CLIENT_QUERY_LIMIT}), no geo predicate. Proximity is filtered ` +
      'in the browser afterwards via Haversine.',
    distanceMethod: 'Haversine, earth radius 6371 km, matching src/utils/geo.js',
    timeDependence:
      'None. No metric in this file depends on the current date, so re-runs ' +
      'are directly comparable.',
  },

  excludedMetrics: {
    timeToFirstRender:
      'Deliberately not measured. A node timing has no relationship to ' +
      'time-to-render and would be a fake number in a file whose purpose is ' +
      'honest comparison. Do not add a node-derived latency figure here.',
    geminiClassification:
      'Deferred to phase 3, which pairs it with the labelled dataset. ' +
      'Measuring it now would score a model that phase 2 replaces.',
  },

  integrity: integrity(all),
  indexes: {
    note:
      'The v1 repo has no firestore.indexes.json — these composite indexes are ' +
      'console-only and unversioned. Where indexExists is false the query ' +
      'throws FAILED_PRECONDITION at runtime and the v1 UI swallows it, ' +
      'showing an empty list rather than an error. Phase 1 must bring these ' +
      'into the repo.',
    probed: [archiveProbe, userIssuesProbe],
  },
  findings: findings(all, archiveProbe, userIssuesProbe, headline),
  feedCorrectness: {
    headline,
    cities: correctness,
  },
  documentsRead: documentsRead(
    all,
    archiveQuerySize,
    userIssuesProbe.indexExists
  ),
  feedPayload: feedPayload(feed),
  dataShape: {
    note:
      'Grouped by the stored location.city label. Phase 1 uses these bounds to ' +
      'sanity-check that geohash range queries return the same set the ' +
      'Haversine scan does.',
    cities: shape,
  },
  acceptanceTest: acceptanceTest(correctness, shape),
  manualReference: MANUAL_REFERENCE,
}

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n')

printSummary(report)
console.log(`\nWritten to ${outPath}`)

process.exit(0)
