export const clientSource = String.raw`
import Anser from 'anser'
import React, {useCallback, useEffect, useState} from 'react'
import {createRoot} from 'react-dom/client'
import 'virtual:freewind-ink-preview/style.css'

const keyMap = {
  ArrowUp: '\u001B[A',
  ArrowDown: '\u001B[B',
  ArrowRight: '\u001B[C',
  ArrowLeft: '\u001B[D',
  Enter: '\r',
  Tab: '\t',
  Backspace: '\u007F',
  Escape: '\u001B',
  ' ': ' ',
}

const apiBase = window.__FREEWIND_INK_PREVIEW__.apiRoute
const defaultColumns = window.__FREEWIND_INK_PREVIEW__.defaultColumns

const fetchJson = async (url, init) => {
  const res = await fetch(url, init)

  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || res.statusText)
  }

  return res.json()
}

const TerminalFrame = ({frame}) => (
  <pre className="terminal-frame">
    {frame.split('\n').map((row, rowIndex, rows) => (
      <span className="terminal-row" key={rowIndex}>
        {Anser.ansiToJson(row, {remove_empty: false}).map((chunk, index) => (
          <span
            className={chunk.decoration === 'bold' ? 'terminal-bold' : undefined}
            key={index}
            style={{
              color: chunk.fg ? 'var(--ansi-' + chunk.fg + ')' : undefined,
              backgroundColor: chunk.bg ? 'var(--ansi-bg-' + chunk.bg + ')' : undefined,
              textDecoration: chunk.decoration === 'underline' ? 'underline' : undefined,
            }}
          >
            {chunk.content.length > 0 ? chunk.content : ' '}
          </span>
        ))}
        {rowIndex < rows.length - 1 ? '\n' : null}
      </span>
    ))}
  </pre>
)

const App = () => {
  const [stories, setStories] = useState([])
  const [storyId, setStoryId] = useState('')
  const [columns, setColumns] = useState(defaultColumns)
  const [frame, setFrame] = useState(null)
  const [rawInput, setRawInput] = useState('')
  const [status, setStatus] = useState('loading')

  const loadStories = useCallback(async () => {
    const nextStories = await fetchJson(apiBase + '/stories')
    setStories(nextStories)
    setStoryId((current) => current || (nextStories[0] && nextStories[0].id) || '')
  }, [])

  const loadFrame = useCallback(async (nextStoryId = storyId, nextColumns = columns) => {
    if (!nextStoryId) return

    setStatus('loading')
    const nextFrame = await fetchJson(
      apiBase + '/frame?story=' + encodeURIComponent(nextStoryId) + '&columns=' + nextColumns,
    )

    setFrame(nextFrame)
    setStatus(nextFrame.error ? 'error' : 'ready')
  }, [columns, storyId])

  const sendInput = useCallback(async (input) => {
    if (!storyId || input.length === 0) return

    const nextFrame = await fetchJson(apiBase + '/input', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({story: storyId, columns, input}),
    })

    setFrame(nextFrame)
    setRawInput('')
  }, [columns, storyId])

  const reset = useCallback(async () => {
    if (!storyId) return

    const nextFrame = await fetchJson(apiBase + '/reset', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({story: storyId, columns}),
    })

    setFrame(nextFrame)
  }, [columns, storyId])

  useEffect(() => {
    loadStories().catch(() => setStatus('error'))
  }, [loadStories])

  useEffect(() => {
    loadFrame().catch(() => setStatus('error'))
  }, [loadFrame])

  useEffect(() => {
    const timer = window.setInterval(() => {
      loadFrame().catch(() => setStatus('error'))
    }, 500)

    return () => window.clearInterval(timer)
  }, [loadFrame])

  useEffect(() => {
    if (!import.meta.hot) return

    import.meta.hot.on('freewind-ink-preview:update', () => {
      loadStories()
        .then(() => loadFrame())
        .catch(() => setStatus('error'))
    })
  }, [loadFrame, loadStories])

  useEffect(() => {
    const onKeyDown = (event) => {
      const input = keyMap[event.key]
      if (!input || event.target instanceof HTMLInputElement) return

      event.preventDefault()
      sendInput(input).catch(() => setStatus('error'))
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [sendInput])

  return (
    <main className="app-shell">
      <aside className="story-nav">
        <h1>Ink Preview</h1>
        <nav>
          {stories.map((story) => (
            <button
              className={story.id === storyId ? 'story-item story-item-active' : 'story-item'}
              key={story.id}
              onClick={() => setStoryId(story.id)}
              type="button"
            >
              {story.title}
            </button>
          ))}
        </nav>
      </aside>

      <section className="preview-main">
        <header className="toolbar">
          <select onChange={(event) => setStoryId(event.target.value)} value={storyId}>
            {stories.map((story) => (
              <option key={story.id} value={story.id}>
                {story.title}
              </option>
            ))}
          </select>
          <label>
            Columns
            <input
              max="160"
              min="40"
              onChange={(event) => setColumns(Number(event.target.value))}
              type="range"
              value={columns}
            />
            <input
              max="160"
              min="40"
              onChange={(event) => setColumns(Number(event.target.value))}
              type="number"
              value={columns}
            />
          </label>
          <span className={'status status-' + status}>{frame ? frame.frameCount : 0} frames</span>
        </header>

        <div className="actions">
          <button onClick={() => sendInput('\u001B[A')} type="button">Up</button>
          <button onClick={() => sendInput('\u001B[B')} type="button">Down</button>
          <button onClick={() => sendInput(' ')} type="button">Space</button>
          <button onClick={() => sendInput('\r')} type="button">Enter</button>
          <button onClick={reset} type="button">Reset</button>
        </div>

        <TerminalFrame frame={frame && frame.error ? frame.error : (frame && frame.frame) || ''} />

        <form
          className="stdin-row"
          onSubmit={(event) => {
            event.preventDefault()
            sendInput(rawInput + '\r').catch(() => setStatus('error'))
          }}
        >
          <input
            onChange={(event) => setRawInput(event.target.value)}
            placeholder="stdin"
            value={rawInput}
          />
          <button type="submit">Send</button>
        </form>
      </section>
    </main>
  )
}

createRoot(document.getElementById('root')).render(<App />)
`

export const clientStyle = String.raw`
* {
  box-sizing: border-box;
}

body {
  margin: 0;
  background: #f6f8fa;
  color: #1f2328;
  font-family: Avenir Next, Helvetica Neue, Arial, sans-serif;
}

button,
input,
select {
  font: inherit;
}

button,
select,
input[type='number'],
.stdin-row input {
  border: 1px solid #d0d7de;
  border-radius: 6px;
  background: #ffffff;
  color: #1f2328;
  padding: 6px 10px;
}

button {
  cursor: pointer;
}

.app-shell {
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr);
  min-height: 100vh;
}

.story-nav {
  background: #ffffff;
  border-right: 1px solid #d8dee4;
  padding: 20px 16px;
}

.story-nav h1 {
  font-size: 18px;
  margin: 0 0 18px;
}

.story-nav nav {
  display: grid;
  gap: 6px;
}

.story-item {
  text-align: left;
}

.story-item-active {
  background: #ddf4ff;
  border-color: #54aeff;
  color: #0969da;
  font-weight: 700;
}

.preview-main {
  min-width: 0;
  padding: 24px;
}

.toolbar,
.actions,
.stdin-row {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.toolbar {
  justify-content: space-between;
}

.toolbar label {
  align-items: center;
  display: flex;
  gap: 8px;
}

.toolbar input[type='range'] {
  width: min(360px, 36vw);
}

.status {
  border-radius: 999px;
  background: #ddf4ff;
  color: #0969da;
  font-size: 13px;
  padding: 4px 9px;
}

.status-error {
  background: #ffebe9;
  color: #cf222e;
}

.actions {
  margin-top: 14px;
}

.terminal-frame {
  --ansi-black: #1f2328;
  --ansi-red: #d1242f;
  --ansi-green: #1a7f37;
  --ansi-yellow: #9a6700;
  --ansi-blue: #0969da;
  --ansi-magenta: #8250df;
  --ansi-cyan: #1b7c83;
  --ansi-white: #f6f8fa;
  --ansi-gray: #57606a;
  --ansi-bg-black: #24292f;
  --ansi-bg-red: #ffebe9;
  --ansi-bg-green: #dafbe1;
  --ansi-bg-yellow: #fff8c5;
  --ansi-bg-blue: #ddf4ff;
  --ansi-bg-magenta: #fbefff;
  --ansi-bg-cyan: #ddf4ff;
  --ansi-bg-white: #ffffff;
  background: #0d1117;
  border-radius: 6px;
  color: #e6edf3;
  font: 14px/1.45 SFMono-Regular, Consolas, Liberation Mono, monospace;
  margin: 16px 0;
  min-height: 520px;
  overflow: auto;
  padding: 18px;
  white-space: pre;
}

.terminal-bold {
  font-weight: 700;
}

.stdin-row input {
  flex: 1;
  min-width: 220px;
}

@media (max-width: 780px) {
  .app-shell {
    grid-template-columns: 1fr;
  }

  .story-nav {
    border-bottom: 1px solid #d8dee4;
    border-right: 0;
  }
}
`
