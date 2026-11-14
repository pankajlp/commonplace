import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { localNoteStore, localSyncStore, type Note, type NoteKind } from './lib/notes'
import { fingerprintNote } from './lib/sync-engine'
import SyncPanel from './SyncPanel'

const CodeWorkspace = lazy(() => import('./CodeWorkspace'))
const BoardWorkspace = lazy(() => import('./BoardWorkspace'))
const ResearchDesk = lazy(() => import('./ResearchDesk'))

const timeLabel = (timestamp: number) => {
  const date = new Date(timestamp)
  const today = new Date()
  if (date.toDateString() === today.toDateString()) return `Today · ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

const kindOf = (note: Note): NoteKind => note.kind ?? 'note'
const kindLabel: Record<NoteKind, string> = { note: 'NOTES', code: 'CODE LAB', board: 'CANVAS' }
const kindIcon: Record<NoteKind, string> = { note: '✎', code: '⌘', board: '▧' }

function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => localStorage.getItem('commonplace-theme') === 'light' ? 'light' : 'dark')
  const [accent, setAccent] = useState(() => localStorage.getItem('commonplace-accent') || '')
  const [notes, setNotes] = useState<Note[]>([])
  const [surface, setSurface] = useState<NoteKind>('note')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'offline'>('saved')
  const [syncOpen, setSyncOpen] = useState(false)
  const [researchOpen, setResearchOpen] = useState(false)
  const [toast, setToast] = useState('')
  const toastTimer = useRef<number | undefined>(undefined)
  const searchInput = useRef<HTMLInputElement>(null)
  const noteBodyInput = useRef<HTMLTextAreaElement>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('commonplace-theme', theme)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#101310' : '#f5f4ef')
  }, [theme])

  useEffect(() => {
    if (accent) document.documentElement.style.setProperty('--green', accent)
    else document.documentElement.style.removeProperty('--green')
    localStorage.setItem('commonplace-accent', accent)
  }, [accent])

  const showToast = (message: string) => {
    setToast(message)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 3200)
  }

  useEffect(() => {
    localNoteStore.list()
      .then((loaded) => { setNotes(loaded); setSelectedId(loaded.find((note) => kindOf(note) === 'note')?.id ?? null) })
      .catch(() => setSaveState('offline'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        searchInput.current?.focus()
      }
      if (event.key === 'Escape' && document.activeElement === searchInput.current) {
        setQuery('')
        searchInput.current?.blur()
      }
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [])

  const currentNotes = useMemo(() => notes.filter((note) => kindOf(note) === surface), [notes, surface])
  const visibleNotes = useMemo(() => {
    const term = query.trim().toLocaleLowerCase()
    return currentNotes.filter((note) => {
      const searchable = surface === 'board' ? note.title : `${note.title}\n${note.body}`
      return !term || searchable.toLocaleLowerCase().includes(term)
    })
  }, [currentNotes, query, surface])
  const selected = notes.find((note) => note.id === selectedId && kindOf(note) === surface) ?? null

  const refreshNotes = async () => {
    const loaded = await localNoteStore.list()
    setNotes(loaded)
    setSelectedId((current) => loaded.some((note) => note.id === current && kindOf(note) === surface)
      ? current
      : loaded.find((note) => kindOf(note) === surface)?.id ?? null)
  }

  const changeSurface = (next: NoteKind) => {
    setSurface(next)
    setQuery('')
    setSelectedId(notes.find((note) => kindOf(note) === next)?.id ?? null)
  }

  const createItem = async () => {
    const now = Date.now()
    const labels: Record<NoteKind, string> = { note: 'Untitled note', code: 'Untitled code', board: 'Untitled canvas' }
    const note: Note = {
      id: crypto.randomUUID(),
      kind: surface,
      language: surface === 'code' ? 'javascript' : undefined,
      title: labels[surface],
      body: '',
      createdAt: now,
      updatedAt: now,
    }
    setNotes((current) => [note, ...current])
    setSelectedId(note.id)
    setSaveState('saving')
    try { await localNoteStore.save(note); setSaveState('saved') } catch { setSaveState('offline') }
  }

  const updateSelected = (patch: Partial<Pick<Note, 'title' | 'body' | 'language'>>) => {
    if (!selected) return
    const updated = { ...selected, ...patch, updatedAt: Date.now() }
    setNotes((current) => [updated, ...current.filter((note) => note.id !== updated.id)])
    setSaveState('saving')
    void localNoteStore.save(updated).then(() => setSaveState('saved')).catch(() => setSaveState('offline'))
  }

  const deleteSelected = async () => {
    if (!selected || !window.confirm(`Delete “${selected.title || 'Untitled item'}”? This cannot be undone.`)) return
    await localSyncStore.saveTombstone({
      noteId: selected.id,
      parentRevisionId: selected.syncRevisionId ?? null,
      createdAt: Date.now(),
      baseHash: await fingerprintNote(selected),
    })
    await localNoteStore.remove(selected.id)
    const remainder = notes.filter((note) => note.id !== selected.id)
    setNotes(remainder)
    setSelectedId(remainder.find((note) => kindOf(note) === surface)?.id ?? null)
  }

  const saveResearchDraft = async (title: string, body: string) => {
    const now = Date.now()
    const note: Note = { id: crypto.randomUUID(), kind: 'note', title, body, createdAt: now, updatedAt: now }
    await localNoteStore.save(note)
    setNotes((current) => [note, ...current])
    setSurface('note')
    setQuery('')
    setSelectedId(note.id)
    setSaveState('saved')
  }

  const formatNote = (before: string, after = before, linePrefix = '') => {
    const input = noteBodyInput.current
    if (!selected || !input) return
    const start = input.selectionStart
    const end = input.selectionEnd
    const body = selected.body
    const selection = body.slice(start, end)
    let replacement: string
    let cursor: number
    if (linePrefix) {
      const lineStart = body.lastIndexOf('\n', Math.max(0, start - 1)) + 1
      const lineEnd = body.indexOf('\n', end)
      const stop = lineEnd < 0 ? body.length : lineEnd
      const block = body.slice(lineStart, stop)
      replacement = block.split('\n').map((line) => linePrefix + line.replace(/^(- \[ \] |- \[x\] |[-*+] |\d+\. |#{1,6} )/, '')).join('\n')
      updateSelected({ body: body.slice(0, lineStart) + replacement + body.slice(stop) })
      cursor = lineStart + replacement.length
    } else {
      replacement = `${before}${selection || 'text'}${after}`
      updateSelected({ body: body.slice(0, start) + replacement + body.slice(end) })
      cursor = start + before.length + (selection || 'text').length
    }
    requestAnimationFrame(() => { input.focus(); input.setSelectionRange(cursor, cursor) })
  }

  const exportNote = () => {
    if (!selected) return
    const markdown = `# ${selected.title || 'Untitled note'}\n\n${selected.body}`
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${(selected.title || 'untitled-note').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'untitled-note'}.md`
    link.click()
    URL.revokeObjectURL(url)
  }

  const createLabel: Record<NoteKind, string> = { note: 'Create a note', code: 'Open Code Lab', board: 'Create a canvas' }
  const welcomeTitle: Record<NoteKind, string> = { note: 'Start with a thought.', code: 'Make space for code.', board: 'Think on a canvas.' }
  const welcomeText: Record<NoteKind, string> = {
    note: 'Write it down now. Connections and AI can come later.',
    code: 'Keep experiments, snippets, and decisions beside your notes.',
    board: 'Sketch the shape of an idea, then bring the useful parts back to your notes.',
  }

  return (
    <div className="shell">
      <button className="mobile-menu-toggle" onClick={() => setSidebarOpen((open) => !open)} aria-label={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}>{sidebarOpen ? '×' : '☰'}</button>
      <aside className={`sidebar ${sidebarOpen ? 'sidebar-open' : ''}`}>
        <div className="brand"><span className="brand-mark"><i /></span><span>commonplace</span></div>
        <div className="workspace-label">YOUR SPACE</div>
        <div className="workspace-row"><span className="workspace-icon">◈</span>My notebook</div>
        <div className="surface-switcher" aria-label="Workspace mode">
          {(['note', 'code', 'board'] as NoteKind[]).map((kind) => <button key={kind} className={`surface-tab ${surface === kind ? 'active' : ''}`} onClick={() => changeSurface(kind)} title={kindLabel[kind]}>
            <span>{kindIcon[kind]}</span><small>{kind === 'note' ? 'Notes' : kind === 'code' ? 'Code' : 'Canvas'}</small>
          </button>)}
        </div>
        <div className="notes-heading"><span>{kindLabel[surface]} <small>{currentNotes.length}</small></span><button className="icon-button add-button" onClick={createItem} title={createLabel[surface]}>＋</button></div>
        <label className="searchbox"><span>⌕</span><input ref={searchInput} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={surface === 'board' ? 'Find a canvas' : surface === 'code' ? 'Find code' : 'Find a note'} /><kbd>⌘ K</kbd></label>
        <div className="note-list">
          {loading && <div className="quiet-empty">Opening your notebook…</div>}
          {!loading && visibleNotes.length === 0 && currentNotes.length > 0 && <div className="quiet-empty">No {surface === 'board' ? 'canvases' : surface === 'code' ? 'code notes' : 'notes'} match “{query}”.</div>}
          {!loading && currentNotes.length === 0 && <div className="quiet-empty">{surface === 'note' ? 'Your notes will live here. Start with a thought, a question, or something you want to remember.' : surface === 'code' ? 'Keep a useful snippet or a small experiment beside the notes it came from.' : 'Start with a blank canvas. Sketch ideas, map a project, or build a visual outline.'}</div>}
          {visibleNotes.map((note) => <button key={note.id} className={`note-row ${note.id === selectedId ? 'selected' : ''}`} onClick={() => { setSelectedId(note.id); setSidebarOpen(false) }}>
            <span className="note-row-title"><i className="kind-icon">{kindIcon[kindOf(note)]}</i>{note.title || `Untitled ${surface}`}</span><span className="note-row-date">{timeLabel(note.updatedAt)}</span><span className="note-row-preview">{kindOf(note) === 'board' ? 'Visual board' : note.body.trim().slice(0, 90) || (kindOf(note) === 'code' ? `${note.language ?? 'javascript'} · empty` : 'No text yet')}</span>
          </button>)}
        </div>
        <button className="sidebar-bottom" onClick={() => setSyncOpen(true)} title="Encrypted sync settings"><div className="status-dot" /><div><b>Saved on this device</b><span>Sync is optional</span></div><span className="settings-button">↗</span></button>
      </aside>
      <main className="editor-area">
        <header className="topbar"><span className="crumb">My notebook <span> / </span> {kindLabel[surface]} <span> / </span> {selected?.title || 'Welcome'}</span><div className="top-actions"><button className="research-trigger" onClick={() => setResearchOpen(true)} title="Ask your notes with AI">✳ <span>Research Desk</span></button><label className="accent-picker" title="Choose a custom accent color">◉<input type="color" value={accent || (theme === 'dark' ? '#a7c49d' : '#48664f')} onChange={(event) => setAccent(event.target.value)} aria-label="Custom accent color" /></label><button className="theme-toggle" onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>{theme === 'dark' ? '☼' : '☾'}<span>{theme === 'dark' ? 'Light' : 'Dark'}</span></button><span className={`save-label ${saveState}`}>{saveState === 'saving' ? 'Saving…' : saveState === 'offline' ? 'Save issue' : 'Saved locally'}</span><button className="sync-trigger" onClick={() => setSyncOpen(true)}>↻ <span>Sync</span></button><button className="avatar" aria-label="Account and sync" onClick={() => setSyncOpen(true)}>P</button></div></header>
        {selected ? <article className={`editor-wrap item-editor item-${surface}`}>
          <div className="note-meta"><span>{timeLabel(selected.createdAt).toUpperCase()}</span><span className="meta-divider">·</span><span>{kindLabel[surface]}</span></div>
          <input className="title-input" aria-label="Item title" value={selected.title} onChange={(event) => updateSelected({ title: event.target.value })} placeholder={`Untitled ${surface}`} />
          {surface === 'note' && <><div className="markdown-toolbar" role="toolbar" aria-label="Markdown formatting"><button onClick={() => formatNote('**')} title="Bold"><b>B</b></button><button onClick={() => formatNote('*')} title="Italic"><i>I</i></button><button onClick={() => formatNote('## ', '', '## ')} title="Heading">H</button><button onClick={() => formatNote('- ', '', '- ')} title="Bulleted list">☷</button><button onClick={() => formatNote('1. ', '', '1. ')} title="Numbered list">1.</button><button onClick={() => formatNote('- [ ] ', '', '- [ ] ')} title="Checklist">☑</button><span className="toolbar-spacer"/><button className="export-markdown" onClick={exportNote} title="Download as Markdown">↓ <span>Export .md</span></button></div><textarea ref={noteBodyInput} className="body-input" aria-label="Note body in Markdown" value={selected.body} onChange={(event) => updateSelected({ body: event.target.value })} placeholder={'Start writing…\n\nA thought, a question, a decision — it all belongs here.'} spellCheck /></>}
          {surface === 'code' && <Suspense fallback={<div className="surface-loading">Opening Code Lab…</div>}><CodeWorkspace key={selected.id} note={selected} onChange={updateSelected} theme={theme} /></Suspense>}
          {surface === 'board' && <Suspense fallback={<div className="surface-loading">Opening canvas…</div>}><BoardWorkspace key={selected.id} note={selected} onChange={(body) => updateSelected({ body })} theme={theme} /></Suspense>}
          <div className="editor-foot"><span>{surface === 'note' ? 'Plain Markdown keeps your notes portable.' : surface === 'code' ? 'Code is stored as text and encrypted when synced.' : 'Canvas data is stored locally and encrypted when synced.'}</span><button className="text-button danger" onClick={deleteSelected}>Delete {surface}</button></div>
        </article> : <div className="welcome"><div className="welcome-orb">{kindIcon[surface]}</div><div className="eyebrow">{surface === 'note' ? 'A PLACE FOR YOUR THINKING' : surface === 'code' ? 'A SMALL WORKBENCH FOR IDEAS' : 'A SPACE TO THINK VISUALLY'}</div><h1>{welcomeTitle[surface]}</h1><p>{welcomeText[surface]}</p><button className="primary-button" onClick={createItem}>＋ &nbsp;{createLabel[surface]}</button></div>}
      </main>
      <SyncPanel open={syncOpen} onClose={() => setSyncOpen(false)} onSynced={refreshNotes} onToast={showToast} />
      {researchOpen && <Suspense fallback={null}><ResearchDesk notes={notes} currentNote={selected} onClose={() => setResearchOpen(false)} onOpenSource={(id) => { const source = notes.find((note) => note.id === id); if (source) { setSurface(kindOf(source)); setSelectedId(id) } setResearchOpen(false) }} onSaveDraft={saveResearchDraft} onApplyToCurrent={(body) => { if (!selected || kindOf(selected) !== 'note') return; updateSelected({ body: `${selected.body}${selected.body.trim() ? '\n\n' : ''}${body}` }) }} /></Suspense>}
      <div className={`toast ${toast ? 'show' : ''}`} role="status" aria-live="polite">{toast}</div>
    </div>
  )
}

export default App
