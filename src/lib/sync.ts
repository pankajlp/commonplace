import type { EncryptedPayload, KeyEnvelope } from './vault-crypto'
import { getSupabaseClient } from './supabase'

export type VaultKeyEnvelopes = {
  passphrase: KeyEnvelope
  recovery: KeyEnvelope
}

export type StoredEncryptedChange = {
  id: string
  vault_id: string
  payload: EncryptedPayload
  created_at: string
}

export type StoredVault = {
  id: string
  key_envelopes: VaultKeyEnvelopes
  created_at: string
}

/** Create a vault. Key envelopes contain only encrypted master keys and KDF metadata. */
export async function createEncryptedVault(keyEnvelopes: VaultKeyEnvelopes) {
  const supabase = getSupabaseClient()
  const { data: { user }, error: userError } = await supabase.auth.getUser()
  if (userError) throw userError
  if (!user) throw new Error('Sign in before creating a synced vault.')

  const { data, error } = await supabase
    .from('vaults')
    .insert({ owner_id: user.id, key_envelopes: keyEnvelopes })
    .select('id, key_envelopes, created_at')
    .single()
  if (error) throw error
  return data as StoredVault
}

export async function listMyVaults() {
  const supabase = getSupabaseClient()
  const { data, error } = await supabase
    .from('vaults')
    .select('id, key_envelopes, created_at')
    .order('created_at', { ascending: true })
  if (error) throw error
  return (data ?? []) as StoredVault[]
}

/** Change only the encrypted key wrappers after a passphrase or recovery-key change. */
export async function updateVaultKeyEnvelopes(vaultId: string, keyEnvelopes: VaultKeyEnvelopes) {
  const supabase = getSupabaseClient()
  const { error } = await supabase.from('vaults').update({ key_envelopes: keyEnvelopes }).eq('id', vaultId)
  if (error) throw error
}

/** Append an encrypted snapshot. The database never receives a note ID, title, tags, or body. */
export async function appendEncryptedChange(vaultId: string, payload: EncryptedPayload) {
  const supabase = getSupabaseClient()
  const { data, error } = await supabase
    .from('vault_blobs')
    .insert({ vault_id: vaultId, payload })
    .select('id, vault_id, payload, created_at')
    .single()
  if (error) throw error
  return data as StoredEncryptedChange
}

/** Download opaque encrypted snapshots for client-side decryption and conflict resolution. */
export async function listEncryptedChanges(vaultId: string) {
  const supabase = getSupabaseClient()
  const pageSize = 500
  const all: StoredEncryptedChange[] = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from('vault_blobs')
      .select('id, vault_id, payload, created_at')
      .eq('vault_id', vaultId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1)
    if (error) throw error
    const page = (data ?? []) as StoredEncryptedChange[]
    all.push(...page)
    if (page.length < pageSize) return all
  }
}
