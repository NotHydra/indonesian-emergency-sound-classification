FROM node:26-alpine AS base

WORKDIR /app

COPY package.json package-lock.json ./

RUN npm ci

COPY public ./public
COPY src ./src
COPY next.config.mjs .
COPY tsconfig.json .



FROM base AS build

ARG NEXT_PUBLIC_CLASSIFICATION_URL
ENV NEXT_PUBLIC_CLASSIFICATION_URL=${NEXT_PUBLIC_CLASSIFICATION_URL}

RUN npm run build



FROM base AS development

CMD ["npm", "run", "dev"]



FROM base AS production

COPY --from=build /app/public ./public
COPY --from=build /app/.next ./.next

CMD ["npm", "run", "start"]
