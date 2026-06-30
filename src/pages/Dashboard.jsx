import { useEffect, useState, useMemo, cloneElement } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts'
import {
  Box,
  Grid,
  Paper,
  Typography,
  CircularProgress,
  Chip,
  Avatar,
  Stack,
  LinearProgress,
  Alert,
  Button,
} from '@mui/material'
import BugReportIcon from '@mui/icons-material/BugReport'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import HourglassEmptyIcon from '@mui/icons-material/HourglassEmpty'
import VerifiedUserIcon from '@mui/icons-material/VerifiedUser'
import EmojiEventsIcon from '@mui/icons-material/EmojiEvents'
import AdminPanelSettingsIcon from '@mui/icons-material/AdminPanelSettings'
import WarningIcon from '@mui/icons-material/Warning'
import LocationOnIcon from '@mui/icons-material/LocationOn'
import ArrowForwardIosIcon from '@mui/icons-material/ArrowForwardIos'
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import Layout from '../components/layout/Layout'
import {
  subscribeToIssues,
  subscribeToUserIssues,
} from '../services/issueService'
import { generateAreaInsight } from '../services/gemini'
import { useAuth } from '../contexts/AuthContext'
import { isWithinRadius } from '../utils/geo'

const CATEGORY_COLORS = {
  Pothole: '#f44336',
  'Broken Streetlight': '#ff9800',
  'Garbage/Waste': '#795548',
  'Water Leakage': '#2196f3',
  'Damaged Road': '#9c27b0',
  Encroachment: '#e91e63',
  Sewage: '#607d8b',
  Other: '#9e9e9e',
}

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
  reported: 'default',
  verified: 'info',
  in_progress: 'warning',
  resolved: 'success',
}

const RADIAN = Math.PI / 180

// Renders the slice percentage centered inside the slice in white. Slices too
// thin to fit a label (< 8%) are left unlabeled to avoid overlap/clutter.
function renderSliceLabel({
  cx,
  cy,
  midAngle,
  innerRadius,
  outerRadius,
  percent,
}) {
  if (percent < 0.08) return null
  const radius = innerRadius + (outerRadius - innerRadius) * 0.5
  const x = cx + radius * Math.cos(-midAngle * RADIAN)
  const y = cy + radius * Math.sin(-midAngle * RADIAN)
  return (
    <text
      x={x}
      y={y}
      fill="#fff"
      textAnchor="middle"
      dominantBaseline="central"
      fontSize={13}
      fontWeight={600}
    >
      {`${(percent * 100).toFixed(0)}%`}
    </text>
  )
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

function daysPending(issue) {
  const updatedAt = issue.updatedAt?.toDate?.() || issue.createdAt?.toDate?.()
  if (!updatedAt) return 0
  return Math.floor((new Date() - updatedAt) / 86400000)
}

function StatCard({ icon, label, value, color, subtitle }) {
  return (
    <Paper
      elevation={2}
      sx={{
        p: 2.5,
        borderRadius: 2,
        borderLeft: `4px solid ${color}`,
        height: '100%',
      }}
    >
      <Stack
        direction="row"
        justifyContent="space-between"
        alignItems="flex-start"
      >
        <Box>
          <Typography variant="h3" fontWeight={700} color={color}>
            {value}
          </Typography>
          <Typography variant="body2" fontWeight={500}>
            {label}
          </Typography>
          {subtitle && (
            <Typography variant="caption" color="text.secondary">
              {subtitle}
            </Typography>
          )}
        </Box>
        <Box sx={{ p: 1, borderRadius: 2, bgcolor: color + '15' }}>
          {cloneElement(icon, { sx: { color, fontSize: 28 } })}
        </Box>
      </Stack>
    </Paper>
  )
}

// Compact clickable issue row used across both dashboards.
function IssueRow({ issue, onClick, trailing }) {
  return (
    <Paper
      variant="outlined"
      sx={{
        p: 1.5,
        borderRadius: 1.5,
        cursor: 'pointer',
        '&:hover': { bgcolor: 'grey.50' },
      }}
      onClick={onClick}
    >
      <Stack direction="row" alignItems="center" spacing={1.5}>
        <Box
          component="img"
          src={issue.imageUrl}
          sx={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 1 }}
        />
        <Box flexGrow={1} sx={{ minWidth: 0 }}>
          <Typography variant="body2" fontWeight={500} noWrap>
            {issue.title}
          </Typography>
          <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }} flexWrap="wrap">
            <Chip
              label={STATUS_LABELS[issue.status] || issue.status}
              size="small"
              color={STATUS_CHIP_COLORS[issue.status] || 'default'}
            />
            {issue.location?.city && (
              <Chip
                label={issue.location.city}
                size="small"
                variant="outlined"
              />
            )}
          </Stack>
        </Box>
        {trailing}
      </Stack>
    </Paper>
  )
}

export default function Dashboard() {
  const navigate = useNavigate()
  const { user, userRole, userLocation, locationRadius } = useAuth()

  const [areaIssues, setAreaIssues] = useState([])
  const [userIssues, setUserIssues] = useState([])
  const [loading, setLoading] = useState(true)
  const [areaInsight, setAreaInsight] = useState(null)
  const [insightLoading, setInsightLoading] = useState(false)
  const [insightGenerated, setInsightGenerated] = useState(false)

  useEffect(() => {
    let allLoaded = false
    let userLoaded = !user // if no user, user data is already "loaded"

    const checkDone = () => {
      if (allLoaded && userLoaded) setLoading(false)
    }

    const unsubAll = subscribeToIssues((allIssues) => {
      setAreaIssues(allIssues)
      allLoaded = true
      checkDone()
    })

    let unsubUser = () => {}
    if (user) {
      unsubUser = subscribeToUserIssues(user.uid, (userIss) => {
        setUserIssues(userIss)
        userLoaded = true
        checkDone()
      })
    }

    // Safety timeout — if Firestore index missing, don't hang forever
    const timeout = setTimeout(() => {
      setLoading(false)
    }, 6000)

    return () => {
      unsubAll()
      unsubUser()
      clearTimeout(timeout)
    }
  }, [user])

  // Proximity-filtered view of the fetched issues (Haversine, client-side).
  const localIssues = useMemo(() => {
    if (!userLocation) return areaIssues
    return areaIssues.filter((i) =>
      isWithinRadius(
        userLocation.lat,
        userLocation.lng,
        i.location?.lat,
        i.location?.lng,
        locationRadius
      )
    )
  }, [areaIssues, userLocation, locationRadius])

  const areaStats = useMemo(() => {
    const total = localIssues.length
    const resolved = localIssues.filter((i) => i.status === 'resolved').length
    const verified = localIssues.filter((i) => i.status === 'verified').length
    const inProgress = localIssues.filter(
      (i) => i.status === 'in_progress'
    ).length
    const reported = localIssues.filter((i) => i.status === 'reported').length
    const pending = total - resolved
    const resolutionRate = total > 0 ? Math.round((resolved / total) * 100) : 0
    const avgSeverity =
      total > 0
        ? (
            localIssues.reduce((s, i) => s + (i.severity || 3), 0) / total
          ).toFixed(1)
        : 0

    const overdueIssues = localIssues.filter((i) => {
      if (i.status === 'resolved') return false
      const updatedAt = i.updatedAt?.toDate?.() || i.createdAt?.toDate?.()
      if (!updatedAt) return false
      const days = Math.floor((new Date() - updatedAt) / (1000 * 60 * 60 * 24))
      return days >= 3
    })

    const categoryCounts = {}
    localIssues.forEach((i) => {
      const cat = i.category || 'Other'
      categoryCounts[cat] = (categoryCounts[cat] || 0) + 1
    })
    const categoryData = Object.entries(categoryCounts)
      .map(([name, value]) => ({
        name,
        value,
        color: CATEGORY_COLORS[name] || '#9e9e9e',
      }))
      .sort((a, b) => b.value - a.value)

    const statusData = [
      { name: 'Reported', value: reported, color: STATUS_COLORS.reported },
      { name: 'Verified', value: verified, color: STATUS_COLORS.verified },
      {
        name: 'In Progress',
        value: inProgress,
        color: STATUS_COLORS.in_progress,
      },
      { name: 'Resolved', value: resolved, color: STATUS_COLORS.resolved },
    ]

    const reporterCounts = {}
    localIssues.forEach((i) => {
      const uid = i.reportedBy?.uid
      if (!uid) return
      if (!reporterCounts[uid]) {
        reporterCounts[uid] = {
          name: i.reportedBy?.name,
          photoURL: i.reportedBy?.photoURL,
          count: 0,
        }
      }
      reporterCounts[uid].count += 1
    })
    const topReporters = Object.values(reporterCounts)
      .sort((a, b) => b.count - a.count)
      .slice(0, 5)

    return {
      total,
      resolved,
      pending,
      verified,
      inProgress,
      resolutionRate,
      avgSeverity,
      categoryData,
      statusData,
      topReporters,
      overdueIssues,
    }
  }, [localIssues])

  const userStats = useMemo(() => {
    const myTotal = userIssues.length
    const myResolved = userIssues.filter(
      (i) => i.status === 'resolved'
    ).length
    const myPending = myTotal - myResolved
    const myPoints =
      myTotal * 10 +
      myResolved * 15 +
      userIssues.reduce((s, i) => s + (i.verificationCount || 0), 0) * 2

    const categoryCounts = {}
    userIssues.forEach((i) => {
      const cat = i.category || 'Other'
      categoryCounts[cat] = (categoryCounts[cat] || 0) + 1
    })
    const myCategoryData = Object.entries(categoryCounts)
      .map(([name, value]) => ({
        name,
        value,
        color: CATEGORY_COLORS[name] || '#9e9e9e',
      }))
      .sort((a, b) => b.value - a.value)

    return { myTotal, myResolved, myPending, myPoints, myCategoryData }
  }, [userIssues])

  async function generateInsight() {
    setInsightLoading(true)
    const text = await generateAreaInsight(
      localIssues,
      userLocation?.city || 'your area'
    )
    setAreaInsight(text)
    setInsightLoading(false)
    setInsightGenerated(true)
  }

  const insightCard = (
    <Paper
      sx={{
        p: 2.5,
        mb: 3,
        borderRadius: 2,
        background: 'linear-gradient(135deg, #e8f0fe 0%, #f0f7ff 100%)',
        border: '1px solid #c5d8ff',
      }}
    >
      <Stack
        direction="row"
        justifyContent="space-between"
        alignItems="flex-start"
      >
        <Stack direction="row" spacing={1} alignItems="center">
          <AutoAwesomeIcon sx={{ color: 'primary.main' }} />
          <Typography variant="subtitle1" fontWeight={600} color="primary.main">
            AI Area Insight
          </Typography>
        </Stack>

        {!insightGenerated ? (
          <Button
            size="small"
            variant="contained"
            onClick={generateInsight}
            disabled={insightLoading || localIssues.length === 0}
            startIcon={
              insightLoading ? (
                <CircularProgress size={14} color="inherit" />
              ) : (
                <AutoAwesomeIcon />
              )
            }
          >
            {insightLoading ? 'Analyzing...' : 'Generate Insight'}
          </Button>
        ) : (
          <Button
            size="small"
            variant="text"
            onClick={generateInsight}
            disabled={insightLoading}
          >
            Refresh
          </Button>
        )}
      </Stack>

      {areaInsight && (
        <Typography variant="body2" sx={{ mt: 1.5, lineHeight: 1.7 }}>
          {areaInsight}
        </Typography>
      )}

      {!areaInsight && !insightLoading && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          Click 'Generate Insight' to get an AI-powered analysis of issues in
          your area.
        </Typography>
      )}
    </Paper>
  )

  if (loading) {
    return (
      <Layout>
        <Box
          sx={{
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            py: 8,
          }}
        >
          <CircularProgress />
        </Box>
      </Layout>
    )
  }

  if (userRole === 'admin') {
    const {
      total,
      resolved,
      pending,
      verified,
      resolutionRate,
      categoryData,
      statusData,
      topReporters,
      overdueIssues,
    } = areaStats

    return (
      <Layout>
        {/* Header */}
        <Box sx={{ mb: 3 }}>
          <Stack direction="row" alignItems="center" spacing={1}>
            <AdminPanelSettingsIcon color="error" />
            <Typography variant="h5" fontWeight={700}>
              Admin Dashboard
            </Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary">
            {userLocation?.city
              ? `Area: ${userLocation.city} (${locationRadius}km radius)`
              : 'Showing all areas'}
          </Typography>
          {userLocation && (
            <Chip
              label={`${userLocation.city} · ${locationRadius}km`}
              icon={<LocationOnIcon />}
              size="small"
              color="primary"
              sx={{ mt: 1 }}
            />
          )}
        </Box>

        {/* Stats */}
        <Grid container spacing={2} sx={{ mb: 3 }}>
          <Grid item xs={6} md={3}>
            <StatCard
              icon={<BugReportIcon />}
              label="Total Issues"
              value={total}
              color="#1a73e8"
            />
          </Grid>
          <Grid item xs={6} md={3}>
            <StatCard
              icon={<CheckCircleIcon />}
              label="Resolved"
              value={resolved}
              color="#34a853"
              subtitle={`${resolutionRate}% rate`}
            />
          </Grid>
          <Grid item xs={6} md={3}>
            <StatCard
              icon={<HourglassEmptyIcon />}
              label="Pending"
              value={pending}
              color="#f44336"
            />
          </Grid>
          <Grid item xs={6} md={3}>
            <StatCard
              icon={<VerifiedUserIcon />}
              label="Verified"
              value={verified}
              color="#2196f3"
            />
          </Grid>
        </Grid>

        {/* AI Area Insight */}
        {insightCard}

        {/* Resolution bar */}
        <Paper elevation={1} sx={{ p: 2.5, mb: 3, borderRadius: 2 }}>
          <Stack direction="row" justifyContent="space-between" sx={{ mb: 1 }}>
            <Typography variant="subtitle2" fontWeight={600}>
              Resolution Rate
            </Typography>
            <Typography
              variant="subtitle2"
              color="success.main"
              fontWeight={700}
            >
              {resolutionRate}%
            </Typography>
          </Stack>
          <LinearProgress
            variant="determinate"
            value={resolutionRate}
            sx={{
              height: 10,
              borderRadius: 5,
              bgcolor: 'grey.200',
              '& .MuiLinearProgress-bar': {
                bgcolor: 'success.main',
                borderRadius: 5,
              },
            }}
          />
        </Paper>

        {/* Overdue Issues */}
        <Paper
          variant="outlined"
          sx={{
            p: 2.5,
            mb: 3,
            borderRadius: 2,
            borderColor: overdueIssues.length > 0 ? 'error.main' : 'divider',
          }}
        >
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
            <WarningIcon color={overdueIssues.length > 0 ? 'error' : 'disabled'} />
            <Typography variant="subtitle1" fontWeight={600}>
              Overdue Issues
            </Typography>
            {overdueIssues.length > 0 && (
              <Chip label={overdueIssues.length} color="error" size="small" />
            )}
          </Stack>

          {overdueIssues.length === 0 ? (
            <Alert severity="success">
              All issues are on track. No overdue items.
            </Alert>
          ) : (
            <Stack spacing={1}>
              {overdueIssues.slice(0, 5).map((issue) => (
                <IssueRow
                  key={issue.id}
                  issue={issue}
                  onClick={() => navigate(`/issue/${issue.id}`)}
                  trailing={
                    <Stack alignItems="flex-end">
                      <Typography
                        variant="caption"
                        color="error.main"
                        fontWeight={600}
                      >
                        {daysPending(issue)}d pending
                      </Typography>
                      <ArrowForwardIosIcon
                        sx={{ fontSize: 12, color: 'text.secondary' }}
                      />
                    </Stack>
                  }
                />
              ))}
            </Stack>
          )}
        </Paper>

        {/* Charts */}
        <Grid container spacing={3} sx={{ mb: 3 }}>
          <Grid item xs={12} md={6}>
            <Paper elevation={1} sx={{ p: 2.5, borderRadius: 2 }}>
              <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 2 }}>
                By Status
              </Typography>
              <ResponsiveContainer width="100%" height={200}>
                <PieChart>
                  <Pie
                    data={statusData.filter((d) => d.value > 0)}
                    cx="50%"
                    cy="50%"
                    outerRadius={75}
                    dataKey="value"
                    nameKey="name"
                    label={renderSliceLabel}
                    labelLine={false}
                    minAngle={5}
                  >
                    {statusData
                      .filter((d) => d.value > 0)
                      .map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                  </Pie>
                  <Tooltip formatter={(value, name) => [value, name]} />
                  <Legend iconType="circle" iconSize={10} />
                </PieChart>
              </ResponsiveContainer>
            </Paper>
          </Grid>

          <Grid item xs={12} md={6}>
            <Paper elevation={1} sx={{ p: 2.5, borderRadius: 2 }}>
              <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 2 }}>
                By Category
              </Typography>
              {categoryData.length === 0 ? (
                <Typography color="text.secondary">No data yet</Typography>
              ) : (
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart
                    data={categoryData}
                    layout="vertical"
                    margin={{ left: 0, right: 30 }}
                  >
                    <XAxis type="number" hide />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={120}
                      tick={{ fontSize: 10 }}
                      tickLine={false}
                    />
                    <Tooltip />
                    <Bar dataKey="value" radius={[0, 4, 4, 0]} maxBarSize={20}>
                      {categoryData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </Paper>
          </Grid>
        </Grid>

        {/* Top Contributors */}
        <Paper elevation={1} sx={{ p: 2.5, borderRadius: 2 }}>
          <Typography
            variant="subtitle1"
            fontWeight={600}
            sx={{ mb: 2, display: 'flex', alignItems: 'center' }}
          >
            <EmojiEventsIcon color="primary" sx={{ mr: 0.5 }} /> Top Contributors
          </Typography>
          {topReporters.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              No data yet
            </Typography>
          ) : (
            <Stack spacing={1.5}>
              {topReporters.map((r, i) => (
                <Stack
                  key={i}
                  direction="row"
                  alignItems="center"
                  spacing={1.5}
                >
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ width: 20 }}
                  >
                    {i + 1}
                  </Typography>
                  <Avatar src={r.photoURL} sx={{ width: 32, height: 32 }} />
                  <Typography variant="body2" fontWeight={500} flexGrow={1}>
                    {r.name}
                  </Typography>
                  <Chip
                    label={`${r.count} reports`}
                    size="small"
                    color="primary"
                    variant="outlined"
                  />
                </Stack>
              ))}
            </Stack>
          )}
        </Paper>
      </Layout>
    )
  }

  // USER DASHBOARD
  const { myTotal, myResolved, myPending, myPoints, myCategoryData } = userStats

  const localUnresolved = areaIssues
    .filter((i) => i.status !== 'resolved')
    .slice(0, 5)

  return (
    <Layout>
      {/* Header */}
      <Box sx={{ mb: 3 }}>
        <Typography variant="h5" fontWeight={700}>
          My Dashboard
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {userLocation
            ? `Your area: ${userLocation.city}`
            : 'Enable location for personalized data'}
        </Typography>
      </Box>

      {/* Personal stats */}
      <Grid container spacing={2} sx={{ mb: 3 }}>
        <Grid item xs={6} sm={3}>
          <Paper
            elevation={2}
            sx={{
              p: 2,
              borderRadius: 2,
              borderLeft: '4px solid #1a73e8',
              textAlign: 'center',
            }}
          >
            <Typography variant="h4" fontWeight={700} color="primary.main">
              {myTotal}
            </Typography>
            <Typography variant="body2">My Reports</Typography>
          </Paper>
        </Grid>
        <Grid item xs={6} sm={3}>
          <Paper
            elevation={2}
            sx={{
              p: 2,
              borderRadius: 2,
              borderLeft: '4px solid #34a853',
              textAlign: 'center',
            }}
          >
            <Typography variant="h4" fontWeight={700} color="success.main">
              {myResolved}
            </Typography>
            <Typography variant="body2">Resolved</Typography>
          </Paper>
        </Grid>
        <Grid item xs={6} sm={3}>
          <Paper
            elevation={2}
            sx={{
              p: 2,
              borderRadius: 2,
              borderLeft: '4px solid #fbbc04',
              textAlign: 'center',
            }}
          >
            <Typography variant="h4" fontWeight={700} color="warning.main">
              {myPending}
            </Typography>
            <Typography variant="body2">Pending</Typography>
          </Paper>
        </Grid>
        <Grid item xs={6} sm={3}>
          <Paper
            elevation={2}
            sx={{
              p: 2,
              borderRadius: 2,
              borderLeft: '4px solid #f59e0b',
              textAlign: 'center',
            }}
          >
            <EmojiEventsIcon sx={{ color: '#f59e0b', fontSize: 28 }} />
            <Typography variant="h4" fontWeight={700} color="#f59e0b">
              {myPoints}
            </Typography>
            <Typography variant="body2">Civic Points</Typography>
          </Paper>
        </Grid>
      </Grid>

      {/* AI Area Insight */}
      {insightCard}

      {/* My recent reports */}
      <Paper variant="outlined" sx={{ p: 2.5, mb: 3, borderRadius: 2 }}>
        <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 2 }}>
          My Recent Reports
        </Typography>
        {userIssues.length === 0 ? (
          <Box textAlign="center" py={2}>
            <Typography color="text.secondary">No reports yet</Typography>
            <Button
              variant="contained"
              size="small"
              sx={{ mt: 1 }}
              onClick={() => navigate('/report')}
            >
              Report an Issue
            </Button>
          </Box>
        ) : (
          <Stack spacing={1}>
            {userIssues.slice(0, 5).map((issue) => (
              <IssueRow
                key={issue.id}
                issue={issue}
                onClick={() => navigate(`/issue/${issue.id}`)}
                trailing={
                  <Typography variant="caption" color="text.secondary">
                    {timeAgo(issue.createdAt)}
                  </Typography>
                }
              />
            ))}
          </Stack>
        )}
      </Paper>

      {/* Unresolved in area */}
      <Paper variant="outlined" sx={{ p: 2.5, mb: 3, borderRadius: 2 }}>
        <Typography
          variant="subtitle1"
          fontWeight={600}
          sx={{ mb: 1, display: 'flex', alignItems: 'center' }}
        >
          <LocationOnIcon color="primary" sx={{ mr: 0.5 }} /> Unresolved in{' '}
          {userLocation?.city || 'Your Area'}
        </Typography>

        {!userLocation ? (
          <Alert severity="info" sx={{ mb: 1 }}>
            Enable location to see local unresolved issues.
          </Alert>
        ) : localUnresolved.length === 0 ? (
          <Alert severity="success">
            No unresolved issues in your area. Great community!
          </Alert>
        ) : (
          <Stack spacing={1}>
            {localUnresolved.map((issue) => (
              <IssueRow
                key={issue.id}
                issue={issue}
                onClick={() => navigate(`/issue/${issue.id}`)}
                trailing={
                  <ArrowForwardIosIcon
                    sx={{ fontSize: 12, color: 'text.secondary' }}
                  />
                }
              />
            ))}
          </Stack>
        )}
      </Paper>

      {/* My issues by category mini chart */}
      {userIssues.length > 0 && (
        <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2 }}>
          <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 2 }}>
            My Reports by Category
          </Typography>
          <ResponsiveContainer width="100%" height={180}>
            <PieChart>
              <Pie
                data={myCategoryData.filter((d) => d.value > 0)}
                cx="50%"
                cy="50%"
                outerRadius={65}
                dataKey="value"
                nameKey="name"
                label={renderSliceLabel}
                labelLine={false}
              >
                {myCategoryData
                  .filter((d) => d.value > 0)
                  .map((entry) => (
                    <Cell
                      key={entry.name}
                      fill={CATEGORY_COLORS[entry.name] || '#1a73e8'}
                    />
                  ))}
              </Pie>
              <Tooltip />
              <Legend iconType="circle" iconSize={10} />
            </PieChart>
          </ResponsiveContainer>
        </Paper>
      )}
    </Layout>
  )
}
