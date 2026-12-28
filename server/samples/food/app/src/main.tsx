import { createRoot } from 'react-dom/client'
import { App } from './App'
import { words } from './words'

// @aina/ui goes by the language of the page.
document.documentElement.lang = words.lang

createRoot(document.getElementById('root') as HTMLElement).render(<App />)
