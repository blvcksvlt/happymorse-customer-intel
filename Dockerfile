FROM oven/bun:1.4.0-alpine AS build

WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

COPY . .
RUN bun install --frozen-lockfile

ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in
ARG NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up
ARG NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=/home
ARG NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=/onboarding

ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
ENV NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=$NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ENV NEXT_PUBLIC_CLERK_SIGN_IN_URL=$NEXT_PUBLIC_CLERK_SIGN_IN_URL
ENV NEXT_PUBLIC_CLERK_SIGN_UP_URL=$NEXT_PUBLIC_CLERK_SIGN_UP_URL
ENV NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=$NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL
ENV NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=$NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL

# Standalone output holds only the traced server files; the static assets are copied next to server.js.
RUN bun run --cwd apps/web build \
  && cp -r apps/web/public apps/web/.next/standalone/apps/web/public \
  && cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/static
RUN bun run --cwd apps/die-console build \
  && cp -r apps/die-console/public apps/die-console/.next/standalone/apps/die-console/public \
  && cp -r apps/die-console/.next/static apps/die-console/.next/standalone/apps/die-console/.next/static
RUN bun build packages/database/scripts/migrate.ts --target=bun --outfile=/app/migrate.js

FROM oven/bun:1.4.0-alpine AS runtime

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# The standalone server forwards requests to itself; it must listen on every interface inside the container.
ENV HOSTNAME=0.0.0.0

RUN apk add --no-cache curl

USER bun

FROM runtime AS migrate
COPY --from=build --chown=bun:bun /app/migrate.js ./migrate.js
COPY --from=build --chown=bun:bun /app/packages/database/drizzle ./drizzle
ENV MIGRATIONS_FOLDER=/app/drizzle
CMD ["bun", "migrate.js"]

FROM runtime AS die-console
COPY --from=build --chown=bun:bun /app/apps/die-console/.next/standalone ./
ENV PORT=3001
EXPOSE 3001
CMD ["bun", "apps/die-console/server.js"]

FROM runtime AS web
COPY --from=build --chown=bun:bun /app/apps/web/.next/standalone ./
ENV PORT=3000
EXPOSE 3000
CMD ["bun", "apps/web/server.js"]
