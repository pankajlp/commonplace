import { useMemo, useState } from 'react'
import type { Note } from './lib/notes'
import { askCompatibleModel, askOllama, retrieveResearchSources, type ResearchAnswer } from './lib/research'

type Props = { notes: Note[]; currentNote: Note | null; onClose: () => void; onOpenSource: (id: string) => void; onSaveDraft: (title: string, body: string) => Promise<void>; onApplyToCurrent: (body: string) => void }
type Connection = { url: string; model: string; provider: 'ollama' | 'compatible'; apiKey?: string }
const SETTINGS_KEY = 'commonplace-ollama-settings'
const DEFAULT_URL = 'http://localhost:11434'

function readConnection(): Connection {
  try { return { url: DEFAULT_URL, model: '', provider: 'ollama', ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') } }
  catch { return { url: DEFAULT_URL, model: '', provider: 'ollama' } }
}

export default function ResearchDesk({ notes, currentNote, onClose, onOpenSource, onSaveDraft, onApplyToCurrent }: Props) {
  const initial = useMemo(readConnection, [])
  const [url, setUrl] = useState(initial.url)
  const [model, setModel] = useState(initial.model)
  const [provider, setProvider] = useState<Connection['provider']>(initial.provider)
  const [apiKey, setApiKey] = useState(initial.apiKey ?? '')
  const [models, setModels] = useState<string[]>(initial.model ? [initial.model] : [])
  const [connected, setConnected] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [question, setQuestion] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ answer: ResearchAnswer; sources: ReturnType<typeof retrieveResearchSources> } | null>(null)
  const [saving, setSaving] = useState(false)
  const [context, setContext] = useState<'current' | 'notebook'>(currentNote ? 'current' : 'notebook')

  const connect = async () => {
    setConnecting(true); setError('')
    try {
      if (provider === 'compatible') {
        if (!model.trim()) throw new Error('Enter the model name for this compatible endpoint.')
        setConnected(true)
        localStorage.setItem(SETTINGS_KEY, JSON.stringify({ url, model, provider, apiKey }))
        return
      }
      const response = await fetch(`${url.replace(/\/+$/, '')}/api/tags`)
      if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}.`)
      const data = await response.json() as { models?: { name: string }[] }
      const available = data.models?.map((entry) => entry.name) ?? []
      if (!available.length) throw new Error('Ollama is running, but no models are installed yet.')
      setModels(available)
      const chosen = available.includes(model) ? model : available.find((name) => /qwen.*27b|27b.*qwen/i.test(name)) ?? available[0]
      setModel(chosen); setConnected(true)
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ url, model: chosen, provider, apiKey }))
    } catch (cause) {
      setConnected(false)
      const detail = cause instanceof Error ? cause.message : 'Connection failed.'
      setError(detail.includes('Failed to fetch') ? 'Could not reach Ollama. Confirm it is running and allows this app in OLLAMA_ORIGINS. The request stays in your browser and goes directly to the Ollama address above.' : detail)
    } finally { setConnecting(false) }
  }

  const runResearch = async (nextQuestion = question) => {
    const cleanQuestion = nextQuestion.trim()
    if (!cleanQuestion || !model) return
    const sourceNotes = context === 'current' && currentNote ? [currentNote] : notes
    const sources = retrieveResearchSources(sourceNotes, cleanQuestion, currentNote?.id)
    setQuestion(cleanQuestion); setResult(null); setError('')
    if (!sources.length) { setError('I couldn’t find note text matching that question. Try a few specific words from your notes.'); return }
    setLoading(true)
    try {
      const answer = provider === 'ollama' ? await askOllama(url, model, cleanQuestion, sources) : await askCompatibleModel(url, model, apiKey, cleanQuestion, sources)
      setResult({ answer, sources })
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ url, model, provider, apiKey }))
    } catch (cause) {
      setError(cause instanceof Error && cause.message.includes('Failed to fetch') ? 'Could not reach Ollama. Check that it is running and that OLLAMA_ORIGINS includes this app.' : cause instanceof Error ? cause.message : 'Research request failed.')
    } finally { setLoading(false) }
  }

  const citationSources = result ? result.answer.citations.map((citation) => ({ citation, source: result.sources.find((source) => source.id === citation.sourceId) })).filter((item): item is { citation: (typeof result.answer.citations)[number]; source: (typeof result.sources)[number] } => Boolean(item.source)) : []

  const saveDraft = async () => {
    if (!result) return
    setSaving(true)
    const refs = citationSources.map(({ source, citation }) => `\n> “${citation.quote}”\n> — ${source.title} (${source.kind})\n`).join('\n')
    const followups = result.answer.followUps.length ? `\n\n## Questions to explore\n${result.answer.followUps.map((item) => `- ${item}`).join('\n')}` : ''
    await onSaveDraft(`Research: ${question.slice(0, 72)}`, `# ${question}\n\n${result.answer.answer}${refs ? `\n\n## Sources\n${refs}` : ''}${followups}\n\n---\nDrafted with ${model} via ${provider === 'ollama' ? 'Ollama' : 'OpenAI-compatible API'}; review sources before relying on it.`)
    setSaving(false); onClose()
  }

  const applyAnswer = () => {
    if (!result) return
    const refs = citationSources.map(({ source, citation }) => `> “${citation.quote}” — ${source.title}`).join('\n')
    onApplyToCurrent(`${result.answer.answer}${refs ? `\n\n${refs}` : ''}`)
    onClose()
  }

  return <div className="research-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="research-desk" role="dialog" aria-modal="true" aria-labelledby="research-title">
      <header className="research-head"><div><span className="research-kicker">YOUR WORKSPACE ASSISTANT</span><h2 id="research-title">Ask Commonplace</h2><p>Research, summarize, and shape ideas across your notes, code, and canvases.</p></div><button className="icon-button research-close" onClick={onClose} aria-label="Close assistant">×</button></header>
      <div className="research-connection">
        <div className="research-connection-title"><span className={`ollama-dot ${connected ? 'connected' : ''}`} />{connected ? `${provider === 'ollama' ? 'Connected' : 'Ready'} · ${provider === 'ollama' ? 'Ollama' : 'Compatible API'}` : 'Choose an AI provider'}</div>
        <div className="research-connect-fields"><label>Provider<select value={provider} onChange={(event) => { const next = event.target.value as Connection['provider']; setProvider(next); setConnected(false); setUrl(next === 'ollama' ? DEFAULT_URL : 'https://api.openai.com/v1') }}><option value="ollama">Ollama · local</option><option value="compatible">OpenAI-compatible API</option></select></label><label>{provider === 'ollama' ? 'Ollama address' : 'API base URL'}<input value={url} onChange={(event) => { setUrl(event.target.value); setConnected(false) }} placeholder={provider === 'ollama' ? DEFAULT_URL : 'https://api.openai.com/v1'} /></label>{provider === 'compatible' && <label>Model<input value={model} onChange={(event) => { setModel(event.target.value); setConnected(false) }} placeholder="model name" /></label>}{provider === 'compatible' && <label>API key<input type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="Optional for local endpoints" autoComplete="off" /></label>}{provider === 'ollama' && models.length > 0 && <label>Model<select value={model} onChange={(event) => { setModel(event.target.value); localStorage.setItem(SETTINGS_KEY, JSON.stringify({ url, model: event.target.value, provider })) }}>{models.map((name) => <option key={name}>{name}</option>)}</select></label>}<button className="secondary-button" onClick={connect} disabled={connecting}>{connecting ? 'Connecting…' : connected ? provider === 'ollama' ? 'Refresh models' : 'Connected' : 'Connect'}</button></div>
        <p className="research-privacy">{provider === 'ollama' ? 'Your note excerpts stay on your device and go directly to Ollama.' : 'Selected note excerpts and your API key go directly from this browser to the endpoint. Settings, including the key, are stored in this browser only.'}</p>
      </div>
      <div className="assistant-scope"><label>Context<select value={context} onChange={(event) => setContext(event.target.value as 'current' | 'notebook')}><option value="current" disabled={!currentNote}>Current item{currentNote ? ` · ${currentNote.title || 'Untitled'}` : ''}</option><option value="notebook">Whole notebook</option></select></label><span>{context === 'current' && currentNote ? 'Only this item is sent as context.' : 'Relevant excerpts from your notebook are selected on this device.'}</span></div>
      <div className="assistant-shortcuts"><span>START WITH</span><button onClick={() => { setQuestion('Summarize the key ideas and preserve important details.'); void runResearch('Summarize the key ideas and preserve important details.') }}>Summarize</button><button onClick={() => { setQuestion('Extract concrete action items and unresolved questions.'); void runResearch('Extract concrete action items and unresolved questions.') }}>Action items</button><button onClick={() => { setQuestion('Explain the key idea in plain language and point out gaps.'); void runResearch('Explain the key idea in plain language and point out gaps.') }}>Explain & find gaps</button></div>
      <form className="research-question" onSubmit={(event) => { event.preventDefault(); void runResearch() }}><label htmlFor="research-question-input">What are you trying to figure out?</label><textarea id="research-question-input" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask a question, request a summary, or turn an idea into a plan…" rows={3} /><div className="research-ask-row"><span>{context === 'current' && currentNote ? '1 selected item' : `${notes.filter((note) => note.body.trim()).length} notes, code snippets, and canvases available`}</span><button className="primary-button" disabled={!connected || loading || !question.trim()}>{loading ? 'Thinking…' : 'Ask Commonplace'}</button></div></form>
      {error && <div className="research-error" role="status">{error}</div>}
      {loading && <div className="research-loading"><span className="thinking-pulse" />Finding relevant passages and asking {model}…</div>}
      {result && <div className="research-result"><div className="research-answer-label">SUGGESTION · REVIEW BEFORE USING</div><div className="research-answer">{result.answer.answer}</div>{citationSources.length > 0 ? <div className="research-citations"><h3>Evidence used</h3>{citationSources.map(({ source, citation }, index) => <article className="citation-card" key={`${citation.sourceId}-${index}`}><div><button onClick={() => onOpenSource(source.id)}>{source.title} ↗</button><span>{source.kind}</span></div><blockquote>{citation.quote}</blockquote></article>)}</div> : <div className="research-no-citations">No source passage could be verified for this answer. Treat it as an idea to check, not a supported conclusion.</div>}{result.answer.followUps.length > 0 && <div className="research-followups"><h3>Keep exploring</h3>{result.answer.followUps.map((item) => <button key={item} onClick={() => void runResearch(item)}>↳ {item}</button>)}</div>}<div className="assistant-actions"><button className="primary-button research-save" onClick={() => void saveDraft()} disabled={saving}>{saving ? 'Saving…' : 'Save as a new note'}</button>{currentNote && (currentNote.kind ?? 'note') === 'note' && <button className="secondary-button" onClick={applyAnswer}>Add to current note</button>}</div></div>}
      <footer className="research-footer">{provider === 'ollama' ? 'Private by default · Ollama runs on your device or chosen host. Large models may respond more slowly.' : 'Hosted model · Selected excerpts and API key are sent to the endpoint you chose. Check its privacy terms.'} Commonplace never edits notes without your action.</footer>
    </section>
  </div>
}
