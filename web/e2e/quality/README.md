# Quality matrix

Shows every state that a browser test inspects, and every route, in all widths, themes and languages, and checks what a person would
notice: a cut word, two texts on each other, a control too small for a finger, a focus nobody sees.

```
npm run quality                                        # everything, about half an hour
npm run quality -- --project=states-id cash            # one language and the tests with this name
QUALITY_DRAFT=1 npm run quality                        # layout only, light theme, no pictures: while a style is being repaired
npm run visual                                         # the few stored pictures, see below
npm run visual -- --update-snapshots                   # after a change that was meant
```

The run writes to `test-results/quality`, which Git ignores: one folder of pictures per look, `findings.json` with every finding and
`result.json` with the totals. `result.json` becomes evidence when it comes from a complete run of a committed state. It is then
copied to `evidence/quality/browser-quality.json`. A run with `QUALITY_DRAFT` always says `"passed": false`, and so does a run of one
project, because a check that saw nothing has not passed.

## How a state joins

There is no list of states. `bank.inspect('name')` in any browser test marks a state worth looking at. `npm run e2e` checks it in one
look, and the quality run turns the same open page into ten: 320, 390, 768, 1280 and 1440 pixels in both themes. A new test therefore
joins by itself. The routes come from `src/app/routes.ts`, and a route without an address in `places.ts` fails the run.

| Look | What it is |
| --- | --- |
| `390-dark-id` | Width, theme and language. Up to 768 pixels the browser reports a finger instead of a mouse |
| `zoom-200`, `zoom-400` | 640 by 450 and 320 by 225 pixels: a window of 1280 by 900 at 200 and 400 percent. Little may stand still there |
| `spacing-1280`, `spacing-390` | Line, letter and word spacing of WCAG 1.4.12 |
| `reduced-motion` | Nothing may run or be timed |
| `forced-colours` | A contrast theme of the system |
| `print` | The printable width of a portrait A4 sheet |
| `keyboard-1440`, `-390`, `-zoom-400` | Tab through the whole page: every stop has a visible ring, nothing covers it, the end is reached |

## What is accepted, and why

- A 5250 screen has 24 lines of 80 letters. Its fields and keys are as high as a line, 20 pixels with a mouse and 24 with a finger,
  not 24 and 44. The function keys below the page do the same and have the full size.
- A link inside a sentence is as high as its line. WCAG 2.5.8 excepts it too.
- A sentence typed into a field may be longer than the field. A number, a name or the chosen entry of a list may not. With wide
  letters a chosen entry may be cut, and the opened list shows it whole.
- Wide letters are tried at 1280 and 390 pixels. Together with 320 pixels, which is two demands at once and more than WCAG asks, some
  pages with two amounts in a row scroll sideways by up to 26 pixels.
- On a window lower than 480 pixels the message line and the keys stand at the end of the page and not over it. A posting is still
  announced, and the page that follows shows it.
- axe judges the 1440 to 320 pixel looks, not the special ones.

A machine finds a word that is cut. It does not see a page that is dull, confusing or badly weighted. The pictures are there to be looked
at, one page after the other.

## Stored pictures

`visual.spec.ts` compares five screens on a desktop and a phone with `pictures/`. It is kept this small on purpose. Letters are smoothed
differently by each operating system, browser version and graphics library, so a picture from one machine never equals one from another
to the last pixel, even though the fonts come with the pages. The comparison tolerates small differences of colour, and one clearly
different pixel in 2000. On the machine of the stored pictures it reports fields whose words move by two pixels, and it would hide a small
wrong icon. How many pixels differ on another machine was not measured.

It is therefore no gate in CI. Run it before and after a change of shared styles on the same machine. The stored pictures come from
Chromium 159 on Linux. A new entry in the menu changes all desktop pictures: look at them, then store them again.
