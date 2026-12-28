import { expect, test } from 'bun:test'
import { inLanguage } from '../server/src/core/speaking'
import { foodCover, foodDoc, foodGenerated, foodRows, foodTables } from '../server/src/core/starters/food'
import {
  appTitle,
  costGrid,
  ideasDoc,
  overview,
  tablesOf,
  travelGenerated,
  travelPlan,
} from '../server/src/core/starters/travel'
import { welcomeDoc } from '../server/src/core/starters/welcome'
import { starterWords } from '../server/src/core/starters/words'
import { connectPrompt } from '../server/src/core/text'
import { translations } from './modules'
import { strange } from './words'

const at = { app: '/a', data: '/d', costs: '/s' }
const trip = { ...at, name: 'Trip', project: '/p', overview: '/o' }

test.each(translations)('nothing in the sample projects is left in another language than %s', (l) => {
  const words = starterWords[l]
  const plan = travelPlan('2026-11-01', words)
  const prompt = inLanguage(l, () => connectPrompt('https://aina.example.com'))
  const facts = { prompt, browser: true, terminal: true, here: { files: '/f', automation: '/x' }, evening: '7/16' }
  const made = {
    tables: tablesOf(words.travel),
    rows: plan.rows,
    sheet: costGrid(plan, words.travel),
    overview: overview(plan, words.travel, { ...at, title: appTitle(plan, words.travel), ideas: '/i' }),
    ideas: ideasDoc(plan, words.travel),
    app: travelGenerated('db', 'ideas', words.travel, l),
    food: [
      foodTables(words.food, foodRows(words.food)),
      foodRows(words.food),
      foodDoc(words.food, { ...at, project: words.food.name }),
      foodCover(words.food),
      foodGenerated('db', words.food),
    ],
    admin: welcomeDoc({ ...facts, isAdmin: true, trip }, words),
    invited: welcomeDoc({ ...facts, isAdmin: false, trip: null }, words),
  }
  for (const [what, said] of Object.entries(made)) {
    expect([what, strange(l, JSON.stringify(said), undefined)]).toEqual([what, null])
    // A word that is missing. The app's own code may say `a ? b : undefined}`, which is not one.
    expect(JSON.stringify(said).replaceAll(' : undefined}', '}')).not.toContain('undefined')
  }
})
