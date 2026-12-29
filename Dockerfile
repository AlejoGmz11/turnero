# Imagen ÚNICA (API + SPA en el mismo proceso): pensada para plataformas como Render, donde un solo
# servicio web y una base alcanzan para la demo pública. Para desarrollo local con dos contenedores,
# ver docker-compose.yml (perfil "app").
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY e2e/package.json e2e/
RUN npm ci --workspace @turnero/api --workspace @turnero/web --include-workspace-root
COPY apps/api apps/api
COPY apps/web apps/web
RUN npm run build -w @turnero/api && npm run build -w @turnero/web

FROM node:24-alpine
ENV NODE_ENV=production STATIC_DIR=/app/web
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY e2e/package.json e2e/
RUN npm ci --omit=dev --workspace @turnero/api --include-workspace-root && npm cache clean --force
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/migrations apps/api/migrations
COPY --from=build /app/apps/web/dist/web/browser web
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD wget -qO- http://localhost:${PORT:-3000}/health || exit 1
CMD ["node", "apps/api/dist/server.js"]
