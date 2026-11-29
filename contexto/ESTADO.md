# Estado del proyecto

_Última actualización: 2026-11-29 (fase 2: delegación por áreas)_

## Objetivo

App para el **inventario físico anual de la farmacia J&R**. Varias personas cuentan a la
vez con iPhone (Safari, como app instalada), de noche y a veces sin Wi-Fi. Si la farmacia
ya tiene inventario, el cliente entrega un archivo (UPC, nombre, cantidad, costo); se sube,
se cuenta y sale un reporte de diferencias. Si no hay archivo, solo se cuenta.

Base: fork de `ColterPan/Barcode-Stocktake-App` (MIT) en `josueo07/Barcode-Stocktake-App`.

## Construido

| Qué | Dónde | PR |
| --- | --- | --- |
| Dependencias al día, sin alertas de seguridad (multer 2, zod 4, exceljs, etc.) | todo | #1 ✅ |
| Login por persona con PIN; roles **supervisor** y **contador**; bloqueo tras 5 intentos | `server/src/services/auth.service.ts`, `client/src/auth/` | #1 ✅ |
| Usuarios: el supervisor los crea y desactiva; comando `user:create` | `server/src/routes/users.routes.ts` | #1 ✅ |
| El servidor controla el cierre: borrador → en curso → cerrado; escaneos tardíos quedan aparte para que el supervisor los acepte | `server/src/services/scan.service.ts` | #2 ✅ |
| Reabrir la app sin Wi-Fi; cola de escaneos en el teléfono; cada escaneo se envía con el login de quien lo hizo | `client/src/db/offlineQueue.ts`, `client/src/hooks/useOfflineSync.ts` | #3 ✅ |
| App en español y diseño para teléfono | `client/` | #4 ✅ |
| Al escanear: cantidad; costo (opción por conteo); lote y expiración (casilla opcional) | `client/src/components/scanner/ScanEntryPanel.tsx` | #4 |
| Importar el archivo del cliente en Excel o CSV (UPC, nombre, cantidad, costo; SKU opcional; encabezados en español o inglés) | `server/src/services/csvImport.service.ts` | #4 |
| Crear producto al momento si no está en el archivo | `ScanEntryPanel.tsx`, `scan.service.ts` | #4 |
| Códigos cuadran aunque cambien los ceros al inicio (UPC-A / EAN-13) | `findProductByBarcode` en `scan.service.ts` | #4 |
| Reporte de diferencias en unidades y dinero, resumen de faltantes/sobrantes, filtro "solo diferencias" | `server/src/services/varianceReport.service.ts`, `client/src/components/report/` | #4 |
| Descargar reporte en Excel (hojas Diferencias y Detalle) o CSV | mismo | #4 |
| Carpeta `contexto/` con actualización automática del historial | `contexto/`, `.github/workflows/` | #4 |
| Diseño estilo iPhone con toque **Liquid Glass**: vidrio translúcido con desenfoque y brillo, barra superior flotante, botones en cápsula, control segmentado, modo oscuro; vuelve a sólido si el iPhone pide menos transparencia | `client/src/styles/index.css`, `client/src/AppShell.tsx` | #5 |
| **Un solo supervisor** y varios contadores (el servidor rechaza un segundo supervisor) | `assertNoOtherSupervisor` en `auth.service.ts` | #5 |
| Perfil de cada persona: nombre, rol, actividad (escaneos, unidades, conteos), cambiar su PIN, cerrar sesión | `client/src/pages/ProfilePage.tsx`, `/api/auth/me*` | #5 |
| Pantalla Personas: supervisor arriba, lista de contadores, añadir contador | `client/src/pages/UsersPage.tsx` | #5 |
| **Panel del líder (supervisor)**. Inicio: conteos por estado, accesos rápidos (Nuevo conteo, Escanear, Reporte, Personas), «Continuar trabajando» con avance real, buscador y filtros. Resumen de cada conteo: % de productos contados, ritmo de la última hora, alertas (tardíos, códigos sin nombre, fuera del archivo, nadie escaneando 15 min, cerrado con productos sin contar), cuadran/faltan/sobran/sin contar, diferencia en $, mayores diferencias, pendientes de contar y avance por contador. Conteo en vivo con buscador y filtros. El contador ve un acceso directo a Escanear | `client/src/pages/SessionListPage.tsx`, `client/src/components/dashboard/SessionInsightsPanel.tsx`, `server/src/services/insights.service.ts` (`/api/sessions/overview`, `/api/sessions/:id/summary`) | este PR |

## Inicio de Inventario JR 2.0

La ruta `/` presenta la nueva portada por rol en claro y oscuro. El supervisor puede
crear, importar, verificar diferencias, comparar totales físicos de dos cierres,
revisar escaneos tardíos y abrir el equipo. El contador puede reanudar directamente
su última auditoría activa en este dispositivo. `/inventarios` conserva el listado,
filtros y borrado con confirmación. El buscador consulta nombres de inventarios en
memoria y hasta cinco sugerencias de catálogo por nombre, SKU o código con conexión.
Componentes principales en `HomePage.tsx`, `components/home/` y `styles/inventory.css`.

Falta de la portada: probarla en un iPhone físico y medir el rendimiento.

Otro trabajo de Codex que sigue fuera de `master`: un prototipo de **conteo rápido**
(+1 por lectura y deshacer el último registro, rama local `codex/inventario-jr-2-conteo`
en el Mac, unas 1,500 líneas, probado solo en local y 7 commits detrás). No se integró
porque es un prototipo; hay que decidir si se adopta.

## Delegación por áreas (fase 2 de JR 2.0)

El líder divide cada auditoría en áreas con nombres de la tienda (Pasillo 1, Nevera…) y
da cada una a un responsable. Pantalla **Áreas** del conteo (`/sessions/:id/areas`):

- Líder: crear, renombrar, asignar y reasignar responsable, ver avance (terminadas, en
  curso, sin empezar, en reconteo, por revisar), quién contó cada área, pedir reconteo
  (con nota y, si quiere, otro responsable), reabrir, marcar terminada, borrar un área
  sin lecturas e historial de cada área. Lista de **lecturas por revisar** con
  «Mantener» o «Excluir».
- Empleado: **Mis áreas** (solo las suyas, también sin conexión con la última copia del
  teléfono), «Escanear en …», lecturas sin enviar del teléfono y «Marcar terminada».
  Escanear pide el área si tiene varias. La portada lleva al empleado a «Mis áreas».
- Cada escaneo guarda autor, área y ronda (`scan_events.area_id`, `area_round`). Un
  reconteo abre una ronda nueva: las lecturas anteriores quedan guardadas pero
  `excluded` (no cuentan). Reporte, conteo en vivo, resumen y Excel cuentan solo lecturas
  no tardías y no excluidas. El Excel «Detalle de escaneos» añade Área, Ronda y Estado.
- El servidor protege los permisos: solo el líder administra áreas y revisa; un empleado
  solo ve sus áreas, solo termina las suyas y no puede escanear en un área que nunca fue
  suya (403). Una lectura hecha antes de una reasignación, después de terminar el área,
  de una ronda sustituida o sin área se **conserva** y queda marcada para el líder
  (`review_reason`). Reintentos: el mismo `clientScanId` da un solo registro.
- Conteos y escaneos anteriores a las áreas siguen igual (sin área, sin marca).
- Migración aditiva `0005_areas` (tablas `session_areas`, `area_events`; columnas nuevas
  en `scan_events`). Probada sobre una copia de desarrollo con datos de la versión
  anterior: conserva escaneos y totales, `integrity_check` ok. **No aplicada en el piloto.**
- Código: `server/src/services/area.service.ts`, `server/src/routes/areas.routes.ts`,
  `client/src/pages/AreasPage.tsx`, `client/src/api/areas.ts`, `client/src/styles/areas.css`.
  Pruebas: `server/tests/integration/areas.test.ts` (líder + dos empleados, mismo producto
  en dos áreas, desconexión, reasignación, reconteo, reconexión),
  `migrationAreas.test.ts`, `client/tests/integration/AreasPage.test.tsx`.

Falta de esta fase: prueba en iPhone físico; decidir si el prototipo de conteo rápido
(fase 3) se adopta. Los roles siguen siendo supervisor (líder) y contador (empleado);
administrador es de la fase 4.

## Piloto activo en Contabo

El piloto privado usa el VPS de Jarvis, Node.js 22 en Docker Compose, Caddy,
HTTPS por Tailscale y copias diarias de SQLite. El 22 de noviembre se actualizó
desde la base `69e02f8` hasta `17e32e983bd2f708625ec4143d640a8940b9dafb`
de `master`, con los PR #3, #4 y #5 integrados.

Se ejecutó el migrador de producción sobre la base existente.
`0004_expected_cost` ya estaba registrada y se verificó la columna de costo
esperado. Pasaron las comprobaciones de integridad, HTTPS, salud de la API y
acceso de ambos roles. Quedó un supervisor activo. La
[guía del piloto](PILOTO-CONTABO.md#actualización-a-master-del-22-de-noviembre-de-2026)
registra las copias previas y el procedimiento de recuperación.

Se confirmó la lectura de un código de barras físico en un iPhone 16 Pro Max
con la versión del piloto. Sigue pendiente la prueba con dos teléfonos y modo
avión.

El ajuste de importación está activo en el piloto sobre la base `17e32e9`.
Reconoce los encabezados de la farmacia, admite CSV con
coma, punto y coma o tabulación, y abre Reporte si guardó cantidades sin
errores. Si falta una columna de cantidad clara, pide elegirla.

El escáner permite reiniciar la cámara y repetir una lectura descartando
el código pendiente sin guardarlo.

En Conteos, el supervisor puede borrar borradores, conteos en curso y cerrados.
La confirmación muestra el nombre y avisa que se eliminarán sus datos y reporte.

## Revisión del 22 de noviembre

Arreglado:
- Anular un escaneo solo afecta al conteo de la dirección usada (antes se podía
  borrar un escaneo de un conteo cerrado a través de otro conteo abierto).
- El código escaneado se recorta y se limita a 64 caracteres; uno vacío se rechaza.
- El total «Último confirmado» suma todas las formas del código del mismo
  producto (con o sin cero al inicio).
- Si un conteo se borra con escaneos pendientes en un teléfono, esos escaneos
  quedan como «Error» en vez de reintentarse para siempre.
- Conteo en vivo: el nombre del producto va primero; mensajes en español.
- La cámara lee los UPC-A como EAN-13 con un 0 delante («0801108110031»). Ahora la
  app muestra los 12 dígitos impresos («801108110031»). El servidor ya encontraba
  el producto con cualquiera de las dos formas.
- Al importar, un UPC escrito con espacios o guiones («8 01108 11003 1») se guarda
  sin ellos; un código en notación científica de Excel («8.01108E+11») se rechaza
  con un aviso para guardar la columna como texto.

## Revisión del 29 de noviembre

Arreglado:
- El registro del servidor ya no guarda el login de cada persona (el encabezado
  `Authorization` sale como «[oculto]» en `docker compose logs`).
- Un escaneo inválido (por ejemplo, un código escrito a mano de más de 64
  caracteres) ya no traba la cola del teléfono: el servidor lo marca como «Error»
  y acepta los demás del mismo envío. La app limita ese campo a 64 caracteres.
- Un doble toque en «Guardar» ya no cuenta el escaneo dos veces.
- Importar: en CSV separados por punto y coma, la coma es el decimal
  («12,50» = $12.50). En los demás, «12,50» también es $12.50 y «1,234.50» es
  $1,234.50. Un número dudoso («1,5» como cantidad) se reporta en vez de leerse mal.
- Volver a importar reemplaza el archivo anterior: se quitan las cantidades
  esperadas que ya no aparecen. Las que se añadieron a mano y las de filas con
  error se conservan.
- Importar archivos grandes es más rápido (8,000 filas: de 3.6 s a 1.3 s) y el
  tiempo ya no se dispara con el tamaño.
- Añadir un esperado a mano encuentra el producto aunque cambien los ceros al
  inicio, y un SKU repetido da un mensaje claro en vez de un error 500.
- El reporte de un conteo cerrado sale de la copia guardada al cerrarlo (o al
  aceptar escaneos tardíos), así que no cambia si luego se renombra un producto.
  Crear un producto al escanear ya no toca los escaneos de otros conteos.
- Un JSON mal formado responde 400 en vez de 500.

Correcciones que Codex hizo directo en el piloto, ahora en GitHub:
- Al borrar un conteo, los teléfonos reciben el aviso `session:deleted`, lo quitan de
  su copia sin conexión y sus escaneos pendientes quedan como «Error» (se conservan
  en el teléfono). La lista de conteos también olvida los que ya no existen.
- Cada lectura recibe su `clientScanId` al escanear y `ScanPage` bloquea un segundo
  guardado mientras el primero termina.
- Los códigos escaneados antes de importar el archivo (o de añadir el producto a mano)
  se ligan al producto al importarlo, en cualquier forma de ceros al inicio, y salen en
  la misma fila que su cantidad esperada. Solo afecta al conteo actual.

Arreglado después (29 de noviembre): el supervisor puede **descartar** escaneos tardíos
(se borran y el reporte no cambia) y «Cambiar PIN» se bloquea unos minutos tras 5 PIN
actuales incorrectos. Sin arreglar a propósito: la migración `0001` crea `user_id` sin
`ON DELETE SET NULL`; corregirlo exige reconstruir la tabla de escaneos en el piloto y la
app no borra usuarios.

Pendiente de decidir:
- `react-router-dom` 6 tiene dos avisos moderados (redirección con `\` en
  enlaces y SSR). La app no usa SSR ni enlaces con datos del usuario; pasar a la
  versión 7 es un cambio mayor.
- Borrar un conteo en curso o cerrado no se puede deshacer; solo queda el
  respaldo diario del servidor.

## Falta (en orden)

1. **Prueba con dos iPhones**. Cámara, modo avión, reapertura de la app,
   sincronización, cierre y reportes. Usar datos ficticios.
2. **Desplegar `master` en el piloto** y probar en iPhone «Borrar» y «Reiniciar cámara».
3. **Preparar producción**. Revisar dependencias, definir acceso del equipo y
   configurar un destino externo para los respaldos.

## Ideas no aprobadas todavía

- Escaneo continuo (sin pantalla de cantidad) para productos de 1 en 1.
- Barra inferior de pestañas (Inicio, Conteos, Escanear, Reporte, Ajustes), como en la
  propuesta de Josue del 29 de noviembre.
- Mostrar al supervisor los escaneos con «Error» que quedan en los teléfonos (hoy solo
  los ve cada teléfono; el servidor no los recibe).
