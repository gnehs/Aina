/** What changed lately in every project, on a page of its own under the home page (docs/decisions/90). */
import '../../styles/notices.css'
import { text } from '../../text'
import { Changes } from './Changes'

export default function ChangesPage() {
  return (
    <div className="main-scroll">
      <div className="page notices">
        <h1 className="page-title">{text.notices.changes}</h1>
        <Changes />
      </div>
    </div>
  )
}
