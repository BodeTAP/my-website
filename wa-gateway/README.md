# wa-gateway

Self-hosted WhatsApp gateway for MFWEB, built on [open-wa](https://openwa.dev) v5 Easy API.
Runs on a VPS (not Vercel: it needs a long-running Chromium + a persistent session).

```
Next.js (Vercel) --HTTPS + X-API-Key--> Caddy --> 127.0.0.1:8080 wa-gateway (Docker)
        ^                                                    |
        +---- POST /api/webhooks/wa-gateway (x-webhook-secret) ----+
```

Unofficial API: WhatsApp can ban the number. Use a dedicated number, not MFWEB's main one.
License is Hippocratic + Do Not Harm 1.1 (not standard OSS) — review before reselling.

## Resource budget
~1.2 GB RAM per session (Chromium + WhatsApp Web), capped by `mem_limit` in
`docker-compose.yml` so other programs on the VPS are protected. ~2 GB disk.

## Deploy (VPS)
```bash
git clone <repo> && cd my-website/wa-gateway   # or scp this folder
cp .env.example .env    # fill: openssl rand -hex 32 for each secret
docker compose up -d --build
docker compose logs -f   # scan the QR printed in the log with the gateway phone
curl -s http://127.0.0.1:8080/health   # wait for "connected": true
```

Session survives restarts (volume `wa-session`). To re-link: `docker compose down -v`.

Daily restart to clear Chromium memory growth (crontab -e):
```
30 3 * * * docker restart wa-gateway
```

## Public HTTPS (Caddy)
open-wa's `/health` and `/qr` are unauthenticated, so Caddy rejects every request
without the API key. Caddyfile:

```
wa.maffisorp.id {
	@allowed {
		header X-API-Key {$WA_API_KEY}
		path /api/* /health /qr
	}
	handle @allowed {
		reverse_proxy 127.0.0.1:8080
	}
	respond 404
}
```
Run Caddy with `WA_API_KEY` in its environment (same value as `.env`).

## Next.js env (Vercel)
```
WA_PROVIDER=gateway
WA_GATEWAY_URL=https://wa.maffisorp.id
WA_GATEWAY_API_KEY=<same as WA_API_KEY>
WA_GATEWAY_WEBHOOK_SECRET=<same as WA_WEBHOOK_SECRET>
```
`sendWA()` then sends through the gateway and falls back to Fonnte if the gateway
fails. Broadcasts (`sendWABatch*`) still go through Fonnte.

## Smoke test
```bash
curl -s -X POST https://wa.maffisorp.id/api/sendText \
  -H "X-API-Key: $WA_API_KEY" -H "Content-Type: application/json" \
  -d '{"to":"628xxxxxxxxxx@c.us","content":"tes gateway"}'
```
