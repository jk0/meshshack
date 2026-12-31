# Advanced Setup And Troubleshooting

Once the backend is running, FastAPI serves interactive API docs at `/docs` on the same host and port as the web UI. For a default local launch, that is http://localhost:8000/docs.

## Remediation & Advanced Environment Variables

These are intended for diagnosing or working around radios that behave oddly, or enabling advanced functionality.

| Variable | Default | Description |
|----------|---------|-------------|
| `MESHCORE_ENABLE_MESSAGE_POLL_FALLBACK` | false | Run aggressive 10-second `get_msg()` fallback polling to check for messages ([docs](#message-poll-fallback)) |
| `MESHCORE_FORCE_CHANNEL_SLOT_RECONFIGURE` | false | Disable channel-slot reuse and force `set_channel(...)` before every channel send ([docs](#force-channel-slot-reconfigure)) |
| `MESHCORE_LOAD_WITH_AUTOEVICT` | false | Enable autoevict mode for contact loading ([docs](#autoevict-mode)) |
| `__CLOWNTOWN_DO_CLOCK_WRAPAROUND` | false | Highly experimental: if the radio clock is ahead of system time, try forcing the clock to `0xFFFFFFFF`, wait for uint32 wraparound, and then retry normal time sync before falling back to reboot ([docs](#clock-wraparound)) |
| `MESHCORE_ENABLE_LOCAL_PRIVATE_KEY_EXPORT` | false | Enable `GET /api/radio/private-key` to return the in-memory private key as hex for backup or migration. Only enable on a trusted network. Import via `PUT /api/radio/private-key` is always available. ([docs](#private-key-export)) |

By default the app relies on radio events plus MeshCore auto-fetch for incoming messages, and also runs a low-frequency hourly audit poll. That audit checks both:

- whether messages were left on the radio without reaching the app through event subscription
- whether the app's channel-slot expectations still match the radio's actual channel listing

If the audit finds a mismatch, you'll see an error in the application UI and your logs.

### Long Channel Messages

The radio does not report packets over 173 bytes in its receive log ([MeshCore#3022](https://github.com/meshcore-dev/MeshCore/issues/3022)). MeshShack gets those channel messages from the radio's message queue instead, which works only for channels that are loaded on the radio. MeshShack loads as many channels as the radio has slots for (often 40): favorites first, then unmuted channels, then the most recently active. If you have more channels than slots, favorite the ones where you do not want to miss long messages. A message from the queue has no path or signal.

Delete a channel while the radio is connected: otherwise the radio still has it, and the next connect adds it again.

### Message Poll Fallback

If you see that warning, or if messages on the radio never show up in the app, try `MESHCORE_ENABLE_MESSAGE_POLL_FALLBACK=true` to switch that task into a more aggressive 10-second safety net.

### Force Channel Slot Reconfigure

If room sends appear to be using the wrong channel slot or another client is changing slots underneath this app, try `MESHCORE_FORCE_CHANNEL_SLOT_RECONFIGURE=true` to force the radio to validate the channel slot is valid before sending (will delay sending by ~500ms).

### Clock Wraparound

`__CLOWNTOWN_DO_CLOCK_WRAPAROUND=true` is a last-resort clock remediation for nodes whose RTC is stuck in the future and where rescue-mode time setting or GPS-based time is not available. It intentionally relies on the clock rolling past the 32-bit epoch boundary, which is board-specific behavior and may not be safe or effective on all MeshCore targets. Treat it as highly experimental.

### Private Key Export

`MESHCORE_ENABLE_LOCAL_PRIVATE_KEY_EXPORT=true` enables `GET /api/radio/private-key`, which returns the in-memory private key as hex for backup or migration. The key is held in memory only (exported from the radio on connect) and is never persisted to disk. Only enable this on a trusted network when you need to retrieve the key.

Import via `PUT /api/radio/private-key` is always available regardless of this setting — it is write-only and does not expose key material.

The Radio Settings config export/import feature uses these endpoints. When export is disabled, config exports will omit the private key and show a notice.

## ModuleNotFoundError: No module named 'meshcore'

This means uvicorn ran against your system Python instead of the project's virtualenv. Fix it from the repo root:

- Run `uv sync`. It is required before `uv run ...` and creates the `.venv` that holds the dependencies. Do not try to install them with `apt`/`dnf` — most are not packaged, and they are not needed on the system Python at all.
- Check `uv --version`. If that fails, uv isn't installed (or something else named `uv` is on your `PATH`): install it with `curl -LsSf https://astral.sh/uv/install.sh | sh` and restart your shell.
- Check `which uvicorn`. If it resolves to `/usr/bin/uvicorn`, you are picking up a system uvicorn; always launch through `uv run uvicorn ...` from the repo root so the project venv wins.

## Contact Loading Issues

MeshShack loads favorite and recently active contacts onto the radio so that the radio can automatically acknowledge incoming DMs on your behalf. To do this, it first enumerates the radio's existing contact table, then reconciles it with the desired working set.

On BLE connections with many contacts (or radios with large contact tables from organic advertisements), the initial contact enumeration may time out. If this happens, the app will still attempt to load your favorites and recent contacts onto the radio on a best-effort basis, but without a full snapshot of what's already on the radio, some adds may be redundant or fail.

If the radio's contact table is already full (from contacts added by advertisements or another client), the app may not be able to load all desired contacts. In this case you'll see a warning that auto-DM acking may not work for all contacts. To resolve this:

- **Clear the radio's contact table** using another MeshCore client (e.g., the official companion app), then restart MeshShack
- **Lower the contact fill target** in Radio Settings to reduce how many contacts the app tries to load
- **Enable autoevict mode** (see below) to let the radio automatically make room
- If you don't need auto-DM acking, you can safely ignore these warnings — **sending and receiving messages is never affected**

### Autoevict Mode

Setting `MESHCORE_LOAD_WITH_AUTOEVICT=true` enables an alternative contact loading strategy that avoids TABLE_FULL errors entirely. On connect, the app enables the radio's `AUTO_ADD_OVERWRITE_OLDEST` preference, which makes the radio automatically evict the oldest non-favorite contact when the contact table is full. This means:

- Contact adds never fail — the radio always makes room by evicting stale contacts
- The app can load contacts even when it can't enumerate the radio's existing contact table (e.g., on slow BLE connections)
- No contact removal step is needed during reconciliation

**Trade-off:** Contacts loaded by the app are not marked as radio-side favorites, so they are eviction candidates if the radio receives a new advertisement while full. In practice, freshly-loaded contacts have a recent `lastmod` timestamp and will be among the last to be evicted. If you disconnect the radio from MeshShack and use it standalone, your contacts will not be protected from eviction by newer advertisements.

## Sub-Path Reverse Proxy

MeshShack works behind a reverse proxy that serves it under a sub-path (e.g. `/meshcore/` or Home Assistant ingress). All frontend asset and API paths are relative, so they resolve correctly under any prefix.

**Requirements:**

- The proxy must ensure the sub-path URL has a **trailing slash**. If a user visits `/meshcore` (no slash), relative paths break. Most proxies handle this automatically; for Nginx, a `location /meshcore/ { ... }` block (note the trailing slash) does the right thing.
- For correct PWA install behavior, the proxy should forward `X-Forwarded-Prefix` (set to the sub-path, e.g. `/meshcore`) so the web manifest generates correct `start_url` and `scope` values. `X-Forwarded-Proto` and `X-Forwarded-Host` are also respected for origin resolution.
- Forward the browser's `Host` header. The server compares it with the browser `Origin` on requests that change state and on WebSocket handshakes. In Nginx, set `proxy_set_header Host $host;`. A plain `proxy_pass` rewrites `Host` to the upstream address, so same-origin browser actions then fail.
- If the proxy rewrites `Host` to loopback (`127.0.0.1`) or a single-label name such as a Docker service, also set `proxy_set_header X-Forwarded-Host $host;` and overwrite any client-supplied value. Do not append it. For any other upstream address, set `MESHCORE_TRUST_FORWARDED_HOST=true` and do not publish the app port except through the proxy. Browsers are allowed to set `X-Forwarded-Host` on ordinary requests.

## HTTPS

WebGPU channel-finding requires a secure context when you are not on `localhost`.

Generate a local cert and start the backend with TLS:

```bash
openssl req -x509 -newkey rsa:4096 -keyout key.pem -out cert.pem -days 365 -nodes -subj '/CN=localhost'
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000 --ssl-keyfile=key.pem --ssl-certfile=cert.pem
```

For Docker Compose, generate the cert, mount it into the container, and override the launch command:

```yaml
services:
  meshshack:
    volumes:
      - ./data:/app/data
      - ./cert.pem:/app/cert.pem:ro
      - ./key.pem:/app/key.pem:ro
    command: uv run uvicorn app.main:app --host 0.0.0.0 --port 8000 --ssl-keyfile=/app/key.pem --ssl-certfile=/app/cert.pem
```

Accept the browser warning, or use [mkcert](https://github.com/FiloSottile/mkcert) for locally-trusted certs.

## Remote Access

To use MeshShack away from home, choose one of these two. Both keep strangers out, and both give you an HTTPS address with a trusted certificate, which phones need for notifications.

| | Who can open it | You need |
|---|---|---|
| [Tailscale Serve](#tailscale-serve) | Devices on your Tailscale network | Tailscale on the server and on each device |
| [Cloudflare Tunnel with Access](#cloudflare-tunnel-with-access) | People who pass a sign-in | A domain on Cloudflare |

> [!CAUTION]
> **Do not use Tailscale Funnel, or a Cloudflare Tunnel without Access.** Both put MeshShack on the public internet, where anyone with the address can open it. The address is not a secret: names of HTTPS sites end up in public certificate logs, which bots read. Whoever opens MeshShack can read your messages, send as you, control your radio, and run Python code on your server through the bots. Opening a port on your router is just as bad.
>
> HTTP Basic auth and `MESHCORE_DISABLE_BOTS=true` are good extra layers, but they do not make it a good idea to put MeshShack on the public internet.

The steps below expect MeshShack on port 8000 of the same machine, with plain HTTP. If it uses its own self-signed certificate, see the note in each part.

Neither option closes port 8000 on your local network. If nobody needs it there, let MeshShack listen on this machine only: start it with `--host 127.0.0.1`, or in Docker Compose use `"127.0.0.1:8000:8000"` under `ports`.

### Tailscale Serve

This is the simplest choice. MeshShack stays private to your own Tailscale network.

1. Install [Tailscale](https://tailscale.com/download) on the server and on your phone or computer, and sign in on both.
2. On the server, run:

   ```bash
   sudo tailscale serve --bg 8000
   ```

   The first time, it can show a link to turn on HTTPS for your network. This puts the name of the machine in a public certificate log, so rename the machine first if its name is private.

3. Open the address that the command shows, such as `https://my-server.example.ts.net`, on a device with Tailscale turned on.

`--bg` keeps it running, also after a restart. To see what is shared, run `tailscale serve status`. To stop sharing, run `sudo tailscale serve reset`, which removes everything this machine shares with Serve.

If other people are on your Tailscale network, they can open MeshShack too, unless your [access rules](https://tailscale.com/kb/1018/acls) stop them.

With a self-signed certificate, use `sudo tailscale serve --bg https+insecure://localhost:8000` instead.

More: [Tailscale Serve](https://tailscale.com/kb/1312/serve).

### Cloudflare Tunnel with Access

The tunnel makes MeshShack reachable at an address on your domain. Access is the sign-in in front of it. **Set up Access first**, so that MeshShack is never open to everyone, not even for a few minutes.

1. In the Cloudflare dashboard, go to **Zero Trust** > **Access controls** > **Applications** and create a **Self-hosted** application. Add the address you want to use as its public hostname, such as `mesh.example.com`. Leave the path empty, so that the sign-in covers the whole app.
2. Give the application one policy: action **Allow**, for only the email addresses that may sign in. Do not use a **Bypass** policy or a rule that includes everyone.
3. Go to **Networking** > **Tunnels** and create a tunnel. Run the install command that it shows on the server.
4. In the tunnel, open **Routes** and add a **Published application**. Use the same address as in step 1, and `http://localhost:8000` as the service URL.
5. Open the address in a private browser window. **You must see the Cloudflare sign-in, not MeshShack.** If you see MeshShack, delete the route at once and check steps 1 and 2.

If `cloudflared` runs in the same Docker Compose project as MeshShack, the service URL is `http://meshshack:8000`, with the name of the service in your compose file.

With a self-signed certificate, use `https://` in the service URL and turn on **Disable TLS certificate verification** in the settings of the route.

For more safety, turn on **Protect with Access** in the settings of the route. The tunnel then refuses every request that did not come through Access.

More: [create a tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/), [publish an application with Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/).

## Systemd Service

On Linux systems, this is the recommended installation method if you want MeshShack set up as a persistent systemd service that starts automatically on boot and restarts automatically if it crashes. Run the installer script from the repo root. It runs as your current user, installs from wherever you cloned the repo, and prints a quick-reference cheatsheet when done — no separate service account or path juggling required.

```bash
bash scripts/setup/install_service.sh
```

You can also rerun the script later to change transport, bot, or auth settings. If the service is already running, the installer stops it, rewrites the unit file, reloads systemd, and starts it again with the new configuration.

## Debug Logging And Bug Reports

If you're experiencing issues or opening a bug report, please start the backend with debug logging enabled. Debug mode provides a much more detailed breakdown of radio communication, packet processing, and other internal operations, which makes it significantly easier to diagnose problems.

```bash
MESHCORE_LOG_LEVEL=DEBUG uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Go to Settings -> About -> "Open debug support snapshot" at the bottom. (Navigating to `/api/debug` directly gives the same block without the live radio probe.) This debug block contains information about the operating environment, expectations around keys and channels, and radio status. It also includes the most recent logs. **Non-log information reveals no keys, channel names, or other privilege information beyond the names of your bots. The logs, however, may contain channel names or keys (but never your private key).** If you do not wish to include this information, copy up to the `STOP COPYING HERE` marker in the debug body.

## Development Notes

For day-to-day development, see [CONTRIBUTING.md](CONTRIBUTING.md).

Windows note: I've seen an intermittent startup issue like `"Received empty packet: index out of range"` with failed contact sync. I can't figure out why this happens. The issue typically resolves on restart. If you can figure out why this happens, I will buy you a virtual or iRL six pack if you're in the PNW. As a former always-windows-girlie before embracing WSL2, I despise second-classing M$FT users, but I'm just stuck with this one.
