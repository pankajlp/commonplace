# Sync security model

## Intended protection

Commonplace encrypts vault keys and note snapshots in the client before sending them to Supabase. Supabase authentication identifies the account and row-level policies restrict each account to its own vault. Account credentials are not the key used to decrypt note content.

The client creates a random vault master key. A passphrase-derived Argon2id key wraps that master key. A separate user-held recovery code wraps the same master key. Each note snapshot is independently encrypted with a fresh libsodium `crypto_secretbox` nonce. The cloud stores the encrypted wrappers and encrypted snapshots, not note titles, bodies, tags, links, or search terms.

## Metadata the service can still see

The service sees the account identity, vault ID, snapshot count, payload sizes, and upload timestamps. It can also deny service or delete its stored data. It cannot recover a forgotten passphrase or recovery code from the encrypted wrappers.

## Recovery

The recovery code must be shown once during vault creation and saved somewhere outside the account. If both the passphrase and recovery code are lost, the vault cannot be decrypted. Supabase account recovery restores account access only; it does not decrypt the vault.

## Browser delivery

A hosted browser app must receive executable code from its hosting service. A compromised host could serve modified code that reads decrypted notes or keys. The desktop app should be distributed as a signed, versioned build; browser releases should be immutable and published with verifiable checksums. This limitation must be clear in the product before users store sensitive notes.

## Local Ollama data flow

Research Desk defaults to `http://localhost:11434` and fetches the installed model list only after the user presses Connect. When asked a question, the browser finds matching note and code excerpts locally, then sends the question and up to six excerpts directly to the configured Ollama address. It does not send them to Supabase or a hosted model. If the user configures a non-local Ollama address, that server receives the selected text. The model answer is treated as a draft; returned source IDs and quotes are checked against the supplied excerpts, and the user must explicitly save the answer. Matching currently uses local keyword retrieval, so missed matches are possible.

## Current implementation status

The app has local IndexedDB notes, client crypto, Supabase email sign-in, vault create/unlock/recovery screens, manual encrypted sync, deletion tombstones, and initial conflict-copy handling. Migration `202611110001` has been applied to the `commonplace` production project. Automatic background sync, filesystem-backed desktop packaging, signed release distribution, and production security review remain. Do not treat this in-progress app as a finished secure sync product.
