# iClean — AI-Powered Hyperlocal Civic Issue Reporter

iClean is a community-driven platform that lets citizens report local civic issues (potholes, garbage, broken streetlights, water leakage, and more) using AI-assisted reporting, and lets municipal admins verify and resolve them using AI-powered before/after comparison.

**Live App:** https://iclean-fb29b.web.app
**Hackathon Problem Statement:** Community Hero — Hyperlocal Problem Solver

---

## Problem Statement

Communities frequently face issues such as potholes, water leakages, damaged streetlights, and waste management concerns. Reporting these issues is often fragmented, hard to track, and lacks transparency. iClean solves this by combining AI-assisted reporting, community verification, geolocation, and AI-powered resolution proof — all in one platform.

---

## Key Features

### For Citizens
- **AI-Assisted Reporting** — Upload a photo of an issue and Gemini Vision automatically detects the category, severity, and writes a formal description.
- **GPS-Based Local Feed** — Issues are filtered by proximity using the Haversine distance formula; users set their own radius (5–100 km).
- **Community Verification** — Citizens can verify nearby issues; issues automatically escalate status after enough verifications.
- **Formal Complaint Letters** — Gemini generates a ready-to-send formal complaint letter addressed to the relevant municipal department.
- **Escalation Letters** — For issues pending too long, Gemini generates an escalation letter to senior authorities.
- **Interactive Map** — Leaflet-based map with color-coded pins by status and a visual radius boundary around the user's location.
- **Civic Points & Leaderboard** — Gamified contribution tracking.

### For Admins
- **Role-Based Access** — Admins get elevated permissions via a Firestore-managed, usage-limited invite code system.
- **AI Resolution Verification** — Before marking an issue resolved, admins upload a proof photo. Gemini Vision compares it against the original issue context and returns a confidence score and verdict (verified / not verified). Issues only auto-resolve when AI explicitly confirms resolution.
- **Area Dashboard** — Real-time stats, charts (status & category breakdown), overdue issue tracking, and an AI-generated area insight summary.
- **Status Pipeline Control** — Manage issue lifecycle: Reported → Verified → In Progress → Resolved.

### Cross-Cutting
- **Real-time Sync** — Firestore `onSnapshot` listeners keep feed, map, and dashboard live across all users.
- **Archive System** — Unverified issues older than 7 days move to an archive view to keep the live feed clean.
- **Priority Sorting** — Sort issues by recency, severity, or a computed priority score (severity + verifications + age).

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React + Vite + Material UI (MUI v5) |
| Backend / Database | Firebase Firestore (real-time) |
| Authentication | Firebase Auth (Google Sign-In) |
| Image Hosting | Cloudinary |
| AI | Google Gemini API (gemini-2.5-flash) — Vision analysis, complaint generation, escalation letters, resolution verification, area insights |
| Maps | Leaflet + OpenStreetMap |
| Charts | Recharts |
| Hosting | Firebase Hosting |

---

## Google Technologies Utilized

- **Gemini API (Google AI Studio)** — powers all AI features: image-based issue categorization and severity scoring, formal complaint letter generation, escalation letter generation, AI-powered resolution verification (before/after image comparison with confidence scoring), and AI-generated area insight summaries.
- **Firebase Firestore** — real-time NoSQL database for issues, users, and invite codes.
- **Firebase Authentication** — Google Sign-In based auth with role management.
- **Firebase Hosting** — production deployment (Google Cloud infrastructure).

---

## AI Architecture (Agentic Depth)

iClean uses Gemini not just for text generation but as a decision-making layer:

1. **Image Analysis** — Classifies issue category, assigns a 1–5 severity score with reasoning, and drafts a formal description — all from a single photo upload.
2. **Resolution Verification** — Compares a submitted "after" photo against the original issue context. Returns `verified: true/false` with a confidence score. The system only auto-resolves an issue when AI explicitly confirms resolution above a confidence threshold — preventing false resolutions.
3. **Document Generation** — Produces formal complaint and escalation letters addressed to the correct municipal department based on issue category.
4. **Area Insights** — Analyzes aggregate issue data for a user's area and generates a natural-language summary with actionable recommendations.

---

## Project Structure

```
src/
  components/layout/    # Navbar, Layout wrapper
  contexts/              # AuthContext (auth, role, location state)
  pages/                  # Home, Map, Report, IssueDetail, Dashboard, Profile
  services/               # firebase.js, gemini.js, cloudinary.js, issueService.js
  utils/                  # geo.js (Haversine distance calculations)
```

---

## Running Locally

```bash
git clone https://github.com/SambhavJ2004/iClean.git
cd iClean
npm install
```

Create a `.env` file in the root with:

```env
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
VITE_GEMINI_API_KEY=
VITE_CLOUDINARY_CLOUD_NAME=
VITE_CLOUDINARY_UPLOAD_PRESET=
```

Then run:

```bash
npm run dev
```

---

## Notes for Evaluators

- The Gemini API key is exposed client-side for this hackathon prototype. A production deployment would proxy all AI calls through a backend service.
- Firebase Firestore is on the free Spark plan — no Cloud Functions are used; all logic runs client-side.
- Admin access during this demo can be granted via an invite code system (Firestore-managed, usage-limited) rather than manual approval, to simulate municipal onboarding.

---

## Team

Built by Sambhav Jain for the Community Hero hackathon track.
