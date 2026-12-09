# Self-hosting

Nightjar with Docker Compose, behind Traefik, on a subdomain, with Cloudflare in front (proxied, orange cloud).
This is one possible setup, written from the config code and not tried on a live server. The plain local install is in the [README](../README.md).

## 1. Files

```
cd docker
cp .env.example .env
```

`.env` has one setting:

| Variable | What |
|---|---|
| `POSTGRES_PASSWORD` | Password for the bundled Postgres. Required, compose refuses to start without it. Use a long random one |

Image tag in `docker/compose.yaml`:

| Tag | Use it when |
|---|---|
| `porsk/nightjar:0.1.0` | You want upgrades only when you choose. Recommended |
| `porsk/nightjar:latest` | You are fine with every `pull` moving you to the newest release |

## 2. Volumes

| Volume | Path in container | What lives there |
|---|---|---|
| `nightjar-db` | `/var/lib/postgresql` (db) | The database: entries, users, settings |
| `nightjar-data` | `/data` (nightjar) | Files on disk (recordings, media) |

Back both up, see the [backup guide](backup.md).

### Instance secret

API keys for cloud transcription providers are stored encrypted. The key that encrypts them is the instance secret:
32 random bytes written as 64 hex characters.

| Where it comes from | When |
|---|---|
| `NIGHTJAR_SECRET_KEY` env var on the `nightjar` service | When set. Make one with `openssl rand -hex 32`. Any other format stops the start |
| `/data/secret.key` | When the env var is not set. The app makes it on first start (mode `0600`) and reuses it |

Nothing to do if you are happy with the file. Keep it with your backups: a database restored without the same secret
keeps everything except the saved provider keys, which you then enter again in Settings. To move from the file to the
env var, put the file's content into `NIGHTJAR_SECRET_KEY`.

### Outbound traffic

By default the server makes no outbound calls except downloading a model when the admin turns transcription on. If the
admin makes a cloud transcription provider (Soniox or Gladia) the active engine in Settings, the server also sends each
recording's audio and its language to that provider's API (`api.soniox.com` or `api.gladia.io`) and deletes it there after
the job. Nothing else is sent: no entry text, user name or file name. Allow those hosts if you filter outbound traffic.

## 3. Traefik

Remove the `ports:` section from the `nightjar` service (Traefik reaches it on the Docker network) and join Traefik's
network. Example, with `traefik` as the external network name and `journal.example.com` as your subdomain. Use your
own network, entrypoint and cert resolver names:

```yaml
services:
  nightjar:
    image: porsk/nightjar:0.1.0
    networks: [default, traefik]
    labels:
      - traefik.enable=true
      - traefik.docker.network=traefik
      - traefik.http.routers.nightjar.rule=Host(`journal.example.com`)
      - traefik.http.routers.nightjar.entrypoints=websecure
      - traefik.http.routers.nightjar.tls=true
      - traefik.http.routers.nightjar.tls.certresolver=letsencrypt
      - traefik.http.services.nightjar.loadbalancer.server.port=3000

networks:
  traefik:
    external: true
```

Traefik passes the original `Host` header to the app by default. Sign-in checks the request origin against it, so do
not rewrite the Host header in a middleware.

## 4. Cloudflare

| Setting | Value | Why |
|---|---|---|
| DNS record | `journal` proxied (orange cloud) | |
| SSL/TLS mode | **Full (strict)** | The app must see `https`. With Flexible, Cloudflare talks plain http to Traefik, the app sees http, secure cookies are not set and sign-in breaks |

Full (strict) needs a valid certificate on Traefik (Let's Encrypt works, or a Cloudflare Origin certificate).

### Caching and speed

Nightjar sends its own cache headers and compresses what it sends (brotli, then gzip). With Cloudflare in front, two
rules keep the app fast and keep your journal out of the cache. Replace `journal.example.com` with your host.

**Static files.** Everything under `/assets/` has a content hash in its name and is sent with
`cache-control: public, max-age=31536000, immutable`. Cache Rule:

| Field | Value |
|---|---|
| Expression | `(http.host eq "journal.example.com" and starts_with(http.request.uri.path, "/assets/"))` |
| Cache eligibility | Eligible for cache |
| Edge TTL | Ignore cache-control header and use this TTL: 1 year |

**Never cache the API or the app shell.** Journal data, photos and audio must never sit in Cloudflare's cache, and
`index.html`, `sw.js` and the manifest must always be checked against the server (they point at the current hashed
files). Cache Rule, placed before any "Cache Everything" rule the zone has:

| Field | Value |
|---|---|
| Expression | `(http.host eq "journal.example.com" and (starts_with(http.request.uri.path, "/api/") or http.request.uri.path in {"/" "/index.html" "/sw.js" "/manifest.webmanifest"}))` |
| Cache eligibility | Bypass cache |

Also check these zone settings (Speed > Optimization and Security):

- **Rocket Loader: off.** It rewrites the app's script tags, which breaks or slows the start.
- **Email Address Obfuscation: off.** It edits the page the browser gets.
- **Auto Minify:** off if your dashboard still shows it. The files are minified already.
- **Bot Fight Mode** can interfere: it may challenge the app's own requests (the live events stream, audio ranges). Turn it
  off for the host, or add a skip rule, if you see failing requests.
- **Compression:** Nightjar sends brotli or gzip itself, so Cloudflare's own compression settings can stay as they are.
- **Client IP:** with Cloudflare and Traefik set `NIGHTJAR_TRUST_PROXY: '2'` (section 5), and trust Cloudflare's ranges in Traefik.

## 5. Client IP and `NIGHTJAR_TRUST_PROXY`

The app uses the client IP for the login rate limit. `NIGHTJAR_TRUST_PROXY` is how many proxy hops it trusts for
`X-Forwarded-For` (0 to 10, default 0). Add it to the `nightjar` service:

```yaml
    environment:
      NIGHTJAR_TRUST_PROXY: '2'
```

| Setup | Value |
|---|---|
| Traefik only, no Cloudflare | `1` |
| Cloudflare + Traefik | `2` (Cloudflare is hop 2, Traefik is hop 1) |
| Port 3000 published directly, no proxy | `0` (default) |

With Cloudflare in front, Traefik must also trust Cloudflare, or it drops the forwarded headers and every visitor
looks like a Cloudflare address (then the login limits are shared by everyone). In Traefik's static config, on the
entrypoint, set `forwardedHeaders.trustedIPs` to [Cloudflare's IP ranges](https://www.cloudflare.com/ips/):

```yaml
entryPoints:
  websecure:
    address: ':443'
    forwardedHeaders:
      trustedIPs:
        - 173.245.48.0/20
        # ... all ranges from https://www.cloudflare.com/ips/ (IPv4 and IPv6)
```

Copy the full current list from that page. It changes rarely, so re-check it now and then.

Check it: the app does not log client IPs, so look at Traefik instead. In Traefik's access log, `ClientHost` should be a
real visitor address, not a Cloudflare one. If it shows Cloudflare addresses, `trustedIPs` is missing or incomplete.
A wrong `NIGHTJAR_TRUST_PROXY` has no visible sign in the app logs, so keep it to the table above.

## 6. First start

```
docker compose up -d
docker compose logs nightjar
```

The log has a line `setup code for the first account` with an 8 character code. Open your domain, and enter the
code on the setup screen to create the first account.

## 7. Health and metrics

| What | Where |
|---|---|
| `/healthz` | Process is up. Also used by the Docker healthcheck |
| `/readyz` | Database reachable and migrations done. 503 while starting or when the database is down |
| Metrics | Prometheus format, internal port `9464` (`NIGHTJAR_METRICS_PORT`), path `/metrics`. Not published, keep it that way |

Scrape from a Prometheus on the same Docker network (see [engineering](engineering.md)):

```yaml
scrape_configs:
  - job_name: nightjar
    static_configs:
      - targets: ['nightjar:9464']
```

## 8. Limits

| Limit | Detail |
|---|---|
| Request body size | Audio goes up in 8 MiB parts, so Cloudflare's 100 MB cap no longer matters for recordings. Photos are up to 25 MB in one request. Behind nginx set `client_max_body_size 30m;` (its default is 1 MB and refuses every part) |
| Unfinished uploads | Parts of an upload that was never finished are deleted 24 hours after it started |

## 9. Upgrading

Back up first, with the commands in the [backup guide](backup.md#back-up). Migrations run automatically on start and only go forward, so the backup is the way back.

Then change the tag if you pin one, and:

```
docker compose pull
docker compose up -d
```

## 10. Public demo

Demo mode lets anyone try Nightjar without an account: one button makes a private guest journal that is deleted after 24 hours.
Run it as a second container with its own volumes and database, never next to your real journal.

| Variable | Default | What |
|---|---|---|
| `NIGHTJAR_DEMO` | `false` | `true` turns demo mode on |
| `NIGHTJAR_DEMO_GUESTS_PER_DAY` | `100` | New guests per day, whole instance |
| `NIGHTJAR_DEMO_TRANSCRIBE_MINUTES_PER_DAY` | `60` | Minutes of audio sent to transcription per day. Past it, recordings wait until the next day |
| `NIGHTJAR_TURNSTILE_SITE_KEY` | none | Required in demo mode |
| `NIGHTJAR_TURNSTILE_SECRET` | none | Required in demo mode. Never shown in the app or the logs |

The server refuses to start in demo mode when a Turnstile key is missing.

Set it up:

1. **Admin first.** Open the new instance and create the admin account with the setup code. No guests can be made before that.
2. **Cloudflare Turnstile.** In the Cloudflare dashboard go to Turnstile, Add widget. Enter the demo hostname, pick the managed mode, create it, and copy the site key and the secret key into the two variables.
3. **Hostname.** Cloudflare's free certificate covers one level only (`*.example.com`). Use `demo.example.com`, not `nightjar.demo.example.com`.
4. **Client IP.** Set `NIGHTJAR_TRUST_PROXY` as in [section 5](#5-client-ip-and-nightjar_trust_proxy). Without it every visitor shares one address, and the limit of 3 new guests per hour per address blocks everyone after three.
5. **Transcription engine.** Pick a cloud engine on the Transcription tab (see the cloud engines there), so guest recordings do not load your server.
6. **Size the daily cap.** Worst case a day costs the minutes cap times your engine's price per audio minute (see your provider's pricing), so a month costs at most 30 times that. Change the variable and restart, no release needed.

A second compose project, for example `docker/compose.demo.yaml` next to the real one:

```yaml
services:
  nightjar-demo:
    image: porsk/nightjar:latest
    restart: unless-stopped
    ports:
      - '3001:3000'
    environment:
      DATABASE_URL: postgres://nightjar:${DEMO_POSTGRES_PASSWORD:?set DEMO_POSTGRES_PASSWORD in .env}@demo-db:5432/nightjar
      NIGHTJAR_DEMO: 'true'
      NIGHTJAR_DEMO_GUESTS_PER_DAY: '100'
      NIGHTJAR_DEMO_TRANSCRIBE_MINUTES_PER_DAY: '60'
      NIGHTJAR_TURNSTILE_SITE_KEY: ${TURNSTILE_SITE_KEY:?set TURNSTILE_SITE_KEY in .env}
      NIGHTJAR_TURNSTILE_SECRET: ${TURNSTILE_SECRET:?set TURNSTILE_SECRET in .env}
      NIGHTJAR_TRUST_PROXY: ${NIGHTJAR_TRUST_PROXY:?see section 5}
    volumes:
      - demo-data:/data
    depends_on:
      demo-db:
        condition: service_healthy

  demo-db:
    image: postgres:19
    restart: unless-stopped
    environment:
      POSTGRES_USER: nightjar
      POSTGRES_PASSWORD: ${DEMO_POSTGRES_PASSWORD:?set DEMO_POSTGRES_PASSWORD in .env}
      POSTGRES_DB: nightjar
    volumes:
      - demo-db:/var/lib/postgresql
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U nightjar']
      interval: 5s
      timeout: 5s
      retries: 10

volumes:
  demo-data:
  demo-db:
```

Put it in its own folder with its own `.env`, and add your proxy labels as for the main instance. The admin sees the numbers on the Demo tab in Settings.

## 11. Not in this version yet

Transcription and voice recording come in a later release. Today you can write text entries. See the
[roadmap](roadmap.md).
