import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, getSupabaseClient } from './lib/supabase'
import { createVaultKeys, lockVaultKey, unlockWithPassphrase, unlockWithRecoveryCode, wrapMasterWithPassphrase } from './lib/vault-crypto'
import { createEncryptedVault, listMyVaults, updateVaultKeyEnvelopes, type StoredVault, type VaultKeyEnvelopes } from './lib/sync'
import { syncVault } from './lib/sync-engine'

type Props = {
  open: boolean
  onClose: () => void
  onSynced: () => Promise<void>
  onToast: (message: string) => void
}

export default function SyncPanel({ open, onClose, onSynced, onToast }: Props) {
  const configured = isSupabaseConfigured()
  const [session, setSession] = useState<Session | null>(null)
  const [vaults, setVaults] = useState<StoredVault[]>([])
  const [activeVault, setActiveVault] = useState<StoredVault | null>(null)
  const [masterKey, setMasterKey] = useState<Uint8Array | null>(null)
  const keyRef = useRef<Uint8Array | null>(null)
  const [email, setEmail] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [confirmPassphrase, setConfirmPassphrase] = useState('')
  const [recoveryCode, setRecoveryCode] = useState('')
  const [recoveryToSave, setRecoveryToSave] = useState<string | null>(null)
  const [recoverySaved, setRecoverySaved] = useState(false)
  const [useRecovery, setUseRecovery] = useState(false)
  const [resetPassphrase, setResetPassphrase] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const setKey = (key: Uint8Array | null) => {
    if (keyRef.current && keyRef.current !== key) lockVaultKey(keyRef.current)
    keyRef.current = key
    setMasterKey(key)
  }

  const loadVaults = async () => {
    const loaded = await listMyVaults()
    setVaults(loaded)
    setActiveVault((current) => loaded.find((vault) => vault.id === current?.id) ?? loaded[0] ?? null)
  }

  useEffect(() => {
    if (!open || !configured) return
    let alive = true
    const supabase = getSupabaseClient()
    const refreshVaults = async () => {
      try { await loadVaults() } catch (reason) {
        if (alive) setError(reason instanceof Error ? reason.message : 'Could not load your vaults.')
      }
    }
    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!alive) return
      if (sessionError) setError(sessionError.message)
      setSession(data.session)
      if (data.session) void refreshVaults()
    }).catch((reason) => { if (alive) setError(reason instanceof Error ? reason.message : 'Could not check your session.') })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!alive) return
      setSession(nextSession)
      setError('')
      if (nextSession) void refreshVaults()
      else { setVaults([]); setActiveVault(null); setKey(null) }
    })
    return () => { alive = false; subscription.unsubscribe() }
  }, [open, configured])

  useEffect(() => () => { if (keyRef.current) lockVaultKey(keyRef.current) }, [])

  const close = () => {
    if (recoveryToSave && !recoverySaved) return
    setKey(null)
    setPassphrase('')
    setConfirmPassphrase('')
    setRecoveryCode('')
    setRecoveryToSave(null)
    setRecoverySaved(false)
    setUseRecovery(false)
    setResetPassphrase(false)
    setError('')
    setMessage('')
    onClose()
  }

  const submitEmail = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true); setError(''); setMessage('')
    try {
      const { error: authError } = await getSupabaseClient().auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo: window.location.origin },
      })
      if (authError) throw authError
      setMessage('Check your email and open the sign-in link. Return here after confirming; this panel should update automatically.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not send the sign-in link.')
    } finally { setBusy(false) }
  }

  const createVault = async (event: FormEvent) => {
    event.preventDefault()
    if (passphrase !== confirmPassphrase) { setError('The passphrases do not match.'); return }
    setBusy(true); setError('')
    let createdKey: Uint8Array | null = null
    try {
      const keys = await createVaultKeys(passphrase)
      createdKey = keys.masterKey
      const envelopes: VaultKeyEnvelopes = { passphrase: keys.passphraseEnvelope, recovery: keys.recoveryEnvelope }
      const vault = await createEncryptedVault(envelopes)
      setVaults([vault]); setActiveVault(vault); setKey(keys.masterKey)
      setRecoveryToSave(keys.recoveryCode); setRecoverySaved(false)
      setPassphrase(''); setConfirmPassphrase('')
    } catch (reason) {
      if (createdKey) lockVaultKey(createdKey)
      setError(reason instanceof Error ? reason.message : 'Could not create the encrypted vault.')
    } finally { setBusy(false) }
  }

  const unlock = async (event: FormEvent) => {
    event.preventDefault()
    if (!activeVault) return
    setBusy(true); setError('')
    try {
      const envelope = useRecovery ? activeVault.key_envelopes.recovery : activeVault.key_envelopes.passphrase
      const key = useRecovery
        ? await unlockWithRecoveryCode(envelope, recoveryCode)
        : await unlockWithPassphrase(envelope, passphrase)
      setKey(key)
      setPassphrase(''); setRecoveryCode('')
      setResetPassphrase(useRecovery)
      setUseRecovery(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not unlock the vault.')
    } finally { setBusy(false) }
  }

  const changePassphrase = async (event: FormEvent) => {
    event.preventDefault()
    if (!activeVault || !masterKey) return
    if (passphrase !== confirmPassphrase) { setError('The passphrases do not match.'); return }
    setBusy(true); setError('')
    try {
      const passphraseEnvelope = await wrapMasterWithPassphrase(masterKey, passphrase)
      const keyEnvelopes: VaultKeyEnvelopes = { ...activeVault.key_envelopes, passphrase: passphraseEnvelope }
      await updateVaultKeyEnvelopes(activeVault.id, keyEnvelopes)
      const updated = { ...activeVault, key_envelopes: keyEnvelopes }
      setActiveVault(updated); setVaults((current) => current.map((vault) => vault.id === updated.id ? updated : vault))
      setPassphrase(''); setConfirmPassphrase(''); setResetPassphrase(false)
      setMessage('Passphrase updated. Your recovery code still works.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update the passphrase.')
    } finally { setBusy(false) }
  }

  const runSync = async () => {
    if (!activeVault || !masterKey) return
    setBusy(true); setError(''); setMessage('Syncing encrypted notes…')
    try {
      const result = await syncVault(activeVault.id, masterKey)
      await onSynced()
      const parts = [`${result.uploaded} uploaded`, `${result.downloaded} downloaded`]
      if (result.deleted) parts.push(`${result.deleted} removed`)
      if (result.conflicts) parts.push(`${result.conflicts} conflict copies preserved`)
      setMessage(`Sync complete · ${parts.join(' · ')}`)
      onToast(result.conflicts ? `Sync complete. ${result.conflicts} conflict copy${result.conflicts === 1 ? '' : 'ies'} preserved.` : 'Encrypted sync complete.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Sync failed. Local notes are unchanged.')
      setMessage('')
    } finally { setBusy(false) }
  }

  const copyRecovery = async () => {
    if (!recoveryToSave) return
    try { await navigator.clipboard.writeText(recoveryToSave); setMessage('Recovery code copied. Keep it somewhere safe and outside your account.') }
    catch { setMessage('Select and copy the recovery code, then store it somewhere safe and outside your account.') }
  }

  if (!open) return null

  return <div className="sync-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !recoveryToSave) close() }}>
    <section className="sync-dialog" role="dialog" aria-modal="true" aria-labelledby="sync-title">
      <header className="sync-dialog-head"><div><div className="eyebrow">PRIVATE BY DESIGN</div><h2 id="sync-title">Encrypted sync</h2></div><button className="sync-close" onClick={close} disabled={Boolean(recoveryToSave && !recoverySaved)} aria-label="Close">×</button></header>
      <p className="sync-intro">Your notes are encrypted on this device before they reach Supabase. Your account password cannot decrypt the vault.</p>
      {!configured ? <div className="setup-state"><div className="setup-icon">↗</div><h3>Connect a Supabase project</h3><p>Create a project, apply the migration, then copy the project URL and publishable key into <code>.env.local</code> using the example file. Restart the dev server to load the settings.</p><div className="config-lines"><code>VITE_SUPABASE_URL=…</code><code>VITE_SUPABASE_PUBLISHABLE_KEY=…</code></div><p className="fineprint">The publishable key is intended for client apps. Row-level policies still restrict access to your account.</p></div>
      : !session ? <form className="sync-form" onSubmit={submitEmail}><label>Email for your sync account<input autoComplete="email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" /></label><button className="primary-button" disabled={busy}>{busy ? 'Sending…' : 'Email me a sign-in link'}</button><p className="fineprint">Supabase sends a one-time sign-in link. This account does not hold your vault key.</p></form>
      : recoveryToSave ? <div className="recovery-state"><div className="recovery-mark">⌑</div><h3>Save your recovery code</h3><p>This is the only time Commonplace will show this code. If you lose both it and your passphrase, the encrypted vault cannot be recovered.</p><div className="recovery-code" onClick={(event) => { const selection = window.getSelection(); const range = document.createRange(); range.selectNodeContents(event.currentTarget); selection?.removeAllRanges(); selection?.addRange(range) }}>{recoveryToSave}</div><button className="btn" onClick={() => void copyRecovery()}>Copy recovery code</button><label className="check-row"><input type="checkbox" checked={recoverySaved} onChange={(event) => setRecoverySaved(event.target.checked)} /> I saved this code somewhere outside my account.</label><button className="primary-button" disabled={!recoverySaved} onClick={() => { setRecoveryToSave(null); setMessage('Vault created. Your notes are still local until you sync.') }}>Continue</button></div>
      : !activeVault ? <form className="sync-form" onSubmit={createVault}><div className="signed-in-label">Signed in as <strong>{session.user.email}</strong></div><h3>Create your encrypted vault</h3><label>Vault passphrase<input autoComplete="new-password" type="password" minLength={12} required value={passphrase} onChange={(event) => setPassphrase(event.target.value)} placeholder="At least 12 characters" /></label><label>Confirm passphrase<input autoComplete="new-password" type="password" minLength={12} required value={confirmPassphrase} onChange={(event) => setConfirmPassphrase(event.target.value)} placeholder="Enter it again" /></label><button className="primary-button" disabled={busy}>{busy ? 'Creating…' : 'Create encrypted vault'}</button><p className="fineprint">Use a unique passphrase. Supabase cannot reset it; the recovery code is your fallback.</p><button className="text-button" type="button" onClick={() => void getSupabaseClient().auth.signOut()}>Sign out</button></form>
      : !masterKey ? <div className="sync-form"><div className="signed-in-label">Signed in as <strong>{session.user.email}</strong></div>{vaults.length > 1 && <label>Choose vault<select value={activeVault.id} onChange={(event) => setActiveVault(vaults.find((vault) => vault.id === event.target.value) ?? null)}>{vaults.map((vault) => <option key={vault.id} value={vault.id}>Vault · {vault.id.slice(0, 8)}</option>)}</select></label>}<form onSubmit={unlock}><label>{useRecovery ? 'Recovery code' : 'Vault passphrase'}<input autoComplete={useRecovery ? 'off' : 'current-password'} type={useRecovery ? 'text' : 'password'} required value={useRecovery ? recoveryCode : passphrase} onChange={(event) => useRecovery ? setRecoveryCode(event.target.value) : setPassphrase(event.target.value)} placeholder={useRecovery ? 'Paste your recovery code' : 'Enter your vault passphrase'} /></label><button className="primary-button" disabled={busy}>{busy ? 'Unlocking…' : 'Unlock vault'}</button></form><button className="text-button" onClick={() => { setUseRecovery((current) => !current); setError(''); setPassphrase(''); setRecoveryCode('') }}>{useRecovery ? 'Use passphrase instead' : 'Use recovery code'}</button><button className="text-button signout" onClick={() => void getSupabaseClient().auth.signOut()}>Sign out</button></div>
      : <div className="unlocked-state"><div className="vault-unlocked"><span className="status-dot" />VAULT UNLOCKED</div><h3>Ready to sync</h3><p>Note contents are encrypted before upload. Search and AI run on this device after decryption.</p>{resetPassphrase && <form className="reset-passphrase" onSubmit={changePassphrase}><h4>Set a new passphrase</h4><label>New passphrase<input type="password" autoComplete="new-password" minLength={12} required value={passphrase} onChange={(event) => setPassphrase(event.target.value)} placeholder="At least 12 characters" /></label><label>Confirm passphrase<input type="password" autoComplete="new-password" minLength={12} required value={confirmPassphrase} onChange={(event) => setConfirmPassphrase(event.target.value)} placeholder="Enter it again" /></label><button className="btn" disabled={busy}>{busy ? 'Updating…' : 'Update passphrase'}</button></form>}<button className="primary-button" onClick={() => void runSync()} disabled={busy || resetPassphrase}>{busy ? 'Working…' : '⟳ &nbsp;Sync notes now'}</button><div className="unlocked-foot"><button className="text-button" onClick={() => void getSupabaseClient().auth.signOut()}>Sign out</button><button className="text-button" onClick={close}>Lock vault</button></div></div>}
      {(message || error) && <div className={`sync-message ${error ? 'error' : ''}`} role="status">{error || message}</div>}
      <footer className="sync-dialog-foot"><span className="status-dot" /> Supabase · encrypted payloads only <span className="foot-spacer" /><span>{masterKey ? 'Unlocked in memory' : 'Vault locked'}</span></footer>
    </section>
  </div>
}
