#!/bin/sh
# Install as /etc/letsencrypt/renewal-hooks/deploy/quantum-lms.sh (chmod +x).
# Runs after each successful renewal: Nginx reloads the new certificates, and LiveKit restarts so TURN/TLS
# (port 5349) reads its renewed certificate. Live classes in progress reconnect within a few seconds.
set -e
systemctl reload nginx
cd /opt/quantum-lms/deploy && docker compose restart livekit
