import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './style.css'

// Excalidraw appends its own `excalidraw-assets[-dev]/` directory to this base.
window.EXCALIDRAW_ASSET_PATH = import.meta.env.BASE_URL

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
