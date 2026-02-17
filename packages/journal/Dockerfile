FROM oven/bun:1 AS base
WORKDIR /app

# Copy workspace root
COPY package.json bun.lock ./
COPY packages/shared/package.json packages/shared/
COPY packages/journal/package.json packages/journal/
# Knowledge needed for workspace resolution but not used
COPY packages/knowledge/package.json packages/knowledge/

RUN bun install --frozen-lockfile --production

# Copy source
COPY packages/shared/src packages/shared/src
COPY packages/journal/src packages/journal/src

EXPOSE 3101
CMD ["bun", "run", "packages/journal/src/index.ts"]
