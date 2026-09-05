import { useEffect, useState, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { serverTimestamp } from 'firebase/firestore'
import {
  Box,
  Paper,
  Typography,
  Chip,
  Avatar,
  Button,
  Divider,
  TextField,
  Stack,
  Stepper,
  Step,
  StepLabel,
  Alert,
  CircularProgress,
  Skeleton,
  IconButton,
  Tooltip,
  Snackbar,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  LinearProgress,
} from '@mui/material'
import LocationOnIcon from '@mui/icons-material/LocationOn'
import VerifiedUserIcon from '@mui/icons-material/VerifiedUser'
import AccessTimeIcon from '@mui/icons-material/AccessTime'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import ArrowBackIcon from '@mui/icons-material/ArrowBack'
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import SendIcon from '@mui/icons-material/Send'
import VerifiedOutlinedIcon from '@mui/icons-material/VerifiedOutlined'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import CloudUploadIcon from '@mui/icons-material/CloudUpload'
import Layout from '../components/layout/Layout'
import { useAuth } from '../contexts/AuthContext'
import {
  getIssueById,
  updateIssueStatus,
  addVerification,
  addComment,
  resolveWithProof,
} from '../services/issueService'
import { generateComplaint, verifyResolution } from '../services/gemini'
import { uploadImage } from '../services/cloudinary'
import {
  getDistanceKm,
  getLivePosition,
  VERIFY_RADIUS_KM,
  RESOLVE_RADIUS_KM,
  MAX_LOCATION_UNCERTAINTY_KM,
} from '../utils/geo'

const STATUS_STEPS = ['reported', 'verified', 'in_progress', 'resolved']
const STATUS_LABELS = {
  reported: 'Reported',
  verified: 'Verified',
  in_progress: 'In Progress',
  resolved: 'Resolved',
}
const SEVERITY_COLOR = {
  1: 'success',
  2: 'success',
  3: 'warning',
  4: 'error',
  5: 'error',
}
const SEVERITY_LABELS = {
  1: 'Minor',
  2: 'Low',
  3: 'Moderate',
  4: 'High',
  5: 'Critical',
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

export default function IssueDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user, userRole, userLocation } = useAuth()

  const [issue, setIssue] = useState(null)
  const [liveDistance, setLiveDistance] = useState(null)
  const [comments, setComments] = useState([])
  const [loading, setLoading] = useState(true)
  const [commenting, setCommenting] = useState(false)
  const [commentText, setCommentText] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [snackbar, setSnackbar] = useState({ open: false, message: '' })
  const [complaintDialog, setComplaintDialog] = useState({
    open: false,
    content: '',
    loading: false,
  })
  const [resolutionDialog, setResolutionDialog] = useState({
    open: false,
    step: 'upload',
    imageFile: null,
    imagePreview: null,
    verifying: false,
    result: null,
  })

  const resolutionFileInputRef = useRef(null)

  const showSnackbar = (message) => {
    setSnackbar({ open: true, message })
  }

  useEffect(() => {
    const fetchData = async () => {
      setLoading(true)
      try {
        // Comments are cut from scope in v2; the subcollection is denied by the
        // security rules, so nothing reads it.
        const issueData = await getIssueById(id)
        setIssue(issueData)
      } catch (err) {
        // silently fail; issue stays null
      } finally {
        setLoading(false)
      }
    }
    fetchData()
  }, [id])

  // Read a fresh GPS fix once we know the issue's coordinates, so the proximity
  // chip reflects where the user actually is now (not their cached sign-in spot).
  useEffect(() => {
    if (issue?.location?.lat == null || issue?.location?.lng == null) return
    let cancelled = false
    getLivePosition()
      .then((pos) => {
        if (cancelled) return
        setLiveDistance(
          getDistanceKm(
            pos.lat,
            pos.lng,
            issue.location.lat,
            issue.location.lng
          )
        )
      })
      .catch(() => {
        // Permission denied / unavailable — fall back to cached location below.
      })
    return () => {
      cancelled = true
    }
  }, [issue?.id, issue?.location?.lat, issue?.location?.lng])

  // Confirms the user is physically within `thresholdKm` of the issue using a
  // fresh GPS fix (not their cached sign-in location). Returns { ok, message }.
  const checkProximity = async (thresholdKm, actionLabel) => {
    if (issue?.location?.lat == null || issue?.location?.lng == null) {
      return { ok: true } // issue has no coordinates — nothing to gate against
    }

    let pos
    try {
      pos = await getLivePosition()
    } catch (err) {
      return {
        ok: false,
        message:
          'Location access is required to ' +
          actionLabel +
          '. Please allow location permission and try again.',
      }
    }

    const accuracyKm = pos.accuracy / 1000
    if (accuracyKm > MAX_LOCATION_UNCERTAINTY_KM) {
      return {
        ok: false,
        message:
          'Could not get a precise location. Enable GPS / precise location and try again.',
      }
    }

    const distance = getDistanceKm(
      pos.lat,
      pos.lng,
      issue.location.lat,
      issue.location.lng
    )
    // Gate on the closest plausible true distance given GPS uncertainty, so a
    // genuinely-nearby user with a fuzzy fix isn't wrongly blocked.
    const effectiveDistance = Math.max(0, distance - accuracyKm)
    if (effectiveDistance > thresholdKm) {
      return {
        ok: false,
        message: `You are about ${distance.toFixed(
          1
        )}km from this issue. You must be within ${thresholdKm}km to ${actionLabel} it.`,
      }
    }

    return { ok: true, distance }
  }

  const handleVerify = async () => {
    if (!user) {
      showSnackbar('Please sign in to verify')
      return
    }
    if (issue.verifiedBy?.includes(user.uid)) {
      showSnackbar('Already verified')
      return
    }

    setVerifying(true)

    const proximity = await checkProximity(VERIFY_RADIUS_KM, 'verify')
    if (!proximity.ok) {
      showSnackbar(proximity.message)
      setVerifying(false)
      return
    }

    try {
      // Gated on a live fix, so an accepted verification is genuinely nearby.
      await addVerification(issue.id, user.uid, true)
      const newCount = (issue.verificationCount || 0) + 1
      let newStatus = issue.status
      if (newCount >= 3 && issue.status === 'reported') {
        await updateIssueStatus(issue.id, 'verified')
        newStatus = 'verified'
      }
      setIssue((prev) => ({
        ...prev,
        verifiedBy: [...(prev.verifiedBy || []), user.uid],
        verificationCount: newCount,
        status: newStatus,
      }))
      showSnackbar('Issue verified! Thank you.')
    } catch (err) {
      showSnackbar('Verification failed. Please try again.')
    } finally {
      setVerifying(false)
    }
  }

  const handleComment = async () => {
    if (!commentText.trim()) return
    setCommenting(true)
    try {
      const data = {
        text: commentText.trim(),
        userId: user.uid,
        userName: user.displayName,
        userPhoto: user.photoURL,
        createdAt: serverTimestamp(),
      }
      await addComment(issue.id, data)
      setComments([
        ...comments,
        { ...data, id: Date.now().toString(), createdAt: new Date() },
      ])
      setCommentText('')
    } catch (err) {
      showSnackbar('Failed to post comment.')
    } finally {
      setCommenting(false)
    }
  }

  const handleGenerateComplaint = async () => {
    setComplaintDialog({ open: true, content: '', loading: true })
    try {
      const result = await generateComplaint(issue)
      setComplaintDialog({ open: true, content: result, loading: false })
    } catch (error) {
      console.log(error)
      setComplaintDialog({
        open: true,
        content: 'Failed to generate complaint. Please try again.',
        loading: false,
      })
    }
  }

  const handleStatusChange = async (newStatus) => {
    // Status is forward-only: never allow moving back to an earlier state.
    const currentIndex = STATUS_STEPS.indexOf(issue.status)
    const targetIndex = STATUS_STEPS.indexOf(newStatus)
    if (targetIndex <= currentIndex) {
      showSnackbar('An issue cannot be moved back to a previous status')
      return
    }
    try {
      await updateIssueStatus(issue.id, newStatus)
      setIssue({ ...issue, status: newStatus })
      showSnackbar(`Status updated to ${STATUS_LABELS[newStatus]}`)
    } catch (err) {
      showSnackbar('Failed to update status')
    }
  }

  const handleCopyComplaint = () => {
    navigator.clipboard.writeText(complaintDialog.content)
    showSnackbar('Complaint letter copied to clipboard!')
  }

  const handleResolveClick = () => {
    setResolutionDialog({
      open: true,
      step: 'upload',
      imageFile: null,
      imagePreview: null,
      verifying: false,
      result: null,
    })
  }

  const handleResolutionImageChange = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setResolutionDialog((d) => ({
      ...d,
      imageFile: file,
      imagePreview: URL.createObjectURL(file),
    }))
  }

  const handleVerifyAndResolve = async () => {
    try {
      setResolutionDialog((d) => ({ ...d, verifying: true, step: 'verifying' }))

      // Enforce on-site proximity before doing any AI/upload work.
      const proximity = await checkProximity(RESOLVE_RADIUS_KM, 'resolve')
      if (!proximity.ok) {
        setResolutionDialog((d) => ({ ...d, verifying: false, step: 'upload' }))
        showSnackbar(proximity.message)
        return
      }

      // Read resolution image as base64
      const resolutionB64 = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.onerror = reject
        reader.readAsDataURL(resolutionDialog.imageFile)
      })

      const mimeType = resolutionDialog.imageFile.type || 'image/jpeg'

      // Call AI verification with resolution image + issue text context only
      const aiResult = await verifyResolution(resolutionB64, mimeType, issue)

      if (aiResult.confidence >= 70 && aiResult.verified === true && !aiResult._error) {
        // Upload resolution image to Cloudinary
        const cloudinaryUrl = await uploadImage(resolutionDialog.imageFile)

        // Save to Firestore
        await resolveWithProof(issue.id, {
          imageUrl: cloudinaryUrl,
          aiVerified: aiResult.verified,
          confidence: aiResult.confidence,
          reason: aiResult.reason,
          resolvedBy: { uid: user.uid, name: user.displayName },
        })

        // Update local state
        setIssue((prev) => ({
          ...prev,
          status: 'resolved',
          resolutionProof: {
            imageUrl: cloudinaryUrl,
            aiVerified: aiResult.verified,
            confidence: aiResult.confidence,
            reason: aiResult.reason,
            resolvedBy: { uid: user.uid, name: user.displayName },
          },
        }))

        showSnackbar('Issue marked as resolved with AI verification ✓')
      }

      setResolutionDialog((d) => ({
        ...d,
        verifying: false,
        step: 'result',
        result: aiResult,
      }))
    } catch (error) {
      console.error('handleVerifyAndResolve error:', error?.message)
      setResolutionDialog((d) => ({ ...d, verifying: false, step: 'upload' }))
      showSnackbar(
        'Resolution verification failed: ' + (error?.message || 'Unknown error')
      )
    }
  }

  const handleForceResolve = async () => {
    try {
      const proximity = await checkProximity(RESOLVE_RADIUS_KM, 'resolve')
      if (!proximity.ok) {
        showSnackbar(proximity.message)
        return
      }
      const cloudinaryUrl = await uploadImage(resolutionDialog.imageFile)
      await resolveWithProof(issue.id, {
        imageUrl: cloudinaryUrl,
        aiVerified: false,
        confidence: resolutionDialog.result?.confidence || 0,
        reason: resolutionDialog.result?.reason || 'Manually resolved by admin',
        resolvedBy: { uid: user.uid, name: user.displayName },
      })
      setIssue((prev) => ({
        ...prev,
        status: 'resolved',
        resolutionProof: {
          imageUrl: cloudinaryUrl,
          aiVerified: false,
          confidence: resolutionDialog.result?.confidence || 0,
          reason: 'Manually resolved by admin (override)',
          resolvedBy: { uid: user.uid, name: user.displayName },
        },
      }))
      setResolutionDialog((d) => ({ ...d, open: false }))
      showSnackbar('Issue resolved (manual override)')
    } catch (error) {
      console.error('handleForceResolve error:', error?.message)
      showSnackbar('Failed to resolve: ' + (error?.message || 'Unknown error'))
    }
  }

  const alreadyVerified = user && issue?.verifiedBy?.includes(user.uid)
  const isReporter = user && issue?.reportedBy?.uid === user.uid
  const activeStep = STATUS_STEPS.indexOf(issue?.status || 'reported')

  const cachedDistance =
    userLocation && issue?.location?.lat
      ? getDistanceKm(
          userLocation.lat,
          userLocation.lng,
          issue.location.lat,
          issue.location.lng
        )
      : null

  // Prefer the live GPS fix; fall back to the cached sign-in location.
  const distanceFromIssue =
    liveDistance !== null ? liveDistance : cachedDistance

  const isNearby =
    distanceFromIssue !== null ? distanceFromIssue <= VERIFY_RADIUS_KM : true // if no location, don't restrict

  const nearbyVerificationCount = issue?.verifications
    ? Object.values(issue.verifications).filter((v) => v.isNearby).length
    : 0

  return (
    <Layout>
      {/* Back button */}
      <Button
        startIcon={<ArrowBackIcon />}
        onClick={() => navigate('/')}
        sx={{ mb: 2 }}
      >
        Back to Feed
      </Button>

      {loading ? (
        <Stack spacing={2}>
          <Skeleton
            variant="rectangular"
            height={300}
            sx={{ borderRadius: 2 }}
          />
          <Skeleton variant="text" height={40} />
          <Skeleton variant="text" height={20} />
          <Skeleton variant="text" height={20} />
        </Stack>
      ) : !issue ? (
        <Alert severity="error">Issue not found.</Alert>
      ) : (
        <>
          {/* Main image */}
          <Box
            component="img"
            src={issue.imageUrl}
            alt={issue.title}
            sx={{
              width: '100%',
              maxHeight: 400,
              objectFit: 'cover',
              borderRadius: 2,
              mb: 3,
            }}
          />

          {/* Title row */}
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            justifyContent="space-between"
            alignItems={{ sm: 'center' }}
            spacing={1}
            sx={{ mb: 2 }}
          >
            <Typography variant="h5" fontWeight={700}>
              {issue.title}
            </Typography>
            <Stack direction="row" spacing={1} flexShrink={0}>
              <Chip label={issue.category} color="primary" variant="outlined" />
              <Chip
                label={SEVERITY_LABELS[issue.severity]}
                color={SEVERITY_COLOR[issue.severity]}
                size="small"
              />
            </Stack>
          </Stack>

          {/* Status stepper */}
          <Paper variant="outlined" sx={{ p: 2, mb: 3, borderRadius: 2 }}>
            <Typography variant="subtitle2" fontWeight={600} sx={{ mb: 2 }}>
              Issue Status
            </Typography>
            <Stepper activeStep={activeStep} alternativeLabel>
              {STATUS_STEPS.map((step) => (
                <Step key={step}>
                  <StepLabel>{STATUS_LABELS[step]}</StepLabel>
                </Step>
              ))}
            </Stepper>
          </Paper>

          {/* Resolution Proof */}
          {issue.resolutionProof && (
            <Paper
              variant="outlined"
              sx={{
                p: 2,
                mb: 3,
                borderRadius: 2,
                borderColor: 'success.main',
                bgcolor: 'success.50',
              }}
            >
              <Stack
                direction="row"
                spacing={1}
                alignItems="center"
                sx={{ mb: 1.5 }}
              >
                <CheckCircleIcon color="success" />
                <Typography
                  variant="subtitle2"
                  fontWeight={600}
                  color="success.dark"
                >
                  Resolution Verified
                </Typography>
              </Stack>

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <Box
                  component="img"
                  src={issue.resolutionProof.imageUrl}
                  sx={{
                    width: { xs: '100%', sm: 160 },
                    height: 100,
                    objectFit: 'cover',
                    borderRadius: 1,
                  }}
                />

                <Box flexGrow={1}>
                  {issue.resolutionProof.aiVerified ? (
                    <Chip
                      label={`AI Verified · ${issue.resolutionProof.confidence}% confidence`}
                      color="success"
                      size="small"
                      icon={<AutoAwesomeIcon />}
                      sx={{ mb: 1 }}
                    />
                  ) : (
                    <Chip
                      label="Manually resolved by admin"
                      color="warning"
                      size="small"
                      sx={{ mb: 1 }}
                    />
                  )}

                  <Typography variant="body2" color="text.secondary">
                    {issue.resolutionProof.reason}
                  </Typography>

                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ mt: 0.5, display: 'block' }}
                  >
                    Resolved by {issue.resolutionProof.resolvedBy?.name}
                  </Typography>
                </Box>
              </Stack>
            </Paper>
          )}

          {/* AI Analysis card */}
          {issue.aiGenerated && (
            <Paper
              variant="outlined"
              sx={{
                p: 2,
                mb: 3,
                borderRadius: 2,
                borderColor: 'primary.light',
                bgcolor: 'primary.50',
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center' }}>
                <AutoAwesomeIcon color="primary" fontSize="small" sx={{ mr: 0.5 }} />
                <Typography variant="subtitle2" fontWeight={600}>
                  AI Analysis
                </Typography>
              </Box>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                AI categorized this as {issue.aiGenerated.category} with severity{' '}
                {issue.aiGenerated.severity}/5
              </Typography>
              <Button
                startIcon={<AutoAwesomeIcon />}
                size="small"
                variant="outlined"
                sx={{ mt: 1.5 }}
                onClick={handleGenerateComplaint}
              >
                Generate Formal Complaint Letter
              </Button>
            </Paper>
          )}

          {/* Meta info */}
          <Paper variant="outlined" sx={{ p: 2, mb: 3, borderRadius: 2 }}>
            <Stack spacing={1.5}>
              <Box sx={{ display: 'flex', alignItems: 'center' }}>
                <LocationOnIcon color="primary" fontSize="small" sx={{ mr: 0.75 }} />
                <Typography variant="body2">
                  {issue.location?.address}
                </Typography>
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center' }}>
                <Avatar
                  src={issue.reportedBy?.photoURL}
                  sx={{ width: 24, height: 24, mr: 0.75 }}
                />
                <Typography variant="body2">
                  Reported by {issue.reportedBy?.name}
                </Typography>
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center' }}>
                <AccessTimeIcon
                  fontSize="small"
                  sx={{ color: 'text.secondary', mr: 0.75 }}
                />
                <Typography variant="body2" color="text.secondary">
                  {timeAgo(issue.createdAt)}
                </Typography>
              </Box>
            </Stack>
          </Paper>

          {/* Verification */}
          <Paper variant="outlined" sx={{ p: 2, mb: 3, borderRadius: 2 }}>
            {distanceFromIssue !== null && issue.status !== 'resolved' && (
              <Stack
                direction="row"
                spacing={0.5}
                alignItems="center"
                sx={{ mb: 1 }}
              >
                {isNearby ? (
                  <Chip
                    label={`📍 ${distanceFromIssue.toFixed(
                      1
                    )}km away — Nearby verification`}
                    size="small"
                    color="success"
                    variant="outlined"
                  />
                ) : (
                  <Chip
                    label={`📍 ${distanceFromIssue.toFixed(
                      1
                    )}km away — Too far to verify (within ${VERIFY_RADIUS_KM}km required)`}
                    size="small"
                    color="warning"
                    variant="outlined"
                  />
                )}
              </Stack>
            )}
            <Stack
              direction="row"
              justifyContent="space-between"
              alignItems="center"
            >
              <Box>
                <Typography variant="subtitle2" fontWeight={600}>
                  Community Verification
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {issue.verificationCount || 0} citizen
                  {issue.verificationCount !== 1 ? 's' : ''} verified this
                </Typography>
                {nearbyVerificationCount > 0 && (
                  <Typography variant="caption" color="success.main" display="block">
                    ✓ {nearbyVerificationCount} verified from nearby location
                  </Typography>
                )}
                {(issue.verificationCount || 0) < 3 && (
                  <Typography variant="caption" color="text.secondary">
                    {3 - (issue.verificationCount || 0)} more needed to
                    auto-escalate status
                  </Typography>
                )}
              </Box>

              <Button
                variant={isReporter || alreadyVerified ? 'outlined' : 'contained'}
                color={
                  isReporter ? 'inherit' : alreadyVerified ? 'success' : 'primary'
                }
                startIcon={
                  verifying ? (
                    <CircularProgress size={16} color="inherit" />
                  ) : (
                    <VerifiedOutlinedIcon />
                  )
                }
                disabled={verifying || alreadyVerified || isReporter}
                onClick={handleVerify}
              >
                {isReporter
                  ? 'Your Report'
                  : alreadyVerified
                    ? 'Verified ✓'
                    : 'Verify This Issue'}
              </Button>
            </Stack>
          </Paper>

          {/* Admin: status management */}
          {userRole === 'admin' && (
            <Paper
              variant="outlined"
              sx={{
                p: 2,
                mb: 3,
                borderRadius: 2,
                borderColor: 'warning.main',
                bgcolor: 'warning.50',
              }}
            >
              <Typography
                variant="subtitle2"
                fontWeight={600}
                color="warning.dark"
                sx={{ mb: 2 }}
              >
                🛡️ Admin: Update Issue Status
              </Typography>
              <Stack direction="row" spacing={1} flexWrap="wrap">
                {['reported', 'verified', 'in_progress'].map((status) => (
                  <Button
                    key={status}
                    size="small"
                    variant={issue.status === status ? 'contained' : 'outlined'}
                    color={issue.status === status ? 'primary' : 'inherit'}
                    disabled={STATUS_STEPS.indexOf(status) <= activeStep}
                    onClick={() => handleStatusChange(status)}
                  >
                    {STATUS_LABELS[status]}
                  </Button>
                ))}
                <Button
                  size="small"
                  variant={issue.status === 'resolved' ? 'contained' : 'outlined'}
                  color={issue.status === 'resolved' ? 'success' : 'inherit'}
                  disabled={issue.status === 'resolved'}
                  onClick={handleResolveClick}
                  startIcon={
                    issue.status === 'resolved' ? (
                      <CheckCircleIcon />
                    ) : (
                      <AutoAwesomeIcon />
                    )
                  }
                >
                  {issue.status === 'resolved'
                    ? 'Resolved ✓'
                    : 'Resolve with AI Proof'}
                </Button>
              </Stack>
            </Paper>
          )}

          {/* Comments */}
          <Paper variant="outlined" sx={{ p: 2, mb: 3, borderRadius: 2 }}>
            <Typography variant="subtitle2" fontWeight={600} sx={{ mb: 2 }}>
              Comments ({comments.length})
            </Typography>

            <Stack spacing={2} sx={{ mb: 2 }}>
              {comments.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  No comments yet. Be the first.
                </Typography>
              ) : (
                comments.map((comment) => (
                  <Box key={comment.id}>
                    <Stack direction="row" spacing={1.5}>
                      <Avatar
                        src={comment.userPhoto}
                        sx={{ width: 32, height: 32 }}
                      />
                      <Box flexGrow={1}>
                        <Box
                          sx={{
                            display: 'flex',
                            justifyContent: 'space-between',
                          }}
                        >
                          <Typography variant="caption" fontWeight={600}>
                            {comment.userName}
                          </Typography>
                          <Typography
                            variant="caption"
                            color="text.secondary"
                          >
                            {timeAgo(comment.createdAt)}
                          </Typography>
                        </Box>
                        <Typography variant="body2" sx={{ mt: 0.5 }}>
                          {comment.text}
                        </Typography>
                      </Box>
                    </Stack>
                    <Divider sx={{ mt: 1.5 }} />
                  </Box>
                ))
              )}
            </Stack>

            {user ? (
              <Stack direction="row" spacing={1}>
                <Avatar
                  src={user.photoURL}
                  sx={{ width: 32, height: 32, mt: 0.5 }}
                />
                <TextField
                  fullWidth
                  size="small"
                  multiline
                  maxRows={3}
                  placeholder="Add a comment..."
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                />
                <IconButton
                  color="primary"
                  onClick={handleComment}
                  disabled={commenting || !commentText.trim()}
                >
                  {commenting ? (
                    <CircularProgress size={20} />
                  ) : (
                    <SendIcon />
                  )}
                </IconButton>
              </Stack>
            ) : (
              <Typography variant="body2" color="text.secondary">
                Sign in to add a comment.
              </Typography>
            )}
          </Paper>
        </>
      )}

      {/* Complaint Dialog */}
      <Dialog
        open={complaintDialog.open}
        onClose={() =>
          setComplaintDialog({ ...complaintDialog, open: false })
        }
        maxWidth="md"
        fullWidth
      >
        <DialogTitle>
          <Box sx={{ display: 'flex', alignItems: 'center' }}>
            <AutoAwesomeIcon color="primary" sx={{ mr: 0.75 }} />
            Formal Complaint Letter
          </Box>
        </DialogTitle>
        <DialogContent>
          {complaintDialog.loading ? (
            <Stack alignItems="center" py={4}>
              <CircularProgress />
              <Typography sx={{ mt: 2 }}>
                AI is generating your complaint letter...
              </Typography>
            </Stack>
          ) : (
            <TextField
              fullWidth
              multiline
              rows={16}
              value={complaintDialog.content}
              onChange={(e) =>
                setComplaintDialog({
                  ...complaintDialog,
                  content: e.target.value,
                })
              }
              variant="outlined"
              sx={{ mt: 1 }}
            />
          )}
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() =>
              setComplaintDialog({ ...complaintDialog, open: false })
            }
          >
            Close
          </Button>
          <Button
            variant="contained"
            startIcon={<ContentCopyIcon />}
            onClick={handleCopyComplaint}
          >
            Copy to Clipboard
          </Button>
        </DialogActions>
      </Dialog>

      {/* Resolution Verification Dialog */}
      <Dialog
        open={resolutionDialog.open}
        onClose={() =>
          !resolutionDialog.verifying &&
          setResolutionDialog((d) => ({ ...d, open: false }))
        }
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>
          <Stack direction="row" spacing={1} alignItems="center">
            <AutoAwesomeIcon color="primary" />
            AI-Powered Resolution Verification
          </Stack>
        </DialogTitle>
        <DialogContent>
          {/* Step: upload */}
          {resolutionDialog.step === 'upload' && (
            <Stack spacing={2}>
              <Alert severity="info">
                Upload a current photo of the location to verify the issue is
                resolved. AI will compare it with the original report. You must
                be within {RESOLVE_RADIUS_KM}km of the issue location to resolve
                it.
              </Alert>

              <Box
                sx={{
                  border: '2px dashed',
                  borderColor: 'primary.main',
                  borderRadius: 2,
                  p: 3,
                  textAlign: 'center',
                  cursor: 'pointer',
                }}
                onClick={() => resolutionFileInputRef.current?.click()}
              >
                <input
                  type="file"
                  accept="image/*"
                  ref={resolutionFileInputRef}
                  style={{ display: 'none' }}
                  onChange={handleResolutionImageChange}
                />

                {!resolutionDialog.imagePreview ? (
                  <>
                    <CloudUploadIcon
                      sx={{ fontSize: 40, color: 'primary.main' }}
                    />
                    <Typography>
                      Click to upload resolution proof photo
                    </Typography>
                  </>
                ) : (
                  <img
                    src={resolutionDialog.imagePreview}
                    style={{
                      width: '100%',
                      maxHeight: 220,
                      objectFit: 'cover',
                      borderRadius: 8,
                    }}
                  />
                )}
              </Box>

              {resolutionDialog.imagePreview && (
                <>
                  <Stack direction="row" spacing={1}>
                    <Box
                      component="img"
                      src={issue.imageUrl}
                      sx={{
                        width: '50%',
                        height: 100,
                        objectFit: 'cover',
                        borderRadius: 1,
                      }}
                    />
                    <Box
                      component="img"
                      src={resolutionDialog.imagePreview}
                      sx={{
                        width: '50%',
                        height: 100,
                        objectFit: 'cover',
                        borderRadius: 1,
                      }}
                    />
                  </Stack>
                  <Stack direction="row">
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ width: '50%', textAlign: 'center' }}
                    >
                      Original
                    </Typography>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ width: '50%', textAlign: 'center' }}
                    >
                      Resolution proof
                    </Typography>
                  </Stack>
                </>
              )}
            </Stack>
          )}

          {/* Step: verifying */}
          {resolutionDialog.step === 'verifying' && (
            <Box textAlign="center" py={3}>
              <CircularProgress sx={{ mb: 2 }} />
              <Typography variant="body1" fontWeight={500}>
                AI is comparing images...
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                Analyzing original issue vs resolution photo
              </Typography>
              <LinearProgress sx={{ mt: 3 }} />
            </Box>
          )}

          {/* Step: result */}
          {resolutionDialog.step === 'result' && resolutionDialog.result && (
            <Stack spacing={2}>
              {/* Confidence meter */}
              <Box>
                <Stack
                  direction="row"
                  justifyContent="space-between"
                  sx={{ mb: 0.5 }}
                >
                  <Typography variant="body2" fontWeight={600}>
                    AI Confidence
                  </Typography>
                  <Typography
                    variant="body2"
                    fontWeight={700}
                    color={
                      resolutionDialog.result.confidence >= 70
                        ? 'success.main'
                        : 'warning.main'
                    }
                  >
                    {resolutionDialog.result.confidence}%
                  </Typography>
                </Stack>
                <LinearProgress
                  variant="determinate"
                  value={resolutionDialog.result.confidence}
                  color={
                    resolutionDialog.result.confidence >= 70
                      ? 'success'
                      : 'warning'
                  }
                  sx={{ height: 10, borderRadius: 5 }}
                />
              </Box>

              <Alert
                severity={
                  resolutionDialog.result.confidence >= 70
                    ? 'success'
                    : 'warning'
                }
              >
                {resolutionDialog.result.reason}
              </Alert>

              {resolutionDialog.result.remainingConcerns && (
                <Alert severity="info">
                  {resolutionDialog.result.remainingConcerns}
                </Alert>
              )}

              {resolutionDialog.result.verified === false &&
                resolutionDialog.result.confidence >= 70 && (
                  <>
                    <Alert severity="error" sx={{ fontWeight: 500 }}>
                      🚫 AI has determined this issue is NOT resolved. The
                      submitted photo still shows the problem. Please take a new
                      photo after the issue is actually fixed.
                    </Alert>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ mt: 1, display: 'block' }}
                    >
                      Reason: {resolutionDialog.result.reason}
                    </Typography>
                  </>
                )}

              {resolutionDialog.result.confidence >= 70 &&
                resolutionDialog.result.verified === true && (
                  <Alert severity="success">
                    ✓ Issue automatically marked as resolved based on AI
                    verification.
                  </Alert>
                )}

              {resolutionDialog.result.confidence < 70 &&
                !resolutionDialog.result._error && (
                  <Alert severity="warning">
                    AI confidence is below 70%. You can override and resolve
                    manually.
                  </Alert>
                )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() =>
              setResolutionDialog((d) => ({ ...d, open: false }))
            }
            disabled={resolutionDialog.verifying}
          >
            Cancel
          </Button>

          {resolutionDialog.step === 'upload' &&
            resolutionDialog.imagePreview && (
              <Button
                variant="contained"
                onClick={handleVerifyAndResolve}
                startIcon={<AutoAwesomeIcon />}
              >
                Verify with AI
              </Button>
            )}

          {resolutionDialog.step === 'result' &&
            resolutionDialog.result?.verified === true &&
            resolutionDialog.result?.confidence < 70 &&
            !resolutionDialog.result?._error && (
              <Button
                variant="outlined"
                color="warning"
                onClick={handleForceResolve}
              >
                Override &amp; Resolve Anyway
              </Button>
            )}

          {resolutionDialog.step === 'result' &&
            resolutionDialog.result?.confidence >= 70 &&
            resolutionDialog.result?.verified === true && (
              <Button
                variant="contained"
                color="success"
                onClick={() =>
                  setResolutionDialog((d) => ({ ...d, open: false }))
                }
              >
                Done
              </Button>
            )}
        </DialogActions>
      </Dialog>

      {/* Snackbar */}
      <Snackbar
        open={snackbar.open}
        autoHideDuration={3000}
        onClose={() => setSnackbar({ open: false, message: '' })}
        message={snackbar.message}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      />
    </Layout>
  )
}
