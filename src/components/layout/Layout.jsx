import { Box } from '@mui/material'
import Navbar from './Navbar'

export default function Layout({ children }) {
  return (
    <>
      <Navbar />
      <Box
        component="main"
        sx={{
          pt: 9, // clear the fixed AppBar
          pb: { xs: 8, md: 2 }, // clear BottomNavigation on mobile
          px: 2,
          maxWidth: 'lg',
          mx: 'auto',
        }}
      >
        {children}
      </Box>
    </>
  )
}
