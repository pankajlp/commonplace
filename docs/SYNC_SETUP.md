# Connect encrypted sync

## 1. Create the Supabase project

Create a Supabase project and keep its project reference, project URL, and publishable key. Commonplace needs only the public project URL and publishable key in the client. Never put a `service_role` or secret key in `.env.local` or the browser app.

## 2. Apply the schema migration

The `commonplace` production project is already linked and migration `202611110001` has been applied. For a new environment, from this app folder link the Supabase CLI to the project and push the checked-in migration:

```sh
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
```

The migration creates owner-scoped vault rows and append-only encrypted snapshot rows. It does not create or expose plaintext note fields.

## 3. Configure email sign-in

In Supabase Auth settings, enable email OTP/magic-link sign-in. Add the local development URL (`http://localhost:5173`) to the allowed redirect URLs. Add the production browser URL after deploying the web app.

## 4. Configure this client

Copy `.env.example` to `.env.local` and set:

```sh
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
```

Restart `npm run dev`, open **Sync**, and request a sign-in link. Create a vault with a unique passphrase. Save the recovery code outside the account before continuing.

## 5. Sync

Unlock the vault and choose **Sync notes now**. The first sync uploads local notes; later syncs exchange encrypted revisions. Concurrent note edits are retained as conflict copies. Note deletions sync as encrypted tombstones.

This setup is not a substitute for backups. The cloud sees account identity, random vault ID, encrypted payload sizes, upload times, and snapshot count. The current hosted web client has the code-delivery trust limitation described in `SECURITY.md`.
