# Decisiones

Cada entrada: fecha, decisión y por qué. La más nueva arriba.

- **2026-11-29 — Áreas: ninguna lectura se pierde; el líder decide.** Una lectura que
  llega tarde a su área (reasignada mientras el teléfono estaba sin conexión, área ya
  terminada, sin área) se guarda con su autor y área y **cuenta**, marcada para que el
  líder la mantenga o la excluya. El servidor solo rechaza a quien nunca fue responsable
  del área. Así nada se pierde por estar sin Wi-Fi y el líder resuelve los duplicados
  físicos (dos personas contando el mismo estante).
- **2026-11-29 — Reconteo = ronda nueva que sustituye.** Pedir reconteo excluye del total
  las lecturas anteriores del área (quedan guardadas para el historial) y lo que se
  cuente después las sustituye. Las lecturas de la ronda vieja que lleguen después se
  guardan excluidas. Así el reporte cuenta cada área una sola vez.

- **2026-11-29 — Inicio JR 2.0 por rol.** La portada sigue las referencias aprobadas
  con superficies sólidas, dos indicadores y alertas accionables. Si una tarea solo
  admite una auditoría, abre el destino directamente. Si hay varias, la persona elige.
  El acceso «Continuar» recuerda una auditoría activa por usuario y dispositivo.
  La comparación inicial usa los agregados de auditorías cerradas y excluye escaneos
  tardíos pendientes. Los datos por producto siguen en el reporte de cada auditoría.

- **2026-11-29 — Panel del líder con datos reales.** Josue pidió una interfaz del líder más
  útil, con análisis, fácil y rápida, y mandó una propuesta de pantalla de inicio como
  inspiración. Se tomaron las ideas que la app ya puede respaldar con datos (avance,
  diferencias, contadores, alertas, accesos rápidos); no se añadieron secciones sin datos
  detrás (comparar inventarios, comercios). El análisis lo calcula el servidor y solo lo ve
  el supervisor. El avance cuenta productos del archivo con cantidad mayor que 0 que se han
  escaneado al menos una vez.

- **2026-11-29 — El reporte de un conteo cerrado es la copia guardada.** Al cerrar
  (y al aceptar escaneos tardíos) se guarda una copia del reporte; desde ahora es la que
  se muestra y se descarga, para que un inventario terminado no cambie si luego se
  edita el catálogo. Los conteos cerrados antes de que existiera esa copia se calculan
  como antes.
- **2026-11-29 — Reimportar reemplaza el archivo anterior.** Las cantidades esperadas
  que venían de un archivo y ya no aparecen en el nuevo se quitan; las añadidas a mano
  se conservan.
- **2026-11-29 — Coma decimal en CSV con punto y coma.** Es el formato de Excel en
  español. Un número que pueda leerse de dos maneras se reporta como error de fila.
- **2026-11-22 — Solo códigos de barras, sin QR.** Josue lo pidió. El escáner lee
  EAN, UPC y Code 128; se quitó la lectura de QR (jsQR) que se había añadido.
- **2026-11-22 — Borrado confirmado en cualquier estado.** Josue autorizó
  permitir que el supervisor borre borradores, conteos en curso y cerrados.
  Se confirma con el nombre del conteo y se eliminan sus datos asociados.
  El catálogo de productos persiste.

- **2026-11-22 — Cantidad esperada explícita al importar.** El archivo de la
  farmacia puede traer cantidad del sistema y cantidad contada. El importador
  reconoce la primera como esperada y pide elegir si la columna es ambigua.
  Abre Reporte al guardar las cantidades sin errores de filas.
- **2026-11-22 — Un solo supervisor, varios contadores.** Josue lo pidió. El servidor no
  deja crear ni activar un segundo supervisor. Cada persona tiene su perfil y puede cambiar
  su propio PIN; al cambiarlo se cierran sus otras sesiones.
- **2026-11-22 — Estilo iPhone.** Josue pidió un estilo tipo Apple: letra del sistema,
  colores de iOS, listas agrupadas, botones de 50 px, control segmentado y modo oscuro.
  Luego pidió el toque **Liquid Glass** (iOS 26): tarjetas y barras de vidrio translúcido
  sobre un fondo de color suave. Respeta "Reducir transparencia" del iPhone.

- **2026-11-22 — Piloto privado en el Contabo existente.** Se reutiliza Jarvis sin
  comprar otro VPS ni un dominio. Tailscale Serve mantiene el acceso dentro de la
  red privada. Docker Compose separa la aplicación y su SQLite del resto del servidor.
  El piloto usa Node.js 22 LTS y la rama con las funciones de conteo sin conexión.
  Ver [guía del piloto](PILOTO-CONTABO.md).
- **2026-11-22 — Claude sube los cambios directamente.** Josue conectó GitHub a Claude y
  la app de Claude está instalada solo en este repositorio. Ya no se usan paquetes
  `.bundle` ni Codex para subir.
- **2026-11-22 — Crear productos al escanear.** Si un código no está en el archivo del
  cliente, el contador escribe el nombre (y costo opcional) y se crea. Sin Wi-Fi, el nombre
  es opcional para no frenar el conteo.
- **2026-11-22 — Valor contado.** Se usa el costo anotado al escanear; si no hay, el costo
  del archivo del cliente.
- **2026-11-22 — Archivo del cliente flexible.** Acepta Excel y CSV, encabezados en
  español o inglés, separador `;` o `,`. Un UPC repetido se suma. SKU opcional (si falta,
  SKU = código).
- **2026-11-22 — Exportar en Excel y CSV.** Josue pidió las dos opciones. Fechas en hora
  de Puerto Rico (`STORE_TIMEZONE`).
- **2026-11-22 — Costo y lote son opcionales.** El costo es una opción de cada conteo; lote
  y expiración se activan con una casilla en el teléfono.
- **2026-11-22 — Hosting en Contabo.** El Mac mini solo para pruebas.
- **2026-11-22 — Base del proyecto.** Adaptar `Barcode-Stocktake-App` (React/Vite PWA +
  Express/Socket.IO + SQLite), según la auditoría de Josue que comparó 3 repositorios.
- **2026-11-22 — Cierre lo controla el servidor.** Escaneos que llegan después de cerrar
  no se suman solos: quedan como "tardíos" para que el supervisor decida.
