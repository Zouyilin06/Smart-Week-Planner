# Smart Week Planner

## Cloudflare Pages deployment

1. In Cloudflare, open **Workers & Pages** and choose **Create application → Pages → Connect to Git**.
2. Select `Zouyilin06/Smart-Week-Planner`.
3. Select the `redesigned-ui` branch.
4. Use the repository root as the build output directory. Leave the build command empty.
5. Add `OPENROUTER_API_KEY` as an encrypted environment variable for Production.
6. Add `OPENROUTER_MODEL` with `baidu/ernie-5.5-flash-preview:free` if you want to override the default.
7. Deploy.

The Pages Function at `/functions/api/parse.js` keeps the OpenRouter key server-side. The browser continues calling `/api/parse` and does not need a code change.

## Local development

```powershell
$env:OPENROUTER_API_KEY="your_key"
node server.mjs
```

The local Node server and the Cloudflare Pages Function use the same parser contract.
