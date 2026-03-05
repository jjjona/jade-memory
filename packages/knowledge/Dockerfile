FROM oven/bun:1 AS base
WORKDIR /app

# Copy workspace root
COPY package.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/knowledge/package.json packages/knowledge/
# Journal needed for workspace resolution but not used
COPY packages/journal/package.json packages/journal/
COPY packages/media/package.json packages/media/

RUN bun install --production

# Copy source
COPY packages/shared/src packages/shared/src
COPY packages/knowledge/src packages/knowledge/src

EXPOSE 3100
CMD ["bun", "run", "packages/knowledge/src/index.ts"]
