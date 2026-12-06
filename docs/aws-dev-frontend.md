# Frontend con AWS dev

## Configuración

Usa `apps/web/.env.awsdev.local`, generado al desplegar el backend, o crea el archivo en tu
checkout con estos valores públicos.

```dotenv
VITE_API_URL=https://xiefp4qgk2.execute-api.us-east-2.amazonaws.com/dev/
VITE_PLAYER_MODE=anonymous
VITE_AWS_REGION=us-east-2
VITE_SHOW_DEV=true
```

El cliente necesita `VITE_API_URL` y `VITE_PLAYER_MODE`. La región se incluye como referencia.
`VITE_SHOW_DEV=true` habilita el panel de desarrollo en la compilación cuando la funcionalidad
`devAnalytics` está activa. Deja sin configurar `VITE_USER_POOL_ID`, `VITE_USER_POOL_CLIENT_ID`
y `VITE_DEV_USER`. Mantén `serverValidation` fuera de `VITE_FEATURES_OFF` para la analítica remota.
El cliente elimina la barra final de la URL base.

El backend permite los orígenes `http://localhost:5173` y
`https://snac-hunters-v0--*.web.app`, donde el comodín cubre el sufijo del canal. Usa localhost
en el puerto 5173 para probar. `127.0.0.1`, el puerto 4173 habitual de Vite Preview y el sitio
público `https://snac-hunters-v0.web.app` no coinciden con esa lista.

## Identidad y rutas

La web genera un UUID v4 con `crypto.randomUUID()`, lo guarda en `localStorage` bajo
`snac-hunters-player-id` y lo envía como `X-Player-Id`. Si el almacenamiento falla, lo
conserva en memoria durante la sesión de la página. La identidad es específica del perfil de
navegador y del origen. Cambiar de canal, usar otro perfil o borrar el almacenamiento puede
cambiar la identidad y el acceso a sus partidas. Trata el UUID como una credencial al portador.

| Método y ruta | Contrato |
| --- | --- |
| `GET /health` | Salud pública, sin identidad. |
| `POST /games` | Crea una partida con semilla del servidor. El cliente envía `{}`. |
| `GET /games` | Devuelve `{ games }` con los resúmenes del jugador. |
| `GET /games/{gameId}` | Recupera una partida propia con semilla, versión y acciones. |
| `POST /games/{gameId}/actions` | Recibe `{ expectedVersion, actions }`. Puede responder `409` por conflicto o `422` por jugada ilegal. |
| `POST /events` | Recibe `{ sessionId, events }` y devuelve `202` al aceptar el lote. |
| `GET /stats` | Devuelve estadísticas agregadas de todo dev. Cualquier identidad válida puede consultarlas. |

Todas las rutas admiten `OPTIONS` para preflight. Salvo salud y preflight, se requiere
`X-Player-Id`. La API devuelve `401` cuando falta o es inválido y `404` al pedir una partida
de otro jugador con la identidad propia.

## Compilación y prueba manual

Desde la raíz del repositorio, con Node.js 20 y pnpm 10, instala dependencias con
`pnpm install`. Usa el modo `awsdev` para cargar el archivo de variables.

```bash
pnpm --filter @snac-hunters/web dev --mode awsdev --port 5173 --strictPort
pnpm --filter @snac-hunters/web exec vite build --mode awsdev
```

El segundo comando genera `apps/web/dist` para que el responsable del frontend lo publique
en un canal autorizado. Repite estas comprobaciones en localhost y en la vista previa.

1. Inicia una partida de prueba y comprueba en **Network** que el preflight devuelve `204` con
   el origen esperado y que `POST /games` devuelve `201` desde el dominio de AWS.
2. Haz una jugada, espera la sincronización y recarga la página. Comprueba que se recupera la
   partida y que conserva su progreso.
3. Abre otro perfil de navegador en el mismo origen. Comprueba que no aparece la partida del
   primer perfil. Si el panel de desarrollo está habilitado, abre las estadísticas y confirma
   que su solicitud llega a `GET /stats`.

Las pruebas manuales de partidas y eventos escriben registros de prueba en dev.
