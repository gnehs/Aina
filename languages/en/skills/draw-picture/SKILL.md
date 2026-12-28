---
name: draw-picture
description: Draw a poster, data card, flowchart or banner from HTML and CSS with draw_picture and save it to Files. No image model needed. Comes with three examples to start from.
---

# Draw a picture

`draw_picture` draws a static page of HTML as a picture and saves it to Files. The answer shows you the result.

## When to use it

| You want | Use |
|---|---|
| One picture to send or paste somewhere: a poster, an invitation, a data card, a flowchart, a banner | `draw_picture` |
| Numbers that keep changing, or something to filter or open | A view of a database, or an app |
| Text to read | A document. To put a picture in it, draw it first, then add it the way `read_doc` says |
| A photo, an illustration, a realistic scene | Not this. Use an image tool of your own and upload the result to Files |
| The cover of an app | Not this. Write `cover` in `aina.json`, as `build-app` says |

## Steps

1. Start from the closest example. Change the words and colors, and leave the layout alone at first.

| Example | Attached file | Width × height |
|---|---|---|
| Poster | [poster.html](poster.html) | 1080 × 1350 |
| Data card with bars | [card.html](card.html) | 1200 × 760 |
| Flowchart | [flow.html](flow.html) | 1400 × 744 |

2. Draw it once with `dry_run`, to look without saving. `html` is the whole page. `width` and `height` have to be those of the outermost element.

```json draw_picture
{ "projectId": "prj_…", "basis": 0, "html": "<div style=\"…\">…</div>", "width": 1080, "height": 1350, "folder": "Posters", "name": "coffee-class.png", "reason": "Draw the poster for the coffee class", "dry_run": true }
```

3. Look at the picture in the answer. Does any text run out, overlap or get cut off? Are the numbers right? If something is wrong, change `html` and draw it again.
4. Leave out `dry_run` to save it. To change it later, draw it again with the same folder and name. That makes a new version, and the old ones stay.

## Making it look good

- One picture says one thing. The title is the largest, with two or three more text sizes at most.
- Use one main color, a dark version of it and a very light one. Keep text and background far apart.
- Leave a margin of at least 6% of the width on every side.
- No text smaller than 2% of the width, or it can’t be read on a phone.
- Work out the length of a bar from its number: this one divided by the largest one.

## What works and what doesn’t

- Lay it out with `flex` or `grid`. `table`, lists, gradients, rounded corners, shadows, rotation and inline SVG work.
- Give the outermost element a fixed width and height, or its background won’t fill the picture.
- Text on top of a picture or of something with `position:absolute` needs `position:relative`.
- Vertical text (`writing-mode`), `columns`, animation and JavaScript do nothing.
- There is one built-in font, with Latin, Chinese, Japanese and emoji, in `font-weight` 100 to 900. There’s no Korean, monospace or handwriting. Very new emoji may be missing.
- For an icon write `<img src="icon:map-point#0f8088">`, with the same names as project icons. Give it a width and height.
- For a picture in Files write `<img src="file:fl_…">`. Find the id with `list_files`. PNG, JPEG, WebP and SVG work, at most 12 files and 8 MB in all. External URLs are not fetched, so save those pictures to Files first.
- Width and height are 16 to 2000 each, `html` is at most 64 KB, and the result at most 3 MB. Use `.jpg` when it’s mostly photos and `.png` otherwise. A `.jpg` needs a background color, or what is transparent turns black.
