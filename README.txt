JINGLE STUDIO AI — Proyecto minimalista en 2 HTML + .env (Render / Node)
=========================================================================

Contenido incluido:
- index.html        -> Plataforma completa de clientes en UN solo archivo HTML autocontenido.
- admin.html        -> Panel de administración APARTE en otro archivo HTML autocontenido.
- server.ts         -> Servidor completo autocontenido (NO requiere subcarpeta server/).
- .env              -> Archivo de claves listo para completar (OpenRouter, Kie.ai, Gemini, Webpay).
- assets/           -> Logo, video de fondo y audios de muestra.
- package.json      -> Dependencias (incluye ffmpeg-static y ffprobe para Render).

Despliegue en Render (o cualquier hosting Node):
1. Sube estos archivos a tu repositorio de GitHub.
2. En Render:
   - Build Command: yarn install (o npm install)
   - Start Command: yarn start (o npm start)
   - Environment Variables: pega las variables del archivo ".env" (con APP_URL="https://tu-app.onrender.com").
3. Agrega tu dominio (ej. tu-app.onrender.com) en Firebase Console -> Authentication -> Settings -> Authorized domains.
