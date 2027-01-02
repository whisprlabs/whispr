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

Mail is for accounts with the verified badge, which an admin gives in the admin page. Between people on your server it needs no other setup. To let normal email in as well, something has to accept it for your domain. This uses Cloudflare Email Routing, so your server doesn't need a mail port. People turn on their own address in Settings, and until they do, mail to them is refused.

Only do this on a domain that doesn't have email yet, because it replaces where the domain's email goes. Cloudflare can only catch every address on a whole domain such as `example.org`, not on a subdomain.

1. Put `MAIL_DOMAIN=example.org` and a new `MAIL_SECRET` in `.env`, then run the `up -d` command again.
2. In Cloudflare, create a Worker from [`infrastructure/mail/worker.js`](infrastructure/mail/worker.js). Give it a variable `WHISPR_URL` with the address people open, and a secret `MAIL_SECRET` with the same value as above.
3. Turn on Email Routing for the domain and let it add its DNS records.
4. Under its routing rules, set the catch-all address to send to that Worker.
5. Turn on your own address in Settings, Mail, and write to it from another email account.

Names such as `admin` and `postmaster` can't be used as addresses, because owning them can be used to get certificates for your domain. Cloudflare can read this email while passing it on, and so can your server until it has encrypted it.

Anything else that receives email can do the Worker's job: `POST` the raw message to `/mail/outside` with the headers the Worker sends. `200` means stored, `404` and `413` are final, and everything else means try again later.

### Send normal email

Do the steps above first. Then send through your own mail server, or through Cloudflare.

Each person can write to 50 addresses a day. Only verified accounts can send, but your domain's reputation is still in their hands, so give the badge to people you trust.

#### Through your own server

[`infrastructure/sender`](infrastructure/sender) delivers straight to other services. It can run next to Whispr, or on another server that Whispr reaches over a private network such as Tailscale or WireGuard. It needs a provider that allows outgoing port 25, which most home connections don't, and an address with a reverse DNS name that points back to it. It only takes email from Whispr, and only for your domain.

1. Point a name such as `out.example.org` at that server, without a proxy in front.
2. Copy the folder there, and next to `compose.yml` make a `.env` with `SENDER_NAME=out.example.org`, `MAIL_DOMAIN=example.org`, `LISTEN` set to that server's private address and `WHISPR_ADDRESS` set to the Whispr server's. Start it with `docker compose up -d --build`.
3. Make a key that proves email is from your domain, and put it in Whispr's `.env` as `MAIL_DKIM_KEY`:

   ```sh
   openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out dkim.pem
   openssl pkcs8 -topk8 -nocrypt -in dkim.pem -outform DER | base64 -w0
   ```

4. In DNS, add a TXT record `whispr._domainkey` with `v=DKIM1; k=rsa; p=` and the public half after it: `openssl pkey -in dkim.pem -pubout -outform DER | base64 -w0`. If nobody else sends email from that server, also add `ip4:` and its public address to the domain's SPF record. On a shared one that would let the others send as you, and the signature is enough.
5. So that people hear about email that couldn't be delivered, add a TXT record on `out` with `v=spf1 a -all`. Set the domain's `_dmarc` record to `v=DMARC1; p=reject; aspf=s;`, or others on that server could use it to send as you.
6. In Whispr's `.env`, set `MAIL_SEND_URL=smtp://` and then `LISTEN` with `:2525` after it. Run the `up -d` command again.

If you already have a mail server, use `MAIL_SEND_URL=smtps://user:password@mail.example.org` instead. Percent-encode the user and password, so `@` becomes `%40`. The account has to be allowed to send as every address on your domain. Leave out `MAIL_DKIM_KEY` if that server signs.

Email that can't be delivered yet waits on the sending server for up to five days, readable to whoever runs it. New senders often land in spam at first. Some services refuse whole hosting companies: Outlook, Hotmail and Live answer with `S3140`, and only Microsoft can lift that.

#### Through Cloudflare

The same Worker can send.

1. In Cloudflare, turn on Email Sending for the domain and let it add its DNS records.
2. Give the Worker a `send_email` binding named `EMAIL`, and use the current [`worker.js`](infrastructure/mail/worker.js). Turn on its `workers.dev` address or give it a route.
3. Put that address in `.env` as `MAIL_SEND_URL`, then run the `up -d` command again.

On the free plan, Cloudflare only delivers to addresses you confirmed in its dashboard. Writing to anyone else needs the [paid Workers plan](https://developers.cloudflare.com/email-service/platform/pricing/). Until then people are told that the server can't write to that address yet.

Anything else that sends email can do this too: it gets a `POST` with `MAIL_SECRET` as the bearer token and the mail as JSON, in the form of [`Email`](apps/server/src/email.ts), and answers `{"messageId": "..."}`.

### An address that shows only mail

Point a second address such as `mail.example.org` at the same server and set `MAIL_ORIGIN=https://mail.example.org`. It opens the inbox and nothing else. Browsers treat it as a separate place, so people sign in there as a new device and approve it. Passkeys made on `example.org` work on `mail.example.org` too.

## Move to another address

Browsers keep messages and keys separately for each address. If the old address stops working or redirects, the messages in those browsers can't be reached any more. So keep both.

1. Point the new address at the server, as you did with the first one.
2. In `.env`, set `ORIGIN` to the new address and `OLD_ORIGIN` to the old one, then run the `up -d` command again.
3. Build the apps again with the new address. Installing them over the old ones keeps everything. Apps that aren't updated keep using the old address.

People who use a browser sign in at the new address and compare the code. Then they send their messages there from the old address, in Settings under Data and storage. Passkeys only work at the address they were made on, so they add a new one there.

## Settings

| Variable                     | Default              | Meaning                                                                                                                                                           |
| ---------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`               | required             | Postgres 16 or newer                                                                                                                                              |
| `ORIGIN`                     | required             | The address people open. Requests from anywhere else are refused                                                                                                  |
| `BLOB_DIR`                   | required             | Folder for encrypted files                                                                                                                                        |
| `UPLOAD_LIMIT_MB`            | `5000`               | Room for everyone's files together                                                                                                                                |
| `MIN_FREE_DISK_MB`           | `1000`               | Uploads and messages pause below this much free disk. Raise it on a shared disk                                                                                   |
| `WEB_DIR`                    | none                 | Built web app to serve. Leave out if something else serves it                                                                                                     |
| `APPS_DIR`                   | none                 | Folder with the installers and `apps.json`, served under `/files/`                                                                                                |
| `OLD_ORIGIN`                 | none                 | The address before, if you moved. See above                                                                                                                       |
| `HOST`, `PORT`               | `127.0.0.1`, `4600`  | Where to listen                                                                                                                                                   |
| `CLIENT_IP_HEADER`           | the socket's address | Header with the visitor's address, for rate limits                                                                                                                |
| `ROLES`                      | `api,gateway,worker` | Split into processes. Then `REDIS_URL` is needed                                                                                                                  |
| `REDIS_URL`                  | none                 | Shares events and presence between processes. Rate limits count per process                                                                                       |
| `RATE_LIMIT_SCALE`           | `1`                  | Multiplies all limits. For load tests                                                                                                                             |
| `MAIL_DOMAIN`, `MAIL_SECRET` | none                 | Receive normal email. Set both or neither. The secret needs 32 characters                                                                                         |
| `MAIL_SEND_URL`              | none                 | Address that sends email, `https://`, `smtps://` or `smtp://`. Without it, none goes out                                                                          |
| `MAIL_DKIM_KEY`              | none                 | Signs email that goes to a mail server                                                                                                                            |
| `RECOVERY_KEY`               | none                 | Lets people add a recovery email. At least 32 random characters, needs `MAIL_SEND_URL`. Keep a copy away from the database: without it, those emails stop working |
| `MAIL_ORIGIN`                | none                 | A second address that shows only mail                                                                                                                             |
| `LOG_LEVEL`                  | `info`               | `silent`, `error`, `warn`, `info` or `debug`                                                                                                                      |

Files are on local disk, so every `api` process must share that folder.
