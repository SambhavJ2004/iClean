import { useState, useEffect } from 'react'
import { useNavigate, useLocation, Link as RouterLink } from 'react-router-dom'
import {
  AppBar,
  Toolbar,
  Box,
  Button,
  Typography,
  Avatar,
  Stack,
  Paper,
  BottomNavigation,
  BottomNavigationAction,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  useTheme,
  useMediaQuery,
} from '@mui/material'
import LocationOnIcon from '@mui/icons-material/LocationOn'
import HomeIcon from '@mui/icons-material/Home'
import MapIcon from '@mui/icons-material/Map'
import AddCircleIcon from '@mui/icons-material/AddCircle'
import BarChartIcon from '@mui/icons-material/BarChart'
import PersonIcon from '@mui/icons-material/Person'
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutline'
import { useAuth } from '../../contexts/AuthContext'

// Routes used by the mobile BottomNavigation, in tab order.
const MOBILE_ROUTES = ['/', '/map', '/report', '/dashboard', '/profile']

export default function Navbar() {
  const theme = useTheme()
  const isDesktop = useMediaQuery(theme.breakpoints.up('md'))
  const navigate = useNavigate()
  const location = useLocation()
  const { user, signInWithGoogle, signOut } = useAuth()

  const [mobileValue, setMobileValue] = useState(() => {
    const idx = MOBILE_ROUTES.indexOf(location.pathname)
    return idx === -1 ? 0 : idx
  })

  const [showAuthDialog, setShowAuthDialog] = useState(false)
  const [inviteCode, setInviteCode] = useState('')

  useEffect(() => {
    const idx = MOBILE_ROUTES.indexOf(location.pathname)
    if (idx !== -1) setMobileValue(idx)
  }, [location.pathname])

  const handleSignOut = async () => {
    try {
      await signOut()
    } catch (err) {
      console.error('Sign out failed:', err)
    }
  }

  return (
    <>
      <AppBar
        position="fixed"
        elevation={1}
        sx={{ backgroundColor: '#fff', color: 'primary.main' }}
      >
        <Toolbar>
          {/* Brand */}
          <Box
            component={RouterLink}
            to="/"
            sx={{
              display: 'flex',
              alignItems: 'center',
              textDecoration: 'none',
              color: 'primary.main',
              flexGrow: 1,
            }}
          >
            <LocationOnIcon sx={{ color: 'primary.main', mr: 0.5 }} />
            <Typography
              variant="h6"
              sx={{ fontWeight: 700, color: 'primary.main' }}
            >
              iClean
            </Typography>
          </Box>

          {/* Desktop nav */}
          {isDesktop && (
            <Stack direction="row" spacing={1} alignItems="center">
              <Button color="primary" component={RouterLink} to="/">
                Home
              </Button>
              <Button color="primary" component={RouterLink} to="/map">
                Map
              </Button>
              <Button color="primary" component={RouterLink} to="/dashboard">
                Dashboard
              </Button>

              <Button
                variant="contained"
                size="small"
                color="primary"
                startIcon={<AddCircleOutlineIcon />}
                onClick={() =>
                  user ? navigate('/report') : setShowAuthDialog(true)
                }
              >
                Report Issue
              </Button>

              {user ? (
                <Stack direction="row" spacing={1.5} alignItems="center">
                  <Box
                    onClick={() => navigate('/profile')}
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 1.5,
                      cursor: 'pointer',
                    }}
                  >
                    <Avatar
                      src={user.photoURL || undefined}
                      alt={user.displayName || 'User'}
                      sx={{ width: 32, height: 32 }}
                    />
                    <Typography variant="body2" sx={{ color: 'text.primary' }}>
                      {user.displayName}
                    </Typography>
                  </Box>
                  <Button
                    color="primary"
                    variant="outlined"
                    onClick={handleSignOut}
                  >
                    Sign Out
                  </Button>
                </Stack>
              ) : (
                <Button
                  variant="contained"
                  color="primary"
                  onClick={() => setShowAuthDialog(true)}
                >
                  Sign In
                </Button>
              )}
            </Stack>
          )}
        </Toolbar>
      </AppBar>

      {/* Mobile bottom navigation */}
      {!isDesktop && (
        <Paper
          elevation={3}
          sx={{
            position: 'fixed',
            bottom: 0,
            left: 0,
            right: 0,
            zIndex: (t) => t.zIndex.appBar,
          }}
        >
          <BottomNavigation
            showLabels
            value={mobileValue}
            onChange={(event, newValue) => {
              const route = MOBILE_ROUTES[newValue]
              if (route === '/report' && !user) {
                setShowAuthDialog(true)
                return
              }
              setMobileValue(newValue)
              navigate(route)
            }}
          >
            <BottomNavigationAction label="Home" icon={<HomeIcon />} />
            <BottomNavigationAction label="Map" icon={<MapIcon />} />
            <BottomNavigationAction
              label="Report"
              icon={<AddCircleIcon sx={{ fontSize: 34, color: 'primary.main' }} />}
            />
            <BottomNavigationAction label="Dashboard" icon={<BarChartIcon />} />
            <BottomNavigationAction label="Profile" icon={<PersonIcon />} />
          </BottomNavigation>
        </Paper>
      )}

      {/* Sign-in prompt when reporting while unauthenticated */}
      <Dialog
        open={showAuthDialog}
        onClose={() => setShowAuthDialog(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Sign in to iClean</DialogTitle>
        <DialogContent>
          <Box textAlign="center" py={2}>
            <LocationOnIcon sx={{ fontSize: 56, color: 'primary.main', mb: 1 }} />
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              Sign in with your Google account to report issues, verify
              community problems, and track resolutions.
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
    </>
  )
}
