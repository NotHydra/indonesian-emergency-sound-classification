FROM node:26-alpine AS base

WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1


FROM base AS deps

COPY package.json package-lock.json ./

RUN npm ci


FROM deps AS development

COPY public ./public
COPY src ./src
COPY next.config.mjs tsconfig.json ./

ENV NODE_ENV=development \
    PORT=3000

EXPOSE 3000

CMD ["npm", "run", "dev"]


FROM deps AS builder

ARG NEXT_PUBLIC_CLASSIFICATION_URL
ENV NEXT_PUBLIC_CLASSIFICATION_URL=${NEXT_PUBLIC_CLASSIFICATION_URL} \
    NODE_ENV=production

COPY public ./public
COPY src ./src
COPY next.config.mjs tsconfig.json ./

RUN npm run build


FROM base AS production

LABEL org.opencontainers.image.source="https://github.com/NotHydra/indonesian-emergency-sound-classification" \
      org.opencontainers.image.description="Next.js standalone web interface for Indonesian emergency sound classification"

ENV NODE_ENV=production \
    HOSTNAME="0.0.0.0" \
    PORT=3000

RUN addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 --ingroup nodejs nextjs

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000)).then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
