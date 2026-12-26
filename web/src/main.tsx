import '@aina/ui/base.css'
import '@aina/ui/Button.css'
import '@aina/ui/Field.css'
import '@aina/ui/check.css'
import '@aina/ui/select.css'
import '@aina/ui/Overlay.css'
import '@aina/ui/Data.css'
import '@aina/ui/trough.css'
import './styles/index.css'
import { keepEscapeToTheList } from '@aina/ui/select-escape'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { holdInstallPrompt } from './state/install'
import { listenForNotifications } from './state/push'
import { App } from './ui/App'
import { keepStrayFilesOut } from './ui/files/drop'
import { noticeBrokenStyles } from './ui/OnDemand'

noticeBrokenStyles()
holdInstallPrompt()
listenForNotifications()
keepStrayFilesOut()
keepEscapeToTheList()

const root = document.getElementById('root')
if (!root) throw new Error('#root is missing from index.html')
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
