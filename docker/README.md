# Running the Foxhunt server with Docker

This runs the Foxhunt server in a container. It serves:

- **Port 443 (HTTPS):** the phone page, the admin page at `/admin/`, and the report API. Phones need HTTPS for location and the compass, and admin changes are refused over plain HTTP.
- **Port 8080 (HTTP):** the same server, for the desktop app and local use.

Set up HTTPS first (section 2), then run the container (section 4).

## What you need

- Docker (Docker Desktop on Windows or macOS, or Docker Engine on Linux).
- A domain name, such as `ac3dh.ampr.org`, that points to the machine running the container.
- Ports 80 and 443 reaching that machine from the internet. Port 80 is needed to get and renew the certificate. Port 443 serves the phones.
- The image: either the `foxhunt-server-<version>.tar.gz` file from the release, or a pull from the registry (see the release notes).
- Two long random keys, one for the apps and one for admin. They must differ.

## 1. Load the image

From a release file:

```sh
docker load -i foxhunt-server-0.1.0.tar.gz
```

Or pull it, if the release names a registry image:

```sh
docker pull ghcr.io/kensweeney/foxhunt-server:0.1.0
```

## 2. Set up HTTPS

The server reads two PEM files: the certificate chain (`fullchain.pem`) and the private key (`privkey.pem`). Put them in a `certs` folder next to the compose file or the `docker run` command.

### 2a. Get a certificate

Use a public certificate from Let's Encrypt. A self-signed certificate makes browsers and phones show a warning, and phones won't give location or compass readings with one.

Let's Encrypt checks that you control the domain. The simplest way on Windows is win-acme, from https://www.win-acme.com:

1. Run `wacs.exe` from an elevated PowerShell.
2. Choose to create a certificate for your domain, with HTTP validation served from memory. This needs port 80 to reach this machine.
3. Choose the **PEM encoded files** store, with no installation step.
4. Choose a key type. RSA is the safe default.
5. win-acme writes files such as `<name>-chain.pem` and `<name>-key.pem`. Copy them into `certs\`, renaming them to `fullchain.pem` and `privkey.pem`.

On Linux, use certbot:

```sh
sudo certbot certonly --standalone -d ac3dh.ampr.org
sudo cp /etc/letsencrypt/live/ac3dh.ampr.org/fullchain.pem certs/
sudo cp /etc/letsencrypt/live/ac3dh.ampr.org/privkey.pem certs/
```

Port 80 must be free for the standalone check, and the container must be stopped while certbot runs if it uses port 80.

### 2b. Check the files

The key must be readable by the container's `node` user, which is user ID 1000. On Linux, run `sudo chown 1000 certs/privkey.pem` and `chmod 600 certs/privkey.pem`. On Windows, the default permissions work.

Check the certificate matches the name:

```sh
openssl x509 -in certs/fullchain.pem -noout -subject -enddate
openssl x509 -in certs/fullchain.pem -noout -modulus | md5sum
openssl rsa  -in certs/privkey.pem  -noout -modulus | md5sum
```

The last two hashes must match. The subject must show your domain.

### 2c. Open the ports

- Forward ports 80 and 443 from your router to this machine. Port 80 is only needed for getting and renewing the certificate.
- Allow both ports through the firewall. On Windows, from an elevated PowerShell:

  ```powershell
  New-NetFirewallRule -DisplayName "Foxhunt HTTPS (TCP 443)" -Direction Inbound -Protocol TCP -LocalPort 443 -Action Allow -Profile Any
  New-NetFirewallRule -DisplayName "Foxhunt HTTP for certificates (TCP 80)" -Direction Inbound -Protocol TCP -LocalPort 80 -Action Allow -Profile Any
  ```

### 2d. Renew the certificate

Let's Encrypt certificates last 90 days. The server reads them only at startup, so after each renewal:

1. Copy the new `fullchain.pem` and `privkey.pem` into `certs\`.
2. Restart the container: `docker restart foxhunt`.

win-acme and certbot can run this on a schedule. Put the copy and restart in their renewal script.

## 3. Create the settings file

Copy `foxhunt.env.example` to `foxhunt.env` and fill it in. Keep it private, and do not commit it.

| Setting | Required | Meaning |
|---------|----------|---------|
| `FOXHUNT_API_KEY` | yes | Key the phone and desktop apps send with reports and edits. |
| `FOXHUNT_ADMIN_API_KEY` | yes | Key the admin page sends. Must differ from `FOXHUNT_API_KEY`. |
| `FOXHUNT_CENTRE` | no | Centre of the APRS area, as a Maidenhead locator such as `FM29eq`. Set it with `FOXHUNT_RADIUS_KM`, or leave both unset. |
| `FOXHUNT_RADIUS_KM` | no | Radius of the APRS area in kilometres, above 0 and at most 2000. |
| `APRS_DATA_RETENTION` | no | How long APRS stations are kept, such as `30m`, `6h`, or `2d`. Default `30m`. |
| `FOXHUNT_DATA_RETENTION` | no | How long bearing reports are kept, in the same format. Unset keeps them until deleted. Older reports are deleted at startup and every five minutes. |

Generate a key on Linux or macOS with `openssl rand -base64 32`, or on Windows with PowerShell:

```powershell
[Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 }) -as [byte[]])
```

## 4. Run it

With compose, from the folder that holds `docker-compose.yml`:

```sh
docker compose up -d
```

Or with `docker run` (on PowerShell, use `${PWD}` in place of `$PWD`):

```sh
docker run -d --name foxhunt --restart unless-stopped \
  --env-file foxhunt.env \
  -e TLS_CERT_PATH=/certs/fullchain.pem \
  -e TLS_KEY_PATH=/certs/privkey.pem \
  -v foxhunt-data:/app/server/data \
  -v "$PWD/certs:/certs:ro" \
  -p 8080:8080 -p 443:443 \
  foxhunt-server:0.1.0
```

The `foxhunt-data` volume keeps the database when the container is replaced.

Check that it is running:

```sh
curl http://localhost:8080/health
curl -k https://localhost/health
curl http://localhost:8080/info
```

Then check the certificate from outside your network, with `https://your-domain/health`, and no warning should appear. Open `https://your-domain/` on a phone for the phone page, and `https://your-domain/admin/` for the admin page.

## Managing the container

```sh
docker logs -f foxhunt        # follow the log
docker restart foxhunt        # restart after changing the certificates
docker stop foxhunt           # stop it; the data stays in the volume
docker rm foxhunt             # remove the container; the data stays in the volume
```

Changing `foxhunt.env` needs a new container: stop it, remove it, and run it again.

## Upgrading

1. Stop and remove the old container. Keep the `foxhunt-data` volume.
2. Load or pull the new image.
3. Run it again with the same settings. Database migrations run automatically at startup.

Back up the data before upgrading:

```sh
docker run --rm -v foxhunt-data:/data -v "$PWD:/backup" alpine \
  tar czf /backup/foxhunt-data-backup.tar.gz -C /data .
```

## Troubleshooting

- **The container exits at once:** check `docker logs foxhunt`. The most common causes are a missing key, both keys being the same, or a certificate file that can't be read (see 2b).
- **Port already in use:** another program, often a local copy of the server, holds 8080 or 443.
- **Browser or phone warns about the certificate:** check the domain, the certificate's dates, and that the chain file is `fullchain.pem` (leaf and intermediates, not only the leaf).
- **Admin changes refused with `https_required`:** admin changes are refused over plain HTTP. Use the HTTPS address.
- **No APRS stations:** the collector runs only when `FOXHUNT_CENTRE` and `FOXHUNT_RADIUS_KM` are set. `docker logs` and `/info` show whether it is connected.
