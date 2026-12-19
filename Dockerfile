# Xuemint Studio MCP server (stdio).
#
# Builds the MCP package from the monorepo and starts it as a stdio server.
# Used by Glama's sandbox build/introspection and by anyone running the server in a container.
#
#   docker build -t xuemint-mcp .
#   docker run -i --rm -v xuemint-projects:/projects -w /projects xuemint-mcp
#
# The server is stateless: every tool call carries its own project directory, so mount
# whatever folder should hold the projects (or a single project) and set the working dir there.

FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/*

RUN npm install -g pnpm@9.15.9

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json tsconfig.base.json ./
COPY packages ./packages

# Only the MCP server and the workspace packages it imports; skip Electron and the UI.
RUN pnpm install --frozen-lockfile --filter . --filter @xuemint/mcp...
RUN pnpm exec tsc -b packages/mcp

ENV XUEMINT_AUTHOR=agent:mcp

CMD ["node", "packages/mcp/dist/stdio.js"]
