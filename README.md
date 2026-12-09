# Wave Timeline

An interactive, minimalist horizontal wave timeline built with vanilla HTML, CSS, and JavaScript. Designed for visual portfolios, design archives, or wedding photo timelines with zero-overlap 2D layout and GPU-composited hover physics.

![Wave Timeline Preview](assets/preview.png)

## Features

- **Organic Wave Layout & Collision Avoidance**: Automatically places stems above and below the center axis while guaranteeing zero label overlap across viewport sizes.
- **Magnetic Bell-Curve Hover Physics**:
  - Direct label & stem proximity targeting with sticky hysteresis.
  - Smooth horizontal spreading anchored to viewport edges so labels never clip off-screen.
  - Proportional stem stretching (`scaleY` + `translate3d` on GPU, zero layout reflow).
- **Instant Center Image Preview**: Pre-decoded image pool (`projectImagePool`) swaps center-screen photos immediately on fast pointer sweeps and adapts cleanly to landscape, portrait, and square aspect ratios.
- **macOS-Style Parameter Panel**: Top-right frosted-glass control popover for live tuning (`SPREAD`, `STRETCH`, `WAVE HEIGHT`, `DIM OPACITY`, `IMAGE SIZE`) and category filtering (`ALL`, `CASE STUDY`, `EXPERIMENT`).

## Project Structure

```text
Wave-Timeline/
├── index.html          # Semantic BEM markup
├── css/
│   └── styles.css      # Design tokens, layout, controls & GPU transitions
├── js/
│   ├── data.js         # Timeline items & image dataset
│   └── app.js          # Wave layout solver, pointer tracking & controls
├── assets/
│   └── preview.png     # Interface preview
└── README.md
```

## Usage

Open `index.html` directly in any modern browser, or serve locally:

```bash
npx serve .
```
