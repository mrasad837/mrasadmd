# Vercel frontend + Pterodactyl backend

This repository runs the WhatsApp bot/API as a persistent Node.js process on Pterodactyl. Vercel serves the static site in `public/` and proxies browser `/api/*` requests to the configured Pterodactyl API, avoiding browser mixed-content restrictions when the backend allocation itself is HTTP.

## Pterodactyl backend

1. Create a Node.js server and assign the application port `30018` in the Pterodactyl panel.
2. Install dependencies with `npm install` and start with `npm start` (or the panel's equivalent Node startup command). The process listens on `0.0.0.0` and prioritizes Pterodactyl’s assigned `SERVER_PORT` (then `PORT`). Confirm the startup log shows `30018`, not `3000`.
3. Set `SIGMA_PERSIST_DIR=/home/container/data` so WhatsApp sessions and bot data remain in the server's writable persistent directory.
4. Set existing bot secrets and required variables in Pterodactyl's environment. Do not put bot secrets in the Vercel project.
5. The Vercel rewrite currently targets `http://169.58.111.203:30018`; keep the panel allocation, public IP, and port reachable from Vercel. If any of these change, update the destination in `vercel.json` and redeploy the frontend.

## Vercel frontend

Use this folder as the Vercel project root. `vercel.json` builds the static website and rewrites `/api/*` to the Pterodactyl backend. Leave `SIGMA_API_URL` unset to use this proxy. Set it only if you intentionally expose a separate public HTTPS API URL; do not set it to plain HTTP.

If using a custom Vercel domain, add that exact website origin to Pterodactyl's `ALLOWED_ORIGINS` environment variable if browser CORS checks require it. Standard `*.vercel.app` origins are allowed by the backend.
