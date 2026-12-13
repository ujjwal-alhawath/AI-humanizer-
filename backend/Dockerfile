# ==============================================================================
# Humanize AI Backend — Production Multi-Stage Dockerfile (AWS / Container Ready)
# Build context: ./backend (standalone backend build isolation)
# ==============================================================================

FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json tsconfig.json ./
COPY src ./src

# Install full dependencies to compile TypeScript, then prune devDependencies
RUN npm install --no-audit --no-fund && npm run build && npm prune --omit=dev

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=5000

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist

USER node
EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 5000) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/server.js"]
