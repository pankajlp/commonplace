import { appendEncryptedChange, listEncryptedChanges, type StoredEncryptedChange } from './sync'
import { localNoteStore, localSyncStore, type Note } from './notes'
import { decryptPayload, encryptPayload, type EncryptedPayload } from './vault-crypto'

export type NoteRevision = {
  schemaVersion: 1
  kind: 'note' | 'tombstone'
  noteId: string
  revisionId: string
  parentRevisionId: string | null
  note?: Pick<Note, 'title' | 'body' | 'createdAt' | 'updatedAt' | 'kind' | 'language'>
  deletedAt?: number
}

type RemoteRevision = NoteRevision & { serverCreatedAt: string }

export type SyncResult = {
  uploaded: number
  downloaded: number
  conflicts: number
  deleted: number
}

export async function fingerprintNote(note: Pick<Note, 'title' | 'body' | 'createdAt'>) {
  const data = new TextEncoder().encode(JSON.stringify([note.title, note.body, note.createdAt, 'kind' in note ? note.kind ?? 'note' : 'note', 'language' in note ? note.language ?? '' : '']))
  const digest = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function contentOf(note: Note): NoteRevision['note'] {
  return { title: note.title, body: note.body, createdAt: note.createdAt, updatedAt: note.updatedAt, kind: note.kind ?? 'note', language: note.language }
}

function sameContent(a: NoteRevision['note'] | undefined, b: NoteRevision['note'] | undefined) {
  return Boolean(a && b && a.title === b.title && a.body === b.body && a.createdAt === b.createdAt && (a.kind ?? 'note') === (b.kind ?? 'note') && a.language === b.language)
}

async function stableConflictId(noteId: string, suffix: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${noteId}:${suffix}`)))
  bytes[6] = (bytes[6] & 0x0f) | 0x50
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = [...bytes.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function asNote(revision: RemoteRevision): Note {
  if (revision.kind !== 'note' || !revision.note) throw new Error('This note revision has no note content.')
  return {
    id: revision.noteId,
    ...revision.note,
    syncRevisionId: revision.revisionId,
  }
}

async function copyConflict(note: Note, conflictKey: string) {
  const id = await stableConflictId(note.id, conflictKey)
  const existing = (await localNoteStore.list()).find((candidate) => candidate.id === id)
  if (existing) return false
  const title = note.title.trim() ? `${note.title} · conflict copy` : 'Conflict copy'
  await localNoteStore.save({
    id,
    title,
    body: note.body,
    createdAt: note.createdAt,
    updatedAt: Date.now(),
    syncRevisionId: null,
    syncHash: null,
  })
  return true
}

function validateRevision(revision: NoteRevision): NoteRevision {
  if (
    revision?.schemaVersion !== 1 ||
    (revision.kind !== 'note' && revision.kind !== 'tombstone') ||
    typeof revision.noteId !== 'string' ||
    typeof revision.revisionId !== 'string' ||
    !(revision.parentRevisionId === null || typeof revision.parentRevisionId === 'string') ||
    (revision.kind === 'note' && (!revision.note || typeof revision.note.title !== 'string' || typeof revision.note.body !== 'string'))
  ) throw new Error('A synced revision has an unsupported shape. No synced data was applied.')
  return revision
}

function headsFor(revisions: RemoteRevision[]) {
  const parents = new Set(revisions.map((revision) => revision.parentRevisionId).filter((id): id is string => Boolean(id)))
  return revisions.filter((revision) => !parents.has(revision.revisionId))
    .sort((a, b) => a.serverCreatedAt.localeCompare(b.serverCreatedAt) || a.revisionId.localeCompare(b.revisionId))
}

async function encryptedChange(key: Uint8Array, revision: NoteRevision) {
  return encryptPayload(revision, key) as Promise<EncryptedPayload>
}

export async function syncVault(vaultId: string, masterKey: Uint8Array): Promise<SyncResult> {
  const [rows, initialNotes, initialTombstones] = await Promise.all([
    listEncryptedChanges(vaultId),
    localNoteStore.list(),
    localSyncStore.listTombstones(),
  ])

  // Decrypt and validate everything before changing the local notebook.
  const remoteRevisions: RemoteRevision[] = []
  for (const row of rows as StoredEncryptedChange[]) {
    const revision = validateRevision(await decryptPayload<NoteRevision>(row.payload, masterKey))
    remoteRevisions.push({ ...revision, serverCreatedAt: row.created_at })
  }

  const byNote = new Map<string, RemoteRevision[]>()
  for (const revision of remoteRevisions) {
    const group = byNote.get(revision.noteId) ?? []
    group.push(revision)
    byNote.set(revision.noteId, group)
  }

  const localById = new Map(initialNotes.map((note) => [note.id, note]))
  const tombstones = new Map(initialTombstones.map((item) => [item.noteId, item]))
  const result: SyncResult = { uploaded: 0, downloaded: 0, conflicts: 0, deleted: 0 }

  for (const [noteId, revisions] of byNote) {
    const heads = headsFor(revisions)
    if (!heads.length) throw new Error('A revision chain is invalid. No synced data was applied.')
    const head = heads[heads.length - 1]

    // Preserve other concurrent branches as stable conflict-copy notes.
    for (const branch of heads.slice(0, -1)) {
      if (branch.kind !== 'note' || !branch.note || (head.kind === 'note' && sameContent(branch.note, head.note))) continue
      const conflict = asNote(branch)
      if (await copyConflict(conflict, `remote:${branch.revisionId}`)) result.conflicts += 1
    }

    let local = localById.get(noteId)
    const tombstone = tombstones.get(noteId)

    if (tombstone) {
      if (!head || head.kind === 'tombstone') {
        if (head?.kind === 'tombstone') {
          tombstones.delete(noteId)
          await localSyncStore.removeTombstone(noteId)
          if (local) {
            await localNoteStore.remove(noteId)
            localById.delete(noteId)
            result.deleted += 1
          }
        }
        continue
      }
      const remoteHash = await fingerprintNote(head.note!)
      if (head.revisionId === tombstone.parentRevisionId || remoteHash === tombstone.baseHash) {
        const updated = { ...tombstone, parentRevisionId: head.revisionId }
        tombstones.set(noteId, updated)
        await localSyncStore.saveTombstone(updated)
        continue
      }
      // A remote edit raced with a local deletion. Restore the remote note and cancel
      // the tombstone so another device's content is never silently erased.
      const restored = { ...asNote(head), syncHash: remoteHash }
      await localNoteStore.save(restored)
      localById.set(noteId, restored)
      tombstones.delete(noteId)
      await localSyncStore.removeTombstone(noteId)
      result.downloaded += 1
      result.conflicts += 1
      continue
    }

    if (head.kind === 'tombstone') {
      if (local) {
        const localHash = await fingerprintNote(local)
        const hasLocalEdit = local.syncHash !== localHash
        if (hasLocalEdit) {
          if (await copyConflict(local, `local:${localHash}`)) result.conflicts += 1
        }
        await localNoteStore.remove(noteId)
        localById.delete(noteId)
        result.deleted += 1
      }
      continue
    }

    const remoteNote = asNote(head)
    const remoteHash = await fingerprintNote(remoteNote)
    local = localById.get(noteId)
    if (!local) {
      await localNoteStore.save({ ...remoteNote, syncHash: remoteHash })
      localById.set(noteId, { ...remoteNote, syncHash: remoteHash })
      result.downloaded += 1
      continue
    }

    const localHash = await fingerprintNote(local)
    const localHasEdits = local.syncHash !== localHash
    if (sameContent(contentOf(local), head.note)) {
      const clean = { ...local, syncRevisionId: head.revisionId, syncHash: remoteHash }
      await localNoteStore.save(clean)
      localById.set(noteId, clean)
    } else if (localHasEdits && local.syncRevisionId === head.revisionId) {
      // Local editing started after this same revision; it is not a remote conflict.
      continue
    } else {
      if (localHasEdits) {
        if (await copyConflict(local, `local:${localHash}`)) result.conflicts += 1
      }
      await localNoteStore.save({ ...remoteNote, syncHash: remoteHash })
      localById.set(noteId, { ...remoteNote, syncHash: remoteHash })
      result.downloaded += 1
    }
  }

  // Append local note revisions. The server never sees note IDs or clear metadata.
  for (const note of await localNoteStore.list()) {
    const hash = await fingerprintNote(note)
    if (note.syncHash === hash) continue
    const revision: NoteRevision = {
      schemaVersion: 1,
      kind: 'note',
      noteId: note.id,
      revisionId: crypto.randomUUID(),
      parentRevisionId: note.syncRevisionId ?? null,
      note: contentOf(note),
    }
    const payload = await encryptedChange(masterKey, revision)
    await appendEncryptedChange(vaultId, payload)
    const latest = (await localNoteStore.list()).find((candidate) => candidate.id === note.id)
    if (latest) {
      await localNoteStore.save({ ...latest, syncRevisionId: revision.revisionId, syncHash: hash })
    }
    result.uploaded += 1
  }

  for (const tombstone of tombstones.values()) {
    const revision: NoteRevision = {
      schemaVersion: 1,
      kind: 'tombstone',
      noteId: tombstone.noteId,
      revisionId: crypto.randomUUID(),
      parentRevisionId: tombstone.parentRevisionId,
      deletedAt: tombstone.createdAt,
    }
    await appendEncryptedChange(vaultId, await encryptedChange(masterKey, revision))
    await localSyncStore.removeTombstone(tombstone.noteId)
    result.uploaded += 1
  }

  return result
}
