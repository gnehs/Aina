import {
  AinaIcon,
  Aside,
  BarChart,
  Button,
  Card,
  type ColorName,
  Detail,
  DetailList,
  DetailRow,
  Divider,
  FilterBar,
  formatNumber,
  Grid,
  Input,
  List,
  ListItem,
  Page,
  Section,
  SegmentedControl,
  Stat,
  Tile,
} from '@aina/ui'
import { useState } from 'react'

const kinds: Record<string, { color: ColorName; icon: string }> = {
  超商: { color: 'teal', icon: 'shop' },
  吃飯: { color: 'orange', icon: 'chef-hat' },
  玩樂: { color: 'pink', icon: 'ticket' },
  電信: { color: 'blue', icon: 'smartphone' },
}
const receipts = [
  { id: 'a', on: '2026-12-27', shop: '巷口超商', what: '米漿', kind: '超商', cost: 45 },
  { id: 'b', on: '2026-12-27', shop: '小山食堂', what: '兩人晚餐', kind: '吃飯', cost: 1280 },
  { id: 'c', on: '2026-12-27', shop: '河邊書店', what: '明信片', kind: '玩樂', cost: 60 },
  { id: 'd', on: '2026-12-26', shop: '早安漢堡', what: '蛋堡、冰奶茶', kind: '吃飯', cost: 95 },
  { id: 'e', on: '2026-12-25', shop: '巷口超商', what: '雞肉便當、茶葉蛋', kind: '超商', cost: 102 },
  { id: 'f', on: '2026-12-25', shop: '阿澤早餐', what: '蛋餅、豆漿', kind: '吃飯', cost: 70 },
  { id: 'g', on: '2026-12-25', shop: '電信費', what: '12 月帳單', kind: '電信', cost: 499 },
]
const months = [31, 36, 105, 80, 68, 312, 57, 63, 120, 80, 155, 70].map((n, i) => ({
  月份: `2026-${String(i + 1).padStart(2, '0')}`,
  金額: n * 100,
}))
const money = (n: number) => formatNumber(n, 'money')

/** Receipts by day, with the one looked at beside them: ?look=tool&color=gray#receipts */
export function Receipts() {
  const [view, setView] = useState<'list' | 'sums'>('list')
  const [month, setMonth] = useState('2026-12')
  const [kind, setKind] = useState<string | null>(null)
  const [at, setAt] = useState<string | null>(() =>
    // Where the detail is a dialog, a page does not begin with one open.
    innerWidth < 1000 || document.documentElement.dataset.ainaLook === 'poster' ? null : 'a',
  )
  const shown = receipts.filter((r) => !kind || r.kind === kind)
  const row = receipts.find((r) => r.id === at)
  const nth = months.findIndex((m) => m.月份 === month)
  const sum = months[nth]?.金額 ?? 0
  const before = months[nth - 1]?.金額
  return (
    <Page
      width="wide"
      title="發票管家"
      actions={
        <>
          <SegmentedControl
            label="檢視"
            value={view}
            onChange={setView}
            options={[
              { value: 'list', label: '紀錄' },
              { value: 'sums', label: '分析' },
            ]}
          />
          <Input type="search" aria-label="搜尋" placeholder="搜尋店家、品項" />
        </>
      }
    >
      <Card>
        <Grid size="split">
          <Stat
            main
            label={`${Number(month.slice(5))} 月花了`}
            value={sum}
            format="money"
            meta={before ? `比上個月${sum > before ? '多' : '少'} ${money(Math.abs(sum - before))}` : undefined}
          />
          <BarChart title="每個月" data={months} x="月份" y="金額" format="money" main={month} onPick={setMonth} />
        </Grid>
      </Card>
      <FilterBar
        label="分類"
        options={Object.entries(kinds).map(([value, { color }]) => ({ value, color }))}
        value={kind}
        onChange={setKind}
      />
      {[...new Set(shown.map((r) => r.on))].map((on) => (
        <Section key={on} date={on}>
          <List label={on}>
            {shown
              .filter((r) => r.on === on)
              .map((r) => (
                <ListItem
                  key={r.id}
                  icon={
                    <Tile color={kinds[r.kind]?.color ?? 'gray'}>
                      <AinaIcon name={kinds[r.kind]?.icon ?? 'bill'} />
                    </Tile>
                  }
                  title={r.shop}
                  meta={r.what}
                  value={money(r.cost)}
                  current={r.id === at}
                  onClick={() => setAt(r.id)}
                />
              ))}
          </List>
        </Section>
      ))}
      <Aside>
        {row ? (
          <Detail title={row.shop} description="12 月 27 日 19:44" onClose={() => setAt(null)}>
            <DetailList>
              <DetailRow label={`${row.what} × 2`}>{money(row.cost + 25)}</DetailRow>
              <DetailRow label="第 2 件折扣">{money(-25)}</DetailRow>
              <DetailRow label="合計" strong>
                {money(row.cost)}
              </DetailRow>
            </DetailList>
            <Divider />
            <DetailList>
              <DetailRow label="發票號碼">AB-12345678</DetailRow>
              <DetailRow label="付款">現金</DetailRow>
            </DetailList>
            <Button wide>看這家的 34 張</Button>
          </Detail>
        ) : null}
      </Aside>
    </Page>
  )
}
