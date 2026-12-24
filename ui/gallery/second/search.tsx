import { Button, Dialog, Field, Form, Inline, SearchSelect, Section, Stack } from '@aina/ui'
import { useState } from 'react'

const people = ['小美', '阿明', '小華', '怡君', '志豪', '雅婷', '冠宇', '佳穎', '承恩', '詩涵', '柏翰', '思妤']
const places = [
  { value: 'tpe', label: '台北車站' },
  { value: 'kix', label: '關西國際機場' },
  { value: 'long', label: '名稱很長很長的集合地點，寫到手機的一行放不下，要能換行而且不能把畫面撐破' },
  { value: 'nara', label: '奈良公園' },
]
const stock = Array.from({ length: 500 }, (_, i) => `品項 ${String(i + 1).padStart(3, '0')}`)

export function Search() {
  const [sent, setSent] = useState('')
  const [picked, setPicked] = useState<string[]>(['阿明'])
  const send = (data: FormData) => setSent(JSON.stringify({ place: data.get('place'), who: data.getAll('who') }))
  return (
    <Section title="可搜尋的選單">
      <Stack>
        <Form onSubmit={send}>
          <Field label="集合地點" hint="打字就能找">
            <SearchSelect name="place" required options={places} />
          </Field>
          <Field label="同行的人">
            <SearchSelect name="who" multiple options={people} defaultValue={['小美']} />
          </Field>
          <Inline>
            <Button type="submit" variant="primary">
              送出
            </Button>
            <Button type="reset">重設</Button>
          </Inline>
          <output id="search-sent">{sent}</output>
        </Form>
        <SearchSelect aria-label="受控的多選" multiple options={people} value={picked} onChange={setPicked} />
        <output id="search-picked">{picked.join('、')}</output>
        <SearchSelect aria-label="五百項" options={stock} />
        <SearchSelect aria-label="只有一項" options={['只有這一項']} />
        <SearchSelect aria-label="沒有選項" options={[]} />
        <SearchSelect aria-label="重複的選項" options={['交通', '餐飲', '交通', '住宿', '餐飲']} />
        <SearchSelect aria-label="停用" options={people} defaultValue="小美" disabled />
        <Form onSubmit={() => setSent('外面的表單送出了')}>
          <SearchSelect aria-label="不在 Field 裡的必填" name="must" required options={people} />
          <Button type="submit">送出這一個</Button>
        </Form>
        <Dialog trigger={<Button>在對話框裡選</Button>} title="新增行程">
          <Field label="誰要去">
            <SearchSelect multiple options={people} />
          </Field>
        </Dialog>
      </Stack>
    </Section>
  )
}
