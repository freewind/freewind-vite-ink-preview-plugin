import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { normalize, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { render, type Instance, type RenderOptions } from 'ink'
import type { Plugin, ViteDevServer } from 'vite'
import { clientSource, clientStyle } from './client/source'
import type {
  InkPreviewFrame,
  InkPreviewPluginOptions,
  InkPreviewStoriesModule,
  InkPreviewStory,
} from './types'

type JsonBody = {
  story?: string
  columns?: number
  input?: string
}

type CompatInstance = Instance & {
  waitUntilRenderFlush?: () => Promise<void>
}

type CompatRenderOptions = RenderOptions & {
  interactive?: boolean
  onRender?: () => void
}

class MemoryStdout extends EventEmitter {
  readonly isTTY = true
  readonly rows = 24
  readonly columns: number
  frame = ''
  frameCount = 0
  updatedAt = Date.now()

  constructor(columns: number) {
    super()
    this.columns = columns
  }

  write = (chunk: unknown, encodingOrCallback?: unknown, callback?: unknown) => {
    this.frame = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
    this.frameCount += 1
    this.updatedAt = Date.now()
    this.emit('frame', this.frame)

    if (typeof encodingOrCallback === 'function') encodingOrCallback()
    if (typeof callback === 'function') callback()

    return true
  }

  getColorDepth = () => 8
  hasColors = () => true
}

class MemoryStderr extends MemoryStdout {}

class MemoryStdin extends EventEmitter {
  isTTY = true
  private data: string | null = null

  write = (data: string) => {
    this.data = data
    this.emit('readable')
    this.emit('data', data)
  }

  read = () => {
    const data = this.data
    this.data = null
    return data
  }

  setEncoding = () => {}
  setRawMode = () => {}
  resume = () => {}
  pause = () => {}
  ref = () => {}
  unref = () => {}
}

class InkPreviewSession {
  private readonly story: InkPreviewStory
  private readonly columns: number
  private readonly stdout: MemoryStdout
  private readonly stderr: MemoryStderr
  private readonly stdin = new MemoryStdin()
  private readonly instance: CompatInstance

  constructor(story: InkPreviewStory, columns: number) {
    this.story = story
    this.columns = columns
    this.stdout = new MemoryStdout(columns)
    this.stderr = new MemoryStderr(columns)
    this.instance = this.renderStory()
  }

  async input(value: string) {
    this.stdin.write(value)
    await this.flush()
  }

  async rerender() {
    this.instance.rerender(this.story.render())
    await this.flush()
  }

  async flush() {
    if (this.instance.waitUntilRenderFlush) {
      await Promise.race([this.instance.waitUntilRenderFlush(), wait(500)])
      return
    }

    const startedAt = Date.now()

    while (!hasVisibleText(this.snapshot().frame) && Date.now() - startedAt < 500) {
      await wait(16)
    }
  }

  snapshot(): InkPreviewFrame {
    return {
      storyId: this.story.id,
      columns: this.columns,
      frame: this.stdout.frame || this.stderr.frame,
      frameCount: this.stdout.frameCount + this.stderr.frameCount,
      updatedAt: Math.max(this.stdout.updatedAt, this.stderr.updatedAt),
    }
  }

  close() {
    this.instance.unmount()
    this.instance.cleanup()
  }

  private renderStory() {
    const baseOptions: CompatRenderOptions = {
      stdout: this.stdout as unknown as NodeJS.WriteStream,
      stderr: this.stderr as unknown as NodeJS.WriteStream,
      stdin: this.stdin as unknown as NodeJS.ReadStream,
      debug: true,
      exitOnCtrlC: false,
      patchConsole: false,
    }

    try {
      return render(this.story.render(), {
        ...baseOptions,
        interactive: true,
        onRender: () => {
          this.stdout.updatedAt = Date.now()
        },
      } as RenderOptions) as CompatInstance
    } catch (error) {
      if (!isUnknownRenderOptionError(error)) throw error

      return render(this.story.render(), baseOptions) as CompatInstance
    }
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const ansiControlPattern = new RegExp(`${String.fromCharCode(27)}\\[[0-?]*[ -/]*[@-~]`, 'g')

const hasVisibleText = (value: string) => {
  return value.replace(ansiControlPattern, '').trim().length > 0
}

const isUnknownRenderOptionError = (error: unknown) => {
  if (!(error instanceof Error)) return false

  return error.message.includes('interactive') || error.message.includes('onRender')
}

const readBody = async (req: IncomingMessage): Promise<JsonBody> => {
  const chunks: Buffer[] = []

  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }

  if (chunks.length === 0) return {}

  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as JsonBody
}

const sendJson = (res: ServerResponse, body: unknown, status = 200) => {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(body))
}

const sendHtml = (res: ServerResponse, body: string) => {
  res.statusCode = 200
  res.setHeader('Content-Type', 'text/html')
  res.end(body)
}

const parseColumns = (value: unknown, fallback: number) => {
  const columns = Number(value)

  if (!Number.isFinite(columns)) return fallback

  return Math.max(40, Math.min(200, Math.round(columns)))
}

const normalizeRoute = (route: string) => {
  const normalized = route.startsWith('/') ? route : `/${route}`

  return normalized.length > 1 && normalized.endsWith('/') ? normalized.slice(0, -1) : normalized
}

const routeHtml = (route: string, apiRoute: string, defaultColumns: number) => {
  return `<!doctype html>
<html>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Ink Preview</title>
  </head>
  <body>
    <div id="root"></div>
    <script>
      window.__FREEWIND_INK_PREVIEW__ = ${JSON.stringify({ apiRoute, defaultColumns })};
    </script>
    <script type="module" src="${route}/@client"></script>
  </body>
</html>`
}

const toModuleId = (file: string, version: number) => {
  return `${pathToFileURL(file).href}?freewindInkPreview=1&v=${version}`
}

const resolveOptions = (options: InkPreviewPluginOptions) => {
  const route = normalizeRoute(options.route ?? '/__ink-preview')
  const apiRoute = normalizeRoute(options.apiRoute ?? `${route}/api`)
  const stories = resolve(options.stories)
  const defaultColumns = parseColumns(options.defaultColumns, 100)
  const watch = [stories, ...(Array.isArray(options.watch) ? options.watch : options.watch ? [options.watch] : [])]
    .map((item) => resolve(item))

  return { apiRoute, defaultColumns, route, stories, watch }
}

export const inkPreviewPlugin = (options: InkPreviewPluginOptions): Plugin => {
  const resolved = resolveOptions(options)
  const virtualClientId = 'virtual:freewind-ink-preview/client'
  const virtualStyleId = 'virtual:freewind-ink-preview/style.css'
  const resolvedVirtualClientId = `\0${virtualClientId}`
  const resolvedVirtualStyleId = `\0${virtualStyleId}`

  let version = Date.now()
  const sessions = new Map<string, InkPreviewSession>()

  const resetAll = () => {
    for (const session of sessions.values()) {
      session.close()
    }

    sessions.clear()
  }

  const loadStories = async (server: ViteDevServer) => {
    const module = (await server.ssrLoadModule(toModuleId(resolved.stories, version))) as InkPreviewStoriesModule

    return module.stories
  }

  const findStory = async (server: ViteDevServer, id?: string) => {
    const stories = await loadStories(server)
    const story = stories.find((item) => item.id === id) ?? stories[0]

    if (!story) {
      throw new Error(`No Ink preview stories found in ${resolved.stories}`)
    }

    return { stories, story }
  }

  const getSession = async (server: ViteDevServer, storyId?: string, columnsValue?: number) => {
    const columns = parseColumns(columnsValue, resolved.defaultColumns)
    const { story } = await findStory(server, storyId)
    const key = `${version}:${story.id}:${columns}`
    const existing = sessions.get(key)

    if (existing) return existing

    const session = new InkPreviewSession(story, columns)
    sessions.set(key, session)
    await session.rerender()

    return session
  }

  const resetSession = async (server: ViteDevServer, storyId?: string, columnsValue?: number) => {
    const columns = parseColumns(columnsValue, resolved.defaultColumns)
    const { story } = await findStory(server, storyId)
    const key = `${version}:${story.id}:${columns}`

    sessions.get(key)?.close()
    sessions.delete(key)

    return getSession(server, story.id, columns)
  }

  const middleware = (server: ViteDevServer) => {
    return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
      if (!req.url) {
        next()
        return
      }

      const url = new URL(req.url, 'http://localhost')

      if (req.method === 'GET' && url.pathname === resolved.route) {
        sendHtml(res, routeHtml(resolved.route, resolved.apiRoute, resolved.defaultColumns))
        return
      }

      if (!url.pathname.startsWith(resolved.apiRoute)) {
        next()
        return
      }

      try {
        if (req.method === 'GET' && url.pathname === `${resolved.apiRoute}/stories`) {
          const stories = await loadStories(server)
          sendJson(
            res,
            stories.map((story) => ({ id: story.id, title: story.title })),
          )
          return
        }

        if (req.method === 'GET' && url.pathname === `${resolved.apiRoute}/frame`) {
          const session = await getSession(
            server,
            url.searchParams.get('story') ?? undefined,
            parseColumns(url.searchParams.get('columns'), resolved.defaultColumns),
          )
          sendJson(res, session.snapshot())
          return
        }

        if (req.method === 'POST' && url.pathname === `${resolved.apiRoute}/input`) {
          const body = await readBody(req)
          const session = await getSession(server, body.story, body.columns)
          await session.input(body.input ?? '')
          sendJson(res, session.snapshot())
          return
        }

        if (req.method === 'POST' && url.pathname === `${resolved.apiRoute}/reset`) {
          const body = await readBody(req)
          const session = await resetSession(server, body.story, body.columns)
          sendJson(res, session.snapshot())
          return
        }

        sendJson(res, { error: 'Not found' }, 404)
      } catch (error) {
        sendJson(
          res,
          {
            storyId: 'error',
            columns: resolved.defaultColumns,
            frame: '',
            frameCount: 0,
            updatedAt: Date.now(),
            error: error instanceof Error ? error.stack ?? error.message : String(error),
          } satisfies InkPreviewFrame,
          500,
        )
      }
    }
  }

  return {
    name: 'freewind-vite-ink-preview-plugin',
    resolveId(id) {
      if (id === virtualClientId) return resolvedVirtualClientId
      if (id === virtualStyleId) return resolvedVirtualStyleId
      return null
    },
    load(id) {
      if (id === resolvedVirtualClientId) return clientSource
      if (id === resolvedVirtualStyleId) return clientStyle
      return null
    },
    configureServer(server) {
      server.middlewares.use(`${resolved.route}/@client`, async (_req, res) => {
        const result = await server.transformRequest(virtualClientId)
        res.setHeader('Content-Type', 'application/javascript')
        res.end(result?.code ?? '')
      })

      server.middlewares.use(middleware(server))
      server.watcher.add(resolved.watch)

      server.watcher.on('change', (file) => {
        const normalizedFile = normalize(file)
        const shouldUpdate = resolved.watch.some((item) => normalizedFile.startsWith(normalize(item)))

        if (!shouldUpdate) return

        version = Date.now()
        resetAll()
        server.moduleGraph.invalidateAll()
        server.ws.send({
          type: 'custom',
          event: 'freewind-ink-preview:update',
        })
      })
    },
    buildEnd() {
      resetAll()
    },
  }
}
