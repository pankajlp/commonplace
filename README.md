# Commonplace

A local-first notes app in staged development. The first slice is a browser notebook with Markdown editing, local search, and IndexedDB persistence. The browser notebook includes Supabase email sign-in, encrypted vault setup/unlock, and manual encrypted sync. The Supabase project is configured locally and its migration is applied; sync starts when you sign in and create or unlock a vault.

## Run locally

```sh
npm install
npm run dev
```

Open the local URL Vite prints. Notes are stored in that browser profile on this device. Clearing the browser's site data will remove them. Research Desk sends selected matching note excerpts directly from your browser to the Ollama address you configure; it does not send them to Commonplace sync or a hosted AI service.

## Current milestone status

- Create, edit, search, and delete notes in IndexedDB.
- Search supports `⌘ K` / `Ctrl K`; `Escape` clears and closes the search field.
- The editor uses plain Markdown text; notes are not yet filesystem-backed.
- Supabase is the selected sync provider. Add project values to a local `.env.local` based on `.env.example` when a Supabase project is ready.
- `src/lib/vault-crypto.ts` contains key-wrapping and encrypted-payload primitives using libsodium Argon2id and secretbox.
- `supabase/migrations/` defines account-owned vaults and append-only encrypted snapshot rows.
- Email sign-in, vault creation/unlock, recovery-code confirmation, manual encrypted sync, deletion tombstones, and conflict-copy preservation are implemented. The local project configuration and production migration are in place; signing in and creating/unlocking a vault will connect the account.
- Research Desk connects to a local Ollama server, retrieves matching note/code excerpts with local keyword search, asks a selected model for a cited answer, validates returned quotes against source excerpts, and saves reviewed answers as editable notes.
- Ollama must be running and allow the app origin through `OLLAMA_ORIGINS`. No Ollama request is made until you connect or ask a question.

## Planned next milestones

1. Desktop shell and Markdown folder support.
2. Local semantic retrieval with an Ollama embedding model.
3. Optional research-source imports and knowledge maintenance.

For Supabase setup, see `docs/SYNC_SETUP.md`.

For GitHub Actions and Vercel deployment, see `docs/DEPLOYMENT.md`.

Read `docs/SECURITY.md` before using the sync foundations with real notes.
