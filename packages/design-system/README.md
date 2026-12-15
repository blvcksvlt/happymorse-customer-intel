# @happymorse/design-system

The single source of truth for Happy Morse visual design and reusable UI primitives. It is built on IBM Carbon Design System v11 through `@carbon/react`, `@carbon/icons-react`, and Carbon theme tokens.

## Where design changes belong

- `src/tokens.css` — the compatibility layer that maps Happy Morse aliases to Carbon theme tokens.
- `src/carbon-core.scss` — the explicit Carbon foundation and component stylesheet manifest; its checked-in CSS output avoids shipping unused Carbon components.
- `src/carbon.css` — Carbon product composition, shell, layers, hierarchy, interaction, responsive behavior, and motion.
- `src/product-experience.css` — authenticated product palette, collection/detail layouts, persistent navigation, action hierarchy, and responsive rules. It is intentionally scoped so the landing page is unaffected.
- `src/carbon-console.css` — Carbon composition specific to the DIE operational console.
- `src/die-app.css` — the complete DIE Console entry point and console-only page compositions.
- `src/documentation.css` — the public documentation theme and responsive layout.
- `src/modules/` — feature-scoped CSS Modules used by authenticated product components.
- `src/product.css` — the complete product entry point: generated Carbon core, shared composition, and the Happy Morse Carbon layer.
- `src/styles.css` — component and screen composition rules shared by every product surface.
- `src/components/primitives.tsx` — stable Happy Morse APIs backed by Carbon buttons, tags, fields, icon buttons, tiles, and toggles.
- `src/components/icons.tsx` — the semantic Happy Morse icon map backed by Carbon Icons.

The Happy Morse product imports `@happymorse/design-system/product.css` once. The DIE Console imports `@happymorse/design-system/die-app.css` once. Both application bodies carry the `cds--white` theme class. Do not add visual CSS inside an application or screen component. Add new patterns here and prefer Carbon components and tokens over one-off controls, colors, radii, or motion. Marketing-page styles are the sole exception and stay in `packages/landing-page`.

The product palette is `#9ac5e5`, `#4fb19d`, `#edce7a`, `#c98c9a`, and `#e5c6c3`. Keep Carbon neutrals for text, surfaces, and borders; use the palette through the scoped role variables in `product-experience.css` and `carbon-console.css` so contrast and action hierarchy remain consistent.

Action feedback must use the shared notification classes instead of unformatted status text: `hm-toast` or `feedback-delete-status` for successful product actions, `integration-note` for non-fatal information, and `workflow-error` for failures. These classes provide the shared icon, semantic color, spacing, and action treatment.

After changing `carbon-core.scss`, regenerate the checked-in stylesheet with `bun run build:carbon` from this package.
