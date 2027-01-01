# Running your own server

You need a machine with Docker, a domain, and something in front that does HTTPS. Whispr listens on localhost only and won't work without HTTPS, because browsers refuse the cookie and the encryption functions.

```sh
git clone https://github.com/whisprlabs/whispr && cd whispr
cp .env.example infrastructure/docker/.env   # then fill it in
docker compose -f infrastructure/docker/compose.yml up -d --build
curl http://127.0.0.1:4600/readyz            # {"ok":true}
```

Migrations run at start.

## In front of it

Forward your domain to `http://127.0.0.1:4600`, with WebSockets. The proxy must **set** the client address header rather than pass on what the visitor sent, or people can dodge the rate limits.

**Caddy**

```
chat.example.org {
	reverse_proxy 127.0.0.1:4600 {
		header_up X-Forwarded-For {remote_host}
	}
}
```

**Cloudflare Tunnel**, with `CLIENT_IP_HEADER=cf-connecting-ip`. Add this above the final catch-all rule, then create the DNS route with `cloudflared tunnel route dns <tunnel> chat.example.org`:

```yaml
- hostname: chat.example.org
  service: http://127.0.0.1:4600
```

Turn off anything that rewrites or injects scripts, such as Rocket Loader or automatic web analytics. The content security policy blocks them, and they'd break the promise of no third-party scripts anyway. A proxy that ends TLS sees metadata and account passwords in transit, but not messages.

## Looking after it

- **Admin account:** register normally, then
  `docker compose -f infrastructure/docker/compose.yml exec whispr node apps/server/src/promote.ts <username>`.
  The admin page is at `/admin/`. This also gives both badges. To send messages from the admin page, register `whispr` and give it both badges too.
- **Update:** `git pull`, then the same `up -d --build`. Connected apps reconnect by themselves.
- **Back up:** `docker compose -f infrastructure/docker/compose.yml exec postgres pg_dump -U whispr -Fc whispr > whispr.dump`, plus the `blobs` volume. Encrypt the file, because it holds profiles, contacts and password hashes. Keep it no longer than you need: messages people expect to be gone are in it.
- **Restore:** never restore an old backup over a live database without need. Devices are ahead of it, and they'll have to rebuild their groups.
- **Watch:** `/readyz` for uptime. Logs hold route, status and duration, without addresses or names.

## Offer the apps

An app is built for one server, so nobody else can build yours. Follow [apps/native](apps/native/README.md), then copy everything from `apps/native/out/` to `infrastructure/docker/apps/` on the server, or to the folder in `APPS_FOLDER`. There's no restart. The download page lists what's there, browsers start suggesting it, and installed apps notice when the version goes up.

Without that folder, the page says that your server doesn't offer the apps.

## Receive normal email

Mail between people on your server needs no setup. To let normal email in as well, something has to accept it for your domain. This uses Cloudflare Email Routing, so your server doesn't need a mail port. People turn on their own address in Settings, and until they do, mail to them is refused.

Only do this on a domain that doesn't have email yet, because it replaces where the domain's email goes. Cloudflare can only catch every address on a whole domain such as `example.org`, not on a subdomain.

1. Put `MAIL_DOMAIN=example.org` and a new `MAIL_SECRET` in `.env`, then run the `up -d` command again.
2. In Cloudflare, create a Worker from [`infrastructure/mail/worker.js`](infrastructure/mail/worker.js). Give it a variable `WHISPR_URL` with the address people open, and a secret `MAIL_SECRET` with the same value as above.
3. Turn on Email Routing for the domain and let it add its DNS records.
4. Under its routing rules, set the catch-all address to send to that Worker.
5. Turn on your own address in Settings, Mail, and write to it from another email account.

Names such as `admin` and `postmaster` can't be used as addresses, because owning them can be used to get certificates for your domain. Cloudflare can read this email while passing it on, and so can your server until it has encrypted it. Sending email to the outside isn't supported.

Anything else that receives email can do the Worker's job: `POST` the raw message to `/mail/outside` with the headers the Worker sends. `200` means stored, `404` and `413` are final, and everything else means try again later.

## Move to another address

Browsers keep messages and keys separately for each address. If the old address stops working or redirects, the messages in those browsers can't be reached any more. So keep both.

1. Point the new address at the server, as you did with the first one.
2. In `.env`, set `ORIGIN` to the new address and `OLD_ORIGIN` to the old one, then run the `up -d` command again.
3. Build the apps again with the new address. Installing them over the old ones keeps everything. Apps that aren't updated keep using the old address.

People who use a browser sign in at the new address and compare the code. Then they send their messages there from the old address, in Settings under Data and storage. Passkeys only work at the address they were made on, so they add a new one there.

## Settings

| Variable                     | Default              | Meaning                                                                         |
| ---------------------------- | -------------------- | ------------------------------------------------------------------------------- |
| `DATABASE_URL`               | required             | Postgres 16 or newer                                                            |
| `ORIGIN`                     | required             | The address people open. Requests from anywhere else are refused                |
| `BLOB_DIR`                   | required             | Folder for encrypted files                                                      |
| `UPLOAD_LIMIT_MB`            | `5000`               | Room for everyone's files together                                              |
| `MIN_FREE_DISK_MB`           | `1000`               | Uploads and messages pause below this much free disk. Raise it on a shared disk |
| `WEB_DIR`                    | none                 | Built web app to serve. Leave out if something else serves it                   |
| `APPS_DIR`                   | none                 | Folder with the installers and `apps.json`, served under `/files/`              |
| `OLD_ORIGIN`                 | none                 | The address before, if you moved. See above                                     |
| `HOST`, `PORT`               | `127.0.0.1`, `4600`  | Where to listen                                                                 |
| `CLIENT_IP_HEADER`           | the socket's address | Header with the visitor's address, for rate limits                              |
| `ROLES`                      | `api,gateway,worker` | Split into processes. Then `REDIS_URL` is needed                                |
| `REDIS_URL`                  | none                 | Shares events and presence between processes. Rate limits count per process     |
| `RATE_LIMIT_SCALE`           | `1`                  | Multiplies all limits. For load tests                                           |
| `MAIL_DOMAIN`, `MAIL_SECRET` | none                 | Receive normal email. Set both or neither. The secret needs 32 characters       |
| `LOG_LEVEL`                  | `info`               | `silent`, `error`, `warn`, `info` or `debug`                                    |

Files are on local disk, so every `api` process must share that folder.
