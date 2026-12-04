# Rate&Rated Dating · Backend

API de Express con MongoDB y Mongoose. Copia `.env.example` a `.env`, establece un valor propio para `JWT_SECRET` y configura una instancia de MongoDB Atlas o un replica set local. Configura `CLIENT_URL` con el origen completo del frontend, sin barra final.

```sh
npm ci
npm run dev
npm test -- --runInBand
```

- [Verificación de identidad por Soporte](docs/verificacion-identidad-soporte.md)
- Comprobación de salud disponible en `GET /api/health`.
- Logs HTTP en JSON por stdout y errores internos por stderr.
- Cobertura local de Jest en `coverage/lcov-report/index.html`.
- [Resultados de pruebas de las unidades 3 y 4](docs/resultados-pruebas-unidades-3-4.md)
