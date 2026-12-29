FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY e2e/package.json e2e/
RUN npm ci --workspace @turnero/web --include-workspace-root
COPY apps/web apps/web
RUN npm run build -w @turnero/web

FROM nginx:alpine
# Plantilla: la imagen de nginx reemplaza ${PORT} y ${API_UPSTREAM} al arrancar.
# Por defecto apunta al contenedor "api" de docker compose; en Render se sobreescriben.
ENV PORT=80 API_UPSTREAM=api:3000
COPY apps/web/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/apps/web/dist/web/browser /usr/share/nginx/html
EXPOSE 80
