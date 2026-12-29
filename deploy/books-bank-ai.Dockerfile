FROM node:22-slim
RUN npm install -g @anthropic-ai/claude-code@2.1.358 && npm cache clean --force
WORKDIR /app
COPY apps/books/worker/bank-ai.mjs ./
USER node
CMD ["node", "bank-ai.mjs"]
