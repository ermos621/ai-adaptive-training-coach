# Design notes — v1.3.0 editorial sports UI

**Direction:** an athlete-focused editorial interface that borrows the colour discipline and
professional finish of the luxury outdoor references (deep forest/charcoal, warm amber-bronze,
large serif headlines, real photography) without copying their layout or content.

**Reference supplied for visual direction:** [Nixtio — Dribbble](https://dribbble.com/Nixtio)
(dark nature/luxury web templates: low-saturation forest greens, warm gold accents, serif display
type, photography-led hero, restrained controls).

## What changed from v1.2.1

| Area | v1.2.1 | v1.3.0 |
|---|---|---|
| Mode | Light-first with cyan/blue accent | Dark forest/charcoal with amber-bronze accent; warm stone/ivory light theme |
| Display type | System sans-serif | Cormorant Garamond (serif) with Georgia/Times fallback; Inter for body with system fallback |
| Hero | Text-only header | Real trail-running photograph with dark scrim, title/tagline and photo credit |
| Text sizing | Two states (standard/large) | **Five-stage `Text` bar** (100% → 150% root size), persisted in `localStorage` |
| Plan rows | Left-border cards with date in the meta row | Itinerary rows: serif date column, intensity pill, serif title, detail line |
| Tabs / buttons | Pill tab container, solid rectangular buttons | Quiet underline tabs, pill CTAs with one dominant amber action |
| Colour expectations | Bright #38bdf8 / #075fa8 | No cyan/blue; all surfaces, borders, focus and status colours retuned for both themes |

## Research used

- **W3C WAI — Older Users and Web Accessibility:** declining vision, contrast sensitivity, fine
  motor control and short-term memory all map to standard WCAG techniques (larger text, strong
  contrast, generous targets, simple navigation). <https://www.w3.org/WAI/older-users/>
- **WCAG 2.2 SC 1.4.3 Contrast (Minimum):** 4.5:1 normal text, 3:1 large text. All body, muted,
  link, status and button text pairs are checked automatically. <https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html>
- **WCAG 2.2 SC 2.5.8 Target Size (Minimum):** 24×24 CSS px minimum; this UI uses 44–52 px targets
  for controls and form fields. <https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html>
- **GOV.UK Design System — type scale and paragraphs:** large default body text (19px), line
  heights in consistent multiples, relative units, plain-language instructions.
  <https://design-system.service.gov.uk/styles/type-scale/>,
  <https://design-system.service.gov.uk/styles/paragraphs/>
- **USWDS — Button guidance:** one distinctive primary action, sentence-case verbs, visible focus,
  native button elements, disabled-state clarity. <https://designsystem.digital.gov/components/button/>
- **Material Design 3 — colour roles / dark theme:** paired surface and on-surface roles; semantic
  state colours rather than arbitrary decoration. <https://m3.material.io/styles/color/system/overview>

## Typography and the five text stages

- Root text scale: stage 1 = 100%, 2 = 112.5% (default, 18px body), 3 = 125%, 4 = 137.5%,
  5 = 150%. Every size uses relative units, so headings, buttons, inputs and cards scale together.
- Stage 1 was previously tested at 16px body; it remains readable, while stage 5 gives 24px body.
- The bar is a labelled `role="group"` of five `A` buttons, with explicit accessible names
  (“Text size 2 of 5”) and `aria-pressed` state. The choice is saved per device; old
  `standard`/`large` values migrate to stages 2/4.
- Cormorant Garamond gives the title, section headings, workout titles, dates and metrics an
  editorial, non-generic feel. Inter keeps controls and long descriptions clear at small sizes.
  Both fall back to system fonts if Google Fonts is blocked.

## Colour system

- **Dark:** background `#0c1110`, surface `#131b18`, text `#f3eee4`, muted `#b9b4a8`, primary
  `#c99a5b`, focus `#f0c78b`.
- **Light:** background `#f3efe6`, surface `#fffdf8`, text `#1c211e`, muted `#585f59`, primary
  `#8a5a2b`, focus `#92591d`.
- Status colours (ok / warn / danger) are separately tuned in each theme; no colour alone carries
  meaning — badges also have text labels.
- Contrast is enforced in CI by `tests/check-ui-theme.js`: 15 pairs per theme, text ≥ 4.5:1,
  controls/focus/borders ≥ 3:1.

## Photography

- Hero: *woman in white t-shirt running on the field* — Grégory Costa on Pexels, free Pexels
  licence. Source: <https://www.pexels.com/photo/woman-in-white-t-shirt-running-on-the-field-5733614/>
- Loaded at 1600px wide from `images.pexels.com` with `referrerpolicy="no-referrer"`; a dark
  gradient scrim keeps the hero text readable at ≥ 4.5:1 equivalent even over the bright sky.
  If the image fails, it hides and the dark hero surface remains.
- Credit appears in the hero (desktop) and footer (all sizes). To use a different sport photo,
  replace the `.hero-photo` `src` in `src/Index.html` and update the two credit links.
- Photos of sport are a deliberate trust signal for athletes: real training context instead of
  abstract gradients or emoji.

## Layout and interaction

- One clear primary action on the dashboard (“Check my plan now”); secondary actions are equal
  ghost pills; destructive and diagnostic actions sit behind “More coach tools”.
- The next seven days is the first content block, written as an itinerary with friendly dates.
- Status chips and display controls sit in a quiet toolbar between the hero and tabs.
- Tabs are a 4-column underline row on desktop and a 2×2 grid on phones; keyboard arrow keys move
  between tabs and the active panel is labelled via `aria-controls`/`aria-labelledby`.
- All async feedback uses a dismissible toast: confirmations fade after 7s, errors persist until
  dismissed. The toast has `role=status/alert` and `aria-live` switching.
- Motion is minimal and removed under `prefers-reduced-motion`; `prefers-contrast: more` removes
  shadows and strengthens borders.

## Security and privacy notes

- The page makes two third-party asset requests: Google Fonts (CSS/font files) and Pexels (hero
  JPEG). Nothing else leaves the page; no analytics, no cookies from these hosts.
- If you want zero third-party requests, remove the Google Fonts `<link>` and the hero `<img>`
  (or replace them with self-hosted assets); the design falls back to Georgia/system sans and the
  dark hero surface.
- The photo credit links use `rel="noopener noreferrer"`.

## Verification

```bash
node tests/check-ui-theme.js    # contrast, 5-stage bar, hero photo, a11y contract
node tests/check-ui-syntax.js   # inline JS + baseline a11y contract
node tests/run-tests.js         # 15 application suites
```

Visual checks were rendered in headless Chrome at 1440 px and 390 px, in light and dark, at text
stages 2 and 5: no horizontal overflow, no clipped controls, no overlapping text.
