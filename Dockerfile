FROM oven/bun:1.4.4

# The Claude Code CLI, pinned. Its auto-updater stays off so the image is what runs.
ARG CLAUDE_CODE_VERSION=2.1.332
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl tzdata \
 && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL https://claude.ai/install.sh | bash -s "$CLAUDE_CODE_VERSION" \
 && install -m 755 "$(readlink -f /root/.local/bin/claude)" /usr/local/bin/claude \
 && rm -rf /root/.local /root/.claude /root/.claude.json \
 && claude --version

WORKDIR /app
COPY package.json ./
COPY src ./src

ENV DISABLE_AUTOUPDATER=1 \
    PORT=8080 \
    MORNING_PAPER_DB=/data/morning-paper.sqlite \
    MORNING_PAPER_SEED=/data/seed-profile.txt \
    MORNING_PAPER_TOKEN_FILE=/data/claude-token \
    CLAUDE_CONFIG_DIR=/data/claude
USER bun
EXPOSE 8080
CMD ["bun", "src/main.ts", "serve"]
