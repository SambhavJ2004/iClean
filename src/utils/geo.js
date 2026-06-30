export function getDistanceKm(lat1, lng1, lat2, lng2) {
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

export function isWithinRadius(userLat, userLng, issueLat, issueLng, radiusKm) {
  if (!userLat || !userLng || !issueLat || !issueLng) return true
  return getDistanceKm(userLat, userLng, issueLat, issueLng) <= radiusKm
}

// Proximity thresholds (km) enforced against a fresh GPS fix when a user acts
// on an issue. Verifying is locality-scale; resolving requires being on-site.
export const VERIFY_RADIUS_KM = 5
export const RESOLVE_RADIUS_KM = 3
// A fix whose uncertainty exceeds this (km) is too imprecise to trust.
export const MAX_LOCATION_UNCERTAINTY_KM = 50

/**
 * Requests a fresh, high-accuracy location fix (no cache). Resolves to
 * { lat, lng, accuracy } where accuracy is the uncertainty radius in meters.
 * @returns {Promise<{lat:number,lng:number,accuracy:number}>}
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
