# Deploy Commonplace to Vercel

## Current deployment

The private GitHub repository `pankajlp/commonplace` is connected to the Vercel project `commonplace`, with `main` as the production branch. The Vercel Git integration handles production pushes and pull request previews; GitHub Actions runs the build and dependency audit. `notes.nordneuron.com` is attached and verified on the project. The Vercel DNS zone already manages the domain, so no registrar nameserver change is needed.

## GitHub and automatic deployments

Import the `commonplace` GitHub repository into Vercel. Keep the project root at `/`, use the Vite framework preset, `npm run build` as the build command, and `dist` as the output directory. Set `main` as the production branch. Vercel's Git integration creates preview deployments for pull requests and updates the production deployment when `main` receives a new commit. GitHub Actions independently runs the production build and dependency audit.

## Environment variables

Add these variables to the Vercel project for Production, Preview, and Development:

```text
VITE_SUPABASE_URL
VITE_SUPABASE_PUBLISHABLE_KEY
```

Use the existing Supabase project URL and publishable key. These `VITE_` values are public client configuration and are embedded in the browser bundle; never put a Supabase service-role key or vault secret in a `VITE_` variable. After setting or changing variables, redeploy so Vite rebuilds with the new values.

In Supabase Auth URL Configuration, set `https://notes.nordneuron.com` as the site URL and allow the production and Vercel preview callback URLs used by the project. Commonplace redirects email sign-in to the origin where the user started.

## Custom domain

After the first Vercel deployment, add `notes.nordneuron.com` under the project's Domains settings. Vercel will show the exact DNS record for this project. Add the displayed CNAME record at the DNS provider for `nordneuron.com`, then wait for Vercel to verify it. Use the project-specific record shown by Vercel rather than assuming a shared CNAME value. See [Vercel's custom domain guide](https://vercel.com/docs/domains/set-up-custom-domain).

## Local Ollama

The hosted browser app talks directly to Ollama running on the notebook user's device; Ollama is not deployed to Vercel. Configure Ollama to allow the Commonplace production origin with `OLLAMA_ORIGINS`, then connect from Research Desk. Each remote browser/device needs its own reachable Ollama server for local AI. Notes remain stored and synced using the existing client-side encryption flow.
