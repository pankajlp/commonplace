export type NoteKind = 'note' | 'code' | 'board'

export type Note = {
  id: string
  kind?: NoteKind
  language?: string
  title: string
  body: string
  createdAt: number
  updatedAt: number
  /** Latest revision acknowledged by the sync service, kept only in local storage. */
  syncRevisionId?: string | null
  /** Fingerprint of the content at syncRevisionId, kept only in local storage. */
  syncHash?: string | null
}

export type SyncTombstone = {
  noteId: string
  parentRevisionId: string | null
  createdAt: number
  baseHash: string
}

export interface NoteStore {
  list(): Promise<Note[]>
  save(note: Note): Promise<void>
  remove(id: string): Promise<void>
}

const DB_NAME = 'commonplace-local'
const STORE_NAME = 'notes'
const TOMBSTONE_STORE = 'sync_tombstones'
const DB_VERSION = 2

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' })
        store.createIndex('updatedAt', 'updatedAt')
      }
      if (!db.objectStoreNames.contains(TOMBSTONE_STORE)) {
        db.createObjectStore(TOMBSTONE_STORE, { keyPath: 'noteId' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Could not open local note storage'))
  })
}

function requestResult<T>(db: IDBDatabase, store: string, mode: IDBTransactionMode, operation: (objectStore: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode)
    const request = operation(tx.objectStore(store))
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Local storage request failed'))
    tx.oncomplete = () => db.close()
    tx.onerror = () => reject(tx.error ?? new Error('Local storage transaction failed'))
  })
}

export const localNoteStore: NoteStore = {
  async list() {
    const db = await openDb()
    const notes = await requestResult<Note[]>(db, STORE_NAME, 'readonly', (store) => store.getAll())
    return notes.sort((a, b) => b.updatedAt - a.updatedAt)
  },
  async save(note) {
    const db = await openDb()
    await requestResult(db, STORE_NAME, 'readwrite', (store) => store.put(note))
  },
  async remove(id) {
    const db = await openDb()
    await requestResult(db, STORE_NAME, 'readwrite', (store) => store.delete(id))
  },
}

export const localSyncStore = {
  async listTombstones() {
    const db = await openDb()
    return requestResult<SyncTombstone[]>(db, TOMBSTONE_STORE, 'readonly', (store) => store.getAll())
  },
  async saveTombstone(tombstone: SyncTombstone) {
    const db = await openDb()
    await requestResult(db, TOMBSTONE_STORE, 'readwrite', (store) => store.put(tombstone))
  },
  async removeTombstone(noteId: string) {
    const db = await openDb()
    await requestResult(db, TOMBSTONE_STORE, 'readwrite', (store) => store.delete(noteId))
  },
}
