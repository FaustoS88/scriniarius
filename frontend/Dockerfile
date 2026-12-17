# Built from the repo root (docker compose does it), since tsconfig.json extends ../tsconfig.base.json
FROM oven/bun:1.4.5-slim AS build
WORKDIR /app/frontend
COPY tsconfig.base.json /app/
COPY frontend/package.json frontend/bun.lock ./
# Its postinstall copies PDF.js's runtime files into public/pdfjs
COPY frontend/scripts/pdfjs-assets.mjs scripts/
RUN bun install --frozen-lockfile
COPY frontend ./
# The API address the page calls, fixed in its JavaScript; empty means http://localhost:3000
ARG VITE_API_URL
RUN bun run build

FROM nginx:stable-alpine
COPY --from=build /app/frontend/dist /usr/share/nginx/html
