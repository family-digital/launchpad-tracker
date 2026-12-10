# The Tracker: its server and its pages in one image, served on one origin.
# Base images are pinned to the digest their tag named on 2026-11-19, the tag
# kept for reading: a tag moves to whatever is pushed next, so two builds of
# one commit could differ unseen.

# The pages, built once (Vite), copied into the image below as static files.
FROM node:25-alpine@sha256:bdf2cca6fe3dabd014ea60163eca3f0f7015fbd5c7ee1b0e9ccb4ced6eb02ef4 AS web
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web ./web
# Engineering's names the pages are built with (docs/API.md, "Engineering"); not given, the Tracker's own or the defaults.
ARG VITE_ENG_NAMES
RUN npm run build

# What the server runs, beside it: this folder as the build's context has it (.dockerignore leaves out the tests,
# the docs, the deploy files and what is built), but for the pages' source, built above, and the packages' lists,
# installed below. Every folder of it comes along: the server, its scripts (the import by hand, run inside a
# deployment with its own settings; the root filesystem is read-only, so the export comes in on stdin, as
# scripts/tracker-import.js says:
#   kubectl -n tracker-<contract> exec -i deploy/tracker -- node scripts/tracker-import.js - --people '{}' < export.json)
# the host app's link, the MCP server and what runs on its own from this image beside the server.
FROM node:25-alpine@sha256:bdf2cca6fe3dabd014ea60163eca3f0f7015fbd5c7ee1b0e9ccb4ced6eb02ef4 AS files
WORKDIR /files
COPY . .
RUN rm -rf web package.json package-lock.json

FROM node:25-alpine@sha256:bdf2cca6fe3dabd014ea60163eca3f0f7015fbd5c7ee1b0e9ccb4ced6eb02ef4
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=files /files ./
COPY --from=web /build/dist/web ./dist/web

ENV NODE_ENV=production
# The team guide a Help link opens when HELP_URL names none: empty, no Help link unless HELP_URL is set.
ARG HELP_URL_DEFAULT=""
ENV HELP_URL_DEFAULT=${HELP_URL_DEFAULT}
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s CMD wget -qO- http://127.0.0.1:3000/healthz >/dev/null || exit 1
CMD ["node", "server/index.js"]
