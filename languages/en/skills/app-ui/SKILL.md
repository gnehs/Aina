---
name: app-ui
description: How to make the screens of an app, including which components there are, how to lay them out, which states every screen needs, how to write the text, and how to move an older app to a new style.
---

# Screens of an app

Use the components of `@aina/ui`. The rules are under “Screens” in the repo’s `AGENTS.md`.

| What you need | Read |
|---|---|
| Which components there are, each with a one-line example | The attached [components.md](components.md). Read it before you write code. If a component is in there, don’t make your own |
| All props of one component | `types/aina-ui.d.ts` in the repo, or the attached [aina-ui.d.ts](aina-ui.d.ts) |
| How the same parts make different main things | The attached [compose.tsx](compose.tsx). Read it before you decide on the main thing |
| How to write a list grouped by day | The attached [days.tsx](days.tsx) |
| How to query and draw totals, charts and budgets | The attached [dashboard.tsx](dashboard.tsx). Learn how it’s written, but don’t copy its layout |
| A map | The attached [maps.md](maps.md), with the example [map.tsx](map.tsx). Nothing to install, and nothing under `sites` |

`@aina/ui` has a few words of its own, and it formats dates and numbers. All of that is in Traditional Chinese until you set the language. When the app is in another language, write `document.documentElement.lang = 'en'` as the first line of `src/main.tsx` (`'ja'` for Japanese). The template of a new app is in Chinese too, so replace its text as well.

## Choose a style

Put it in `look` in `aina.json`. Go by what people open the app for:

| The app is | `style` |
|---|---|
| Something people come back to and work in: expenses, stock, lists of people, bookings | `tool` |
| Something to read: a travel plan, recipes, notes, a portfolio | `story` |
| An invitation or an event: a party, an exhibition, a sign-up | `poster` |

- If you can’t tell, use `tool`.
- Leave `density` out as a rule. Add `"density": "compact"` only when the main screen is a `Table` whose numbers people compare column by column. Having a lot of data is no reason. For a little content that people take their time over, use `roomy`.
- With `story` and `poster`, put a main picture in `cover` of `Page` if you have one. If no picture fits, leave it out.

## Move an older app to a new style

Do this when the build says that `aina.json` has no `look`, or when the user asks you for the new look. Adding a line with `look` isn’t enough. Follow the attached [restyle.md](restyle.md):

```json read_skill
{ "skill": "app-ui", "file": "restyle.md" }
```

## Decide on the main thing

The components are general parts. What makes an app look like itself is which one is the main thing, how they’re laid out, and how much they differ in size. Before you write code, write three sentences as a comment at the top of `App.tsx`: what the **main thing** is, which answer people see **first**, and what they look at or do **second**.

The main thing comes from the content, so it’s different for every subject:

| App | Main thing | Built from | Second |
|---|---|---|---|
| Expenses | Where the money went | One `Card` with `Stat main` and `Breakdown` | Each entry, with a way to see one category |
| Bookings | The person who’s here now | `Grid size="split"`: `Card main` on the left, today’s `Timeline` on the right | The next free time |
| Plants | The ones to water today | A `Card` for each, with a photo and “Watered”. No large number | The ones for later |
| Books | The cover of the one being read | A large `Image` and the chapter reached, with the other covers below | Books to read |

- The main thing takes about half of the first screen on a phone. Everything else is clearly a size smaller.
- Parts can go inside each other. A `Divider` separates two halves of one block. Only draw something yourself when the parts really can’t do it. Put that in a CSS file, with `--aina-` variables for colors and spacing.
- If the app would do for another subject once you change the words, you haven’t found the main thing yet. Think again.

These make an app look like a template:

| Don’t | Instead |
|---|---|
| A block in the main color at the top of every app, with three numbers of the same size below | Keep that block for what people have to act on, such as “now” and “up next”. Of the numbers, keep the one people look for |
| Every part in a block, or a `Card` inside a `Card` | Put headings, the main thing and pictures right on the background. Blocks are for lists and things people press |
| The same thing twice, such as a large “3 plants” above a list of those 3 | Say it once: put the count in the heading and make those 3 large |
| A `Badge` and a delete button on every row | A `Badge` only for what’s out of the ordinary. Delete and cancel go in the details |
| A chart called “Spending by category” | Say what it shows: “Travel cost the most” |
| The phone layout stretched on a desktop | `width="wide"` on `Page`, with what comes second in `Aside` |

## Choose a component

| What it’s for | Use |
|---|---|
| Show only one category, status or place | `FilterBar`. It stays on one line, however many options there are |
| Several days in a row, one day at a time | `DateBar`. It selects today by itself. Only that day is left below it, so leave out `Section date` |
| See the same data in another way | `SegmentedControl` for two to four ways, `Tabs` when the whole content changes |
| Entries with a date: expenses, receipts, bookings | A `Section date` for each day, with a `List` inside. See “Easy to scan” |
| The plan of one day by the hour, which people read without opening the entries | `Timeline`, with the time in `time` |
| Many photos | `Gallery`. People can already enlarge photos and move between them |
| A row of photos or suggestions | `Carousel`. If people have to see all of them, use `Grid` |
| A list of people: members, who paid, who booked | An `Avatar` in `icon` of `ListItem` |
| A list of more than 50 items | Show the first 50, with `LoadMore` below them |
| Change a quantity right in the list | `NumberStepper` with `onSave`, in `actions` of `ListItem` |
| Several things that belong to one person or one order | Up to ten: a `Card` for each, with a `DetailList` inside, one row per thing and the total last. More: a `List` with the name and the total, and the details on a press |
| The details of one item, a subtotal, a last look before sending | `DetailList`, for one item only. For many items, use `List` |
| Open one item after another to see its details | A `Detail` inside `Aside`, added when a `ListItem` or a row of `Table` is pressed. Give that row `current`. On a wide screen it sits beside the list |
| Asking for several kinds of information: bookings, sign-ups, requests | Split it into steps that each ask for one kind. In the last step, list everything with `DetailList`. Put `Steps` at the top |
| Small labels, small headings | `Badge`, `Section`. Don’t make your own |

For one choice in a form: up to four, use `SegmentedControl`, or `RadioGroup` if the text is longer. Up to ten, use `Select`. More, use `SearchSelect`. For a start and an end date, use one `DateRangeInput`. For quantities and numbers of people, use `NumberStepper`. For amounts of money, use `Input` with `inputMode="decimal"`.

**Don’t build a filter from a row of `Button`s.** On a phone they wrap onto several lines, and nobody can tell whether they filter or do something. With a `DateBar`, give `FilterBar` its `options`: with `data`, its counts include the days that aren’t selected. For a list people can filter, read 500 rows at once and filter before you slice, or the filter misses the ones that aren’t listed yet. The example in `build-app` shows how.

## Easy to scan

1. **Only one thing is the largest, and that’s the main thing.** `Stat main` is the largest text and `Card main` is the block in the main color. You can put one inside the other, and together they’re one main thing. You can also use neither. “Up next” is only for what’s still to come. If it isn’t today, write the date. Leave out figures the user didn’t ask for.
2. **Group first, then list.** For entries with a date, use a `<Section date="2026-04-01">` for each day, the latest first for the past and the soonest first for what’s still to come, and don’t repeat the date in the rows. Without dates, group by status or category. Space separates the groups. Don’t add lines or boxes.
3. **A row has only four things:** `icon` on the left, the name people look it up by in `title`, one line of small text in `meta`, and the answer they need once they’ve found it in `value` on the right: an amount, a time, or which shelf it’s on. Besides these four, add at most one button or one `Badge`. With both, the row is too tight on a phone. For a person, `icon` is an `Avatar`. For anything else, it’s a `Tile`: one letter and a color. A category has the same color in the whole app, also as `color` in the options of `FilterBar`. Without categories, don’t give every row a `Tile` of the same color. Use a photo or an icon. Show the other fields in a `Detail` on a press.
4. **`Table` is only for data where people compare two or more columns of numbers from top to bottom**, such as income and expenses by month. If you can’t say which two columns they compare, use `List`. For how much each category comes to, use `BarChart`.

## Layout

Most people open apps on a phone, so design for a width of 390px first.

- Put the most common action in `actions` of `Page` with `variant="primary"`. One per screen.
- Put forms in a `Dialog` that opens on a press. When it closes, what was typed is cleared, so you don’t have to reset it. Fill in what you can guess: today’s date, the category used last, the person when there’s only one.
- Show instructions, rules and notes for people on the screen itself, read from a document with `readDoc()`. Don’t write “See the document”. Someone who can open the app may not be able to open that document.
- When people pick conditions to find what fits (recommendations, matching, what to make with what they have): list everything that meets at least one, those that meet the most first, and say on each what’s still missing. Don’t only list those that are “one or two short”. With few conditions picked, nothing would be left.
- When a form has several steps, end on a screen that says it’s done: what was just saved, and a button such as “Add another”. If you only show a `toast()`, people who miss it send the form again.
- Put things that rarely change (members, exchange rates, settings) on another page, and switch pages with `Nav`.
- If people press a bar to see that category or month, give `BarChart` an `onPick`, and give the bar they picked to `main`. Show changes over time with `LineChart`.
- In layouts you write yourself, give long text `min-width: 0` and `overflow-wrap: anywhere`.

## States every screen needs

| State | How |
|---|---|
| Loading | While `data` is `null` and there’s no `error`, show `Loading`. Set `of` to the shape closest to the content: `list`, `cards`, `stats` or `text`. When you read again, keep the content that’s already there |
| Empty | `EmptyState`: one sentence that says there’s nothing yet. No illustration, and don’t explain the app. For people who can write, add the button for the first step |
| Couldn’t load | A `Notice` with `error.message`. It’s written for people to read |
| Saving | Return a Promise from `onSubmit` of `Form`, and it can’t be sent a second time until that’s done. For other buttons, use `busy` |
| Couldn’t save | In a form, show `message` in a `Notice`, don’t close the dialog, and keep what was typed. For actions in a list, use `toast()` |
| Read-only | When `canWrite` is `false`, don’t show buttons that write |
| About to delete | `ConfirmDialog`, which says what will be deleted |

## Fails without an error

- Location, camera and microphone aren’t available. If the user wants something that needs them, say first that it can’t be done.
- Don’t read `e.currentTarget` inside a function that updates state. By then it’s `null`, and the whole screen goes blank. Store the value first, with `const { value } = e.currentTarget`, then use `value`.

## Text

- Use sentence case everywhere, for titles, buttons and column names too: “Add expense”, not “Add Expense” or “ADD EXPENSE”.
- A button says what it does, and to what: “Add expense”, “Invite traveler”. Don’t write “OK” or “Submit”. Two buttons on one screen never have the same text.
- Leave out “please”, “successfully”, “oops”, exclamation marks and welcome messages. Write “Expense added”, not “Your expense was successfully added!”.
- No period after titles, labels, buttons and single short sentences. Use periods when there are two sentences or more.
- Don’t explain on the screen how to use it. If people need instructions to understand it, change the layout.
- Say it right for one: “1 book”, “2 books”, never “1 books” or “book(s)”.
- Give numbers their unit, and format them with `formatNumber()`. Its `'money'` is always New Taiwan dollars. For any other currency, pass a function: `(n) => n.toLocaleString('en', { style: 'currency', currency: 'USD' })`. In a function of your own, round what you calculated with `toFixed`, or it shows 1.0999999.
- Write dates as “Wednesday, April 1” in titles and sentences, and as “Wed, Apr 1” in buttons, small text and tables. Don’t write 4/1, which some people read as January 4, and don’t show 2026-04-01 as it’s stored. Use `new Date(d + 'T00:00').toLocaleDateString('en', { month: 'short', day: 'numeric', weekday: 'short' })`. Only add the year when it isn’t this year.
- Don’t use emoji as icons.

## Before you push, go through the code once

- Lists with dates are grouped with `Section date`. Every `ListItem` has an `icon`, which is an `Avatar` for a person, and the number people look for is in `value`, not in `meta`.
- For every `Table`, you can say which two columns people compare. Every `List` that can get longer than 50 items has `LoadMore` below it.
- The desktop width is used: `width="wide"` with what comes second in `Aside`, or side by side in a `Grid`, not one long column.
- No CSS overrides the text sizes, alignment or spacing of the components. They’re already set.
- You’ve thought about what happens with the longest name, 1,234,567, no items, one item and five hundred.

## After you push, look at your own screenshots

Take one of the phone size and one of the desktop size. Answer each question, and if one answer is wrong, change the screen:

1. Shrunk to a quarter, is the main thing what you see first?
2. Without reading the words, can you guess what the app is for?
3. Are there three or more things of the same size together, or is anything said twice?
4. Does the first screen on a phone show what comes second?
5. Is any text cut off, wrapped with only a word on the last line, or out of line on the left?
