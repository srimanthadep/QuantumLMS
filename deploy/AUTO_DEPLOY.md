# Auto-deploy: push to GitLab main → live on EC2

`git push` to `main` runs the pipeline in `.gitlab-ci.yml` (option A; the file is kept as `deploy/gitlab-ci.example.yml` until you want it: copy it to the repository root as `.gitlab-ci.yml`), which SSHes to the server and runs `deploy/scripts/deploy.sh`:
pull the commit, rebuild the images (Docker layer cache makes unchanged parts fast), restart, wait until the API is healthy.
A failed health check turns the pipeline red and shows the API log.

Two ways to trigger it. Pick one.

## A. GitLab pipeline over SSH (like Render/Heroku; recommended)

Needs a GitLab runner that can start Docker jobs, and the server's port 22 open to that runner's IP.
Check: GitLab project, Settings, CI/CD, Runners shows an available runner. For a runner you host, allow its IP;
for shared runners the IP changes, so use option B instead.

**1. A deploy key that can only deploy** (on your PC):

```bash
ssh-keygen -t ed25519 -N "" -C gitlab-deploy -f gitlab-deploy
```

**2. On the server**, authorise it so the key can run nothing but the deploy script:

```bash
echo 'command="/home/ubuntu/quantumonlinelms/deploy/scripts/deploy.sh",no-pty,no-port-forwarding,no-agent-forwarding,no-X11-forwarding '"$(cat gitlab-deploy.pub)" >> ~/.ssh/authorized_keys
chmod +x ~/quantumonlinelms/deploy/scripts/deploy.sh
```

(Paste the contents of `gitlab-deploy.pub` instead of `$(cat …)` if the file is on your PC.)

**3. Let the server pull without a password prompt** (read-only GitLab deploy token: Settings, Repository, Deploy tokens, scope `read_repository`):

```bash
git config --global credential.helper store
cd ~/quantumonlinelms && git pull      # enter the token's username and token once
```

**4. GitLab variables** (Settings, CI/CD, Variables):

| Key | Value | Type |
| --- | --- | --- |
| `EC2_HOST` | Elastic IP | Variable |
| `SSH_KEY` | contents of `gitlab-deploy` (private key, ends with a newline) | **File**, masked/protected |
| `EC2_HOST_KEY` | output of `ssh-keyscan -t ed25519 <EC2_HOST>`, the part after the IP | Variable |

**5. Security group:** allow TCP 22 from the runner's IP. Delete `gitlab-deploy` (private) from your PC afterwards.

Push to `main`; watch Build, Pipelines.

## B. Server polls GitLab (no runner, no open port)

The server checks for new commits every 2 minutes and deploys when there are some (a push goes live within ~2 minutes):

```bash
chmod +x ~/quantumonlinelms/deploy/scripts/deploy.sh
( crontab -l 2>/dev/null; echo '*/2 * * * * /home/ubuntu/quantumonlinelms/deploy/scripts/deploy.sh --if-changed >> /home/ubuntu/deploy.log 2>&1' ) | crontab -
```

Do step 3 above too (the server must be able to `git pull` unattended). Watch with `tail -f ~/deploy.log`. Do not add `.gitlab-ci.yml` with this option.

## What is not automated

- **Nginx and `.env`:** a change to `deploy/nginx/*.conf` still needs `sudo cp … /etc/nginx/conf.d/ && sudo nginx -t && sudo systemctl reload nginx`. `deploy/.env` lives only on the server.
- **Database backups:** a release with migrations runs them when the API starts. Snapshot first if a migration is risky.
- **No tests run before deploying.** Anything pushed to `main` goes live; use merge requests (and add a test job) if you want a gate.

## Roll back

`deploy.sh` keeps the previous images as `:previous`:

```bash
cd ~/quantumonlinelms/deploy
for i in api media-worker web; do docker tag quantum-lms/$i:previous quantum-lms/$i:latest; done
docker compose up -d --no-build api web worker
```

Then `git revert` the bad commit and push so the repo matches what is running.
