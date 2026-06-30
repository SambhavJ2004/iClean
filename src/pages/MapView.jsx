import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { MapContainer, TileLayer, Marker, Popup, Circle, useMap } from 'react-leaflet'
import L from 'leaflet'
import {
  Box,
  Typography,
  Chip,
  CircularProgress,
  Paper,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Avatar,
  Button,
  Switch,
  FormControlLabel,
} from '@mui/material'
import LocationOnIcon from '@mui/icons-material/LocationOn'
import MyLocationIcon from '@mui/icons-material/MyLocation'
import Layout from '../components/layout/Layout'
import { subscribeToIssues } from '../services/issueService'
import { useAuth } from '../contexts/AuthContext'
import { isWithinRadius } from '../utils/geo'

// Fix Leaflet's default marker icon paths (broken under bundlers).
delete L.Icon.Default.prototype._getIconUrl
L.Icon.Default.mergeOptions({
  iconRetinaUrl:
    'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png',
  iconUrl:
    'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png',
  shadowUrl:
    'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png',
})

const STATUS_COLORS = {
  reported: '#f44336',
  verified: '#2196f3',
  in_progress: '#ff9800',
  resolved: '#4caf50',
}

const STATUS_LABELS = {
  reported: 'Reported',
  verified: 'Verified',
  in_progress: 'In Progress',
  resolved: 'Resolved',
}

const STATUS_CHIP_COLORS = {
  reported: 'error',
  verified: 'info',
  in_progress: 'warning',
  resolved: 'success',
}

function createColoredIcon(color) {
  return L.divIcon({
    html: `<div style="
      width: 28px; height: 28px;
      background: ${color};
      border: 3px solid white;
      border-radius: 50% 50% 50% 0;
      transform: rotate(-45deg);
      box-shadow: 0 2px 6px rgba(0,0,0,0.3);
    "></div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 28],
    popupAnchor: [0, -30],
    className: '',
  })
}

function RecenterMap({ center }) {
  const map = useMap()
  useEffect(() => {
    map.setView(center, 13)
  }, [center])
  return null
}

export default function MapView() {
  const navigate = useNavigate()
  const { userLocation, locationRadius } = useAuth()

  const [issues, setIssues] = useState([])
  const [loading, setLoading] = useState(true)
  const [selectedStatus, setSelectedStatus] = useState('All')
  const [myAreaOnly, setMyAreaOnly] = useState(false)

  useEffect(() => {
    setLoading(true)
    const unsubscribe = subscribeToIssues((fetched) => {
      setIssues(fetched)
      setLoading(false)
    })
    return () => unsubscribe()
  }, [])

  // Only show "fresh" issues: active ones always, reported ones only while
  // verified or recent (<= 14 days). Resolved issues are hidden from the map.
  const displayIssues = issues.filter((issue) => {
    if (issue.location?.lat == null || issue.location?.lng == null) return false
    if (issue.status === 'resolved') return false
    if (['verified', 'in_progress'].includes(issue.status)) {
      return true
    }
    if (issue.status === 'reported') {
      if ((issue.verificationCount || 0) > 0) return true
      const days = issue.createdAt?.toDate
        ? Math.floor(
            (new Date() - issue.createdAt.toDate()) / (1000 * 60 * 60 * 24)
          )
        : 0
      return days <= 14
    }
    return false
  })

  const filteredIssues = displayIssues.filter((issue) => {
    if (selectedStatus !== 'All' && issue.status !== selectedStatus) {
      return false
    }
    if (myAreaOnly && userLocation) {
      if (
        !isWithinRadius(
          userLocation.lat,
          userLocation.lng,
          issue.location?.lat,
          issue.location?.lng,
          locationRadius
        )
      ) {
        return false
      }
    }
    return true
  })

  const handleLocateMe = () => {
    if (!userLocation) return
    // userLocation already comes from AuthContext
  }

  return (
    <Layout>
      <Box
        sx={{
          height: 'calc(100vh - 120px)',
          mx: -2,
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {/* Controls bar */}
        <Paper
          elevation={1}
          sx={{
            p: 1.5,
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            flexWrap: 'wrap',
            borderRadius: 0,
          }}
        >
          <Typography variant="subtitle2" fontWeight={600}>
            Filter by Status:
          </Typography>

          <ToggleButtonGroup
            value={selectedStatus}
            exclusive
            size="small"
            onChange={(e, val) => val && setSelectedStatus(val)}
          >
            <ToggleButton value="All">All ({displayIssues.length})</ToggleButton>
            {['reported', 'verified', 'in_progress'].map(
              (status) => (
                <ToggleButton key={status} value={status}>
                  <Box
                    sx={{
                      width: 10,
                      height: 10,
                      borderRadius: '50%',
                      bgcolor: STATUS_COLORS[status],
                      mr: 0.5,
                      display: 'inline-block',
                    }}
                  />
                  {STATUS_LABELS[status]}
                </ToggleButton>
              )
            )}
          </ToggleButtonGroup>

          {userLocation && (
            <Stack direction="row" alignItems="center" spacing={1}>
              <FormControlLabel
                control={
                  <Switch
                    checked={myAreaOnly}
                    onChange={(e) => setMyAreaOnly(e.target.checked)}
                    size="small"
                  />
                }
                label={
                  <Typography variant="body2">
                    My Area ({userLocation.city || 'detecting...'})
                  </Typography>
                }
              />
            </Stack>
          )}

          <Box sx={{ ml: 'auto' }}>
            <Button
              size="small"
              startIcon={<MyLocationIcon />}
              variant="outlined"
              onClick={handleLocateMe}
            >
              My Location
            </Button>
          </Box>
        </Paper>

        {/* Legend */}
        <Stack
          direction="row"
          spacing={2}
          sx={{ px: 2, py: 1, bgcolor: 'grey.50' }}
          flexWrap="wrap"
        >
          {['reported', 'verified', 'in_progress'].map((status) => (
            <Box
              key={status}
              sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}
            >
              <Box
                sx={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  bgcolor: STATUS_COLORS[status],
                }}
              />
              <Typography variant="caption">{STATUS_LABELS[status]}</Typography>
            </Box>
          ))}
        </Stack>

        {/* Map */}
        <Box sx={{ flexGrow: 1, position: 'relative' }}>
          {loading && (
            <Box
              sx={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 1200,
                bgcolor: 'rgba(255,255,255,0.6)',
              }}
            >
              <CircularProgress />
            </Box>
          )}

          <MapContainer
            center={
              userLocation
                ? [userLocation.lat, userLocation.lng]
                : [28.6139, 77.209]
            }
            zoom={12}
            style={{ height: '100%', width: '100%' }}
          >
            <TileLayer
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              attribution="© OpenStreetMap contributors"
            />

            {userLocation && <RecenterMap center={[userLocation.lat, userLocation.lng]} />}

            {/* User location marker */}
            {userLocation && (
              <Marker
                position={[userLocation.lat, userLocation.lng]}
                icon={L.divIcon({
                  html: `<div style="
                    width:18px; height:18px;
                    background:#1a73e8;
                    border:3px solid white;
                    border-radius:50%;
                    box-shadow:0 0 0 3px rgba(26,115,232,0.3);
                  "></div>`,
                  iconSize: [18, 18],
                  iconAnchor: [9, 9],
                  className: '',
                })}
              >
                <Popup>📍 Your Location: {userLocation.city}</Popup>
              </Marker>
            )}

            {/* Proximity radius circle */}
            {userLocation && (
              <Circle
                center={[userLocation.lat, userLocation.lng]}
                radius={locationRadius * 1000}
                pathOptions={{
                  color: '#1a73e8',
                  fillColor: '#1a73e8',
                  fillOpacity: 0.05,
                  weight: 1.5,
                  dashArray: '6 4',
                }}
              />
            )}

            {filteredIssues.map((issue) => (
              <Marker
                key={issue.id}
                position={[issue.location.lat, issue.location.lng]}
                icon={createColoredIcon(
                  STATUS_COLORS[issue.status] || '#757575'
                )}
              >
                <Popup>
                  <Box sx={{ minWidth: 200, maxWidth: 260 }}>
                    {issue.imageUrl && (
                      <img
                        src={issue.imageUrl}
                        alt={issue.title}
                        style={{
                          width: '100%',
                          height: 120,
                          objectFit: 'cover',
                          borderRadius: 4,
                          marginBottom: 8,
                        }}
                      />
                    )}

                    <Typography
                      variant="subtitle2"
                      fontWeight={600}
                      sx={{ mb: 0.5 }}
                    >
                      {issue.title}
                    </Typography>

                    <Stack
                      direction="row"
                      spacing={0.5}
                      sx={{ mb: 1 }}
                      flexWrap="wrap"
                    >
                      <Chip
                        label={issue.category}
                        size="small"
                        variant="outlined"
                        color="primary"
                      />
                      <Chip
                        label={STATUS_LABELS[issue.status]}
                        size="small"
                        color={STATUS_CHIP_COLORS[issue.status] || 'default'}
                      />
                    </Stack>

                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ display: 'block', mb: 1 }}
                    >
                      📍 {issue.location.address}
                    </Typography>

                    <Button
                      fullWidth
                      size="small"
                      variant="contained"
                      onClick={() => navigate(`/issue/${issue.id}`)}
                    >
                      View Details
                    </Button>
                  </Box>
                </Popup>
              </Marker>
            ))}
          </MapContainer>

          {/* Issue count overlay */}
          <Box
            sx={{
              position: 'absolute',
              bottom: 80,
              left: 16,
              zIndex: 1000,
              bgcolor: 'white',
              borderRadius: 2,
              px: 2,
              py: 1,
              boxShadow: 2,
            }}
          >
            <Typography variant="body2" fontWeight={500}>
              {filteredIssues.length} active issues on map
            </Typography>
          </Box>
        </Box>
      </Box>
    </Layout>
  )
}
