# syntax=docker/dockerfile:1
# The web app: built with Vite, served as static files by Nginx on :8080 (host Nginx terminates TLS in front of it).
# Build context is the repository root (vite.config.ts reads ../.figma/make/site.json). See docker-compose.yml.

FROM node:24-alpine AS build
WORKDIR /src
COPY .figma/make/site.json .figma/make/site.json
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
# Public by design (the Cognito app client has no secret), but baked into the bundle, so they are build arguments.
ARG VITE_COGNITO_REGION
ARG VITE_COGNITO_CLIENT_ID
RUN test -n "$VITE_COGNITO_CLIENT_ID" || (echo "VITE_COGNITO_CLIENT_ID is required" && exit 1)
# Optional Sentry error reporting (public DSN, also baked into the bundle). Empty leaves Sentry off.
ARG VITE_SENTRY_DSN
ARG VITE_SENTRY_ENVIRONMENT=production
RUN npm run build

FROM nginx:1.27-alpine
COPY deploy/docker/web-nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/frontend/dist /usr/share/nginx/html
EXPOSE 8080
