import { useMemo } from 'react'
import CodeMirror from '@uiw/react-codemirror'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { python } from '@codemirror/lang-python'
import type { Note } from './lib/notes'

type Props = { note: Note; onChange: (patch: Partial<Pick<Note, 'body' | 'language'>>) => void; theme: 'dark' | 'light' }

const languages = ['javascript', 'typescript', 'python', 'json', 'html', 'css', 'sql']

export default function CodeWorkspace({ note, onChange, theme }: Props) {
  const language = note.language ?? 'javascript'
  const extensions = useMemo(() => {
    switch (language) {
      case 'typescript': return [javascript({ typescript: true })]
      case 'python': return [python()]
      case 'json': return [json()]
      case 'html': return [javascript()]
      case 'css': return []
      case 'sql': return []
      default: return [javascript()]
    }
  }, [language])

  return <section className="code-workspace">
    <div className="surface-toolbar code-toolbar">
      <div className="code-file-label"><span className="code-file-icon">⌘</span><span>{note.title || 'Untitled code'}</span><small>LOCAL FILE</small></div>
      <label className="language-picker">Language<select value={language} onChange={(event) => onChange({ language: event.target.value })}>{languages.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
    </div>
    <div className="code-editor-host"><CodeMirror
      value={note.body}
      height="100%"
      extensions={extensions}
      onChange={(value) => onChange({ body: value })}
      basicSetup={{ lineNumbers: true, foldGutter: true, highlightActiveLine: true, autocompletion: true }}
      theme={theme}
      aria-label="Code editor"
    /></div>
    <div className="code-statusbar"><span><i className="status-dot" />Saved locally · encrypted when synced</span><span>Editor only · code never runs automatically</span></div>
  </section>
}
