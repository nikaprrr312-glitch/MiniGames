# ---------- Этап 1: сборка фронтенда ----------
FROM node:22-alpine AS build
WORKDIR /app

# Сначала только package-файлы — так слой с зависимостями кэшируется
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi

# Копируем исходники и собираем (внутри запустится проверка секретов + vite build)
COPY . .
RUN npm run build

# ---------- Этап 2: раздача статики через nginx ----------
FROM nginx:1.27-alpine

# Порт, который слушает контейнер. Должен совпадать с настройкой порта в Amvera.
ENV PORT=8080

# Шаблон конфига: официальный образ nginx сам подставит ${PORT} при старте
COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template

# Готовый фронтенд и админка
COPY --from=build /app/dist /usr/share/nginx/html
COPY admin /usr/share/nginx/html/admin

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:${PORT}/health || exit 1
CMD ["nginx", "-g", "daemon off;"]