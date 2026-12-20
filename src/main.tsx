import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
// ONLINE: registers the URLs of the app's own files before anything loads them.
import './assets/bundled'
import App from './App.tsx'
// NEW (i18n): the page's catalog first (none for English). A failure rejects this module, so the start-up code's
// import() of it rejects too and shows the load-failure page (src/boot/boot.ts). The language list's switch takes each
// page's title from the build's own head table.
import { loadMessages, setPageTitles } from './i18n/index'
import { PAGES } from '../scripts/site-pages.mjs'

setPageTitles(PAGES)
await loadMessages()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
