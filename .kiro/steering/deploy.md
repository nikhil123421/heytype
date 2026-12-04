---
inclusion: manual
---

# Deployment

Use this when helping with Render, Vercel or Supabase configuration. The full guide: #[[file:DEPLOY.md]]

- Render runs only the game server (`render.yaml`, `rootDir: backend`, start command with `--workers 1`).
- Vercel runs only the website (`frontend/vercel.json`, root directory `frontend`). Only `VITE_` variables belong on Vercel; `DATABASE_URL`, `TOKEN_HASH_KEY` and `CORS_ORIGINS` belong on Render.
- `CORS_ORIGINS` on Render must equal the Vercel production URL exactly (no trailing slash).
- `VITE_` values are baked in at build time: redeploy the website after changing them.
- Supabase: the session pooler string (port 5432) is `DATABASE_URL`. The publishable key is safe in the browser; the secret / service_role key never leaves the server.
- When verifying a deployment, print only status codes and set/empty flags, never values.
