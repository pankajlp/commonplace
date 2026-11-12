import { useEffect, useMemo, useRef } from 'react'
import { Excalidraw, serializeAsJSON } from '@excalidraw/excalidraw'
import type { Note } from './lib/notes'
import type { AppState, BinaryFiles } from '@excalidraw/excalidraw/types/types'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/types/element/types'

type Props = { note: Note; onChange: (body: string) => void; theme: 'dark' | 'light' }
type SceneData = { elements?: ExcalidrawElement[]; appState?: Partial<AppState>; files?: BinaryFiles }

function parseScene(body: string): SceneData | null {
  if (!body) return null
  try {
    return JSON.parse(body) as SceneData
  } catch {
    return null
  }
}

export default function BoardWorkspace({ note, onChange, theme }: Props) {
  const saveTimer = useRef<number | undefined>(undefined)
  const initialData = useMemo(() => parseScene(note.body), [note.id])

  useEffect(() => () => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
  }, [])

  const handleChange = (elements: readonly ExcalidrawElement[], appState: AppState, files: BinaryFiles) => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    const body = serializeAsJSON(elements, appState, files, 'local')
    saveTimer.current = window.setTimeout(() => onChange(body), 450)
  }

  return <section className="board-workspace">
    <div className="surface-toolbar board-toolbar"><div><span className="board-spark">✳</span><span>Canvas</span><small>PRIVATE BOARD · SAVES LOCALLY</small></div><span className="board-hint">Draw, map, sketch, connect ideas</span></div>
    <div className="board-canvas"><Excalidraw key={note.id} theme={theme} initialData={initialData} onChange={handleChange} /></div>
  </section>
}
