FROM oven/bun:1 AS base
WORKDIR /app

# Copy workspace root
COPY package.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/media/package.json packages/media/
# Other packages needed for workspace resolution
COPY packages/knowledge/package.json packages/knowledge/
COPY packages/journal/package.json packages/journal/

RUN bun install --production

# Copy source
COPY packages/shared/src packages/shared/src
COPY packages/media/src packages/media/src

EXPOSE 3103
CMD ["bun", "run", "packages/media/src/index.ts"]
