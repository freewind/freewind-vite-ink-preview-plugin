# freewind-vite-ink-preview-plugin

Vite dev plugin for previewing Ink apps in a browser.

Ink still runs in Node. The plugin replaces terminal `stdin/stdout/stderr` with memory streams, exposes a small dev API, and renders ANSI frames in a browser page.

## Install

```sh
pnpm add -D github:freewind/freewind-vite-ink-preview-plugin#master
```

This installs the latest `master` branch directly from GitHub. The package exports `src/` directly, does not depend on `dist/`, and is meant to be consumed by Vite.

## Vite Config

```ts
import react from '@vitejs/plugin-react'
import {defineConfig} from 'vite'
import {inkPreviewPlugin} from 'freewind-vite-ink-preview-plugin'

export default defineConfig({
  plugins: [
    react(),
    inkPreviewPlugin({
      stories: './ink-preview.stories.tsx',
      watch: './src',
    }),
  ],
})
```

Open `/__ink-preview`.

## Options

- `stories`: required story module path
- `watch`: optional file or directory paths that should reset preview sessions on change
- `route`: preview page route, default `/__ink-preview`
- `apiRoute`: preview API route, default `${route}/api`
- `defaultColumns`: initial terminal width, clamped to `40..200`, default `100`

## Stories

```tsx
import {Text} from 'ink'
import type {InkPreviewStory} from 'freewind-vite-ink-preview-plugin'

export const stories: InkPreviewStory[] = [
  {
    id: 'main',
    title: 'Main',
    render: () => <Text color="green">Hello Ink</Text>,
  },
]
```

## Version Matrix

`ink@5` works with React 18 projects. The plugin uses a fallback flush strategy because Ink 5 does not expose `waitUntilRenderFlush()`.

`ink@7` requires React 19.2+. The plugin uses `waitUntilRenderFlush()` when available.

The public plugin API is the same for both versions.
