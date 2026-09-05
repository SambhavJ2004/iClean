/**
 * Geospatial helpers for the v2 feed.
 *
 * Distance uses geofire-common's implementation rather than a hand-rolled
 * Haversine, so the exact-distance filter and the geohash bounds it filters
 * come from the same library and cannot drift apart.
 */

import {
  distanceBetween,
  geohashForLocation,
  geohashQueryBounds,
} from 'geofire-common'

import { CANDIDATE_SAFETY_LIMIT } from './constants'

export { geohashForLocation }

/**
 * Great-circle distance in kilometres.
 * @returns {number}
 */
export function distanceKm(lat1, lng1, lat2, lng2) {
  return distanceBetween([lat1, lng1], [lat2, lng2])
}

/**
 * Strict radius test. Unlike v1's isWithinRadius, a missing or zero coordinate
 * is NOT treated as "in radius" — v1 returned true in that case, which would
 * silently admit uncoordinated documents into a proximity-filtered feed.
 * @param {{lat:number,lng:number}} center
 * @param {{lat:number,lng:number}} point
 * @param {number} radiusKm
 * @returns {boolean}
 */
export function isWithinRadius(center, point, radiusKm) {
  if (!Number.isFinite(center?.lat) || !Number.isFinite(center?.lng)) return false
  if (!Number.isFinite(point?.lat) || !Number.isFinite(point?.lng)) return false
  return distanceKm(center.lat, center.lng, point.lat, point.lng) <= radiusKm
}

/**
 * Geohash range bounds covering a circle. Each bound is a [start, end] pair to
 * be used as a Firestore range query on location.geohash.
 *
 * Bounds over-cover the circle by construction — they are rectangles in
 * geohash space, not a circle — so callers MUST apply isWithinRadius to the
 * merged results. That exact filter is what delivers the precision property.
 *
 * @param {{lat:number,lng:number}} center
 * @param {number} radiusKm
 * @returns {Array<[string,string]>} typically 4-9 bounds
 */
export function boundsForRadius(center, radiusKm) {
  return geohashQueryBounds([center.lat, center.lng], radiusKm * 1000)
}

/**
 * Per-bound fetch limit derived from the global safety ceiling.
 *
 * The ordering guarantee depends on fetching the candidate set COMPLETELY: a
 * geohash range query orders by geohash, which is arbitrary with respect to
 * date, so a partial fetch returns an arbitrary subset rather than the newest
 * ones. Raising the limit does not converge on the newest — it just returns
 * more of an arbitrary subset. The only way to sort honestly by date is to
 * hold every candidate.
 *
 * So the limit exists purely as a circuit breaker. If it is hit, the set was
 * not fetched completely and the caller must degrade the ordering claim rather
 * than present an approximate order as an exact one.
 *
 * PROVISIONAL. This helper and CANDIDATE_SAFETY_LIMIT belong to the
 * fetch-all-candidates query shape. Measurement against the seeded data shows
 * geohash range bounds over-cover badly at small radii — a 5km query in Delhi
 * sweeps 1121 documents to find 135 — so the fetch-all approach may be
 * replaced before the feed is built. Do not depend on this yet.
 *
 * @param {number} boundCount
 * @returns {number}
 */
export function perBoundLimit(boundCount) {
  return Math.max(1, Math.ceil(CANDIDATE_SAFETY_LIMIT / Math.max(1, boundCount)))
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
