# Releasing the Foxhunt server image

These are the steps for publishing a new version. The commands are for PowerShell on Windows. Run them from the repository root.

## 1. Check the code

```powershell
cd C:\Users\kensw\dev\map_app\server
npm run typecheck
npm test
```

Both must pass.

## 2. Set the version

Change the version in three places, keeping them the same:

- `server/package.json`: the `version` field.
- `server/src/config.ts`: `SERVER_VERSION`.
- `docker/README.md`: the `foxhunt-server:` tags in its examples, if you show a version there.

Commit the change, then tag it:

```powershell
git add -A
git commit -m "Release 0.1.0"
git tag v0.1.0
```

## 3. Build the image

```powershell
cd C:\Users\kensw\dev\map_app
$v = "0.1.0"
docker build -f docker/Dockerfile -t foxhunt-server:$v -t foxhunt-server:latest .
```

Check the size and the contents:

```powershell
docker images foxhunt-server
docker run --rm --entrypoint sh foxhunt-server:$v -c "ls /app /app/server"
```

## 4. Test the image

Run it on spare ports with throwaway keys. Do not use your real keys here.

```powershell
docker run -d --name foxhunt-test `
  -e FOXHUNT_API_KEY=test-key-0123456789 `
  -e FOXHUNT_ADMIN_API_KEY=test-admin-key-0123456789 `
  -p 18080:8080 foxhunt-server:$v
Start-Sleep -Seconds 20
curl http://localhost:18080/health
curl http://localhost:18080/info
curl -o NUL -w "%{http_code}`n" http://localhost:18080/admin/
docker stop foxhunt-test
docker rm foxhunt-test
```

Each request should return `200`, and `/health` should return `{"status":"ok"}`.

Check that the server refuses to start with the two keys the same:

```powershell
docker run --rm -e FOXHUNT_API_KEY=same-key-0123456789 -e FOXHUNT_ADMIN_API_KEY=same-key-0123456789 foxhunt-server:$v
```

It should exit with the message that the admin key must differ.

## 5. Export the image for release

Save it as a compressed file that people can load with `docker load`:

```powershell
docker save foxhunt-server:$v | gzip > foxhunt-server-$v.tar.gz
Get-FileHash foxhunt-server-$v.tar.gz -Algorithm SHA256 | Format-List
```

Publish the file with its SHA-256 hash, so people can check the download. On Linux or macOS, use `sha256sum` instead of `Get-FileHash`.

`gzip` is not installed on Windows by default. Use Git Bash, which includes it, or 7-Zip.

## 6. Publish to a registry (optional)

To publish to GitHub Container Registry, create a token with the `write:packages` scope, then log in and push:

```powershell
$env:CR_PAT | docker login ghcr.io -u kensweeney --password-stdin
docker tag foxhunt-server:$v ghcr.io/kensweeney/foxhunt-server:$v
docker tag foxhunt-server:$v ghcr.io/kensweeney/foxhunt-server:latest
docker push ghcr.io/kensweeney/foxhunt-server:$v
docker push ghcr.io/kensweeney/foxhunt-server:latest
```

Set `CR_PAT` in your environment first. Do not paste the token into a file or a command that is saved.

## 7. Publish the release

1. Push the commit and the tag:

   ```powershell
   git push origin main
   git push origin v0.1.0
   ```

2. Create a release on GitHub from the `v0.1.0` tag. Attach `foxhunt-server-0.1.0.tar.gz` and its SHA-256 hash to it.
3. Write the release notes: what changed, any new settings, and any migrations. Include the `docker/README.md` link, so people know how to run it.

## Notes for the release

- The image contains the server, the phone page, the admin page, and the shared heat map model. It does not contain keys, certificates, or data.
- The database is created at first start, and migrations run automatically. Tell people to back up the data volume before upgrading.
- Changing a setting needs a new container, not just a restart.
- The image has no certificates. Each operator sets up HTTPS as described in `docker/README.md` section 2, and the release notes should link to it.
