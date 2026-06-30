import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { serverTimestamp } from 'firebase/firestore'
import {
  Box,
  Paper,
  Typography,
  TextField,
  Select,
  MenuItem,
  FormControl,
  InputLabel,
  Button,
  Slider,
  Chip,
  Alert,
  LinearProgress,
  CircularProgress,
  Snackbar,
  Divider,
  IconButton,
  Stack,
} from '@mui/material'
import CloudUploadIcon from '@mui/icons-material/CloudUpload'
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import LocationOnIcon from '@mui/icons-material/LocationOn'
import MyLocationIcon from '@mui/icons-material/MyLocation'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import SendIcon from '@mui/icons-material/Send'
import ReportProblemIcon from '@mui/icons-material/ReportProblem'
import Layout from '../components/layout/Layout'
import { useAuth } from '../contexts/AuthContext'
import { analyzeIssueImage } from '../services/gemini'
import { uploadImage } from '../services/cloudinary'
import { createIssue, getUserDoc, createOrUpdateUserDoc } from '../services/issueService'

const CATEGORIES = [
  'Pothole',
  'Broken Streetlight',
  'Garbage/Waste',
  'Water Leakage',
  'Damaged Road',
  'Encroachment',
  'Sewage',
  'Other',
]

const SEVERITY_LABELS = {
  1: 'Minor',
  2: 'Low',
  3: 'Moderate',
  4: 'High',
  5: 'Critical',
}

const SEVERITY_COLORS = {
  1: 'success',
  2: 'success',
  3: 'warning',
  4: 'error',
  5: 'error',
}

function severitySliderColor(severity) {
  if (severity >= 4) return 'error'
  if (severity === 3) return 'warning'
  return 'success'
}

export default function ReportIssue() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const fileInputRef = useRef(null)

  const [imageFile, setImageFile] = useState(null)
  const [imagePreview, setImagePreview] = useState(null)
  const [aiAnalysis, setAiAnalysis] = useState(null)
  const [analyzing, setAnalyzing] = useState(false)
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    category: 'Other',
    severity: 3,
  })
  const [location, setLocation] = useState(null)
  const [fetchingLocation, setFetchingLocation] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState(null)
  const [snackbar, setSnackbar] = useState({ open: false, message: '' })

  const showSnackbar = (message) => {
    setSnackbar({ open: true, message })
  }

  const analyzeImage = (file) => {
    setAnalyzing(true)
    const reader = new FileReader()

    reader.onload = async () => {
      try {
        const base64 = reader.result.split(',')[1]
        const mimeType = file.type
        const result = await analyzeIssueImage(base64, mimeType)
        if (result._error) {
          const msg =
            result._error === '503'
              ? 'Gemini is busy right now. Please fill the form manually or try re-uploading.'
              : result._error === '429'
                ? 'API quota reached. Please fill the form manually.'
                : 'AI analysis unavailable. Please fill the form manually.'
          showSnackbar(msg)
          setAnalyzing(false)
          return
        }
        setAiAnalysis(result)
        setFormData((prev) => ({
          ...prev,
          title: result.title,
          category: result.category,
          severity: result.severity,
          description: result.aiDescription,
        }))
        setAnalyzing(false)
      } catch (err) {
        setAnalyzing(false)
        showSnackbar('AI analysis failed. Please fill in details manually.')
      }
    }

    reader.onerror = () => {
      setAnalyzing(false)
      showSnackbar('AI analysis failed. Please fill in details manually.')
    }

    reader.readAsDataURL(file)
  }

  const handleImageChange = (e) => {
    const file = e.target.files[0]
    if (!file) return
    setImageFile(file)
    setImagePreview(URL.createObjectURL(file))
    analyzeImage(file)
  }

  const handleLocationDetect = () => {
    setFetchingLocation(true)
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          const { latitude: lat, longitude: lng } = position.coords
          const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json`
          )
          const data = await res.json()
          const addr = data.address || {}
          const city =
            addr.city ||
            addr.town ||
            addr.village ||
            addr.suburb ||
            addr.municipality ||
            addr.county ||
            'Unknown'
          setLocation({ lat, lng, address: data.display_name, city })
        } catch (err) {
          showSnackbar('Could not get location. Please enable location access.')
        } finally {
          setFetchingLocation(false)
        }
      },
      (error) => {
        showSnackbar('Could not get location. Please enable location access.')
        setFetchingLocation(false)
      }
    )
  }

  const handleSubmit = async () => {
    setSubmitting(true)
    setSubmitError(null)
    try {
      const imageUrl = await uploadImage(imageFile)
      const issueData = {
        title: formData.title,
        description: formData.description,
        category: formData.category,
        severity: formData.severity,
        status: 'reported',
        imageUrl,
        location: {
          lat: location.lat,
          lng: location.lng,
          address: location.address,
          city: location.city,
        },
        reportedBy: {
          uid: user.uid,
          name: user.displayName,
          photoURL: user.photoURL,
        },
        verifiedBy: [],
        verificationCount: 0,
        aiGenerated: aiAnalysis
          ? {
              category: aiAnalysis.category,
              severity: aiAnalysis.severity,
              title: aiAnalysis.title,
            }
          : null,
        createdAt: serverTimestamp(),
      }
      const newId = await createIssue(issueData)

      // Seed the reporter's home area from their first report's city.
      try {
        const userDoc = await getUserDoc(user.uid)
        if (userDoc && !userDoc.area) {
          await createOrUpdateUserDoc(user.uid, { area: location.city })
        }
      } catch (err) {
        // non-fatal: area is a convenience, don't block navigation
        console.warn('Could not update user area:', err)
      }

      navigate(`/issue/${newId}`)
    } catch (error) {
      setSubmitError(error.message)
      setSubmitting(false)
    }
  }

  const isSubmitDisabled =
    !imageFile ||
    !location ||
    !formData.title.trim() ||
    submitting ||
    analyzing

  return (
    <Layout>
      <Paper sx={{ maxWidth: 800, mx: 'auto', p: { xs: 2, md: 4 }, mt: 3 }}>
        {/* Header */}
        <Box sx={{ mb: 3 }}>
          <Typography variant="h5" fontWeight={600}>
            Report a Community Issue
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            Upload a photo and our AI will help fill in the details
          </Typography>
        </Box>
        <Divider sx={{ mb: 3 }} />

        {/* Section 1: Image Upload */}
        <Typography variant="subtitle1" fontWeight={500} sx={{ mb: 1.5 }}>
          Issue Photo *
        </Typography>

        <Box
          onClick={() => fileInputRef.current?.click()}
          sx={{
            border: '2px dashed',
            borderColor: imageFile ? 'primary.main' : 'grey.400',
            borderRadius: 2,
            p: 3,
            textAlign: 'center',
            cursor: 'pointer',
            bgcolor: imageFile ? 'primary.50' : 'grey.50',
            transition: 'all 0.2s',
            position: 'relative',
            overflow: 'hidden',
          }}
        >
          <input
            type="file"
            accept="image/*"
            ref={fileInputRef}
            onChange={handleImageChange}
            style={{ display: 'none' }}
          />

          {!imagePreview ? (
            <>
              <CloudUploadIcon
                sx={{ fontSize: 48, color: 'primary.main', mb: 1 }}
              />
              <Typography>Click to upload your photo</Typography>
              <Typography variant="caption" color="text.secondary">
                JPG, PNG up to 10MB
              </Typography>
            </>
          ) : (
            <>
              <img
                src={imagePreview}
                alt="Issue preview"
                style={{
                  width: '100%',
                  maxHeight: 280,
                  objectFit: 'cover',
                  borderRadius: 8,
                }}
              />
              <Button
                size="small"
                variant="contained"
                onClick={(e) => {
                  e.stopPropagation()
                  fileInputRef.current?.click()
                }}
                sx={{ position: 'absolute', bottom: 16, right: 16 }}
              >
                Change Photo
              </Button>
            </>
          )}
        </Box>

        {/* Section 2: AI Analysis Status */}
        {(analyzing || aiAnalysis) && (
          <Box sx={{ mt: 2, mb: 1 }}>
            {analyzing && (
              <>
                <LinearProgress sx={{ mb: 1 }} />
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                  <AutoAwesomeIcon fontSize="small" color="primary" />
                  <Typography variant="body2">
                    AI is analyzing your image...
                  </Typography>
                </Box>
              </>
            )}

            {aiAnalysis && !analyzing && (
              <>
                <Alert severity="info" icon={<AutoAwesomeIcon />}>
                  AI has pre-filled the form based on your image. Review and edit
                  if needed.
                </Alert>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ mt: 0.5, display: 'block' }}
                >
                  {aiAnalysis.severityReason}
                </Typography>
              </>
            )}
          </Box>
        )}

        <Divider sx={{ my: 3 }} />

        {/* Section 3: Issue Details */}
        <Typography variant="subtitle1" fontWeight={500} sx={{ mb: 2 }}>
          Issue Details
        </Typography>

        <Stack spacing={3}>
          <TextField
            fullWidth
            label="Issue Title *"
            value={formData.title}
            onChange={(e) =>
              setFormData((prev) => ({ ...prev, title: e.target.value }))
            }
            helperText="Describe the issue in one line"
            InputProps={{
              endAdornment:
                aiAnalysis && aiAnalysis.title ? (
                  <Chip
                    label="AI"
                    size="small"
                    color="primary"
                    variant="outlined"
                  />
                ) : null,
            }}
          />

          <FormControl fullWidth>
            <InputLabel id="category-label">Category</InputLabel>
            <Select
              labelId="category-label"
              label="Category"
              value={formData.category}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, category: e.target.value }))
              }
            >
              {CATEGORIES.map((category) => (
                <MenuItem key={category} value={category}>
                  {category}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          <Box>
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1,
                mb: 1,
              }}
            >
              <Typography>Severity Level</Typography>
              <Chip
                label={SEVERITY_LABELS[formData.severity]}
                color={SEVERITY_COLORS[formData.severity]}
                size="small"
              />
            </Box>
            <Slider
              value={formData.severity}
              min={1}
              max={5}
              step={1}
              color={severitySliderColor(formData.severity)}
              marks={[
                { value: 1, label: 'Minor' },
                { value: 3, label: 'Moderate' },
                { value: 5, label: 'Critical' },
              ]}
              onChange={(e, value) =>
                setFormData((prev) => ({ ...prev, severity: value }))
              }
            />
          </Box>

          <TextField
            fullWidth
            multiline
            rows={4}
            label="Additional Details"
            value={formData.description}
            onChange={(e) =>
              setFormData((prev) => ({ ...prev, description: e.target.value }))
            }
            helperText="Add any context not visible in the photo (optional)"
          />
        </Stack>

        <Divider sx={{ my: 3 }} />

        {/* Section 4: Location */}
        <Typography variant="subtitle1" fontWeight={500} sx={{ mb: 1.5 }}>
          <LocationOnIcon
            sx={{ verticalAlign: 'middle', mr: 0.5, color: 'primary.main' }}
          />
          Issue Location *
        </Typography>

        {!location && !fetchingLocation && (
          <Box>
            <Button
              variant="outlined"
              startIcon={<MyLocationIcon />}
              onClick={handleLocationDetect}
            >
              Detect My Location
            </Button>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', mt: 0.5 }}
            >
              We'll use your GPS to pin the issue on the map
            </Typography>
          </Box>
        )}

        {fetchingLocation && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <CircularProgress size={20} />
            <Typography>Getting your location...</Typography>
          </Box>
        )}

        {location && (
          <Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <CheckCircleIcon color="success" fontSize="small" />
              <Typography
                sx={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {location.address}
              </Typography>
            </Box>
            <Typography variant="caption" color="text.secondary">
              {location.lat.toFixed(5)}, {location.lng.toFixed(5)}
            </Typography>
            <Box>
              <Button size="small" onClick={() => setLocation(null)}>
                Change
              </Button>
            </Box>
          </Box>
        )}

        <Divider sx={{ my: 3 }} />

        {/* Submit */}
        {submitError && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {submitError}
          </Alert>
        )}

        <Button
          fullWidth
          variant="contained"
          size="large"
          disabled={isSubmitDisabled}
          onClick={handleSubmit}
          startIcon={
            submitting ? (
              <CircularProgress size={20} color="inherit" />
            ) : (
              <SendIcon />
            )
          }
          sx={{ py: 1.5, fontSize: '1rem' }}
        >
          {submitting ? 'Submitting...' : 'Submit Issue Report'}
        </Button>
      </Paper>

      <Snackbar
        open={snackbar.open}
        autoHideDuration={4000}
        onClose={() => setSnackbar({ open: false, message: '' })}
        message={snackbar.message}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      />
    </Layout>
  )
}
