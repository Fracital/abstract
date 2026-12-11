import './api-origin'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import StagingDashboard from './staging/staging-dashboard.tsx'
import { guardAgainstOverlayTraps } from './overlay-guard.ts'

// On staging, the whole UI is the management dashboard — not the proxy app.
const staging = location.hostname.startsWith('staging.') || new URL(location.href).searchParams.has('staging')

if (!staging) guardAgainstOverlayTraps()

createRoot(document.getElementById('root')!).render(<StrictMode>{staging ? <StagingDashboard /> : <App />}</StrictMode>)
