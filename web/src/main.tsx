import './styles/index.css'
import { keepEscapeToTheList } from '@aina/ui/select-escape'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './ui/App'
import { keepStrayFilesOut } from './ui/files/drop'
import { noticeBrokenStyles } from './ui/OnDemand'

noticeBrokenStyles()
keepStrayFilesOut()
keepEscapeToTheList()

const root = document.getElementById('root')
if (!root) throw new Error('#root is missing from index.html')
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
