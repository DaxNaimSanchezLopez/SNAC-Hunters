# Respaldo de SNAC Hunters en Amplify Gen 3

El respaldo vive en la rama `feat/amplify-gen3-fullstack`. El destino es
`snac-hunters-standby` en la cuenta del cliente `020076478830`, en Ohio
(`us-east-2`). El trabajo local no publica el juego. Mantener sin despliegue
mientras el cliente quiera el sitio apagado.

## Cómo funciona

- Vite compila la misma aplicación React de `apps/web`. Next.js sirve la página
  de inicio y las rutas `/api` en el mismo dominio. El navegador desconoce la
  dirección del backend de Amplify y usa el identificador anónimo del jugador.
- Las rutas llaman a `handleRequest` de `apps/api` y al motor compartido. El
  servidor reproduce las acciones y calcula el puntaje. `/api/stats` devuelve 403.
- `AmplifyStore` usa la URL `AMPLIFY_BACKEND_URL` que inyecta Amplify y el
  rol del servidor. Las tablas `games` y `game_events` tienen seguridad por fila.
  Las advertencias `no_api_grant` son esperadas. No conceder permisos directos
  a los roles de navegador `anon` o `authenticated`.
- El juego sigue sin cuentas. Se desactiva el registro por correo y contraseña.
  Quien conozca el identificador anónimo podrá acceder a las partidas de ese
  navegador. No mostrarlo en tablas públicas ni en los registros.
- Esta versión funciona sin el stack de CDK, API Gateway ni DynamoDB de V1.
  No ejecutar `pnpm aws:deploy:prod` ni el procedimiento del respaldo híbrido
  para activar Gen 3.

## Prueba local del juego completo

Se requieren Node 24 para el adaptador, pnpm 10, AWS CLI v2 con
`aws amplifygen3` y Docker o Finch. El archivo `.nvmrc` conserva Node 20 para
las pruebas de V1. Ejecutar desde la raíz y usar una copia de trabajo exclusiva.

```bash
nvm use 24
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm standby:build
aws amplifygen3 local run --region us-east-2
```

La CLI levanta el backend local, aplica las migraciones y pasa la URL al servidor.
En una segunda terminal, desde la misma carpeta y usando Node 24, ejecutar
`pnpm standby:smoke`. Si la CLI seleccionó otro puerto para la web, usar
`PORT=3002 pnpm standby:smoke` con el puerto indicado. La prueba escribe
partidas y eventos sintéticos únicamente en el entorno local. Comprueba la
web, el acceso anónimo, el aislamiento, las escrituras simultáneas, los
reintentos y el cierre de estadísticas. Debe terminar en «Todo OK».

Detener el servidor con Ctrl+C y el backend con
`aws amplifygen3 local stop --region us-east-2`. El almacenamiento local se
conserva. No compartir `.secrets/`, `amplify.local.json`, archivos de entorno
ni directorios de compilación.

### Fedora con Podman y SELinux

Para las pruebas de esta rama se usó el socket de Podman del usuario y se
permitió al contenedor leer exclusivamente los archivos de configuración y
migraciones del proyecto. En una copia de trabajo que tenga la etiqueta
`user_home_t`, comprobar las etiquetas antes de iniciar y restaurarlas
después de detener el emulador. No cambiar etiquetas de la carpeta personal
ni de archivos con credenciales.

```bash
export DOCKER_HOST="unix:///run/user/$(id -u)/podman/podman.sock"
ls -Zd amplify.jsonc migrations migrations/*.sql
# Si SELinux bloquea estas rutas y su tipo original es user_home_t
chcon -t container_file_t amplify.jsonc migrations migrations/*.sql
aws amplifygen3 local run --region us-east-2
# Tras las pruebas y Ctrl+C
aws amplifygen3 local stop --region us-east-2
chcon -t user_home_t amplify.jsonc migrations migrations/*.sql
```

## Activación por el responsable de la cuenta

1. Confirmar con el cliente el entorno y la visibilidad. Un enlace de
   `preview` también puede ser público. Para ensayos privados, configurar
   y verificar primero el control de acceso de Amplify. Si se requiere que
   no haya servicio disponible, conservar el paquete sin publicar.
2. Revisar la sesión desde una terminal con el perfil del cliente. Si la
   cuenta no coincide, detenerse.

   ```bash
   export AWS_PROFILE=snac-hunters-standby
   export AWS_REGION=us-east-2 AWS_DEFAULT_REGION=us-east-2
   aws sts get-caller-identity --query Account --output text
   aws amplifygen3 app get --app snac-hunters-standby
   ```

3. Cuando se autorice la publicación, desplegar desde la raíz con
   `aws amplifygen3 deploy --app snac-hunters-standby --env preview`.
   Amplify aplica las migraciones de `migrations/` y compila web y servidor.
   El ZIP estático de V1 no incluye las rutas ni la base de datos.
4. Verificar la portada, `/api/health`, el 403 en `/api/stats` y la recuperación
   de una partida en el mismo navegador. Confirmar también que otra ventana
   privada no ve esa partida. Revisar el consumo y las alertas de la cuenta.
5. Solo para el lanzamiento aprobado, repetir el despliegue con
   `--env production` y verificar el dominio definitivo. Cada entorno tiene
   sus propios datos. Conservar V1 hasta verificar el traspaso y recibir
   autorización para retirar recursos.

## Datos y alcance

La migración crea tablas vacías. No copia partidas de DynamoDB ni sincroniza
datos entre cuentas. El identificador anónimo está ligado al almacenamiento
del navegador en cada dominio. Para conservar partidas al cambiar de dominio
hay que acordar y probar tanto la importación como la recuperación de esa
identidad. Un ranking global queda fuera de esta versión.

[Backend de Amplify](https://docs.aws.amazon.com/amplify/latest/userguide/deploy-backend.html)
· [Código de servidor](https://docs.aws.amazon.com/amplify/latest/userguide/backend-server-code.html)
· [Adaptador para Next.js](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-amplify-support.html)
