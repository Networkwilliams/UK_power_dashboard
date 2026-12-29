FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
COPY data ./data
COPY scripts ./scripts
RUN mkdir cache && chown node:node cache
USER node
VOLUME /app/cache
EXPOSE 8050 8443
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:8050/healthz || exit 1
CMD ["node", "src/server.mjs"]
