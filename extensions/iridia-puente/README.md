# @iridia/extension-puente

Deja que la app de informes maneje el visor, embebido en un iframe, por `postMessage`.
El contrato (sobre, comandos, rangos, errores) es `PUENTE.md` del módulo `visor` de Ymir; acá no se repite.

## Cómo funciona

| Archivo | Qué hace |
|---|---|
| `src/contrato.ts` | tipos, presets y códigos de error |
| `src/validar.ts` | mapa cerrado de comandos, rangos y allowlist de orígenes |
| `src/puente.ts` | listener, cola de comandos, respuestas y eventos `listo` / `estado` / `error` |
| `src/visor.ts` | lo único que toca OHIF y Cornerstone |

- El modo `@iridia/mode-informe` llama a `iniciar` en su `onModeEnter` y a `detener` al salir (utility module
  `@iridia/extension-puente.utilityModule.puente`). OHIF llama al `onModeEnter` de **todas** las extensiones en
  todos los modos, por eso no alcanza con el hook de la extensión.
- `iridiaPuente.origenesPermitidos` en app-config: vacío = mismo origen. Si tiene algo, **reemplaza** al mismo
  origen. Sin comodines.
- Los comandos se atienden de a uno, en orden de llegada. La respuesta sale cuando el resultado ya está dibujado.
- `estado` sale solo con un corte realmente en pantalla: la app lo registra como revisado.
- Un error inesperado se contesta como `interno` sin detalle; el detalle queda en la consola del iframe.

## Desarrollo, build y tests

Node 24 y pnpm 12; desde la raíz. Orthanc en `127.0.0.1:8042` (DICOMweb en `/dicom-web`, sin auth).

```bash
pnpm install --frozen-lockfile
P="pnpm --filter @iridia/extension-puente"

$P run visor:dev      # dev server: http://localhost:3000/api/modules/visor/ohif/iridia-informe?StudyInstanceUIDs=<uid>
$P run visor:build    # build de producción en platform/app/dist
$P run visor:servir   # sirve ese build + proxy a Orthanc: http://localhost:3340/host?estudio=<uid>
$P run test:unit:ci   # validación y seguridad, sin navegador
$P run test:e2e       # Playwright contra el build ya hecho y el Orthanc local (estudio ACRIN)
```

`test:e2e` no compila: correr antes `visor:build`. Si falta el Chromium de esta versión de Playwright,
`CHROMIUM=/ruta/al/chrome` usa otro ya instalado.

## Producción

`docker build -f Dockerfile.iridia .` (en Railway, `RAILWAY_DOCKERFILE_PATH=Dockerfile.iridia`).
**No** definir la variable `APP_CONFIG` en el servicio: en runtime pisa `app-config.js` con su texto.
El nginx de la imagen no manda `X-Frame-Options`; `CSP_HEADER="frame-ancestors 'self'"` limita quién embebe.

Con el `Dockerfile` de OHIF también funciona (`--build-arg APP_CONFIG=config/iridia.js --build-arg
PUBLIC_URL=/api/modules/visor/ohif/`), pero su `init-service-worker.js` desregistra los service workers de
todo el origen, incluidos los de la app. `Dockerfile.iridia` lo deja vacío.

## Como runtime plugin en otro OHIF 3.14+

1. `pnpm --filter @iridia/extension-puente run build` y lo mismo con `@iridia/mode-informe`: cada uno deja
   `dist/index.umd.js`.
2. Publicarlos en `<PUBLIC_URL>plugins/@iridia/<paquete>/<versión>/index.umd.js`.
3. Declararlos en el app-config (ver `platform/docs/docs/deployment/runtime-plugins.md`):

```js
extensions: [
  '@ohif/extension-cornerstone',
  {
    packageName: '@iridia/extension-puente',
    importPath: '/plugins/@iridia/extension-puente/1.0.0/index.umd.js',
    globalName: '@iridia/extension-puente',
    coreVersionRange: '>=3.14.0-beta.0 <4',
  },
],
modes: [
  {
    packageName: '@iridia/mode-informe',
    importPath: '/plugins/@iridia/mode-informe/1.0.0/index.umd.js',
    globalName: '@iridia/mode-informe',
    coreVersionRange: '>=3.14.0-beta.0 <4',
  },
],
```

El UMD compila, pero esta forma de carga todavía no se probó en un OHIF ajeno. Un modo propio puede usar el
puente llamando a `iniciar({ servicesManager, commandsManager })` y `detener()`.
