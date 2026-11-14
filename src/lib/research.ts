import type { Note } from './notes'

export type ResearchSource = { id: string; title: string; kind: string; excerpt: string }
export type ResearchCitation = { sourceId: string; quote: string }
export type ResearchAnswer = { answer: string; citations: ResearchCitation[]; followUps: string[] }

const stopWords = new Set('a an and are as at be been but by can could did do does for from had has have how i in is it its of on or our should so than that the their them then there these they this to was we were what when where which who why will with would you your about into more some'.split(' '))

function termsOf(text: string) {
  return [...new Set(text.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].filter((term) => !stopWords.has(term))
}

function excerptFor(body: string, terms: string) {
  const paragraphs = body.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean)
  const queryTerms = termsOf(terms)
  const scored = paragraphs.map((paragraph) => {
    const normalized = paragraph.toLocaleLowerCase()
    return { paragraph, score: queryTerms.reduce((score, term) => score + (normalized.includes(term) ? 1 : 0), 0) }
  }).sort((a, b) => b.score - a.score)
  const selected = scored.slice(0, 3).sort((a, b) => paragraphs.indexOf(a.paragraph) - paragraphs.indexOf(b.paragraph))
  return selected.map(({ paragraph }) => paragraph.slice(0, 1800)).join('\n\n').slice(0, 4200)
}

function searchableBody(note: Note) {
  if ((note.kind ?? 'note') !== 'board') return note.body
  try {
    const scene = JSON.parse(note.body) as { elements?: { type?: string; text?: string; originalText?: string; isDeleted?: boolean }[] }
    return (scene.elements ?? []).filter((element) => !element.isDeleted).map((element) => element.type === 'text' ? (element.originalText || element.text || '') : '').filter(Boolean).join('\n\n')
  } catch { return '' }
}

export function retrieveResearchSources(notes: Note[], question: string, pinnedNoteId?: string): ResearchSource[] {
  const terms = termsOf(question)
  if (!terms.length && !pinnedNoteId) return []
  return notes
    .filter((note) => searchableBody(note).trim())
    .map((note) => {
      const title = note.title.toLocaleLowerCase()
      const plainBody = searchableBody(note)
      const body = plainBody.toLocaleLowerCase()
      const score = terms.reduce((sum, term) => sum + (title.includes(term) ? 4 : 0) + (body.includes(term) ? Math.min(3, body.split(term).length - 1) : 0), 0)
      return { note, score, plainBody }
    })
    .filter(({ score, note }) => score > 0 || note.id === pinnedNoteId)
    .sort((a, b) => Number(b.note.id === pinnedNoteId) - Number(a.note.id === pinnedNoteId) || b.score - a.score || b.note.updatedAt - a.note.updatedAt)
    .slice(0, 6)
    .map(({ note, plainBody }) => ({ id: note.id, title: note.title || 'Untitled note', kind: (note.kind ?? 'note') === 'code' ? `Code · ${note.language ?? 'text'}` : (note.kind ?? 'note') === 'board' ? 'Canvas text' : 'Note', excerpt: excerptFor(plainBody, question) }))
}

export async function askOllama(baseUrl: string, model: string, question: string, sources: ResearchSource[]): Promise<ResearchAnswer> {
  const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      format: {
        type: 'object',
        properties: {
          answer: { type: 'string' },
          citations: { type: 'array', items: { type: 'object', properties: { sourceId: { type: 'string' }, quote: { type: 'string' } }, required: ['sourceId', 'quote'] } },
          followUps: { type: 'array', items: { type: 'string' } },
        },
        required: ['answer', 'citations', 'followUps'],
      },
      messages: [
        { role: 'system', content: 'You are the private research assistant inside the user’s notebook. Answer using only the supplied excerpts. If the excerpts do not establish an answer, say so clearly and suggest what to investigate. Do not invent sources or facts. Cite only supplied source IDs. Each quote must be a verbatim, contiguous excerpt from that source. Keep the answer useful and concise. Return only the requested structured data.' },
        { role: 'user', content: JSON.stringify({ question, sources }) },
      ],
    }),
  })
  if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}. Check the server and model.`)
  const payload = await response.json() as { message?: { content?: string }; error?: string }
  if (payload.error) throw new Error(payload.error)
  if (!payload.message?.content) throw new Error('Ollama returned an empty answer.')
  const parsed = JSON.parse(payload.message.content) as ResearchAnswer
  const sourceMap = new Map(sources.map((source) => [source.id, source]))
  return {
    answer: typeof parsed.answer === 'string' ? parsed.answer : '',
    citations: Array.isArray(parsed.citations) ? parsed.citations.filter((citation) => {
      const source = sourceMap.get(citation.sourceId)
      return Boolean(source && typeof citation.quote === 'string' && citation.quote.trim().length >= 12 && source.excerpt.includes(citation.quote.trim()))
    }).map((citation) => ({ ...citation, quote: citation.quote.trim() })) : [],
    followUps: Array.isArray(parsed.followUps) ? parsed.followUps.filter((item) => typeof item === 'string').slice(0, 4) : [],
  }
}

export async function askCompatibleModel(baseUrl: string, model: string, apiKey: string, question: string, sources: ResearchSource[]): Promise<ResearchAnswer> {
  const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({
      model,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'You are a careful notebook research assistant. Answer only from supplied excerpts, state when evidence is insufficient, and never invent sources. Return JSON with answer (string), citations (array of {sourceId, quote}), and followUps (array of strings). Quotes must be verbatim contiguous excerpts.' },
        { role: 'user', content: JSON.stringify({ question, sources }) },
      ],
    }),
  })
  if (!response.ok) throw new Error(`Model endpoint returned HTTP ${response.status}. Check the URL, credentials, and model.`)
  const payload = await response.json() as { choices?: { message?: { content?: string } }[]; error?: { message?: string } }
  if (payload.error) throw new Error(payload.error.message ?? 'Model endpoint error.')
  const content = payload.choices?.[0]?.message?.content
  if (!content) throw new Error('Model endpoint returned an empty answer.')
  const parsed = JSON.parse(content) as ResearchAnswer
  const sourceMap = new Map(sources.map((source) => [source.id, source]))
  return {
    answer: typeof parsed.answer === 'string' ? parsed.answer : '',
    citations: Array.isArray(parsed.citations) ? parsed.citations.filter((citation) => {
      const source = sourceMap.get(citation.sourceId)
      return Boolean(source && typeof citation.quote === 'string' && citation.quote.trim().length >= 12 && source.excerpt.includes(citation.quote.trim()))
    }).map((citation) => ({ ...citation, quote: citation.quote.trim() })) : [],
    followUps: Array.isArray(parsed.followUps) ? parsed.followUps.filter((item) => typeof item === 'string').slice(0, 4) : [],
  }
}
