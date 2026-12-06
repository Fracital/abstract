# Redeploying the site for other AI models

How the site's AI backend chooses a model, how to switch it to a different model or
provider, and the exact redeploy steps. Written for whoever operates this deployment.

---

## TL;DR

- The app's AI runs through **one of two backends**, chosen at runtime by the value of
  `ai_key` in `/opt/abstract/.env.local`:
  - key starts with **`xpl_`** → the **Experiential Labs gateway** (OpenAI-compatible, 300+ models).
  - anything else (incl. empty) → the default **DeepAI** scraper path.
- To use a different model on the gateway, set **`ai_gateway_model`** in `.env.local`.
- Switching a model = **edit `.env.local` + restart** (no rebuild). Changing app *code* = rebuild `dist/` locally + rsync + restart.

---

## 1. How the model is selected

The logic lives in [`server/ai.ts`](../server/ai.ts), in `handleAiChat`:

```
ai_key starts with "xpl_"  ──► Experiential Labs gateway
                                POST https://api.experientiallabs.ai/v1/chat/completions
                                model = ai_gateway_model (default: deepseek-v4.1-flash:free)
otherwise                  ──► DeepAI path (the original free scraper)
```

Relevant env vars in `/opt/abstract/.env.local` (prod) or your local `.env.local`:

| Var | Meaning |
|-----|---------|
| `ai_key` | `xpl_…` → gateway; empty/other → DeepAI. |
| `ai_gateway_model` | Gateway model id (exact id from `/v1/models`). Default `deepseek-v4.1-flash:free`. |
| `ai_user_daily_token_limit` | Per-user daily token budget (default 250000). |
| `ai_max_output_tokens` | Max output tokens (default 1024). |

> The gateway path sends a **minimal body** (`model` + `messages` + `stream` only). Do **not**
> add `temperature`/`top_p` etc. — some gateway models reject them and return `all_routes_failed` (502).

---

## 2. Pick a model

List the model ids your key can call (reads the key from `.env.local`, never prints it):

```bash
cd /Users/macbook/Desktop/code/abs
KEY=$(grep '^ai_key=' .env.local | cut -d= -f2- | tr -d '"'"'"' \r')
# all ids:
curl -s https://api.experientiallabs.ai/v1/models -H "Authorization: Bearer $KEY" \
  | python3 -c "import sys,json;[print(m['id']) for m in json.load(sys.stdin)['data']]"
# just the free ones ($0 in/out):
curl -s https://api.experientiallabs.ai/v1/models -H "Authorization: Bearer $KEY" \
  | python3 -c "import sys,json;[print(m['id']) for m in json.load(sys.stdin)['data'] if m.get('input_cost_per_million_tokens_usd')==0]"
```

Use ids **exactly** as returned (e.g. `deepseek-v4.1-flash:free`, `gpt-6-luna:free`, `qwen3.8-27b`).

Smoke-test a model before shipping it:

```bash
curl -s https://api.experientiallabs.ai/v1/chat/completions \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"model":"<model-id>","messages":[{"role":"user","content":"ping"}]}'
```

A good reply with `"cost"` present = the model works on your key. (`:free` models cost `$0`.)

---

## 3. Switch the model on production (no rebuild)

Model/provider changes are **env-only** — edit `.env.local` and restart. No `dist` rebuild.

> SSH to the box needs the **`divide` WireGuard tunnel** up:
> `scutil --nc start "divide"` (macOS), then `ssh abstract …`.
> Prod is `ssh abstract` → `/opt/abstract`, service `abstract-app.service` on `:8080`.
> **Never overwrite `/opt/abstract/.env.local`** — edit one line, with a backup.

### a) Change which gateway model the site uses

```bash
ssh abstract '
  cp /opt/abstract/.env.local /opt/abstract/.env.local.bak-$(date +%s)
  # set or replace the ai_gateway_model line:
  grep -q "^ai_gateway_model=" /opt/abstract/.env.local \
    && sed -i "s|^ai_gateway_model=.*|ai_gateway_model=NEW_MODEL_ID|" /opt/abstract/.env.local \
    || echo "ai_gateway_model=NEW_MODEL_ID" >> /opt/abstract/.env.local
  systemctl restart abstract-app.service && sleep 2 && systemctl is-active abstract-app.service
'
```

### b) Turn the gateway on (switch DeepAI → gateway)

Set `ai_key` to your `xpl_` key. This reads the key from your **local** `.env.local` so it
isn't typed into the shell, backs up prod's env, then restarts:

```bash
cd /Users/macbook/Desktop/code/abs
KEY=$(grep '^ai_key=' .env.local | cut -d= -f2-)
ssh abstract "cp /opt/abstract/.env.local /opt/abstract/.env.local.bak-\$(date +%s) \
  && sed -i 's|^ai_key=.*|ai_key=$KEY|' /opt/abstract/.env.local \
  && systemctl restart abstract-app.service && sleep 2 && systemctl is-active abstract-app.service"
```

### c) Turn the gateway off (back to DeepAI)

```bash
ssh abstract "sed -i 's|^ai_key=.*|ai_key=|' /opt/abstract/.env.local \
  && systemctl restart abstract-app.service && sleep 2 && systemctl is-active abstract-app.service"
```

### Verify after any of the above

```bash
ssh abstract 'curl -s http://127.0.0.1:8080/api/ai/chat -H "content-type: application/json" \
  -d "{\"messages\":[{\"role\":\"user\",\"content\":\"Reply: live\"}]}" -w "\nHTTP %{http_code}\n"'
```

Expect a short reply + `HTTP 200`. The response header `x-ai-model` shows which model answered.

---

## 4. Point the site at a *different provider* entirely

The gateway path assumes an **OpenAI-compatible** `/v1/chat/completions` endpoint. To use a
different OpenAI-compatible provider (OpenRouter, Together, a self-hosted vLLM, etc.), change
the endpoint + key check in [`server/ai.ts`](../server/ai.ts) — this is a **code change**, so it
needs the full redeploy in §5. Find the block guarded by `if (apiKey.startsWith('xpl_'))`:

```ts
upstream = await fetch('https://api.experientiallabs.ai/v1/chat/completions', {
  method: 'POST',
  headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
  body: JSON.stringify({ model: gwModel, messages: history, stream }),
  signal: upstreamAbort.signal,
})
```

- Change the URL to the new provider's `/chat/completions`.
- Keep the body minimal (`model`, `messages`, `stream`).
- If the provider's key has a different prefix, change the `startsWith('xpl_')` guard (or add a
  separate env flag). The SSE/JSON shapes are standard OpenAI, which the client already expects.

Server code changes do **not** need a `dist` rebuild — just rsync the changed `server/*.ts`
file(s) and restart (see §5, "server-only").

---

## 5. Full redeploy (when you change app code)

Build happens **locally** (the VPS node can't run `vite build`). There are two cases.

### Frontend change (anything in `src/`) → rebuild `dist` + rsync

```bash
cd /Users/macbook/Desktop/code/abs
npm run build                                   # produces dist/ locally
rsync -az ./dist/ abstract:/opt/abstract/dist/  # NO --delete (hashed assets; --delete is blocked anyway)
# dist is served statically; index.html is no-cache, so no restart needed.
# If Cloudflare serves a stale page, purge the CF cache.
```

### Server change (anything in `server/*.ts`) → rsync file(s) + restart

```bash
cd /Users/macbook/Desktop/code/abs
rsync -az ./server/ai.ts abstract:/opt/abstract/server/ai.ts   # the file(s) you changed
ssh abstract 'systemctl restart abstract-app.service && sleep 2 && systemctl is-active abstract-app.service'
```

> ⚠️ **Lineage trap — do not rsync `server/index.ts` (or `blox.ts`, `static.ts`) from this branch.**
> The deployed server runs a **different `server/` lineage** than this repo's `rdp` branch, and
> `/opt/abstract` is **not a git repo**. Blindly rsyncing `index.ts` once crash-looped prod.
> For those files: `ssh abstract 'cat /opt/abstract/server/<file>'`, apply the minimal edit to
> **that** copy, push it back. `server/ai.ts` is currently byte-identical to the deployed copy, so
> it's safe to push whole; re-check with a diff if unsure. New standalone files are always safe to add.

### Always verify after a server change

```bash
ssh abstract '
  echo SVC=$(systemctl is-active abstract-app.service)
  curl -s -o /dev/null -w "/ -> %{http_code}\n" http://127.0.0.1:8080/
  journalctl -u abstract-app.service --since "1 min ago" --no-pager | grep -i error
'
```

If it crash-loops, check `journalctl` for `ERR_MODULE_NOT_FOUND` / `Cannot find module`
(a lineage mismatch) and restore from a `.bak` or the auto-backups
(`/opt/abstract/server/index.ts.bak-*`, `/opt/abstract.bak-*`).

---

## 6. Staging

`staging.abstracteducation.loan` is a separate service: `abstract-staging.service`,
dir `/opt/abstract-staging`, port **8081**, its own `server/` + `dist/`, gated behind
**Cloudflare Access**. Staging's UI is the **management dashboard** (not the proxy app).

Deploy to staging the same way, targeting `/opt/abstract-staging`:

```bash
rsync -az ./dist/ abstract:/opt/abstract-staging/dist/
rsync -az ./server/ai.ts abstract:/opt/abstract-staging/server/ai.ts
ssh abstract 'systemctl restart abstract-staging.service && sleep 2 && systemctl is-active abstract-staging.service'
```

Staging's server copy may lag prod's (e.g. the gateway code or ops routes) — deploy the same
files to both if you want parity.

---

## 7. Rollback

- **Model/provider:** restore the latest `/opt/abstract/.env.local.bak-*` and restart.
- **Server code:** keep the previous file (or use an auto-backup) and rsync it back, then restart.
- **Frontend:** redeploy a known-good `dist/` (hashed assets mean old bundles stay served until
  `index.html` points away from them).

```bash
ssh abstract 'ls -t /opt/abstract/.env.local.bak-* | head'      # find a backup
ssh abstract 'cp /opt/abstract/.env.local.bak-XXXX /opt/abstract/.env.local && systemctl restart abstract-app.service'
```

---

## 8. Discord deploy announcements (ask before pinging)

After a production redeploy (frontend `dist/` or `server/*.ts`), **always ask the user first** whether they want to post an announcement and ping the Discord role before sending to the webhook configured in local `.env.local` under `webhook=`:

- **Ask first:** Never auto-ping the role on a redeploy without user confirmation.
- **Ping role (when approved):** `<@&1552313034960011264>` (include `"allowed_mentions": { "roles": ["1552313034960011264"] }`).
- **Formatting rule:** Do **not** include double dashes (`--`) anywhere in the announcement text.
- **Secret hygiene:** Always read `webhook=` from `.env.local` at runtime; never print or hardcode the webhook URL.

```bash
cd /Users/macbook/Desktop/code/abs
node - <<'JS'
const fs = require('node:fs');
const env = fs.readFileSync('.env.local', 'utf8');
const line = env.split(/\r?\n/).find((l) => l.startsWith('webhook='));
if (!line) throw new Error('webhook= not found in .env.local');
const url = line.slice('webhook='.length).trim().replace(/^["']|["']$/g, '');

const content = [
  '<@&1552313034960011264> **New Deployment Live**',
  '',
  '• Summarize change 1 here',
  '• Summarize change 2 here',
].join('\n');

if (content.includes('--')) throw new Error('Double dash found in announcement');

fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    content,
    allowed_mentions: { roles: ['1552313034960011264'] },
  }),
}).then(async (res) => {
  if (!res.ok) throw new Error(`Discord HTTP ${res.status}: ${await res.text()}`);
  console.log('DISCORD_OK', res.status);
});
JS
```
