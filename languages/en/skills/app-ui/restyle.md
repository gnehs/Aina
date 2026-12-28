# Move an older app to a new style

An app without `look` in `aina.json` is an older app. `@aina/ui` has a new look, and an older app has to have every screen rewritten with the current components before a new version can go live. That goes for small fixes too. The live version keeps working, so push once everything is done, not halfway.

What changes is the screens. The features, the data and the columns in the database stay the same.

## 1. Tell the user first

Before you start, make these clear:

- The screens will look different. The features and the data stay the same.
- Why: Aina’s components have changed, and this app can’t be updated until it uses the new ones.
- Until that’s done, everyone keeps using the current version.

## 2. List what’s there now

Read all the code of the app. For each screen, write down what it shows, what people can do, which data it reads and writes, what it says when there’s nothing or when something fails, and what people who can only read see. Then open `preview` with `browser_open` and compare. It still has the old look.

You need this list in step 5.

## 3. Replace the types and choose a style

- If you can’t find `DetailProps` in `types/aina-ui.d.ts` in the repo, that file is old. Replace all of it with the attached `aina-ui.d.ts`. Otherwise, the type check doesn’t know the new components.
- If `AGENTS.md` in the repo says that an old app without `look` stays as it was, or doesn’t mention `look`, it’s old too. Replace all of it with the `AGENTS.md` attached to `build-app`, and keep any sections the user added.
- Choose by “Choose a style” in `app-ui` and write it in `aina.json`, such as `"look": { "style": "tool" }`. If the app had a main color, pick the closest `color`. The names are under “Cover” in `AGENTS.md`.

## 4. Rewrite every screen

First read the attached `components.md`. Write one screen at a time, starting from `Page`. Keep the code that reads and writes data as it is.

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
| `<table>` | `Table` to compare several columns, `DetailList` for the names and values of one item, `List` for the rest |
| `<dialog>` and pop-ups the app made itself | `Dialog`, `ConfirmDialog` before deleting, `Aside` with `Detail` for the details of one item |
| Cards, numbers, labels, avatars, progress | `Card`, `Stat`, `Badge`, `Avatar`, `Progress` |
| `<img>`, photo albums, charts | `Image`, `Gallery`, `BarChart`, `LineChart` |
| Loading, empty and error messages | `Loading`, `EmptyState`, `Notice` |
| CSS for layout and spacing | `Section`, `Stack`, `Inline`, `Grid` |

- Remove your own colors, text sizes, spacing, rounded corners and shadows, including the lines that change `--aina-accent`. Remove `import '@aina/sdk/style.css'` too. Delete classes and files that nothing uses anymore.
- If no component fits the main thing in this app, such as a seating plan or a game board, you can draw it yourself. Use the `--aina-` variables for its colors and spacing, and components for the buttons and fields inside it.
- The list from the build only gives the first place of each kind in full. Search again yourself, and have a reason for everything that’s left:

```sh
cd ~/app && grep -rnsE '<(button|input|select|textarea|table|dialog)|#[0-9a-fA-F]{3,8}|(rgb|hsl|oklch)a?\(' apps/…/src packages
```

## 5. Compare, look and push

1. Go through the list from step 2. Everything on it has to be there, and what’s written to the database has to be the same as before. Add what’s missing. If you want to leave something out, ask the user first.
2. If there’s a terminal, let the user look first with `aina-dev`, as described in “Let the user watch” in `debug-app`. It shows the new look before you push.
3. Run `bun run typecheck`, then push. Once the build succeeds, the app is live.
4. Open `preview` right away and look at every screen in the desktop and the phone size, as described in “Look at the screen yourself” in `debug-app`. Your browser can’t switch to dark mode, so ask the user to look at it once in dark mode.
5. If something is broken, first go back to the version from before with `publish_app` and `number`, then fix it. You can go back to an old version without `look` too.

At the end, tell the user which screens you changed and what you haven’t tried.

## Other older apps in the same repo

Do one app at a time. `packages/` is shared. When you change it, older apps that you haven’t moved yet are built again too, and those builds fail. Their live versions keep working. Tell the user which apps are left, and don’t go on to change all of them on your own.
