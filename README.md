# SNAC Hunters

Vertical slice single-player del juego de mesa **"Attack of the SNACs"** (Pieland Games).
Equipo 13 — Full Stack Workshop. Zona cubierta: **Sherbet Forest**.

---

## Descripción

SNAC Hunters es el prototipo digital del mecánico de combate del juego de mesa original. El jugador lanza dados y los asigna a los slots de los monstruos de Sherbet Forest para derrotarlos, estudiarlos o huir de ellos. Toda la lógica del juego reside en `packages/engine` — un paquete TypeScript puro, sin I/O, reutilizable tanto en el cliente como en el servidor.

---

## Estructura del repositorio

```
snac-hunters/
├── apps/
│   ├── api/        # Lambda + API Gateway REST
│   └── web/        # React + Vite SPA (Tailwind, Zustand, Framer Motion)
├── config/         # JSON de configuración del juego + schemas Zod
├── docs/           # Decisiones de diseño consolidadas
├── infra/          # Infraestructura AWS CDK (TypeScript, us-east-2)
└── packages/
    └── engine/     # Reglas del juego — TypeScript puro, sin UI ni I/O
```

La regla de capas es: **la UI nunca calcula reglas**; siempre delega al engine. El servidor re-simula seed + acciones con el mismo engine para no confiar en el cliente.

---

## Requisitos previos

- **Node.js** `>=20` (ver `.nvmrc`)
- **pnpm** `>=10`

```bash
# Instalar la versión correcta de Node con nvm
nvm use

# Instalar pnpm si no está disponible
npm install -g pnpm@10
```

---

## Instalación

```bash
pnpm install
```

---

## Comandos de desarrollo

| Comando           | Descripción                                         |
|-------------------|-----------------------------------------------------|
| `pnpm lint`       | Ejecuta ESLint en todos los paquetes                |
| `pnpm typecheck`  | Comprueba tipos TypeScript en todos los paquetes    |
| `pnpm test`       | Ejecuta los tests de todos los paquetes con Vitest  |
| `pnpm build`      | Compila todos los paquetes                          |
| `pnpm format`     | Formatea el código con Prettier                     |

---

## Correr la demo en local

Se necesitan dos terminales:

```bash
# 1) API local: mismo router que la Lambda, con almacenamiento en memoria → http://localhost:3001
pnpm --filter @snac-hunters/api dev

# 2) Frontend → http://localhost:5173 (también se puede abrir desde el celular en la misma red)
pnpm --filter @snac-hunters/web dev
```

Sin variables de entorno de identidad, el juego guarda las partidas en este dispositivo. Para usar
el backend desplegado, sigue la [guía del frontend con AWS dev](docs/aws-dev-frontend.md).

## Infraestructura AWS

```bash
pnpm aws:synth
pnpm aws:diff --method template
pnpm aws:deploy -c auth=false -c hosting=false   # node infra/scripts/deploy.mjs dev
```

El despliegue de dev requiere el perfil `snac-hunters`, la región `us-east-2` y autorización de
escritura en el proyecto `008093100791`. CDK escribe `infra/cdk-outputs.json` y, si termina
correctamente, el script genera `apps/web/.env.awsdev.local`.

| Recurso | Servicio AWS |
|---------|--------------|
| SPA React | Firebase Hosting para las vistas previas |
| API REST | API Gateway, stage `dev`, identidad anónima mediante `X-Player-Id` |
| Lógica / validación | Lambda Node.js 22 (ejecuta el mismo `packages/engine`) |
| Partidas y analítica | DynamoDB (single-table, on-demand) |

## Producción en AWS

### Juego publicado

La [web pública](https://prod.d2ghjeih73rwev.amplifyapp.com/) se publica manualmente en
Amplify Hosting, rama de hosting `prod`. El backend corre en API Gateway, Lambda y DynamoDB.
CDK lo administra en el stack de CloudFormation `SnacHunters-prod` de la cuenta principal
en `us-east-2`, con `-c stage=prod -c hosting=false` y
`-c allowedOrigins=https://prod.d2ghjeih73rwev.amplifyapp.com`.

### Respaldo en la cuenta del cliente

La aplicación `snac-hunters-standby` de Amplify Gen 3 queda preparada para publicar la web
cuando el cliente lo solicite. Mientras siga sin publicar, la consola de Amplify no mostrará
un dominio ni un despliegue de producción. El backend se consulta en CloudFormation, en el
stack `SnacHunters-prod` de la **cuenta del cliente**. Tiene su propia tabla de partidas.

La [guía de activación](ACTIVACION.txt) explica cómo verificar la cuenta, compilar la web,
habilitar la API y probar el juego. El respaldo no sincroniza datos de la cuenta principal.

### Opción de despliegue con S3 y CloudFront

Los comandos siguientes crean o actualizan la web en S3 y CloudFront junto con el backend
en el mismo stack. No los uses para actualizar la web de Amplify ni para activar el respaldo.

```bash
# Con el perfil de la cuenta del proyecto y la sesión iniciada (aws login)
pnpm aws:deploy:prod                                   # API + web
pnpm aws:deploy:prod -c alarmEmail=correo@dominio.com  # además, alarmas y presupuesto por correo
pnpm aws:smoke:prod                                    # prueba de humo, solo lecturas
```

- La primera vez el script hace dos pasadas: crea la API, compila la web con su URL
  (`apps/web/.env.awsprod.local`, generado) y la sube. Después basta una pasada.
- CDK escribe las salidas en `infra/cdk-outputs.prod.json`: `WebUrl` es la dirección pública del juego.
- Identidad anónima (`X-Player-Id`), igual que en dev. El panel DEV no aparece en este build.
- CORS solo acepta el dominio de CloudFront de la propia web.
- `GET /stats` exige credenciales de AWS (IAM, petición firmada con SigV4): no es pública.
- Alarmas de CloudWatch: errores y throttling de la Lambda, errores 5xx y latencia p90 de la API.
  Con `-c alarmEmail=...` llegan por correo (hay que confirmar la suscripción) y se crea un
  presupuesto mensual (`-c budgetUsd=10` por defecto) que avisa al 80 % del gasto real y al 100 %
  del pronosticado.
- La tabla de DynamoDB, el bucket y los logs se conservan aunque se borre el stack (`RETAIN`);
  la tabla tiene protección contra borrado y recuperación a un punto en el tiempo (35 días).
- El bucket guarda las versiones anteriores de la web durante 30 días para poder volver atrás.

## Versión de prueba para el cliente (Firebase Hosting)

La V0 está publicada en **https://snac-hunters-v0.web.app** (proyecto `snac-hunters-v0`, plan gratuito Spark).

```bash
pnpm deploy:firebase   # build con --mode firebase + firebase deploy --only hosting
```

- El plan Spark solo sirve archivos estáticos, así que este build no usa la API: `apps/web/.env.firebase` apaga `serverValidation` con `VITE_FEATURES_OFF`, sin tocar `config/game.json`, que comparte con la Lambda.
- El juego corre completo en el navegador y guarda la partida en el dispositivo (IndexedDB, con respaldo en `localStorage`).
- La página se sirve con `Cache-Control: no-cache`, así que cada deploy llega al cliente al recargar.
- Requiere el CLI de Firebase con sesión iniciada (`firebase login`).

---

## Paquetes

| Paquete              | Descripción                                                                 |
|----------------------|-----------------------------------------------------------------------------|
| `packages/engine`    | Reglas del juego en TypeScript puro. Sin React, sin AWS, sin I/O de Node.  |
| `apps/web`           | Interfaz de usuario: React + Vite + Tailwind + Zustand + Framer Motion.    |
| `apps/api`           | Backend serverless: Lambda + API Gateway REST.                            |
| `infra`              | Infraestructura como código: AWS CDK TypeScript, región `us-east-2`.       |
| `config`             | Valores de configuración del juego (JSON) validados con Zod.               |

---

## Testing

Los tests del engine se ejecutan con **Vitest** y requieren una cobertura mínima del **90 %** en líneas, ramas, funciones y sentencias. Las pruebas de propiedades usan **fast-check**.

```bash
# Correr solo los tests del engine con cobertura
cd packages/engine && pnpm test
```

---

## Licencia

Proyecto académico — Full Stack Workshop, Equipo 13.
