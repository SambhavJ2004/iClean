/**
 * Geospatial helpers for the v2 feed.
 *
 * Location queries use coarse-cell EQUALITY (`where in` on a stored geohash
 * prefix), not a geohash range scan. Equality does not consume Firestore's
 * single-range-field budget, so orderBy(createdAt) and limit run server-side.
 * That is what makes newest-first ordering an unconditional guarantee rather
 * than one contingent on fetching every candidate.
 *
 * Measured against the live project with explain({ analyze: true }):
 * readOperations equals the query limit exactly (30 for limit 30, 90 for
 * limit 90) across a 10-cell IN query — the limit applies to the merged
 * stream, not per subquery. Cursor pagination via startAfter returns the true
 * global newest-N in exact order with no repeats or gaps.
 *
 * Distance uses geofire-common so the exact-distance filter and the cells it
 * filters come from one implementation. Verified bit-identical to the
 * haversine the phase 0 baseline was measured with.
 */

import { distanceBetween, geohashForLocation } from 'geofire-common'

export { geohashForLocation }

/** Firestore caps the value list of an `in` filter. */
export const FIRESTORE_IN_LIMIT = 30

/**
 * Geohash prefix lengths that exist as stored, indexed fields:
 * location.geohash5 and location.geohash4. Ordered finest to coarsest.
 *
 * Finer is cheaper per result (tighter cells mean less over-fetch) but needs
 * more cells to cover the same circle. The ladder picks the finest precision
 * whose cell count fits under FIRESTORE_IN_LIMIT.
 */
export const QUERYABLE_PRECISIONS = [5, 4]

/** Approximate geohash cell dimensions in km, [lat, lng], by prefix length. */
const CELL_KM = {
  3: [156, 156],
  4: [19.5, 39.1],
  5: [4.89, 4.89],
  6: [0.61, 1.22],
}

/**
 * Great-circle distance in kilometres.
 */
export function distanceKm(lat1, lng1, lat2, lng2) {
  return distanceBetween([lat1, lng1], [lat2, lng2])
}

/**
 * Strict radius test. Unlike v1's isWithinRadius, a missing or zero coordinate
 * is NOT treated as "in radius" — v1 returned true in that case, which would
 * silently admit uncoordinated documents into a proximity-filtered feed.
 */
export function isWithinRadius(center, point, radiusKm) {
  if (!Number.isFinite(center?.lat) || !Number.isFinite(center?.lng)) return false
  if (!Number.isFinite(point?.lat) || !Number.isFinite(point?.lng)) return false
  return distanceKm(center.lat, center.lng, point.lat, point.lng) <= radiusKm
}

/**
 * Every geohash cell of the given prefix length that intersects the circle.
 *
 * Samples the disc on a grid finer than the cell size and then walks the
 * perimeter, so a cell the circle merely clips is not missed.
 *
 * @param {{lat:number,lng:number}} center
 * @param {number} radiusKm
 * @param {number} precision
 * @returns {string[]}
 */
export function cellsAtPrecision(center, radiusKm, precision) {
  const step = Math.min(...CELL_KM[precision]) / 4
  const toLat = (km) => km / 111
  const toLng = (km, lat) => km / (111 * Math.cos((lat * Math.PI) / 180))
  const cells = new Set()

  for (let dy = -radiusKm; dy <= radiusKm; dy += step) {
    for (let dx = -radiusKm; dx <= radiusKm; dx += step) {
      if (dx * dx + dy * dy > radiusKm * radiusKm) continue
      cells.add(
        geohashForLocation([
          center.lat + toLat(dy),
          center.lng + toLng(dx, center.lat),
        ]).slice(0, precision)
      )
    }
  }
  for (let a = 0; a < 360; a += 1) {
    const r = (a * Math.PI) / 180
    cells.add(
      geohashForLocation([
        center.lat + toLat(radiusKm * Math.sin(r)),
        center.lng + toLng(radiusKm * Math.cos(r), center.lat),
      ]).slice(0, precision)
    )
  }
  return [...cells]
}

/**
 * Picks the query cells for a circle, choosing the finest stored precision
 * whose cell count fits inside Firestore's IN limit.
 *
 * FALLBACK POLICY, decided deliberately rather than discovered in production:
 *
 *   1. Coarsen the precision. A coarser prefix needs strictly fewer cells, so
 *      it keeps the query as ONE `in` filter and the ordering guarantee stays
 *      intact. The cost is more over-fetch, meaning more reads per displayed
 *      result — it degrades cost, never correctness.
 *
 *   2. Never split into sequential IN batches. Firestore would apply the limit
 *      per batch, so merging batches client-side reintroduces exactly the
 *      partial-fetch problem that range scans had: an arbitrary subset rather
 *      than the newest.
 *
 *   3. Never silently shrink the radius. That answers a question the user did
 *      not ask. If no stored precision fits, throw and let the caller decide.
 *
 * Case 3 is unreachable for the two supported radii. Sampled over 500
 * positions across India, including inside the dense city discs, the maximum
 * cell count was 12 at 5km/precision 5 and 10 at 25km/precision 4, against a
 * ceiling of 30. Precision 3 is therefore not stored or indexed — it would be
 * dead weight. If a future radius option changes that, add geohash3 and its
 * composite index before extending QUERYABLE_PRECISIONS.
 *
 * @param {{lat:number,lng:number}} center
 * @param {number} radiusKm
 * @returns {{cells:string[], precision:number, field:string}}
 */
export function cellsForRadius(center, radiusKm) {
  for (const precision of QUERYABLE_PRECISIONS) {
    const cells = cellsAtPrecision(center, radiusKm, precision)
    if (cells.length <= FIRESTORE_IN_LIMIT) {
      return { cells, precision, field: `location.geohash${precision}` }
    }
  }
  const coarsest = QUERYABLE_PRECISIONS[QUERYABLE_PRECISIONS.length - 1]
  throw new Error(
    `No stored geohash precision covers a ${radiusKm}km radius within ` +
      `Firestore IN limit of ${FIRESTORE_IN_LIMIT} cells ` +
      `(precision ${coarsest} needed ` +
      `${cellsAtPrecision(center, radiusKm, coarsest).length}). ` +
      'Reduce the radius or add a coarser stored geohash prefix.'
  )
}

/**
 * Requests a fresh, high-accuracy location fix (no cache).
 * @returns {Promise<{lat:number,lng:number,accuracy:number}>} accuracy in metres
 */
export function getLivePosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Geolocation is not supported by this browser'))
      return
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        }),
      (err) => reject(err),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    )
  })
}
