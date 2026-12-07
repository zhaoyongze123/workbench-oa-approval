# UI Design Specification (`workbench-oa-approval`)

## 1. Semantic Tokens (`frontend/src/index.css`)
All colors, surfaces, and borders MUST use Tailwind semantic tokens mapped in `@theme inline`:
- Surfaces: `bg-background`, `bg-card`, `bg-muted`, `bg-sidebar`
- Text: `text-foreground`, `text-muted-foreground`, `text-destructive`
- Borders & Inputs: `border-border`, `border-input`, `ring-ring`

### Tailwind CSS v4 Base Border Rule
Tailwind v4 defaults `border-color` to `currentColor` (black) if unstyled. `frontend/src/index.css` MUST preserve:
```css
@layer base {
  *, ::before, ::after {
    border-color: var(--border);
  }
}
```
Never use `border-black` or raw hex/rgb colors in pages or components.

## 2. Visual Hierarchy & Surfaces
- Prefer clean neutral surfaces (`bg-background` canvas + `bg-card` containers + subtle `border-border` hairlines) over heavy shadows or dark borders.
- Keep whitespace balanced: avoid oversized sidebars with empty bottom space; use collapsible navigation in `AppShell`.

## 3. Typography & Page Titles
- Page titles use `text-lg font-semibold tracking-tight` (or `text-xl font-semibold`) in the main content header.
- **Rule**: Do NOT add redundant explanatory subtitles under page titles.

## 4. Light / Dark Workbench Theme Sync
`frontend/src/lib/workbench-theme.ts` listens for Workbench host theme changes and toggles `.dark` on `document.documentElement`. All UI elements MUST remain legible in both `:root` (light) and `.dark` token sets.
