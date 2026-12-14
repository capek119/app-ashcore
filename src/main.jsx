import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

// JSZip's window.postMessage-based scheduler may not run under a file:// origin.
// Keep Office archive exports on timers for the standalone offline build.
if (window.location.protocol === 'file:') {
  window.setImmediate = (callback, ...args) => window.setTimeout(callback, 0, ...args)
  window.clearImmediate = handle => window.clearTimeout(handle)
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
