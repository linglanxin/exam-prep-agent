# Stage 1: Build static Go binary
FROM golang:1.23-bookworm AS builder

ENV GOPROXY=https://goproxy.cn,direct
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o /out/cloud_helper ./cmd/server

# Stage 2: Minimal runtime with LibreOffice headless PDF converter
FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    libreoffice-writer \
    libreoffice-impress \
    fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /data
COPY --from=builder /out/cloud_helper /usr/local/bin/cloud_helper

ENV CLOUD_HELPER_PORT=8080 \
    CLOUD_HELPER_DB_PATH=/data/cloud_helper.db

EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/cloud_helper"]
