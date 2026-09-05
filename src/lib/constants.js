/**
 * Shared constants. Import these — do not redeclare them in a component.
 *
 * Scope note: this file currently holds only what the v2 feed needs. Constants
 * still duplicated inside Dashboard, Profile and IssueDetail move here when
 * those pages are rewritten in phases 2 and 5.
 */

export const CATEGORIES = [
  'Pothole',
  'Broken Streetlight',
  'Garbage/Waste',
  'Water Leakage',
  'Damaged Road',
  'Encroachment',
  'Sewage',
  'Other',
]

// Forward-only lifecycle. There is no 'open' status: v1's createIssue defaulted
// to it, but no list, filter or label in the app ever recognised the value.
export const STATUSES = ['reported', 'verified', 'in_progress', 'resolved']

export const STATUS_LABELS = {
  reported: 'Reported',
  verified: 'Verified',
  in_progress: 'In Progress',
  resolved: 'Resolved',
}

// ---------------------------------------------------------------------------
// Feed
// ---------------------------------------------------------------------------

/** Rows shown per page. Display-level paging over an already-fetched set. */
export const FEED_PAGE_SIZE = 30

/**
 * Default search radius. Chosen so the candidate set stays small enough to
 * fetch completely, which is what makes the newest-first ordering guarantee
 * real rather than approximate — see src/lib/geo.js.
 */
export const DEFAULT_RADIUS_KM = 5

/** Opt-in wider search. Carries a weaker ordering guarantee; label it in UI. */
export const EXPANDED_RADIUS_KM = 25

/**
 * Hard ceiling on candidates fetched across all geohash bounds for one feed
 * load. Reaching it means the candidate set was not fetched completely, so the
 * ordering guarantee degrades and the UI must say so rather than pretend.
 */
export const CANDIDATE_SAFETY_LIMIT = 500

// ---------------------------------------------------------------------------
// Proximity gates
// ---------------------------------------------------------------------------

// Enforced against a fresh GPS fix when a user acts on an issue. Verifying is
// locality-scale; resolving requires being on-site. These are UX gates only —
// the authoritative check moves server-side in phase 2.
export const VERIFY_RADIUS_KM = 5
export const RESOLVE_RADIUS_KM = 3

/** A fix whose uncertainty exceeds this (km) is too imprecise to trust. */
export const MAX_LOCATION_UNCERTAINTY_KM = 50
