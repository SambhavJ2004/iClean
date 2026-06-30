import { useEffect, useState, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Box,
  Card,
  CardMedia,
  CardContent,
  CardActionArea,
  Typography,
  Chip,
  Avatar,
  Skeleton,
  TextField,
  InputAdornment,
  ToggleButton,
  ToggleButtonGroup,
  Fab,
  Grid,
  Divider,
  Stack,
  Button,
  Tabs,
  Tab,
  Alert,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
} from '@mui/material'
import SearchIcon from '@mui/icons-material/Search'
import AddIcon from '@mui/icons-material/Add'
import LocationOnIcon from '@mui/icons-material/LocationOn'
import VerifiedUserIcon from '@mui/icons-material/VerifiedUser'
import AccessTimeIcon from '@mui/icons-material/AccessTime'
import Layout from '../components/layout/Layout'
import { subscribeToIssues, getArchivedIssues } from '../services/issueService'
import { useAuth } from '../contexts/AuthContext'
import { isWithinRadius } from '../utils/geo'

const CATEGORIES = [
  'All',
  'Pothole',
  'Broken Streetlight',
  'Garbage/Waste',
  'Water Leakage',
  'Damaged Road',
  'Encroachment',
  'Sewage',
  'Other',
]

const STATUSES = ['All', 'reported', 'verified', 'in_progress', 'resolved']

const STATUS_CONFIG = {
  reported: { label: 'Reported', color: 'default' },
  verified: { label: 'Verified', color: 'info' },
  in_progress: { label: 'In Progress', color: 'warning' },
  resolved: { label: 'Resolved', color: 'success' },
}

const SEVERITY_COLOR = {
  1: 'success',
  2: 'success',
  3: 'warning',
  4: 'error',
  5: 'error',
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

function getOverdueStatus(issue) {
  if (issue.status === 'resolved') return null
  if (!issue.createdAt?.toDate) return null
  const updatedAt = issue.updatedAt?.toDate?.() || issue.createdAt.toDate()
  const daysSinceUpdate = Math.floor(
    (new Date() - updatedAt) / (1000 * 60 * 60 * 24)
  )
  if (issue.status === 'reported' && daysSinceUpdate >= 3) return 'overdue'
  if (
    (issue.status === 'verified' || issue.status === 'in_progress') &&
    daysSinceUpdate >= 7
  )
    return 'escalate'
  return null
}

function getPriorityScore(issue) {
  const daysPending = issue.createdAt?.toDate
    ? Math.floor((new Date() - issue.createdAt.toDate()) / (1000 * 60 * 60 * 24))
    : 0
  const severity = issue.severity || 3
  const verifications = issue.verificationCount || 0
  return severity * 3 + verifications * 2 + daysPending * 0.5
}

function IssueCard({ issue, onClick, overdueStatus }) {
  const statusConfig = STATUS_CONFIG[issue.status] || STATUS_CONFIG.reported

  return (
    <Card
      elevation={2}
      sx={{
        borderRadius: 2,
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        transition: 'transform 0.15s, box-shadow 0.15s',
        '&:hover': { transform: 'translateY(-2px)', boxShadow: 4 },
      }}
    >
      <CardActionArea onClick={onClick} sx={{ flexGrow: 1 }}>
        <CardMedia
          component="img"
          height={180}
          image={issue.imageUrl}
          alt={issue.title}
          sx={{ objectFit: 'cover' }}
        />
        <CardContent sx={{ pb: 1 }}>
          <Stack direction="row" spacing={1} sx={{ mb: 1 }}>
            <Chip
              label={issue.category}
              size="small"
              variant="outlined"
              color="primary"
            />
            <Chip
              label={statusConfig.label}
              size="small"
              color={statusConfig.color}
            />
            <Chip
              label={`S${issue.severity}`}
              size="small"
              color={SEVERITY_COLOR[issue.severity]}
            />
          </Stack>

          {overdueStatus === 'overdue' && (
            <Chip
              label="⚠ Overdue"
              size="small"
              color="error"
              sx={{ mt: 0.5 }}
            />
          )}
          {overdueStatus === 'escalate' && (
            <Chip
              label="🚨 Needs Escalation"
              size="small"
              color="error"
              variant="filled"
              sx={{ mt: 0.5 }}
            />
          )}

          <Typography
            variant="subtitle2"
            fontWeight={600}
            sx={{ mb: 0.5 }}
            noWrap
          >
            {issue.title}
          </Typography>

          <Box sx={{ display: 'flex', alignItems: 'center' }}>
            <LocationOnIcon
              sx={{ fontSize: 14, color: 'text.secondary', mr: 0.5 }}
            />
            <Typography variant="caption" color="text.secondary" noWrap>
              {issue.location?.address || 'Location not specified'}
            </Typography>
          </Box>

          <Divider sx={{ my: 1 }} />

          <Box
            sx={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center' }}>
              <Avatar
                src={issue.reportedBy?.photoURL}
                sx={{ width: 20, height: 20, mr: 0.5 }}
              />
              <Typography variant="caption" color="text.secondary">
                {issue.reportedBy?.name}
              </Typography>
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center' }}>
              <VerifiedUserIcon
                sx={{ fontSize: 14, color: 'text.secondary', mr: 0.3 }}
              />
              <Typography variant="caption" color="text.secondary">
                {issue.verificationCount || 0}
              </Typography>
              <AccessTimeIcon
                sx={{ fontSize: 14, color: 'text.secondary', ml: 1, mr: 0.3 }}
              />
              <Typography variant="caption" color="text.secondary">
                {timeAgo(issue.createdAt)}
              </Typography>
            </Box>
          </Box>
        </CardContent>
      </CardActionArea>
    </Card>
  )
}

export default function Home() {
  const navigate = useNavigate()
  const { user, userLocation, locationRadius, signInWithGoogle } = useAuth()

  const [issues, setIssues] = useState([])
  const [loading, setLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('All')
  const [selectedStatus, setSelectedStatus] = useState('All')
  const [showAuthDialog, setShowAuthDialog] = useState(false)
  const [inviteCode, setInviteCode] = useState('')
  const [sortBy, setSortBy] = useState('newest')
  const [activeTab, setActiveTab] = useState('feed')
  const [archivedIssues, setArchivedIssues] = useState([])
  const [localFilterActive, setLocalFilterActive] = useState(true)

  useEffect(() => {
    setLoading(true)
    const unsubscribe = subscribeToIssues((fetched) => {
      setIssues(fetched)
      setLoading(false)
    })
    return () => unsubscribe()
  }, [])

  // Lazily load archived issues when the Archive tab is opened.
  useEffect(() => {
    if (activeTab !== 'archive') return
    const fetchArchived = async () => {
      try {
        const data = await getArchivedIssues()
        setArchivedIssues(data)
      } catch (err) {
        // silently fail
      }
    }
    fetchArchived()
  }, [activeTab])

  const filteredIssues = useMemo(() => {
    let result = issues

    if (localFilterActive && userLocation) {
      result = result.filter((issue) =>
        isWithinRadius(
          userLocation.lat,
          userLocation.lng,
          issue.location?.lat,
          issue.location?.lng,
          locationRadius
        )
      )
    }
    if (selectedCategory !== 'All') {
      result = result.filter((issue) => issue.category === selectedCategory)
    }
    if (selectedStatus !== 'All') {
      result = result.filter((issue) => issue.status === selectedStatus)
    } else {
      // Hide resolved issues everywhere except the explicit "Resolved" filter.
      result = result.filter((issue) => issue.status !== 'resolved')
    }
    if (searchQuery) {
      const q = searchQuery.toLowerCase()
      result = result.filter((issue) => {
        const title = issue.title?.toLowerCase() || ''
        const address = issue.location?.address?.toLowerCase() || ''
        return title.includes(q) || address.includes(q)
      })
    }

    const toMs = (ts) => (ts?.toDate ? ts.toDate().getTime() : 0)
    const sorted = [...result]
    if (sortBy === 'newest') {
      sorted.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt))
    } else if (sortBy === 'oldest') {
      sorted.sort((a, b) => toMs(a.createdAt) - toMs(b.createdAt))
    } else if (sortBy === 'severity') {
      sorted.sort((a, b) => (b.severity || 0) - (a.severity || 0))
    } else if (sortBy === 'priority') {
      sorted.sort((a, b) => getPriorityScore(b) - getPriorityScore(a))
    }
    return sorted
  }, [
    issues,
    localFilterActive,
    userLocation,
    locationRadius,
    selectedCategory,
    selectedStatus,
    searchQuery,
    sortBy,
  ])

  return (
    <Layout>
      {/* Hero header */}
      <Box
        sx={{
          background: 'linear-gradient(135deg, #1a73e8 0%, #0d47a1 100%)',
          color: 'white',
          py: 4,
          px: 2,
          mx: -2,
          mb: 3,
        }}
      >
        <Typography variant="h5" fontWeight={700}>
          Community Issues
        </Typography>
        <Typography variant="body2" sx={{ opacity: 0.85, mt: 0.5 }}>
          Track and verify local issues in your area
        </Typography>
      </Box>

      {/* Tabs */}
      <Tabs
        value={activeTab}
        onChange={(e, v) => setActiveTab(v)}
        sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}
      >
        <Tab label="Community Feed" value="feed" />
        <Tab label="🗃 Archive" value="archive" />
      </Tabs>

      {activeTab === 'archive' ? (
        <>
          <Alert severity="info" sx={{ mb: 2 }}>
            Archived issues were reported but not verified within 7 days. They
            remain here for reference.
          </Alert>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {`${archivedIssues.length} archived issue${
              archivedIssues.length !== 1 ? 's' : ''
            }`}
          </Typography>
          {archivedIssues.length === 0 ? (
            <Box textAlign="center" py={6}>
              <Typography variant="h6" color="text.secondary">
                No archived issues
              </Typography>
            </Box>
          ) : (
            <Grid container spacing={2}>
              {archivedIssues.map((issue) => (
                <Grid item xs={12} sm={6} md={4} key={issue.id}>
                  <Box sx={{ opacity: 0.75 }}>
                    <IssueCard
                      issue={issue}
                      onClick={() => navigate(`/issue/${issue.id}`)}
                      overdueStatus={getOverdueStatus(issue)}
                    />
                  </Box>
                </Grid>
              ))}
            </Grid>
          )}
        </>
      ) : (
        <>
          {/* Proximity filter chip */}
          {userLocation ? (
            <Stack direction="row" alignItems="center" sx={{ mb: 1.5 }} spacing={1}>
              <Chip
                icon={<LocationOnIcon fontSize="small" />}
                label={
                  localFilterActive
                    ? `Near ${userLocation.city} (${locationRadius}km radius)`
                    : 'Showing All Areas'
                }
                color={localFilterActive ? 'primary' : 'default'}
                variant={localFilterActive ? 'filled' : 'outlined'}
                size="small"
                onDelete={
                  localFilterActive
                    ? () => setLocalFilterActive(false)
                    : undefined
                }
              />
              {!localFilterActive && (
                <Button
                  size="small"
                  variant="text"
                  onClick={() => setLocalFilterActive(true)}
                >
                  Filter to my area
                </Button>
              )}
            </Stack>
          ) : (
            <Box sx={{ mb: 1.5 }}>
              <Chip
                label="📍 Enable location for local feed"
                size="small"
                variant="outlined"
                color="default"
              />
            </Box>
          )}

          {/* Search */}
          <TextField
            fullWidth
            placeholder="Search issues..."
            size="small"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            sx={{ mb: 2 }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon />
                </InputAdornment>
              ),
            }}
          />

          {/* Category filter */}
          <Box sx={{ mb: 2, overflowX: 'auto' }}>
            <Stack direction="row" spacing={1} sx={{ pb: 0.5 }}>
              {CATEGORIES.map((cat) => (
                <Chip
                  key={cat}
                  label={cat}
                  clickable
                  color={selectedCategory === cat ? 'primary' : 'default'}
                  variant={selectedCategory === cat ? 'filled' : 'outlined'}
                  onClick={() => setSelectedCategory(cat)}
                />
              ))}
            </Stack>
          </Box>

          {/* Status filter */}
          <ToggleButtonGroup
            value={selectedStatus}
            exclusive
            onChange={(e, val) => val && setSelectedStatus(val)}
            size="small"
            sx={{ mb: 2, flexWrap: 'wrap', gap: 0.5 }}
          >
            {STATUSES.map((s) => (
              <ToggleButton key={s} value={s}>
                {s === 'All' ? 'All' : STATUS_CONFIG[s].label}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>

          {/* Sort controls */}
          <Stack
            direction="row"
            alignItems="center"
            spacing={1}
            sx={{ mb: 2 }}
            flexWrap="wrap"
          >
            <Typography
              variant="body2"
              color="text.secondary"
              flexShrink={0}
            >
              Sort:
            </Typography>
            <ToggleButtonGroup
              value={sortBy}
              exclusive
              size="small"
              onChange={(e, val) => val && setSortBy(val)}
            >
              <ToggleButton value="newest">Latest</ToggleButton>
              <ToggleButton value="oldest">⚠ Needs Attention</ToggleButton>
              <ToggleButton value="severity">Severity</ToggleButton>
              <ToggleButton value="priority">Priority</ToggleButton>
            </ToggleButtonGroup>
          </Stack>

          {/* Results count */}
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {`${filteredIssues.length} issue${
              filteredIssues.length !== 1 ? 's' : ''
            } found`}
            {sortBy === 'oldest'
              ? ' · sorted by age (oldest first)'
              : sortBy === 'priority'
                ? ' · sorted by priority score'
                : sortBy === 'severity'
                  ? ' · sorted by severity'
                  : ''}
          </Typography>

          {/* Grid */}
          {loading ? (
            <Grid container spacing={2}>
              {Array.from({ length: 6 }).map((_, i) => (
                <Grid item xs={12} sm={6} md={4} key={i}>
                  <Skeleton
                    variant="rectangular"
                    height={300}
                    sx={{ borderRadius: 2 }}
                  />
                </Grid>
              ))}
            </Grid>
          ) : filteredIssues.length === 0 ? (
            <Box textAlign="center" py={6}>
              <Typography variant="h6" color="text.secondary">
                No issues found
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Try adjusting your filters
              </Typography>
            </Box>
          ) : (
            <Grid container spacing={2}>
              {filteredIssues.map((issue) => (
                <Grid item xs={12} sm={6} md={4} key={issue.id}>
                  <IssueCard
                    issue={issue}
                    onClick={() => navigate(`/issue/${issue.id}`)}
                    overdueStatus={getOverdueStatus(issue)}
                  />
                </Grid>
              ))}
            </Grid>
          )}
        </>
      )}

      {/* FAB */}
      <Fab
        color="primary"
        sx={{ position: 'fixed', bottom: { xs: 72, md: 24 }, right: 24 }}
        onClick={() =>
          user ? navigate('/report') : setShowAuthDialog(true)
        }
      >
        <AddIcon />
      </Fab>

      {/* Sign-in prompt when reporting while unauthenticated */}
      <Dialog
        open={showAuthDialog}
        onClose={() => setShowAuthDialog(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Sign in to Report an Issue</DialogTitle>
        <DialogContent>
          <Box textAlign="center" py={2}>
            <LocationOnIcon
              sx={{ fontSize: 56, color: 'primary.main', mb: 1 }}
            />
            <Typography variant="body1">
              You need to sign in to report a community issue.
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              Your report helps your community. Sign in with Google to get
              started.
            </Typography>
            <TextField
              size="small"
              fullWidth
              label="Admin Invite Code (optional)"
              placeholder="Leave blank for citizen account"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              sx={{ mt: 2 }}
              helperText="Have an admin code? Enter it to get admin access. Invalid or expired codes will sign you in as a citizen."
            />
          </Box>
        </DialogContent>
        <DialogActions sx={{ justifyContent: 'center', pb: 3 }}>
          <Button
            variant="contained"
            size="large"
            onClick={() => {
              signInWithGoogle(inviteCode)
              setShowAuthDialog(false)
              setInviteCode('')
            }}
          >
            Sign in with Google
          </Button>
        </DialogActions>
      </Dialog>
    </Layout>
  )
}
