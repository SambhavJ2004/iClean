/**
 * Time formatting and the single canonical definition of "overdue".
 *
 * v1 had three conflicting definitions of overdue and four copies of timeAgo.
 * This file replaces all of them. The definitions it supersedes were:
 *
 *   1. src/pages/Home.jsx:85 (getOverdueStatus)
 *      Status-aware, two tiers: reported >= 3d = overdue; verified or
 *      in_progress >= 7d = escalate. Measured from updatedAt ?? createdAt.
 *
 *   2. src/pages/Dashboard.jsx:288
 *      Any non-resolved issue >= 3d, measured from updatedAt ?? createdAt.
 *      One flat threshold for every status.
 *
 *   3. src/services/gemini.js:198 (generateAreaInsight)
 *      Any non-resolved issue >= 3d, measured from createdAt ONLY.
 *      This made the AI insight text disagree with the dashboard figure it
 *      was summarising, because it ignored subsequent activity.
 *
 * Definition 1 is kept. Rationale:
 *
 *   - Measure from last activity, not from creation. Definition 3 measured
 *     from createdAt, so an issue updated yesterday but filed 100 days ago
 *     read as overdue. That describes the issue's age, not its neglect.
 *
 *   - Keep the thresholds status-aware. Definition 2 applied one threshold to
 *     every status, which treats a freshly reported issue awaiting triage and
 *     a verified issue awaiting municipal action as the same problem. They
 *     have different expected response times, so they get different clocks.
 *
 * Phase 5 sweeps the remaining call sites onto this. The decision is settled
 * here so that sweep is mechanical.
 */

/** Days after which a reported issue has waited too long for triage. */
export const OVERDUE_REPORTED_DAYS = 3

/** Days after which an acknowledged issue has waited too long for action. */
export const OVERDUE_ACTIVE_DAYS = 7

const MS_PER_DAY = 86400000

/**
 * Coerces a Firestore Timestamp, Date or date-like value to a Date.
 * @returns {Date|null}
 */
function toDate(value) {
  if (!value) return null
  if (typeof value.toDate === 'function') return value.toDate()
  const d = value instanceof Date ? value : new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

/**
 * Short relative time label, e.g. "3h ago".
 * @param {import('firebase/firestore').Timestamp|Date|string|number} timestamp
 * @returns {string}
 */
export function timeAgo(timestamp) {
  const date = toDate(timestamp)
  if (!date) return 'Just now'

  const seconds = Math.floor((Date.now() - date.getTime()) / 1000)
  if (seconds < 60) return 'Just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}

/**
 * Whole days since an issue last saw activity. Falls back to creation time
 * for issues that have never been updated.
 * @param {object} issue
 * @returns {number|null} null when the issue carries no usable timestamp.
 */
export function daysSinceActivity(issue) {
  const last = toDate(issue?.updatedAt) ?? toDate(issue?.createdAt)
  if (!last) return null
  return Math.floor((Date.now() - last.getTime()) / MS_PER_DAY)
}

/**
 * The canonical overdue check.
 * @param {object} issue
 * @returns {'overdue'|'escalate'|null}
 */
export function getOverdueStatus(issue) {
  if (!issue || issue.status === 'resolved') return null

  const days = daysSinceActivity(issue)
  if (days === null) return null

  if (issue.status === 'reported') {
    return days >= OVERDUE_REPORTED_DAYS ? 'overdue' : null
  }
  if (issue.status === 'verified' || issue.status === 'in_progress') {
    return days >= OVERDUE_ACTIVE_DAYS ? 'escalate' : null
  }
  return null
}
