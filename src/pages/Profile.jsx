import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Box,
  Paper,
  Typography,
  Avatar,
  Button,
  Chip,
  Stack,
  CircularProgress,
  Alert,
  Grid,
  Slider,
} from '@mui/material'
import LocationOnIcon from '@mui/icons-material/LocationOn'
import BugReportIcon from '@mui/icons-material/BugReport'
import EmojiEventsIcon from '@mui/icons-material/EmojiEvents'
import AdminPanelSettingsIcon from '@mui/icons-material/AdminPanelSettings'
import VerifiedUserIcon from '@mui/icons-material/VerifiedUser'
import ArrowForwardIosIcon from '@mui/icons-material/ArrowForwardIos'
import Layout from '../components/layout/Layout'
import { useAuth } from '../contexts/AuthContext'
import {
  subscribeToUserIssues,
  createOrUpdateUserDoc,
} from '../services/issueService'

const STATUS_LABELS = {
  reported: 'Reported',
  verified: 'Verified',
  in_progress: 'In Progress',
  resolved: 'Resolved',
}

const STATUS_CHIP_COLORS = {
  reported: 'default',
  verified: 'info',
  in_progress: 'warning',
  resolved: 'success',
}

function timeAgo(timestamp) {
  if (!timestamp) return 'Just now'
  const date =
    typeof timestamp?.toDate === 'function' ? timestamp.toDate() : timestamp
  const seconds = Math.floor((Date.now() - new Date(date).getTime()) / 1000)
  if (seconds < 60) return 'Just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}

export default function Profile() {
  const navigate = useNavigate()
  const {
    user,
    userRole,
    userLocation,
    setUserLocation,
    locationRadius,
    setLocationRadius,
  } = useAuth()

  const [userIssues, setUserIssues] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!user) {
      setLoading(false)
      return
    }

    // Safety timeout in case index is missing
    const timeout = setTimeout(() => setLoading(false), 6000)

    const unsubscribe = subscribeToUserIssues(user.uid, (issues) => {
      setUserIssues(issues)
      setLoading(false)
      clearTimeout(timeout)
    })

    return () => {
      unsubscribe()
      clearTimeout(timeout)
    }
  }, [user])

  const handleDetectLocation = () => {
    if (!navigator.geolocation) {
      alert('Geolocation is not supported by your browser')
      return
    }
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const { latitude: lat, longitude: lng } = position.coords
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
          await createOrUpdateUserDoc(user.uid, {
            detectedLocation: locationData,
            area: city,
          })
        } catch {
          const locationData = { lat, lng, city: 'Your Area' }
          setUserLocation(locationData)
          await createOrUpdateUserDoc(user.uid, {
            detectedLocation: locationData,
          })
        }
      },
      (err) => {
        alert('Could not detect location: ' + err.message)
      }
    )
  }

  const handleRadiusChange = async (value) => {
    setLocationRadius(value)
    await createOrUpdateUserDoc(user.uid, { locationRadius: value })
  }

  const resolvedCount = userIssues.filter(
    (i) => i.status === 'resolved'
  ).length
  const pendingCount = userIssues.length - resolvedCount
  const totalVerifications = userIssues.reduce(
    (s, i) => s + (i.verificationCount || 0),
    0
  )
  const points =
    userIssues.length * 10 + resolvedCount * 15 + totalVerifications * 2

  if (!user) {
    return (
      <Layout>
        <Alert severity="error" sx={{ mt: 3 }}>
          Please sign in to view your profile.
        </Alert>
      </Layout>
    )
  }

  return (
    <Layout>
      {/* Profile card */}
      <Paper elevation={2} sx={{ p: 3, mb: 3, borderRadius: 2 }}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={3}
          alignItems={{ sm: 'center' }}
        >
          <Avatar
            src={user.photoURL}
            sx={{
              width: 80,
              height: 80,
              border: '3px solid',
              borderColor: 'primary.main',
            }}
          />
          <Box flexGrow={1}>
            <Typography variant="h5" fontWeight={700}>
              {user.displayName}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {user.email}
            </Typography>
            <Stack direction="row" spacing={1} sx={{ mt: 1 }} flexWrap="wrap">
              <Chip
                icon={
                  userRole === 'admin' ? (
                    <AdminPanelSettingsIcon />
                  ) : (
                    <VerifiedUserIcon />
                  )
                }
                label={userRole === 'admin' ? 'Admin' : 'Citizen'}
                color={userRole === 'admin' ? 'error' : 'primary'}
                size="small"
              />
              {userLocation && (
                <Chip
                  icon={<LocationOnIcon />}
                  label={`${userLocation.city} · ${locationRadius}km`}
                  variant="outlined"
                  size="small"
                />
              )}
            </Stack>
          </Box>

          <Paper
            sx={{
              p: 2,
              textAlign: 'center',
              bgcolor: 'primary.50',
              borderRadius: 2,
              minWidth: 100,
            }}
          >
            <EmojiEventsIcon sx={{ color: '#f59e0b', fontSize: 36 }} />
            <Typography variant="h4" fontWeight={700} color="#f59e0b">
              {points}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Civic Points
            </Typography>
          </Paper>
        </Stack>
      </Paper>

      {/* Location & radius setting */}
      <Paper variant="outlined" sx={{ p: 2.5, mb: 3, borderRadius: 2 }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
          <LocationOnIcon color="primary" />
          <Typography variant="subtitle1" fontWeight={600}>
            My Location
          </Typography>
        </Stack>

        {!userLocation ? (
          <>
            <Alert severity="info" sx={{ mb: 2 }}>
              Location not detected. Allow location access to personalize your
              experience.
            </Alert>
            <Button
              variant="outlined"
              startIcon={<LocationOnIcon />}
              onClick={handleDetectLocation}
            >
              Detect My Location
            </Button>
          </>
        ) : (
          <Stack spacing={2}>
            <Box sx={{ p: 1.5, bgcolor: 'primary.50', borderRadius: 1.5 }}>
              <Stack direction="row" spacing={1} alignItems="center">
                <LocationOnIcon sx={{ color: 'primary.main', fontSize: 20 }} />
                <Box>
                  <Typography variant="body1" fontWeight={500}>
                    {userLocation.city}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {userLocation.lat.toFixed(4)}, {userLocation.lng.toFixed(4)}
                  </Typography>
                </Box>
              </Stack>
              <Button
                size="small"
                sx={{ mt: 1 }}
                onClick={handleDetectLocation}
              >
                Re-detect Location
              </Button>
            </Box>

            <Box>
              <Stack
                direction="row"
                justifyContent="space-between"
                sx={{ mb: 1 }}
              >
                <Typography variant="body2" fontWeight={500}>
                  Area Radius
                </Typography>
                <Chip
                  label={`${locationRadius} km`}
                  size="small"
                  color="primary"
                />
              </Stack>
              <Slider
                value={locationRadius}
                onChange={(e, val) => handleRadiusChange(val)}
                min={5}
                max={100}
                step={5}
                marks={[
                  { value: 5, label: '5km' },
                  { value: 25, label: '25km' },
                  { value: 50, label: '50km' },
                  { value: 100, label: '100km' },
                ]}
                valueLabelDisplay="auto"
                valueLabelFormat={(v) => `${v}km`}
              />
              <Typography variant="caption" color="text.secondary">
                Issues within {locationRadius}km of your location will appear in
                your feed and dashboard
              </Typography>
            </Box>
          </Stack>
        )}
      </Paper>

      {/* Stats */}
      <Grid container spacing={2} sx={{ mb: 3 }}>
        <Grid item xs={6} sm={3}>
          <Paper
            elevation={1}
            sx={{ p: 2, borderRadius: 2, textAlign: 'center' }}
          >
            <Typography variant="h4" fontWeight={700} color="primary.main">
              {userIssues.length}
            </Typography>
            <Typography variant="body2">Reports Filed</Typography>
          </Paper>
        </Grid>
        <Grid item xs={6} sm={3}>
          <Paper
            elevation={1}
            sx={{ p: 2, borderRadius: 2, textAlign: 'center' }}
          >
            <Typography variant="h4" fontWeight={700} color="success.main">
              {resolvedCount}
            </Typography>
            <Typography variant="body2">Resolved</Typography>
          </Paper>
        </Grid>
        <Grid item xs={6} sm={3}>
          <Paper
            elevation={1}
            sx={{ p: 2, borderRadius: 2, textAlign: 'center' }}
          >
            <Typography variant="h4" fontWeight={700} color="warning.main">
              {pendingCount}
            </Typography>
            <Typography variant="body2">Pending</Typography>
          </Paper>
        </Grid>
        <Grid item xs={6} sm={3}>
          <Paper
            elevation={1}
            sx={{ p: 2, borderRadius: 2, textAlign: 'center' }}
          >
            <Typography variant="h4" fontWeight={700} color="secondary.main">
              {totalVerifications}
            </Typography>
            <Typography variant="body2">Verifications Received</Typography>
          </Paper>
        </Grid>
      </Grid>

      {/* My reports */}
      <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2 }}>
        <Stack
          direction="row"
          justifyContent="space-between"
          alignItems="center"
          sx={{ mb: 2 }}
        >
          <Typography variant="subtitle1" fontWeight={600}>
            My Reports
          </Typography>
          <Button
            size="small"
            variant="contained"
            onClick={() => navigate('/report')}
          >
            + New Report
          </Button>
        </Stack>

        {loading ? (
          <Box textAlign="center" py={2}>
            <CircularProgress />
          </Box>
        ) : userIssues.length === 0 ? (
          <Box textAlign="center" py={3}>
            <BugReportIcon sx={{ fontSize: 48, color: 'grey.400' }} />
            <Typography color="text.secondary" sx={{ mt: 1 }}>
              No reports yet
            </Typography>
          </Box>
        ) : (
          <Stack spacing={1}>
            {userIssues.map((issue) => (
              <Paper
                variant="outlined"
                key={issue.id}
                sx={{
                  p: 1.5,
                  borderRadius: 1.5,
                  cursor: 'pointer',
                  '&:hover': { bgcolor: 'grey.50' },
                }}
                onClick={() => navigate(`/issue/${issue.id}`)}
              >
                <Stack direction="row" alignItems="center" spacing={1.5}>
                  <Box
                    component="img"
                    src={issue.imageUrl}
                    sx={{
                      width: 52,
                      height: 52,
                      objectFit: 'cover',
                      borderRadius: 1,
                      flexShrink: 0,
                    }}
                  />
                  <Box flexGrow={1} sx={{ minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={500} noWrap>
                      {issue.title}
                    </Typography>
                    <Stack
                      direction="row"
                      spacing={0.5}
                      sx={{ mt: 0.5 }}
                      flexWrap="wrap"
                    >
                      <Chip
                        label={STATUS_LABELS[issue.status] || issue.status}
                        size="small"
                        color={STATUS_CHIP_COLORS[issue.status] || 'default'}
                      />
                      <Chip
                        label={issue.category}
                        size="small"
                        variant="outlined"
                        color="primary"
                      />
                    </Stack>
                  </Box>
                  <Stack alignItems="flex-end" flexShrink={0}>
                    <Typography variant="caption" color="text.secondary">
                      {timeAgo(issue.createdAt)}
                    </Typography>
                    <ArrowForwardIosIcon
                      sx={{ fontSize: 12, color: 'text.secondary', mt: 0.5 }}
                    />
                  </Stack>
                </Stack>
              </Paper>
            ))}
          </Stack>
        )}
      </Paper>
    </Layout>
  )
}
