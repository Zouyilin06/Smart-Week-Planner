# Smart Week Planner

## Cloudflare Workers deployment

1. Open **Workers & Pages → smart-week-planner → Settings → Builds** in Cloudflare.
2. Connect `Zouyilin06/Smart-Week-Planner` and select `redesigned-ui` as the production branch.
3. Set the root directory to `/` and the deploy command to `npx wrangler deploy`. The site files are ready to serve, so leave the build command empty.
4. Under **Settings → Variables and Secrets**, add `OPENROUTER_API_KEY` as a secret on the production Worker. The model default is set in `wrangler.toml`.
5. Push to the production branch to deploy. Test the AI panel on the Worker URL and look for the **OpenRouter + Rules** badge after submitting an event.

The Worker serves the site files listed in `.assetsignore` and handles `POST /api/parse` using the server-side secret. With no key configured, the endpoint uses local calendar rules.

## Local development

```powershell
$env:OPENROUTER_API_KEY="your_key"
node server.mjs
```

The local Node server and the Cloudflare Worker use the same parser contract.
