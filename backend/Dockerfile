# Built from the repo root (docker compose does it), since tsconfig.json extends ../tsconfig.base.json
FROM oven/bun:1.4.5-slim AS build
WORKDIR /app/backend
COPY tsconfig.base.json /app/
COPY backend/package.json backend/bun.lock ./
RUN bun install --frozen-lockfile
COPY backend ./
RUN bun run build

FROM oven/bun:1.4.5-slim
# Tesseract reads scans and photos in the languages of OCR_LANGUAGES, Tesseract's codes joined by + (eng+ita); poppler-utils reads and renders PDF pages; qpdf lays the text Tesseract reads over them
ARG OCR_LANGUAGES=eng
RUN apt-get update \
 && apt-get install -y --no-install-recommends poppler-utils qpdf tesseract-ocr \
    $(echo "$OCR_LANGUAGES" | tr '+_' ' -' | sed 's/[^ ][^ ]*/tesseract-ocr-&/g') \
 && rm -rf /var/lib/apt/lists/*
ENV OCR_LANGUAGES=$OCR_LANGUAGES
WORKDIR /app
COPY backend/package.json backend/bun.lock ./
RUN bun install --frozen-lockfile --production
COPY --from=build /app/backend/dist dist
# The files volume mounts here: a new named volume takes this directory's owner, so the API can write to it
RUN mkdir files && chown bun:bun files
USER bun
EXPOSE 3000
CMD ["bun", "dist/main.js"]
