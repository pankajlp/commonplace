type Sodium = typeof import('libsodium-wrappers-sumo').default

let sodiumModule: Sodium | null = null
let sodiumReady: Promise<Sodium> | null = null

const VERSION = 1 as const
const KEY_BYTES = 32


export type KeyEnvelope = {
  version: 1
  kind: 'passphrase' | 'recovery'
  salt: string | null
  opsLimit: number | null
  memLimit: number | null
  algorithm: number | null
  nonce: string
  ciphertext: string
}

export type NewVaultKeys = {
  masterKey: Uint8Array
  passphraseEnvelope: KeyEnvelope
  recoveryEnvelope: KeyEnvelope
  recoveryCode: string
}

export type EncryptedPayload = {
  version: 1
  nonce: string
  ciphertext: string
}

async function ready() {
  sodiumReady ??= import('libsodium-wrappers-sumo').then(async ({ default: sodium }) => {
    await sodium.ready
    sodiumModule = sodium
    return sodium
  })
  return sodiumReady
}

function api(): Sodium {
  if (!sodiumModule) throw new Error('Vault cryptography is not ready.')
  return sodiumModule
}

function encode(bytes: Uint8Array) {
  return api().to_base64(bytes, api().base64_variants.URLSAFE_NO_PADDING)
}

function decode(value: string) {
  return api().from_base64(value, api().base64_variants.URLSAFE_NO_PADDING)
}

function encryptBytes(message: Uint8Array, key: Uint8Array): Pick<KeyEnvelope, 'nonce' | 'ciphertext'> {
  const nonce = api().randombytes_buf(api().crypto_secretbox_NONCEBYTES)
  const ciphertext = api().crypto_secretbox_easy(message, nonce, key)
  return { nonce: encode(nonce), ciphertext: encode(ciphertext) }
}

function decryptBytes(envelope: Pick<KeyEnvelope, 'nonce' | 'ciphertext'>, key: Uint8Array) {
  const nonce = decode(envelope.nonce)
  const ciphertext = decode(envelope.ciphertext)
  if (nonce.length !== api().crypto_secretbox_NONCEBYTES || ciphertext.length < api().crypto_secretbox_MACBYTES) {
    throw new Error('Encrypted data is incomplete or malformed.')
  }
  return api().crypto_secretbox_open_easy(ciphertext, nonce, key)
}

function derivePassphraseKey(passphrase: string, salt: Uint8Array, opsLimit: number, memLimit: number, algorithm: number) {
  if (passphrase.length < 12) throw new Error('Use a vault passphrase with at least 12 characters.')
  return api().crypto_pwhash(KEY_BYTES, passphrase, salt, opsLimit, memLimit, algorithm)
}

export async function createVaultKeys(passphrase: string): Promise<NewVaultKeys> {
  await ready()
  const masterKey = api().randombytes_buf(KEY_BYTES)
  try {
    const passphraseEnvelope = await wrapMasterWithPassphrase(masterKey, passphrase)
    const recoveryKey = api().randombytes_buf(KEY_BYTES)
    try {
      const recoveryEnvelope = {
        version: VERSION,
        kind: 'recovery' as const,
        salt: null,
        opsLimit: null,
        memLimit: null,
        algorithm: null,
        ...encryptBytes(masterKey, recoveryKey),
      }
      return { masterKey, passphraseEnvelope, recoveryEnvelope, recoveryCode: encode(recoveryKey) }
    } finally {
      api().memzero(recoveryKey)
    }
  } catch (error) {
    api().memzero(masterKey)
    throw error
  }
}

export async function wrapMasterWithPassphrase(masterKey: Uint8Array, passphrase: string): Promise<KeyEnvelope> {
  await ready()
  const salt = api().randombytes_buf(api().crypto_pwhash_SALTBYTES)
  const opsLimit = api().crypto_pwhash_OPSLIMIT_INTERACTIVE
  const memLimit = api().crypto_pwhash_MEMLIMIT_INTERACTIVE
  const algorithm = api().crypto_pwhash_ALG_ARGON2ID13
  const passphraseKey = derivePassphraseKey(passphrase, salt, opsLimit, memLimit, algorithm)
  try {
    return {
      version: VERSION,
      kind: 'passphrase' as const,
      salt: encode(salt),
      opsLimit,
      memLimit,
      algorithm,
      ...encryptBytes(masterKey, passphraseKey),
    }
  } finally {
    api().memzero(passphraseKey)
  }
}

export async function unlockWithPassphrase(envelope: KeyEnvelope, passphrase: string): Promise<Uint8Array> {
  await ready()
  if (envelope.version !== VERSION || envelope.kind !== 'passphrase' || !envelope.salt || envelope.opsLimit !== api().crypto_pwhash_OPSLIMIT_INTERACTIVE || envelope.memLimit !== api().crypto_pwhash_MEMLIMIT_INTERACTIVE || envelope.algorithm !== api().crypto_pwhash_ALG_ARGON2ID13) {
    throw new Error('This vault key envelope is not supported.')
  }
  const key = derivePassphraseKey(passphrase, decode(envelope.salt), envelope.opsLimit, envelope.memLimit, envelope.algorithm!)
  try {
    return decryptBytes(envelope, key)
  } catch {
    throw new Error('That passphrase did not unlock this vault.')
  } finally {
    api().memzero(key)
  }
}

export async function unlockWithRecoveryCode(envelope: KeyEnvelope, recoveryCode: string): Promise<Uint8Array> {
  await ready()
  if (envelope.version !== VERSION || envelope.kind !== 'recovery') throw new Error('This recovery envelope is not supported.')
  const key = decode(recoveryCode.trim())
  if (key.length !== KEY_BYTES) {
    api().memzero(key)
    throw new Error('That recovery code is not valid.')
  }
  try {
    return decryptBytes(envelope, key)
  } catch {
    throw new Error('That recovery code did not unlock this vault.')
  } finally {
    api().memzero(key)
  }
}

export async function encryptPayload(value: unknown, masterKey: Uint8Array): Promise<EncryptedPayload> {
  await ready()
  const plaintext = api().from_string(JSON.stringify(value))
  const encrypted = encryptBytes(plaintext, masterKey)
  api().memzero(plaintext)
  return { version: VERSION, ...encrypted }
}

export async function decryptPayload<T>(payload: EncryptedPayload, masterKey: Uint8Array): Promise<T> {
  await ready()
  if (payload.version !== VERSION) throw new Error('This encrypted payload version is not supported.')
  const plaintext = decryptBytes(payload, masterKey)
  try {
    return JSON.parse(api().to_string(plaintext)) as T
  } finally {
    api().memzero(plaintext)
  }
}

export function lockVaultKey(masterKey: Uint8Array) {
  api().memzero(masterKey)
}
