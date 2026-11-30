# SynergyAuth (Next.js 16 IdP) — containerized (no host Node needed).
FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# The build evaluates lib/config.ts, which writes a dev encryption key when SA_ENCRYPTION_KEY
# is unset; it must not ship in the image. The server runs as the unprivileged node user and
# only needs to write Next's cache.
RUN npm run build && rm -f /app/.sa-dev-key && chown -R node:node /app/.next
USER node
EXPOSE 3500
CMD ["npm", "run", "start"]
