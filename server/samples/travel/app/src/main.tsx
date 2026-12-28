import { createRoot } from 'react-dom/client'
import { App } from './App'
import { words } from './words'

document.documentElement.lang = words.lang
const root = document.getElementById('root')
if (root) createRoot(root).render(<App />)
