FROM node:22-bookworm-slim

# Install Python 3 + ffmpeg + yt-dlp + yt-dlp-ejs (uses Node 22 as the JS runtime!)
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-pip \
    ffmpeg \
    ca-certificates \
  && pip3 install --break-system-packages --no-cache-dir -U yt-dlp yt-dlp-ejs \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Node dependencies and build Vite frontend
COPY package.json package-lock.json* ./
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["node", "server/prodServer.mjs"]
