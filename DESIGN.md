# Design system: Bizzku

<!-- impeccable:design-schema 1 -->

## Direction

**THESIS.** Bizzku is the point-of-sale that sits in the middle of your business:
quick when the queue is long, friendly when the shift is tired, dependable when
the rush hits. Bizz Blue leads, Cloud gives the page room, Bizz Yellow is the
spark, Midnight carries the text.

**OWN-WORLD.** Cloud `#F4F4FE` page ground, white surfaces with Lavender
`#E4E6FD` quiet panels and hairline borders. Bizz Blue `#2A3AFF` is the top band,
the primary button and the focus ring. Bizz Yellow `#FFE35B` is used as the
spark: the wordmark on blue, the hero headline, the call to action on a blue
band. Midnight `#0F0F31` is text and the dark page. Slate `#53557A` is
secondary text. Alert Red `#C22B38` is for danger and errors only.

**TYPE.** Bricolage Grotesque ExtraBold draws headlines, buttons, numbers and
short labels. DM Sans draws body text, tables and the product interface. Both
come from Google Fonts under the SIL Open Font Licence. The wordmark is always
the supplied Bizzku artwork, never typed text.

**BRAND KIT.** The logo files carry a 2s clear space. Yellow and white
wordmarks sit on blue or dark surfaces; Blue or Midnight wordmarks sit on light
surfaces. The `bz` monogram is the app icon, favicon and tight-space mark.
Favicons, apple-touch icon, PWA icons and the webmanifest use the supplied kit.

**MOTION (Emil Kowalski).** UI feedback stays short and custom-eased:
`cubic-bezier(0.23, 1, 0.32, 1)` for entrances, press feedback at `scale(0.97)`
over 140ms, popovers from their trigger, and every animation turned off under
`prefers-reduced-motion`. Hover motion is gentle; the one authored entrance is
the landing hero settling in.

**COMPONENTS (Astryx).** Buttons, cards, headings, text and badges come from
the Astryx design system (Meta), themed by `src/themes/bizzku/bizzkuTheme.ts`.
The theme extends Astryx neutral with the Bizzku palette, Bricolage Grotesque /
DM Sans and a compact motion scale. BoardUI parts remain for React Aria form and
overlay behaviour and are re-tinted through the same semantic tokens.

**LANDING.** The landing page keeps the hero tablet over the counter photo. The
band is Bizz Blue, the headline and primary call to action are Bizz Yellow,
the tablet sits in a blue frame with a white border and a 36px radius, and the
notes sit beside it on wide screens with blue hand-drawn lines. These rules live
in `src/styles/landing.css` and are scoped to `.lp`.

## Colour

| Token          | Light     | Dark      | Job                                      |
| -------------- | --------- | --------- | ---------------------------------------- |
| `paper`        | `#F4F4FE` | `#0F0F31` | Cloud page ground                        |
| `cream`        | `#E4E6FD` | `#16163F` | Lavender quiet panel                     |
| `cream-deep`   | `#D6D9FB` | `#1D1D4D` | rail, pressed states                     |
| `line`         | `#C9CCF5` | `#2A2A5C` | 1px rules and borders                    |
| `ink`          | `#0F0F31` | `#F4F4FE` | text                                     |
| `ink-soft`     | `#53557A` | `#C3C6E8` | secondary text                           |
| `primary`      | `#2A3AFF` | `#2A3AFF` | Bizz Blue: main controls                 |
| `primary-deep` | `#1C2AE0` | -         | primary hover                            |
| `primary-soft` | `#E4E6FD` | -         | quiet fill                               |
| `accent`       | `#C22B38` | -         | Alert Red: danger only                   |
| `accent-soft`  | `#FBE4E6` | -         | danger ground                            |
| `leaf`         | `#2A3AFF` | -         | paid, ready, live (blue)                 |
| `leaf-soft`    | `#E4E6FD` | -         | live ground                              |
| `brand`        | `#2A3AFF` | -         | the top nav band                         |
| `sun`          | `#FFE35B` | -         | Bizz Yellow: the spark                   |

## Typography

- Headlines: Bricolage Grotesque, 800 weight, tracking -0.02em, balanced.
- Body and controls: DM Sans 400/500/700.
- Numbers: tabular figures on `body` and `.money`, so totals align in every
  column.
- Body measure stays under 65 characters on the landing copy.

## Loading

Data screens show a skeleton when a load takes longer than 150 ms. A skeleton
that appears stays for one second, so it never flickers. A business switch
shows the skeleton for one second while the new shop's data loads.

## Layout

- Public pages: Cloud page, one full-width blue band, 70rem content rail,
  generous section rhythm.
- The shelf strip: three compartments on a common baseline over a 2px rule,
  stacking on phones.
- App shell: full window height. Bizz Blue header with the yellow wordmark,
  Lavender rail (13rem), content scrolls inside the frame. The cashier keeps two
  independent scroll columns.
- Radii: 16px to 24px cards and panels, full pills for controls and status chips.

## States

- Inputs: white field on Cloud, Lavender border, Bizz Blue focus ring.
- Selected option or segment: Midnight fill with Cloud text in light mode;
  Bizz Yellow ring and fill accents in dark mode.
- Empty states: a panel with a bold line and one sentence that says what will
  appear there.
