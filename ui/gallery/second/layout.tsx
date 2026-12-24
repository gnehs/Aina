import {
  Avatar,
  Button,
  Card,
  Carousel,
  Collapsible,
  DetailList,
  DetailRow,
  Field,
  Form,
  Grid,
  Inline,
  Input,
  Section,
  Stack,
  Stat,
  Steps,
} from '@aina/ui'
import { useState } from 'react'

const picture = (color: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="260"><rect width="400" height="260" fill="${color}"/><circle cx="290" cy="80" r="40" fill="#fff"/></svg>`)}`

const long = '這是一個很長很長的名稱，長到一行一定放不下，要看它怎麼換行而不會撐出畫面'
const unbroken = 'averyveryveryveryveryveryveryveryverylongwordwithoutanyspaces'
const places = ['清水寺', '金閣寺', '伏見稻荷大社', '嵐山', '二条城', '銀閣寺', '八坂神社', '錦市場']
const names = ['王小明', '陳小美', '阿明', '小華', '歐陽大文', 'Amy Chen', 'Bob', '美', '🌸 春子', '']

export function Layouts() {
  const [step, setStep] = useState(1)
  const [sent, setSent] = useState('')
  return (
    <>
      <Section title="旋轉木馬">
        <Stack>
          <Carousel label="景點">
            {places.map((name, i) => (
              <Card key={name} title={name} meta={`第 ${i + 1} 天`} onClick={() => {}}>
                <p>早上出發。</p>
              </Card>
            ))}
          </Carousel>
          <Carousel label="照片">
            {['#2b5f78', '#a8502f', '#1f6a47'].map((color) => (
              <img key={color} src={picture(color)} alt={color} />
            ))}
          </Carousel>
          <Carousel label="只有一張">
            <Card title={long} meta={unbroken} />
          </Carousel>
          <Carousel label="很長的字">
            <Card title={long} meta={unbroken} />
            <Card title="短的" />
          </Carousel>
          <Carousel label="空的">{[]}</Carousel>
        </Stack>
      </Section>
      <Section title="手機兩欄">
        <Stack>
          <Grid phoneColumns={2}>
            <Stat label="這個月" value={1234567} format="money" change={1200} changeLabel="比上個月" better="down" />
            <Stat label="筆數" value={42} />
            <Card title={long} />
            <Card title={unbroken} />
            <Card title="第五個" />
          </Grid>
          <Grid>
            <Stat label="沒指定：手機一欄" value={1} />
            <Stat label="沒指定：手機一欄" value={2} />
          </Grid>
        </Stack>
      </Section>
      <Section title="明細">
        <Stack>
          <DetailList>
            <DetailRow label="房型">雙人房</DetailRow>
            <DetailRow label="備註">{long}</DetailRow>
            <DetailRow label={long}>$120</DetailRow>
            <DetailRow label={unbroken}>{unbroken}</DetailRow>
            <DetailRow label="小計">$1,200</DetailRow>
            <DetailRow label="合計" strong>
              $1,350
            </DetailRow>
          </DetailList>
          <DetailList>
            <DetailRow label="只有一列">值</DetailRow>
          </DetailList>
          <DetailList>{[]}</DetailList>
        </Stack>
      </Section>
      <Section title="頭貼">
        <Stack>
          <Inline>
            {names.map((name) => (
              <Avatar key={name} name={name} />
            ))}
          </Inline>
          <Inline>
            {names.map((name) => (
              <Avatar key={name} name={name} small />
            ))}
          </Inline>
          <Inline>
            <Avatar name="有照片" src={picture('#7a4a86')} />
            <Avatar name="讀不到" src="data:image/png;base64,AAAA" />
            <Avatar name="小照片" src={picture('#33508c')} small />
          </Inline>
        </Stack>
      </Section>
      <Section title="可收合">
        <Stack>
          <Collapsible title="注意事項">
            <p>記得帶護照。</p>
            <Inline>
              <Button>看詳細</Button>
            </Inline>
          </Collapsible>
          <Collapsible title={long} defaultOpen>
            <p>{long}</p>
            <p>{unbroken}</p>
          </Collapsible>
          <Collapsible title="空的">{null}</Collapsible>
        </Stack>
      </Section>
      <Section title="步驟">
        <Stack>
          <Steps label="訂位進度" items={['選時段', '填資料', '完成']} current={step} />
          <Inline>
            <Button onClick={() => setStep(Math.max(0, step - 1))}>上一步</Button>
            <Button onClick={() => setStep(Math.min(3, step + 1))}>下一步</Button>
          </Inline>
          <Steps label="很長的名稱" items={[long, unbroken, '完成']} current={1} />
          <Steps label="很多步" items={places} current={4} />
          <Steps label="一步" items={['送出']} current={0} />
          <Steps label="空的" items={[]} current={0} />
        </Stack>
      </Section>
      <Section title="收著的必填欄位">
        <Form onSubmit={(data) => setSent(String(data.get('tel')))}>
          <Collapsible title="更多選項">
            <Field label="電話">
              <Input name="tel" required />
            </Field>
          </Collapsible>
          <Inline>
            <Button type="submit">送出電話</Button>
          </Inline>
          <output>{sent}</output>
        </Form>
      </Section>
    </>
  )
}
