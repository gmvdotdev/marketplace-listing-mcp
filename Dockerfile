FROM node:22-alpine

LABEL org.opencontainers.image.title="gmv-marketplace-listing-mcp" \
      org.opencontainers.image.description="Offline marketplace listing MCP for keywords, claims, review analysis, image specs and offer pricing." \
      org.opencontainers.image.url="https://gmv.dev/tools/gmv-marketplace-listing-mcp" \
      org.opencontainers.image.source="https://github.com/gmvdotdev/marketplace-listing-mcp" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="1.0.0" \
      io.modelcontextprotocol.server.name="dev.gmv/marketplace-listing-mcp"

ENV NODE_ENV=production

WORKDIR /app

COPY package.json package-lock.json ./
RUN --mount=type=bind,target=/build-context,ro \
    if [ -r /build-context/.npm-cache.tar ]; then \
      mkdir -p /root/.npm && tar -xf /build-context/.npm-cache.tar -C /root/.npm && \
      npm ci --offline --omit=dev --ignore-scripts --no-audit --no-fund; \
    else npm ci --omit=dev --ignore-scripts --no-audit --no-fund; fi \
    && npm cache clean --force

COPY src ./src
COPY bin ./bin

USER node

ENTRYPOINT ["node", "/app/bin/marketplace-listing-mcp.mjs"]
