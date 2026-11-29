# Piloto privado de Inventario J&R en Contabo

Desplegado y verificado el 22 de noviembre de 2026.

## Acceso y alcance

- Usar [Inventario J&R Piloto](https://jarvis-vps.tail81424e.ts.net:9443/) desde Safari con Tailscale conectado. En iPhone se puede agregar a la pantalla de inicio.
- Cuentas de prueba: `supervisor-piloto` y `contador-piloto`. En el Mac, los PIN están en `ACCESO-PILOTO.local.txt`, un archivo local ignorado por Git.
- La supervisora abre y cierra el conteo, administra personas y descarga el reporte. Cada contador usa su propia cuenta.
- Usar datos ficticios durante el piloto. Hay un conteo cerrado de verificación llamado «Piloto — datos ficticios».

## Instalación activa

| Elemento | Configuración |
| --- | --- |
| VPS | Contabo de Jarvis, Ubuntu 24.04, alias SSH `Jarvis` |
| Capacidad medida el 22 de noviembre | 130 GiB de disco disponibles y 6 GiB de RAM disponibles antes de instalar |
| Código desplegado | `master` `1ca5c6e878dce001faf396d94fbd9e64990570b5` (PR #14 y #15), sin parches locales. API y web etiquetadas `1ca5c6e` y con el SHA completo. |
| Directorio y proyecto Compose | `/home/jarvis/inventario-jr-piloto`, `inventario-jr-piloto` |
| Contenedores | Node.js 22 para la API y Caddy para la web |
| Entrada | Tailscale Serve termina HTTPS privado en `:9443` hacia Caddy en `127.0.0.1:9400` |
| Rutas | PWA en `/`; Caddy pasa `/api/*` y `/socket.io/*` a la API |
| Base de datos | `data/stocktake.sqlite`, dedicada al piloto |
| Respaldos | Copia SQLite diaria a las 03:00 de Puerto Rico en `backups/`, con retención local de 30 días |

Se reutilizó el VPS y su red privada de Tailscale. El piloto no necesitó comprar un dominio, abrir puertos públicos ni contratar otro servidor. Los archivos de despliegue del piloto están en el directorio del VPS y en el workspace local de Codex bajo `contabo/piloto/`.

## Operación

Desde una sesión SSH en el VPS:

```bash
cd ~/inventario-jr-piloto
sudo docker compose ps
sudo docker compose logs --tail=50 api web
curl -fsS http://127.0.0.1:9400/api/health
tailscale serve status
systemctl list-timers inventario-jr-piloto-backup.timer
sudo systemctl start inventario-jr-piloto-backup.service
sudo journalctl -u inventario-jr-piloto-backup.service -n 20 --no-pager
```

Antes de una actualización, guardar una copia verificada y anotar el commit desplegado. Compilar el cliente con `VITE_API_URL` igual al origen HTTPS del piloto, con `:9443` y sin el sufijo `/api`. Usar el mismo origen para `CLIENT_ORIGIN`. Mantener la base fuera del código de cada versión y aplicar las migraciones al volumen existente.

El respaldo usa la API de copia de SQLite y pasa `PRAGMA integrity_check` antes de guardarse. Para ensayar una restauración, abrir una copia aparte y comprobar la integridad y el contenido. Para sustituir la base activa, detener la API, resguardar la base anterior junto con sus archivos WAL/SHM si existen y restaurar con permisos y versión compatibles. El respaldo actual se guarda en el mismo VPS.

Para retirar el piloto, deshabilitar solo su temporizador y su entrada de Tailscale en `:9443`. Detener su proyecto Compose desde su directorio y conservar `data/` y `backups/` si deben poder recuperarse.

## Actualización a master 1ca5c6e

El 29 de noviembre de 2026 se actualizaron ambos contenedores desde `4875f40`
a `master` `1ca5c6e878dce001faf396d94fbd9e64990570b5` (PR #14 y #15), **sin
parches locales encima**: el PR #15 subió a GitHub las correcciones que antes
solo estaban en el servidor (conteos borrados sin conexión, un solo
identificador por lectura y el enlace de escaneos sin producto al importar).
Desde esta versión el piloto y `master` coinciden.

- Copia previa `backups/stocktake-20261129T204047Z.sqlite`. Copia de
  recuperación `backups/stocktake-20261129T204407Z.sqlite`, tomada con la API
  detenida. Ambas con `integrity_check=ok` y un supervisor activo.
- Lint (0 errores, 2 avisos), tipos y 132 pruebas pasaron en un contenedor desechable.
- Sin migraciones nuevas; el migrador se ejecutó sobre la base existente.
- `/api/health` respondió por `127.0.0.1:9400` y por HTTPS, la página cargó y
  ambas cuentas iniciaron sesión con su rol. Los registros muestran la
  autorización como `[oculto]`. El temporizador de respaldo sigue activo.
- Reversión: `verificacion/actualizar.sh` y `compose.override.anterior.yaml`
  en `~/inventario-jr-release-1ca5c6e`; las imágenes `4875f40` se conservaron.

## Actualización a master 58b2688

El 29 de noviembre de 2026 se actualizaron ambos contenedores desde
`263db79` a `4875f405fdbc799a821bdd96f27673d8966ce195` (etiqueta `4875f40`),
que es `master` `58b2688` (PR #14, panel del líder) más las mismas
correcciones del piloto de `263db79`: conteos borrados sin conexión
(`session:deleted` y limpieza de la caché) y un solo identificador por
lectura en `ScanPage`. El único conflicto fue la ruta `DELETE /:id` junto a
la nueva `GET /:id/summary`; se conservaron ambas. El parche
`correcciones-no-aplicadas.patch` se copió sin aplicar a
`~/inventario-jr-release-58b2688-correcciones/verificacion/`.

- Copia previa `backups/stocktake-20261129T203008Z.sqlite`. Copia de
  recuperación `backups/stocktake-20261129T203154Z.sqlite`, tomada con la API
  detenida. Ambas con `integrity_check=ok` y un supervisor activo.
- Lint (0 errores, 2 avisos), tipos y 131 pruebas pasaron en un contenedor desechable.
- Sin migraciones nuevas; el migrador se ejecutó sobre la base existente.
- `/api/health` respondió por `127.0.0.1:9400` y por HTTPS y la página cargó.
  `/api/sessions/overview` devuelve 401 sin sesión, 200 a la supervisora y
  403 al contador. Ambas cuentas iniciaron sesión.
- Reversión: `verificacion/actualizar.sh` y `compose.override.anterior.yaml`
  en el directorio de la versión; las imágenes `263db79…` se conservaron.

## Actualización a master 673f05c

El 29 de noviembre de 2026 se actualizaron ambos contenedores desde
`1a58d90` a `263db7959752f79dc30f19f83b7d426e29901ece`, que es `master`
`673f05c` (PR #13) más las correcciones del piloto que master no cubre:
conteos borrados sin conexión (evento `session:deleted` y limpieza de la
caché del teléfono) y un solo identificador por lectura en `ScanPage`.
Se tomó de master el ocultamiento del token en los registros, el doble
toque en Guardar y los decimales del CSV. No se aplicó la reasignación de
escaneos sin producto al importar el archivo porque choca con el nuevo
importador; quedó como `verificacion/correcciones-no-aplicadas.patch` en
`~/inventario-jr-release-673f05c-correcciones`.

- Copia previa `backups/stocktake-20261129T182405Z.sqlite`. Copia de
  recuperación `backups/stocktake-20261129T182808Z.sqlite`, tomada con la API
  detenida. Ambas devolvieron `integrity_check=ok` y un supervisor activo.
- Lint (0 errores, 2 avisos), tipos y 123 pruebas pasaron en un contenedor desechable.
- Sin migraciones nuevas; el migrador se ejecutó sobre la base existente.
- `/api/health` respondió por `127.0.0.1:9400` y por HTTPS, la página cargó y
  ambas cuentas iniciaron sesión. Los registros muestran la autorización como
  `[oculto]`. El temporizador de respaldo sigue activo.
- Reversión: Compose anterior en `verificacion/compose.override.anterior.yaml`;
  las imágenes `1a58d90…` se conservaron.

## Actualización a master da76a64

El 22 de noviembre de 2026 se actualizaron ambos contenedores desde
`3519b92-correcciones` a `1a58d90a2d4176c3d86312fb4e67f6a3f6536ada`. Ese commit
es `master` `da76a64` (PR #9 a #12) con las correcciones del piloto aplicadas
encima, para no perderlas. Solo `contexto/ESTADO.md` tuvo conflicto; el código
se combinó sin conflictos. Directorio de la versión:
`~/inventario-jr-release-da76a64-correcciones`. El cliente se construyó con
`VITE_API_URL` igual al origen HTTPS del piloto, sin `/api`.

- Copia previa `backups/stocktake-20261122T205301Z.sqlite`. Copia de
  recuperación `backups/stocktake-20261122T205722Z.sqlite`, tomada con la API
  detenida. Ambas devolvieron `integrity_check=ok` y un supervisor activo.
- Pasaron la compilación, lint (0 errores, 2 avisos), comprobación de tipos y
  114 pruebas en un contenedor desechable.
- El migrador de producción se ejecutó sobre `data/stocktake.sqlite`; la base
  mantuvo su integridad, `0004_expected_cost` y un supervisor activo.
- La página y `/api/health` respondieron por HTTPS y ambas cuentas del piloto
  iniciaron sesión. Los registros siguen ocultando la autorización.
- Activación y reversión: `verificacion/actualizar.sh` dentro del directorio de
  la versión, con el Compose anterior en `compose.override.anterior.yaml`.
  Las imágenes `3519b92-correcciones` y los directorios anteriores se
  conservaron.

## Actualización a 3519b92

El 22 de noviembre de 2026 se actualizaron ambos contenedores desde
`auditoria-af0aca2` a `3519b92-correcciones`. La rama local
`codex/piloto-3519b92-correcciones` conserva el código aplicado sobre
`master`. El cliente se construyó con el origen HTTPS del piloto en
`VITE_API_URL`, igual a `CLIENT_ORIGIN` y sin el sufijo `/api`.

- Copia previa `backups/stocktake-20261122T203228Z.sqlite`, validada antes de
  preparar la versión. Copia de recuperación `backups/stocktake-20261122T203745Z.sqlite`,
  tomada con la API detenida. Ambas devolvieron `integrity_check=ok`.
- El migrador de producción se ejecutó en el contenedor de la API sobre
  `data/stocktake.sqlite`. La migración `0004_expected_cost` ya estaba registrada.
  La base mantuvo su integridad y un supervisor activo.
- Pasaron la compilación, lint, comprobación de tipos y 110 pruebas. Se
  comprobó con datos ficticios que los registros ocultan la autorización
  y las cookies. La página y `/api/health` respondieron por HTTPS y ambas
  cuentas del piloto iniciaron sesión.
- El procedimiento de activación y reversión está en
  `~/inventario-jr-release-3519b92-correcciones/verificacion/actualizar.sh`.
  En ese mismo directorio quedó el Compose anterior
  (`compose.override.anterior.yaml`). La reversión usa ese Compose y la
  copia tomada con la API detenida, después de apartar la base y sus
  archivos auxiliares. Las imágenes `auditoria-af0aca2` se conservaron.

## Revisión de master y respaldo

El 22 de noviembre de 2026 se comparó el commit de las dos imágenes activas
con GitHub. Ambos ya usaban como base el último `master` (`3519b92`).
Se mantuvo `3519b92-correcciones` en servicio y se verificaron la página y
la API por HTTPS. El respaldo manual `backups/stocktake-20261122T204936Z.sqlite`
devolvió `integrity_check=ok`, con `0004_expected_cost` registrada y un
supervisor activo. El temporizador de respaldos estaba activo.

## Importación y apertura automática del reporte

Activa el 22 de noviembre de 2026 sobre la base `17e32e9`, con las imágenes
`inventario-jr-piloto-api:importacion-csv-reporte` e
`inventario-jr-piloto-web:importacion-csv-reporte`. Reconoce
`cantidad_sistema` como cantidad esperada y `costo_unitario_usd` como costo.
Admite coma, punto y coma y tabulación. Cuando hace falta elegir la columna
de cantidad, la primera solicitud no escribe en el catálogo. Si la importación
guarda cantidades sin errores de filas, abre el reporte del mismo conteo.

Pasaron 102 pruebas automatizadas. Se verificó la página y la salud de la API
por HTTPS. La base sigue en el mismo volumen, sin migraciones adicionales.
Copia verificada previa al cambio: `stocktake-20261122T182316Z.sqlite`.
El Compose anterior está en `compose.override.anterior.yaml` dentro del
directorio de código apuntado por el Compose activo.
El código está en la rama local `codex/importacion-csv-reporte`.

## Reiniciar el escáner

El escáner ofrece «Reiniciar cámara» cuando está esperando una lectura y
«Escanear de nuevo» después de detectar un código. El segundo botón descarta
la lectura pendiente sin guardarla. Ambos reabren la cámara después de que
se libera el flujo anterior.

La primera versión con esos controles fue `inventario-jr-piloto-web:reiniciar-escaner`.
Pasaron 38 pruebas del cliente, incluida la espera al cerrar la cámara antes
de reiniciar. Se verificaron por HTTPS la nueva web y la API, que sigue
ejecutándose en su contenedor anterior.

## Borrado confirmado desde Conteos

Se desplegó inicialmente en API y web con la etiqueta `borrar-confirmado` sobre la base
`17e32e9`. Los supervisores pueden borrar borradores, conteos en curso y
cerrados. La pantalla muestra una confirmación por nombre y advierte que
se eliminan el reporte, las cantidades esperadas y los escaneos. El
catálogo se conserva. La API requiere `?confirm=true` para los conteos
iniciados o cerrados.

Pasaron 104 pruebas automatizadas en entornos desechables. Se verificaron
la web y la API por HTTPS. Antes del despliegue se verificó la copia SQLite
`stocktake-20261122T200350Z.sqlite`. No se borraron conteos del piloto
durante la actualización. La configuración anterior de Compose se guardó
en el directorio de la versión como `compose.override.anterior.yaml`.

## Verificaciones y pendientes

- Verificado por HTTPS: interfaz, service worker, API y negociación WebSocket.
- Verificado con datos ficticios: acceso con ambos roles, reenvío de un escaneo por lotes sin duplicarlo, cierre por supervisora y exportación Excel.
- Verificado: temporizador habilitado y copia SQLite legible con el conteo ficticio cerrado.
- Pendiente en dos iPhones: instalar la PWA, iniciar sesión con conexión, comprobar cámara, activar modo avión, escanear, cerrar y reabrir la PWA, recuperar la conexión y comprobar que llegan las cantidades una sola vez. Después cerrar el conteo y comparar Excel y CSV.
- La compilación informó dos avisos moderados en el árbol de dependencias de producción después de retirar las dependencias de desarrollo. Revisarlos antes de ampliar el uso.
- Pendiente de producción: resolver los hallazgos pendientes del piloto y definir un destino externo para los respaldos.
