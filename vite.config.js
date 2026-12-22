import { defineConfig } from 'vite';

export default defineConfig({
  // Относительные пути к ассетам: работает и на prod-домене, и на preview-URL Vercel.
  base: './',

  // По ТЗ index.html и src лежат в /public — делаем /public корнем приложения.
  root: 'public',

  // Отдельная папка «сырой» статики не нужна: всё уже лежит внутри root.
  publicDir: false,

  build: {
    // outDir считается от root ('public'), поэтому '../dist' = /dist в корне проекта.
    outDir: '../dist',
    // dist находится вне root — явно разрешаем его очистку перед сборкой.
    emptyOutDir: true,
    // Запас совместимости со старыми мобильными WebView (?. и ?? будут транспилированы).
    target: 'es2018',
  },

  server: {
    host: true, // доступ с телефона по локальной сети
    port: 5173,
    // Telegram открывает Mini App только по HTTPS: локально пробрасывайте порт
    // туннелем (ngrok / cloudflared). Их домены разрешены ниже.
    allowedHosts: ['.ngrok-free.app', '.trycloudflare.com'],
  },
});