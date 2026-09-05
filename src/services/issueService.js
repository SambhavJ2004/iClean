import {
  collection,
  doc,
  addDoc,
  getDoc,
  getDocs,
  updateDoc,
  setDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  arrayUnion,
  increment,
} from 'firebase/firestore'
import { db } from './firebase'

const ISSUES = 'issues'

/**
 * Adds a new issue document to the "issues" collection.
 * @param {object} issueData
 * @returns {Promise<string>} The new document id.
 */
export async function createIssue(issueData) {
  const ref = await addDoc(collection(db, ISSUES), {
    ...issueData,
    verifiedBy: issueData.verifiedBy ?? [],
    status: issueData.status ?? 'open',
    createdAt: issueData.createdAt ?? serverTimestamp(),
  })
  return ref.id
}

/**
 * Fetches the most recent issues ordered by createdAt desc (capped at 300).
 * Proximity filtering is handled client-side via the Haversine helper.
 * @returns {Promise<Array<object>>}
 */
export async function getIssues() {
  const q = query(
    collection(db, ISSUES),
    orderBy('createdAt', 'desc'),
    limit(300)
  )
  const snapshot = await getDocs(q)
  return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }))
}

/**
 * Fetches all issues reported by a given user, ordered by createdAt desc.
 * @param {string} uid
 * @returns {Promise<Array<object>>}
 */
export async function getIssuesByUser(uid) {
  const q = query(
    collection(db, ISSUES),
    where('reportedBy.uid', '==', uid),
    orderBy('createdAt', 'desc')
  )
  const snapshot = await getDocs(q)
  return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }))
}

/**
 * Fetches "archived" issues: reported, unverified, and older than 7 days.
 * @returns {Promise<Array<object>>}
 */
export async function getArchivedIssues() {
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

  const q = query(
    collection(db, ISSUES),
    where('status', '==', 'reported'),
    where('verificationCount', '==', 0),
    orderBy('createdAt', 'desc')
  )
  const snapshot = await getDocs(q)
  const issues = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }))

  return issues.filter((issue) => {
    const created = issue.createdAt?.toDate?.()
    return created && created < cutoff
  })
}

/**
 * Fetches a single issue by id.
 * @param {string} id
 * @returns {Promise<object|null>}
 */
export async function getIssueById(id) {
  const snap = await getDoc(doc(db, ISSUES, id))
  if (!snap.exists()) return null
  return { id: snap.id, ...snap.data() }
}

/**
 * Updates the status field on an issue.
 * @param {string} id
 * @param {string} status
 */
export async function updateIssueStatus(id, status) {
  await updateDoc(doc(db, ISSUES, id), { status })
}

/**
 * Adds a userId to an issue's verifiedBy array, increments its count, and
 * records per-user verification metadata (proximity + timestamp).
 * @param {string} issueId
 * @param {string} userId
 * @param {boolean} [isNearby=true]
 */
export async function addVerification(issueId, userId, isNearby = true) {
  const ref = doc(db, ISSUES, issueId)
  await updateDoc(ref, {
    verifiedBy: arrayUnion(userId),
    verificationCount: increment(1),
    [`verifications.${userId}`]: {
      isNearby,
      verifiedAt: new Date().toISOString(),
    },
  })
}

/**
 * Subscribes to all issues reported by a user, ordered by createdAt desc.
 * @param {string} uid
 * @param {(issues: Array<object>) => void} callback
 * @returns {() => void} Unsubscribe function.
 */
export function subscribeToUserIssues(uid, callback) {
  const q = query(
    collection(db, ISSUES),
    where('reportedBy.uid', '==', uid),
    orderBy('createdAt', 'desc')
  )
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
  })
}

/**
 * Subscribes to the most recent issues (capped at 300), ordered by createdAt desc.
 * @param {(issues: Array<object>) => void} callback
 * @returns {() => void} Unsubscribe function.
 */
export function subscribeToIssues(callback) {
  const q = query(
    collection(db, ISSUES),
    orderBy('createdAt', 'desc'),
    limit(300)
  )
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
  })
}

/**
 * Marks an issue resolved and attaches resolution proof metadata.
 * @param {string} issueId
 * @param {object} resolutionData
 */
export async function resolveWithProof(issueId, resolutionData) {
  const ref = doc(db, ISSUES, issueId)
  await updateDoc(ref, {
    status: 'resolved',
    updatedAt: serverTimestamp(),
    resolutionProof: {
      imageUrl: resolutionData.imageUrl,
      aiVerified: resolutionData.aiVerified,
      confidence: resolutionData.confidence,
      reason: resolutionData.reason,
      resolvedBy: resolutionData.resolvedBy,
      resolvedAt: new Date().toISOString(),
    },
  })
}

/**
 * Fetches a user document from the "users" collection.
 * @param {string} uid
 * @returns {Promise<object|null>} The user data with id included, or null.
 */
export async function getUserDoc(uid) {
  const snap = await getDoc(doc(db, 'users', uid))
  if (!snap.exists()) return null
  return { id: snap.id, ...snap.data() }
}

/**
 * Creates or updates a user document. Uses merge:true so a missing role field
 * never overwrites an existing one; role is only set when explicitly passed.
 * @param {string} uid
 * @param {object} userData
 */
export async function createOrUpdateUserDoc(uid, userData) {
  const ref = doc(db, 'users', uid)
  await setDoc(ref, { ...userData, updatedAt: serverTimestamp() }, { merge: true })
}

/**
 * Validates an invite code against the "inviteCodes" collection and, if valid,
 * atomically increments its usage count.
 * @param {string} code
 * @returns {Promise<{valid:boolean,reason?:string,role?:string,codeName?:string}>}
 */
export async function validateAndUseInviteCode(code) {
  if (!code || !code.trim()) return { valid: false, reason: 'No code provided' }

  const normalizedCode = code.trim().toUpperCase()

  // Check Firestore for the code. The security rules deny this read: roles
  // moved to Auth custom claims, so no client is allowed to see the code table.
  // Treat the denial as an invalid code rather than letting it reject, so a
  // user who types a code still completes sign-in as a citizen.
  const ref = doc(db, 'inviteCodes', normalizedCode)
  let snap
  try {
    snap = await getDoc(ref)
  } catch (err) {
    if (err?.code === 'permission-denied') {
      return { valid: false, reason: 'Invite codes are no longer issued' }
    }
    throw err
  }

  if (!snap.exists()) {
    return { valid: false, reason: 'Invalid invite code' }
  }

  const data = snap.data()

  if (!data.active) {
    return { valid: false, reason: 'This code has been deactivated' }
  }

  if (data.maxUses !== -1 && data.usedCount >= data.maxUses) {
    return { valid: false, reason: 'This invite code has reached its usage limit' }
  }

  // Increment usage count atomically
  await updateDoc(ref, {
    usedCount: increment(1),
    lastUsedAt: serverTimestamp(),
  })

  return {
    valid: true,
    role: data.role || 'admin',
    codeName: data.name || normalizedCode,
  }
}

/**
 * Creates an invite code document in the "inviteCodes" collection.
 * @param {object} codeData - { code, name, role, maxUses, createdBy }
 */
export async function createInviteCode(codeData) {
  const ref = doc(db, 'inviteCodes', codeData.code.trim().toUpperCase())
  await setDoc(ref, {
    name: codeData.name || codeData.code,
    role: codeData.role || 'admin',
    maxUses: codeData.maxUses || 1,
    usedCount: 0,
    active: true,
    createdBy: codeData.createdBy,
    createdAt: serverTimestamp(),
    lastUsedAt: null,
  })
}

/**
 * Adds a comment to the issues/{issueId}/comments subcollection.
 * @param {string} issueId
 * @param {object} commentData
 * @returns {Promise<string>} The new comment document id.
 */
export async function addComment(issueId, commentData) {
  const ref = await addDoc(collection(db, ISSUES, issueId, 'comments'), {
    ...commentData,
    createdAt: commentData.createdAt ?? serverTimestamp(),
  })
  return ref.id
}

/**
 * Fetches all comments for an issue, ordered by createdAt asc.
 * @param {string} issueId
 * @returns {Promise<Array<object>>}
 */
export async function getComments(issueId) {
  const q = query(
    collection(db, ISSUES, issueId, 'comments'),
    orderBy('createdAt', 'asc')
  )
  const snapshot = await getDocs(q)
  return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }))
}
