# Resultados de pruebas · Unidades 3 y 4

Ejecución local del 3 de diciembre de 2026 con frontend y backend de RateM. Playwright usó Chrome, el frontend servido por Vite, Express y un replica set efímero de MongoDB. Se emplearon exclusivamente cuentas y ubicaciones de prueba.

| Comando | Resultado |
| --- | --- |
| Backend · `npm test -- --runInBand` | 31 suites y 294 pruebas aprobadas. Cobertura de líneas: 83.38 %. |
| Frontend · `npx vitest run` | 23 archivos, 248 pruebas aprobadas, 2 fallos esperados y 4 pendientes marcadas como `todo`. |
| Frontend · `npm run build` | Comprobación de tipos y compilación aprobadas. |
| Frontend · `RATEM_E2E_BROWSER=chrome npm run test:e2e` | 2 flujos aprobados. |

## Flujos de navegador

- Una persona sube el frente y el reverso de su documento, captura una selfie con cámara simulada y envía las fotos. Un moderador revisa las imágenes y aprueba desde Soporte. La cuenta puede entrar a la creación de su perfil.
- La pantalla de lugares muestra un lugar comunitario y genera su mapa de OpenStreetMap. Una propuesta nueva se envía a Soporte. Dos participantes confirman una cita por GPS. La primera reseña permanece privada hasta que ambos califican. El navegador muestra el texto con etiquetas HTML como texto literal.

## Regresiones de seguridad

Jest comprobó que el usuario común no decide verificaciones, que el webhook anterior devuelve 404 y que una decisión se registra con el estado de la cuenta. La API también rechaza claves de operadores de MongoDB y solicitudes de escritura con un origen ajeno. Las pruebas de salud comprueban encabezados de seguridad.

## Evidencia y reproducción

- Jest genera el reporte en `ratem-backend/coverage/lcov-report/index.html`.
- Playwright genera `Frontend/playwright-report/index.html` y las capturas de solicitud, decisión, asistencia y reseñas en `Frontend/test-results/`.
- El README del frontend incluye los comandos y cuentas efímeras para reproducir los flujos.

## Alcance de entrega

Los workflows y las plantillas de PR se encuentran en ambos repositorios. La ejecución local de Playwright cubre el navegador, la API y la base de datos. Quedan por verificar la ejecución en GitHub y las reglas remotas de protección y aprobación. El despliegue y el monitoreo externo corresponden al entorno publicado.
