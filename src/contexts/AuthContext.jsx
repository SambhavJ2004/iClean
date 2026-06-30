import { createContext, useContext, useEffect, useState } from 'react'
import {
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
  onAuthStateChanged,
} from 'firebase/auth'
import { serverTimestamp } from 'firebase/firestore'
import { auth } from '../services/firebase'
import {
  getUserDoc,
  createOrUpdateUserDoc,
  validateAndUseInviteCode,
} from '../services/issueService'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [userRole, setUserRole] = useState('citizen')
  const [userLocation, setUserLocation] = useState(null)
  const [locationRadius, setLocationRadius] = useState(25)
  const [loading, setLoading] = useState(true)

  // Detect the browser's geolocation, reverse-geocode for a display name,
  // and persist coordinates to the user doc.
  async function detectAndSaveLocation(firebaseUser) {
    if (!navigator.geolocation) return

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const { latitude: lat, longitude: lng } = position.coords

        // Reverse geocode to get city name for display only
        try {
          const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json`
          )
          const data = await res.json()
          const addr = data.address
          const city =
            addr.city ||
            addr.town ||
            addr.village ||
            addr.suburb ||
            addr.municipality ||
            addr.county ||
            'Your Area'

          const locationData = { lat, lng, city }
          setUserLocation(locationData)

          // Persist to Firestore user doc
          await createOrUpdateUserDoc(firebaseUser.uid, {
            detectedLocation: locationData,
            area: city, // keep area for display
          })
        } catch {
          // If reverse geocode fails, still store coords
          const locationData = { lat, lng, city: 'Your Area' }
          setUserLocation(locationData)
          await createOrUpdateUserDoc(firebaseUser.uid, {
            detectedLocation: locationData,
          })
        }
      },
      (err) => {
        console.warn('Location detection failed:', err.message)
      },
      { timeout: 8000, maximumAge: 300000 } // 5 min cache
    )
  }

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        try {
          // Force token refresh to detect deleted users
          await firebaseUser.reload()

          const userDoc = await getUserDoc(firebaseUser.uid)
          if (userDoc) {
            // Existing user — preserve their stored role, do NOT write role back
            setUserRole(userDoc.role || 'citizen')
            setLocationRadius(userDoc.locationRadius || 25)
            if (userDoc.detectedLocation) {
              setUserLocation(userDoc.detectedLocation)
            } else {
              detectAndSaveLocation(firebaseUser)
            }
          } else {
            // New user — set role only on first creation
            await createOrUpdateUserDoc(firebaseUser.uid, {
              name: firebaseUser.displayName,
              email: firebaseUser.email,
              photoURL: firebaseUser.photoURL,
              role: 'citizen',
              createdAt: serverTimestamp(),
            })
            setUserRole('citizen')
            setLocationRadius(25)
            detectAndSaveLocation(firebaseUser)
          }
          setUser(firebaseUser)
        } catch (error) {
          // User was deleted or token invalid
          console.warn('Auth error, signing out:', error.message)
          await auth.signOut()
          setUser(null)
          setUserRole('citizen')
          setUserLocation(null)
        }
      } else {
        setUser(null)
        setUserRole('citizen')
        setUserLocation(null)
        setLocationRadius(25)
      }
      setLoading(false)
    })
    return unsubscribe
  }, [])

  const signInWithGoogle = async (inviteCode = '') => {
    try {
      const provider = new GoogleAuthProvider()
      const result = await signInWithPopup(auth, provider)
      const firebaseUser = result.user

      const existingDoc = await getUserDoc(firebaseUser.uid)

      if (!existingDoc) {
        // New user — check invite code if provided
        let role = 'citizen'
        let codeMessage = null

        if (inviteCode.trim()) {
          const codeResult = await validateAndUseInviteCode(inviteCode)
          if (codeResult.valid) {
            role = codeResult.role
            codeMessage = `Welcome! You have been granted ${role} access.`
          } else {
            codeMessage = codeResult.reason
            // Still create account but as citizen
          }
        }

        await createOrUpdateUserDoc(firebaseUser.uid, {
          name: firebaseUser.displayName,
          email: firebaseUser.email,
          photoURL: firebaseUser.photoURL,
          role,
          createdAt: serverTimestamp(),
        })
        setUserRole(role)

        // Store message to show after login if needed
        if (codeMessage) console.info('Invite code result:', codeMessage)
      } else {
        // Existing user — can upgrade role with valid code
        if (inviteCode.trim() && existingDoc.role !== 'admin') {
          const codeResult = await validateAndUseInviteCode(inviteCode)
          if (codeResult.valid) {
            await createOrUpdateUserDoc(firebaseUser.uid, {
              role: codeResult.role,
            })
            setUserRole(codeResult.role)
          } else {
            setUserRole(existingDoc.role || 'citizen')
            console.warn('Invalid invite code:', codeResult.reason)
          }
        } else {
          setUserRole(existingDoc.role || 'citizen')
        }
      }

      return result
    } catch (error) {
      console.error('signInWithGoogle error:', error)
      throw error
    }
  }

  const signOut = async () => {
    setUserLocation(null)
    return firebaseSignOut(auth)
  }

  const value = {
    user,
    userRole,
    userLocation,
    setUserLocation,
    locationRadius,
    setLocationRadius,
    loading,
    signInWithGoogle,
    signOut,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (context === null) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}

export { AuthContext }
