# Move an older app to a new style

An app without `look` in `aina.json` is an older app. `@aina/ui` has a new look, and an older app has to have every screen rewritten with the current components before a new version can go live. That goes for small fixes too. The live version keeps working, so push once everything is done, not halfway.

What changes is the components. The features, the data and the columns in the database stay the same, and so does a layout in which people find things easily.

## 1. Tell the user first

Before you start, make these clear:

- The screens will look different. The features and the data stay the same.
- Why: Aina’s components have changed, and this app can’t be updated until it uses the new ones.
- Until that’s done, everyone keeps using the current version. You’ll change one screen first and show it, and only go on once they agree.

## 2. List what’s there now

Read all the code of the app. For each screen, write down what it shows, what people can do, which data it reads and writes, what it says when there’s nothing or when something fails, and what people who can only read see. Then open `preview` with `browser_open`, take a screenshot of every screen in the desktop and the phone size, and add what you see in them:

- What people see first, and what’s the largest.
- What things are grouped by: date, category, status, or each on a card of its own.
- What each row is recognized by: a large date, a color, a picture, a photo of a person.
- Where there are charts, bars people can press, and details beside a list.

Keep these just like the features. You need this list and the screenshots later.

## 3. Replace the types and choose a style

- If you can’t find `DetailProps` in `types/aina-ui.d.ts` in the repo, that file is old. Replace all of it with the attached `aina-ui.d.ts`. Otherwise, the type check doesn’t know the new components.
- If `AGENTS.md` in the repo says that an old app without `look` stays as it was, or doesn’t mention `look`, it’s old too. Replace all of it with the `AGENTS.md` attached to `build-app`, and keep any sections the user added.
- Choose by “Choose a style” in `app-ui` and write it in `aina.json`, such as `"look": { "style": "tool" }`. If the app had a main color, pick the closest `color`. The names are under “Cover” in `AGENTS.md`.

## 4. Change one screen first and show it to the user

Make a trial app as described in “Look before it goes live” in `debug-app`. Pick the screen people use most, and change it as in step 5.

Then put the old and the new screenshot side by side, phone with phone and desktop with desktop. Pick three things people come to find, such as “what did we spend yesterday”, and find each of them in both. **If any of them takes longer in the new one, it’s not ready to show.** Go back and change the layout.

Once none of them does, give the user the address of the trial and ask them to compare in the same way. Stop and wait for the answer. Change the other screens only after they agree.

## 5. Rewrite every screen

First read the attached `components.md` and “Easy to scan” in `app-ui`. Write one screen at a time, starting from `Page`. Keep the code that reads and writes data as it is.

**New components don’t mean a new layout.** Go by step 2 to decide what’s the largest and how things are grouped, then choose the components:

| The layout it had | Replace it with |
|---|---|
| The largest number | `<Stat main>`, inside `<Card main>` if it needs the main color behind it |
| Days set apart, with the date in large type | A `<Section date="…">` for each day |
| Colors for categories | A `Tile` in `icon` of `ListItem`, with a color close to the one each category had |
| Details beside the list | `Aside` with `Detail`, and `current` on the row that’s open |
| One total in several parts | `Breakdown`, with `Stat main` before it |
| A bar chart people can press | `BarChart` with `onPick` and `main` |
| A wall of pictures | `Image`s in a `Grid`, with `ratio` set to the shape they had. For small upright ones such as posters, `phoneColumns={3}` |
| Something with a shape of its own, such as tickets and receipts | Build it from `Card`, `Stat`, `DetailList` and `Divider`. Only draw a part yourself if it was easy to find before and these can’t do it |

| What the app made itself | Replace it with |
|---|---|
| A title bar, the frame of a page, a large picture at the top | `Page` with its `actions`, `back` and `cover` |
| A menu to switch pages | `Nav` |
| `<button>` | `Button`, or `IconButton` when it’s only an icon |
| A row of buttons to switch or filter | `SegmentedControl`, `Tabs`, `FilterBar`, `DateBar` |
| An `<a>` that looks like a button | `ButtonLink` |
| `<form>` and the labels of fields | `Form`, `Field` |
| `<input>` | `Input`. For dates `DateInput` or `DateRangeInput`, for quantities `NumberStepper`, for checkboxes `Checkbox` or `Switch`, for one choice `RadioGroup`, for files `FileDrop` |
| `<select>`, `<textarea>` | `Select`, or `SearchSelect` for many options; `Textarea` |
| `<table>` | `Table` only to compare two or more columns of numbers from top to bottom, `List` for the rest. For a single item, `DetailList` |
| `<dialog>` and pop-ups the app made itself | `Dialog`, `ConfirmDialog` before deleting, `Aside` with `Detail` for the details of one item |
| Cards, numbers, labels, avatars, progress | `Card`, `Stat`, `Badge`, `Avatar`, `Progress` |
| `<img>`, photo albums, charts | `Image`, `Gallery`, `BarChart`, `LineChart` |
| Loading, empty and error messages | `Loading`, `EmptyState`, `Notice` |
| CSS that only puts things in a column, a row or a grid | `Section`, `Stack`, `Inline`, `Grid` |

- When components can’t do a layout in which people found things easily, you can lay it out yourself, as with a seating plan or a game board. Use the `--aina-` variables for colors, spacing and rounded corners, and components for the buttons and fields inside it.
- Where you did use components, remove your own colors, text sizes, spacing, rounded corners and shadows, including the lines that change `--aina-accent`. Remove `import '@aina/sdk/style.css'` too. Delete classes and files that nothing uses anymore.
- The list from the build only gives the first place of each kind in full. Search again yourself, and have a reason for everything that’s left:

```sh
cd ~/app && grep -rnsE '<(button|input|select|textarea|table|dialog)|#[0-9a-fA-F]{3,8}|(rgb|hsl|oklch)a?\(' apps/…/src packages
```

## 6. Compare and push

1. Go through the list from step 2 for every screen of the trial. Everything on it has to be there, and what’s written to the database has to be the same as before. Add what’s missing. If you want to leave something out, ask the user first.
2. Compare the old and the new screenshot of every screen again as in step 4. Fix the ones that take longer before you push. Your browser can’t switch to dark mode, so ask the user to look at it once in dark mode.
3. Move everything back to the original app, as in the last step of “Look before it goes live”. Run `bun run typecheck`, then push. Once the build succeeds, the app is live.
4. Open `preview` right away and look once more. If something is broken, first go back to the version from before with `publish_app` and `number`, then fix it. You can go back to an old version without `look` too.

At the end, tell the user which screens you changed and what you haven’t tried.

## Other older apps in the same repo

Do one app at a time. `packages/` is shared. When moving your changes back changes it, older apps that you haven’t moved yet are built again too, and those builds fail. Their live versions keep working. Tell the user which apps are left, and don’t go on to change all of them on your own.
