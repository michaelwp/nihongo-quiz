import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import SiteFooter from './components/SiteFooter.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <SiteFooter />
  </StrictMode>,
)
