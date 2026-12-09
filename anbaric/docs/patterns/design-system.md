# Building a UI with the Anbaric design system

**Every Anbaric app's UI is built with the Anbaric design system**, unless the user has asked for a
different design system or look (Tailwind, MUI, their own kit, plain HTML), in which case theirs is
used. The design system gives an app the same type, colour, spacing and components as the Anbaric
console, so it looks finished and consistent from the first screen.

It lives in the public repository, at
<https://github.com/anbaric-ai/anbaric-cloud/tree/main/anbaric-design-system>. It is not on npm: an
app keeps its own copy, so it never changes under a deployed app.

## 1. Copy it into the app

Fetch just the design system folder, and keep the parts an app uses in `vendor/`:

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/anbaric-ai/anbaric-cloud.git /tmp/anbaric-ds
git -C /tmp/anbaric-ds sparse-checkout set anbaric-design-system
mkdir -p vendor/anbaric-design-system
cp -R /tmp/anbaric-ds/anbaric-design-system/{components,shared,tokens.css,base.css,package.json} vendor/anbaric-design-system/
rm -rf /tmp/anbaric-ds
```

Commit `vendor/`. To take a newer design system later, run the same commands again.

## 2. Add React and a bundler

The components are React. Apps have no build step, so the browser code is bundled with esbuild when
the app starts:

```bash
npm install react react-dom esbuild
npm install -D @types/react @types/react-dom
```

```ts
// src/ui/bundle.ts
import {build} from "esbuild";

// The browser's code and styles, bundled when the app starts: app.js and app.css in .build/.
export const bundleUi = () => build({
    entryPoints: { app: "src/ui/App.tsx" },
    bundle: true,
    outdir: ".build",
    format: "esm",
    jsx: "automatic",
    minify: true,
    loader: { ".svg": "dataurl", ".png": "dataurl" },
    logLevel: "warning",
});
```

In `src/main.ts`, call `await bundleUi()` before the server starts listening, serve `.build/app.js`
and `.build/app.css`, and add `.build/` to `.gitignore`. Add `"jsx": "react-jsx"` to `tsconfig.json`.

## 3. The page

Serve this for the app's pages. The fonts and the icon font are what make the components look right,
so keep both links:

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Your app</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=Inter:wght@300;400;600;700&display=swap">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200">
  <link rel="stylesheet" href="app.css">
</head>
<body>
  <div id="root"></div>
  <script type="module" src="app.js"></script>
</body>
</html>
```

## 4. Build with the components

Import `tokens.css` and `base.css` once, lay the page out with `PageLayout` and `AppNav`, and build
from the components:

```tsx
// src/ui/App.tsx
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../../vendor/anbaric-design-system/tokens.css'
import '../../vendor/anbaric-design-system/base.css'
import { AppNav } from '../../vendor/anbaric-design-system/components/AppNav'
import { Button } from '../../vendor/anbaric-design-system/components/Button'
import { PageLayout } from '../../vendor/anbaric-design-system/components/PageLayout'
import { Section } from '../../vendor/anbaric-design-system/components/Section'
import { Table } from '../../vendor/anbaric-design-system/components/Table'

function App() {
  const [collapsed, setCollapsed] = useState(false)
  const nav = <AppNav items={[{ label: 'Items', value: '/' }]} active="/" onChange={() => {}}
                      collapsed={collapsed} onCollapsedChange={setCollapsed} />
  return (
    <PageLayout nav={nav} collapsed={collapsed}>
      <Section title="Items" actions={<Button>Add item</Button>}>
        <Table label="Items" rows={items} rowKey={(item) => item.id}
               columns={[{ id: 'title', header: 'Title', primary: true, cell: (item) => item.title }]} />
      </Section>
    </PageLayout>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
```

Rules that keep an app looking like Anbaric:

- **Use a component whenever one exists.** Look in `vendor/anbaric-design-system/components/` before
  writing any of your own: `Button`, `Card`, `Section`, `Table`, `Form`, `Field`, `Modal`, `Drawer`,
  `Tabs`, `Badge`, `Alert`, `EmptyState`, `Skeleton`, `Toggle`, `RadioGroup` and the charts. Read a
  component's `.tsx` for its props.
- **Use the tokens for every colour, space, radius and type size** (`var(--color-foreground)`,
  `var(--space-md)` and so on, all in `tokens.css`). Never hardcode a value a token covers.
- **`AppNav` without an `account`** for the left nav. It carries the mark and "Built with Anbaric".
  Without a nav, put `<BuiltWithAnbaric />` at the foot of the page.
- **Never put a `Section` inside a `Card`.** A `Card` inside a `Section` is fine.

For how an asynchronous UI should behave - acknowledging a submission and following the job - see
[UX practices](ux-practices.md).
