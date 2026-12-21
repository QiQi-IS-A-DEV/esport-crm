FROM node:22-alpine

WORKDIR /app/backend

COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY backend/src ./src
COPY frontend /app/frontend

ENV NODE_ENV=production
EXPOSE 8080

CMD ["node", "src/server.js"]
