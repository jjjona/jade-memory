FROM oven/bun:1 AS base
WORKDIR /app

# Copy workspace root
COPY package.json bun.lock ./
COPY packages/shared/package.json packages/shared/
COPY packages/knowledge/package.json packages/knowledge/
# Journal needed for workspace resolution but not used
COPY packages/journal/package.json packages/journal/

RUN bun install --frozen-lockfile --production

# Copy source
COPY packages/shared/src packages/shared/src
COPY packages/knowledge/src packages/knowledge/src

EXPOSE 3100
CMD ["bun", "run", "packages/knowledge/src/index.ts"]
