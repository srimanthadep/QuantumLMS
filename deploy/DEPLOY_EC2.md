# Quantum LMS on one EC2 host

Docker Compose runs the app; Nginx on the host terminates TLS with Let's Encrypt certificates; Route 53 points the
domains at an Elastic IP. The database stays external (Supabase or RDS PostgreSQL).

```
Browser ──HTTPS──► EC2 Elastic IP
                   ├─ host Nginx :443  lms.quantumschool.ai       ─┬─ /api, /ws ─► api      127.0.0.1:4000 (Docker)
                   │                                                └─ /         ─► web      127.0.0.1:8080 (Docker)
                   ├─ host Nginx :443  live.lms.quantumschool.ai  ───────────────► livekit  127.0.0.1:7880 (Docker, host network)
                   └─ LiveKit media    UDP 50000-60000, TCP 7881, TURN 3478/udp + 5349/tcp
                   worker (Docker): ffmpeg + Whisper, polls the database for upload jobs
                   uploads (Docker volume): files and videos, shared by api and worker
```

| File | Purpose |
| --- | --- |
| `docker-compose.yml` | api, worker, web, livekit, plus a one-shot volume permission fix |
| `lms.env.example` | every setting; copy to `deploy/.env` on the server |
| `docker/web.Dockerfile`, `docker/web-nginx.conf` | builds the web app and serves it on 127.0.0.1:8080 |
| `nginx/*.conf` | host Nginx sites for both domains |
| `scripts/certbot-deploy-hook.sh` | reloads Nginx and restarts LiveKit after each certificate renewal |

The API and worker images are the existing `backend/Dockerfile` and `backend/Dockerfile.worker`, unchanged.
The API applies pending database migrations every time it starts.

Commands below use `ap-south-1` (Mumbai). Run the `aws` ones from your own machine (AWS CLI v2, signed in), the rest
on the server over SSH.

---

## 0. Before you start

- **Database:** an empty PostgreSQL 15+ you can reach from the internet with TLS (Supabase project: Settings, Database,
  *Session pooler* connection string; or RDS). Do **not** run `db:seed` against it: it is demo data only.
- **Sign-in:** Amazon Cognito, created in step 11 with `deploy/cognito-setup.sh`. Run that script before step 8 needs its ids.
- **Route 53:** a public hosted zone for `quantumschool.ai`. Look up its id:
  ```bash
  aws route53 list-hosted-zones-by-name --dns-name quantumschool.ai --query "HostedZones[0].Id" --output text
  ```
- An SSH key pair in the region (`aws ec2 create-key-pair --key-name quantum-lms --region ap-south-1 --query KeyMaterial --output text > quantum-lms.pem`).

## 1. Security group

Only 22 (from your IP), 80, 443 and the LiveKit media ports are open. 4000, 7880 and 8080 stay closed: they are
bound to localhost or reached only through Nginx.

```bash
R=ap-south-1
VPC=$(aws ec2 describe-vpcs --region $R --filters Name=isDefault,Values=true --query "Vpcs[0].VpcId" --output text)
SG=$(aws ec2 create-security-group --region $R --vpc-id $VPC --group-name quantum-lms --description "Quantum LMS" --query GroupId --output text)
MYIP=$(curl -s https://checkip.amazonaws.com)/32
aws ec2 authorize-security-group-ingress --region $R --group-id $SG --ip-permissions \
  "IpProtocol=tcp,FromPort=22,ToPort=22,IpRanges=[{CidrIp=$MYIP}]" \
  "IpProtocol=tcp,FromPort=80,ToPort=80,IpRanges=[{CidrIp=0.0.0.0/0}],Ipv6Ranges=[{CidrIpv6=::/0}]" \
  "IpProtocol=tcp,FromPort=443,ToPort=443,IpRanges=[{CidrIp=0.0.0.0/0}],Ipv6Ranges=[{CidrIpv6=::/0}]" \
  "IpProtocol=tcp,FromPort=7881,ToPort=7881,IpRanges=[{CidrIp=0.0.0.0/0}]" \
  "IpProtocol=tcp,FromPort=5349,ToPort=5349,IpRanges=[{CidrIp=0.0.0.0/0}]" \
  "IpProtocol=udp,FromPort=3478,ToPort=3478,IpRanges=[{CidrIp=0.0.0.0/0}]" \
  "IpProtocol=udp,FromPort=50000,ToPort=60000,IpRanges=[{CidrIp=0.0.0.0/0}]"
echo $SG
```

## 2. EC2 instance and Elastic IP

Ubuntu 24.04, **c6i.xlarge** (4 vCPU, 8 GiB; Whisper transcription is the heaviest job), 100 GiB gp3 (Docker images,
uploads volume, up to 16 GiB of temporary media per job).

```bash
AMI=$(aws ssm get-parameter --region $R --name /aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id --query Parameter.Value --output text)
IID=$(aws ec2 run-instances --region $R --image-id $AMI --instance-type c6i.xlarge --key-name quantum-lms \
  --security-group-ids $SG --metadata-options HttpTokens=required \
  --block-device-mappings "DeviceName=/dev/sda1,Ebs={VolumeSize=100,VolumeType=gp3,Encrypted=true}" \
  --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=quantum-lms}]" --query "Instances[0].InstanceId" --output text)
aws ec2 wait instance-running --region $R --instance-ids $IID

ALLOC=$(aws ec2 allocate-address --region $R --domain vpc --query AllocationId --output text)
aws ec2 associate-address --region $R --instance-id $IID --allocation-id $ALLOC
EIP=$(aws ec2 describe-addresses --region $R --allocation-ids $ALLOC --query "Addresses[0].PublicIp" --output text)
echo "Elastic IP: $EIP"
```

For S3 uploads instead of the local volume, attach an IAM instance profile that can read and write the bucket, and
set `STORAGE_DRIVER=s3` in step 6. No access keys go on the server.

## 3. Route 53 records

```bash
ZONE=<hosted zone id from step 0, without /hostedzone/>
cat > /tmp/lms-dns.json <<EOF
{"Changes":[
 {"Action":"UPSERT","ResourceRecordSet":{"Name":"lms.quantumschool.ai","Type":"A","TTL":300,"ResourceRecords":[{"Value":"$EIP"}]}},
 {"Action":"UPSERT","ResourceRecordSet":{"Name":"live.lms.quantumschool.ai","Type":"A","TTL":300,"ResourceRecords":[{"Value":"$EIP"}]}}
]}
EOF
aws route53 change-resource-record-sets --hosted-zone-id $ZONE --change-batch file:///tmp/lms-dns.json
```

Wait until both names resolve to the Elastic IP
(Let's Encrypt checks this in step 7):

```bash
dig +short lms.quantumschool.ai
dig +short live.lms.quantumschool.ai
```

## 4. Prepare the server

```bash
ssh -i quantum-lms.pem ubuntu@$EIP
```

On the server:

```bash
sudo apt-get update && sudo apt-get -y upgrade
sudo apt-get install -y ca-certificates curl git nginx certbot

# Docker Engine and the Compose plugin (Docker's own repository)
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt-get update && sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker ubuntu && newgrp docker

# 4 GiB swap: headroom for image builds and long transcriptions
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 5. Get the code

Use a GitLab deploy token or deploy key with read-only access (not a personal access token).

```bash
sudo mkdir -p /opt/quantum-lms && sudo chown ubuntu:ubuntu /opt/quantum-lms
git clone https://gitlab.quantumschool.ai/anii678/quantumonlinelms.git /opt/quantum-lms
cd /opt/quantum-lms && git checkout main
```

## 6. Settings

```bash
cd /opt/quantum-lms/deploy
cp lms.env.example .env && chmod 600 .env
openssl rand -hex 32                                                  # → UPLOAD_SIGNING_SECRET
echo "API$(openssl rand -hex 6)"                                      # → LIVEKIT_API_KEY
openssl rand -base64 48 | tr -d '/+=' | cut -c1-48                    # → LIVEKIT_API_SECRET
nano .env
```

Fill in `DATABASE_URL`, the three `COGNITO_*` ids (step 11), `UPLOAD_SIGNING_SECRET`, the LiveKit pair and (optional) `GEMINI_API_KEY`.
If the database certificate needs its own CA, copy it to `deploy/certs/db-ca.pem` and set
`DATABASE_CA_CERT=/app/certs/db-ca.pem`. Check that Compose reads everything:

```bash
docker compose config --quiet && echo OK
```

## 7. Let's Encrypt certificates

Nginx is stopped while certbot answers the challenge itself on port 80; the hooks are saved for renewals, so each
renewal (every ~60 days) briefly stops Nginx for a few seconds.

```bash
for d in lms.quantumschool.ai live.lms.quantumschool.ai; do
  sudo certbot certonly --standalone -d $d --non-interactive --agree-tos -m you@quantumschool.ai \
    --pre-hook "systemctl stop nginx" --post-hook "systemctl start nginx"
done
sudo install -m 0755 /opt/quantum-lms/deploy/scripts/certbot-deploy-hook.sh /etc/letsencrypt/renewal-hooks/deploy/quantum-lms.sh
sudo certbot renew --dry-run
```

Replace the email with a mailbox you read: Let's Encrypt writes there before a certificate expires.

## 8. Host Nginx

```bash
sudo rm -f /etc/nginx/sites-enabled/default
sudo cp /opt/quantum-lms/deploy/nginx/*.conf /etc/nginx/conf.d/
sudo nginx -t && sudo systemctl reload nginx
```

## 9. Build and start the app

The first build takes 10 to 20 minutes (the worker image installs Whisper and bakes in the model).

```bash
cd /opt/quantum-lms/deploy
docker compose build
docker compose up -d api web worker
docker compose ps                       # api should turn "healthy" within about a minute
docker compose logs -f api              # migrations, then "Server listening"; Ctrl+C to leave
curl -fsS https://lms.quantumschool.ai/api/health
```

## 10. Start QuantumLive (LiveKit)

```bash
docker compose up -d livekit
docker compose logs --tail=50 livekit
curl -fsS https://live.lms.quantumschool.ai/          # prints OK
```

## 11. Cognito and the first accounts

1. In the AWS console open CloudShell in the server's region, upload `deploy/cognito-setup.sh` and run
   `bash cognito-setup.sh <instance id>`. It creates the user pool, the web client, a group per role and an IAM role for
   the server limited to that pool, then prints the `COGNITO_*` lines for `deploy/.env`.
2. Optional: set `INITIAL_PASSWORD` in `deploy/.env`, the password new accounts start with until their first sign-in.
3. Rebuild and restart (the web app has the client id built in): `docker compose up -d --build`.
4. Create accounts from a file with lines `role,username,email,full name` (needs `INITIAL_PASSWORD`):
   ```bash
   docker compose exec -T api node dist/auth/create-accounts.js < accounts.csv
   ```
   Sign in as the Super Admin right away and choose a new password. Teachers and students are then added from the
   admin screens. Don't keep `accounts.csv` in the repository.

Cognito sends the sign-up and reset codes itself, at most 50 emails a day. For more, connect Amazon SES to the pool
(Cognito console, the pool, Authentication methods, Email).

## 12. Acceptance checks

| Check | Pass when |
| --- | --- |
| `https://lms.quantumschool.ai` | padlock, sign-in page loads, no mixed-content errors in the console |
| Sign in as Super Admin | the admin portal opens; a student account opening `/teacher` is sent back |
| Upload a 2-minute video with speech | reaches 100 %, plays, has captions, chapters and a cover (`docker compose logs -f worker`) |
| QuantumLive class from two devices, one on mobile data | audio, video and chat work |
| After that class | attendance shows minutes in class (the webhook reached the API) |
| `sudo certbot renew --dry-run` | succeeds |

## Operations

```bash
cd /opt/quantum-lms/deploy

# Update to the latest main (migrations run when the API restarts; back up the database first if a release has any)
git -C /opt/quantum-lms pull && docker compose build && docker compose up -d

# Logs and status
docker compose ps
docker compose logs -f --tail=100 api worker

# Back up uploads (local storage only) to a dated archive; copy it off the server, e.g. to S3
docker run --rm -v quantum-lms_uploads:/data:ro -v "$PWD":/backup busybox tar czf /backup/uploads-$(date +%F).tgz -C /data .

# Free disk from old images after updates
docker image prune -f
```

Also: take an EBS snapshot schedule (Data Lifecycle Manager) for the instance volume, and set an AWS Budget alert.

## Known limits

- **One host:** no redundancy. If the instance stops, the site and live classes stop. Uploads on the local volume
  live only on this disk; switch to S3 for anything you can't lose.
- **PowerPoint to slides** needs LibreOffice in the API image. `backend/Dockerfile` does not include it, so `.pptx`
  uploads won't convert into slideshows until it does (PDF slides work).
- **Networks that allow only port 443** may not reach LiveKit (TURN/TLS is on 5349 because Nginx owns 443).
- **TURN certificate renewals** restart LiveKit; classes in progress reconnect within a few seconds.
- The Razorpay test-mode keys stay off unless you add them to `.env`.
