import { useRows } from '@aina/sdk'
import { Button, Inline, Page } from '@aina/ui'
import { useState } from 'react'
import './stops.css'

export function App() {
  const { data } = useRows({ database: 'nd_…', table: '行程' }, { limit: 500 })
  const [day, setDay] = useState(new Date().toLocaleDateString('sv'))
  const [sort, setSort] = useState('時間')
  const days = [...new Set(data?.rows.map((r) => String(r.cells['日期'])))].sort()
  const shown = data?.rows.filter((r) => r.cells['日期'] === day) ?? []
  return (
    <Page title="京都行程">
      <Inline>
        {days.map((d) => (
          <Button key={d} variant={d === day ? 'primary' : 'default'} onClick={() => setDay(d)}>
            {new Date(d).toLocaleDateString('zh-TW', { month: 'long', day: 'numeric', weekday: 'short' })}
          </Button>
        ))}
      </Inline>
      <select value={sort} onChange={(e) => setSort(e.currentTarget.value)}>
        <option>時間</option>
        <option>名稱</option>
      </select>
      <div className="wide">
        {shown.map((r) => (
          <div className="stop" key={r.rowId}>
            <span className="time">{String(r.cells['時間'])}</span>
            <b>{String(r.cells['名稱'])}</b>
            <button type="button">看這個地方的詳細資料</button>
            <p className="where">{String(r.cells['備註'] ?? r.cells['地點'])}，走過去大約十五分鐘</p>
          </div>
        ))}
      </div>
    </Page>
  )
}
