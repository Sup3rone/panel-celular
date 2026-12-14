# Panel del celular

Convierte tu celular Android en un panel para la PC: reloj, uso de CPU/RAM/GPU, música que
suena (con letra), botones de volumen y atajos, procesos, clima, cámara del celular como
webcam, videos de la PC y tu llamada de voz de Discord.

Funciona **por el cable USB**. No abre nada a internet ni a tu red: el panel vive en tu PC
(`localhost`) y llega al celular por el cable.

Necesitas: Windows 10 u 11, un cable USB que pase datos y Chrome en el celular.

## 1. Instalar (una sola vez)

1. Descomprime esta carpeta donde quieras (por ejemplo en `Documentos`).
2. Doble clic en **`instalar.cmd`**. Revisa e instala lo que falte:
   - **Node.js** (el motor del panel).
   - **adb** (lo que comunica la PC con el celular por el cable).
   - **ffmpeg** (opcional; te pregunta). Solo sirve para ver en el celular el video flotante
     de la PC y los videos de VLC.

   Si Windows pregunta si permites cambios, di que sí.

## 2. Activar la Depuración USB en el celular

En un Samsung (en otras marcas es casi igual):


1. **Ajustes → Acerca del teléfono → Información de software**.
2. Toca **7 veces** seguidas **«Número de compilación»** (te pide tu PIN). Sale el mensaje
   «Modo de desarrollador activado».
3. Vuelve a **Ajustes**: hasta abajo aparece **Opciones de desarrollador**. Entra y activa
   **Depuración USB**.

## 3. Arrancar

1. Abre **Panel del celular** (lo crea `instalar.cmd` en el menú Inicio y en el Escritorio).
   Se abre una **ventanita** del panel (ver abajo) y queda un **icono junto al reloj** (si no
   lo ves, búscalo en la flechita `^`). Clic en el icono: vuelve a abrir la ventanita. Clic
   derecho: arrancar con Windows, ver el registro, reiniciar o cerrar el panel.
   (Si no tienes el programa, usa **`iniciar.cmd`**: la ventana negra se queda minimizada en
   la barra de tareas; no la cierres, es el panel.)
2. **La primera vez** se abre sola una página en el navegador de la PC para configurar el
   panel (Discord, ciudad del clima y carpetas). Todo es opcional: llena lo que quieras y
   pulsa **Guardar**. Después todo se cambia desde la ventanita.
3. Conecta el celular por USB. En su pantalla sale **«¿Permitir depuración USB?»**: marca
   **«Permitir siempre desde esta computadora»** y toca **Permitir**.
4. El panel se abre solo en Chrome del celular. Listo.
   (Si instalas la app **Panel**, se abre ahí a pantalla completa: ver más abajo.)

Las siguientes veces solo es: abrir **Panel del celular** y conectar el celular. Si al
instalar dijiste que arranque con Windows, ni eso: el panel arranca solo al encender la PC (sin
abrir la ventanita) y el celular se conecta en cuanto lo enchufas.

## La app «Panel» para el celular (opcional)

Con la app, el panel se ve a **pantalla completa**, sin la barra de Chrome, y se abre sola al
conectar el cable.

1. Baja `panel-celular-<versión>.apk` de la página *Releases* del proyecto.
2. Pásala al celular e instálala (Android pedirá permiso para «instalar apps desconocidas»),
   o desde la PC con el celular conectado: `adb install -r panel-celular-<versión>.apk`.
3. Ábrela una vez. Desde entonces el panel de la PC la usa en lugar de Chrome.

- Si la PC no está, la app dice **«Buscando el panel…»** y entra sola cuando aparece.
- **Sin cable, por el Wi-Fi de tu casa** (opcional): en la PC, ventanita del panel → **Equipos**
  → enciende **«Usar el panel por Wi-Fi»** → **Emparejar celular por Wi-Fi**. En el celular,
  con la app abierta: botón **Atrás** → **Conectar por Wi-Fi…** → **Escanear el código QR de
  la PC**. Desde ahí la app usa el cable si está puesto y, si no, el Wi-Fi. Por Wi-Fi funciona
  todo menos la cámara. Para quitar un celular: en la misma tarjeta, **Quitar**. Si el celular
  dice que no encuentra el panel, revisa que el firewall de la PC deje entrar a `node.exe` por
  el puerto 8766 desde tu red (detalles en `README.md`, *Por Wi-Fi con emparejamiento*).
- El botón **Atrás** abre un menú: recargar, conectar por Wi-Fi, abrir al encender el equipo
  (sí/no) y salir.
- En equipos muy viejos (Android 5 o 6 sin actualizar) la app avisa que su navegador interno
  es antiguo y abre el panel en Chrome (ahí no hay Wi-Fi con emparejamiento: solo cable).

## La ventanita de la PC

Al abrir `iniciar.cmd` sale una ventana pequeña (necesita Chrome en la PC; si no lo tienes,
se abre en tu navegador). Ahí ves y manejas el panel sin tocar archivos:

- **Equipos**: 🟢 conectado / 🔴 desconectado, con su batería. Si no hay ninguno, te dice
  qué revisar (cable, depuración USB, aceptar el aviso).
- **Discord**: apagado, falta autorizar, conectado o «abre Discord en la PC».
- **Carpetas de fotos y de videos**: **Agregar…** abre el selector de carpetas de Windows;
  **Abrir** la muestra en el Explorador; **Quitar** la saca de la lista (no borra nada de
  la PC). Los cambios se ven en el celular al momento, sin reiniciar.
- Abajo: **Carpeta del panel**, **Reiniciar panel** y **Cerrar panel**.

Arriba tiene pestañas. **Inicio** es lo de arriba; en las demás se configura el panel. Cada
cambio se guarda en `config.json` y se aplica al momento, sin reiniciar:

- **Botones**: los de la pestaña Control y los widgets de botones del celular. **Agregar…**,
  **Editar**, **Quitar** (pide un segundo clic) y las flechas ▲ ▼ para ordenarlos (las del
  título mueven el grupo entero). Un botón puede: pulsar **teclas** (`ctrl+shift+esc`),
  **abrir** una dirección web, un programa, un archivo o una carpeta (con los botones
  «Elegir archivo…» / «Elegir carpeta…» lo buscas en Windows), ejecutar una **macro** (hasta
  40 pasos: teclas, escribir un texto, esperar, abrir) o una acción de **sistema** (apagar la
  pantalla, hibernar). Además: **icono** (eliges un dibujo de la rejilla, lo dejas en
  *Automático* o escribes un emoji propio), grupo, color y «pedir confirmación». En el
  celular, *Ajustes* decide si los botones usan los colores del tema o los tuyos, y si se ve
  el texto o solo los iconos. Si algo está mal escrito,
  el error sale bajo su campo y no se guarda nada. Los botones nunca se pueden cambiar desde
  el celular.
- **Equipos**: nombre y perfil de cada celular (**Completo**, **Ligero** para equipos lentos
  o **Automático**) y **Olvidar**.
- **Ajustes**: ciudad del **clima**, tiempo del **modo descanso** (1, 3, 5, 10 min o Nunca),
  **abrir el panel al conectar** el celular, **letras** de las canciones, el botón
  **«Abrir Spotify»** de la música del celular (apágalo si no usas Spotify) y qué **disco**
  se muestra en Sistema.
- **Discord**: el Client ID y el Client Secret (ver más abajo). El secreto se guarda en la PC
  y no se vuelve a mostrar.
- **Claude** (solo si enciendes Claude Code, ver «Extras»): permisos desde el celular y
  carpetas ignoradas.

Si cierras la ventanita, el panel sigue funcionando; para volver a verla abre `iniciar.cmd`
otra vez (no arranca un segundo panel). Solo se puede abrir desde la PC: desde el celular
no existe.

## Pantallas de la PC (desde el celular)

En la pestaña **Control**, la tarjeta **Pantallas de la PC** deja elegir en cuánto tiempo se
apaga la pantalla de la PC y en cuánto se suspende (1, 5, 10, 15, 30 min, 1 h o Nunca), y
tiene el botón **Apagar pantallas ya**. Es el mismo ajuste de Windows (Configuración →
Sistema → Energía): si lo cambias allá, el panel lo muestra en menos de un minuto. En una
laptop salen dos filas: enchufada y con batería.

También está como widget: Escritorio → ✎ → **Agregar widget** → «Pantallas de la PC». En
chico muestra el tiempo actual y cada toque pasa al siguiente; en grande (4 × 3 o más)
salen todos los botones.

## 4. Discord (opcional)

Discord pide que cada persona cree su propia «aplicación» (gratis, una sola vez). En la
ventanita, pestaña **Discord**, el botón **Guía paso a paso** te lo explica; en resumen:

1. Entra a <https://discord.com/developers/applications> con **la misma cuenta** que usas en
   el Discord de la PC → **New Application** → ponle un nombre (por ejemplo «Panel»).
2. En **OAuth2**: copia el **Client ID**; pulsa **Reset Secret** y copia el **Client Secret**.
3. En **Redirects** agrega exactamente `http://localhost` y pulsa **Save Changes**.
4. Pega el Client ID y el Client Secret en la pestaña **Discord** de la ventanita y guarda.
5. Con Discord abierto en la PC, toca **Conectar Discord** en el widget «Discord (llamada de
   voz)» del celular. En Discord sale un aviso: pulsa **Autorizar**. Solo se pide una vez.

Si no ves el widget: Escritorio → ✎ → **Agregar widget** → «Discord (llamada de voz)».

## Cambiar cómo se ve

En la última pestaña del panel, **Ajustes**, eliges desde el celular:

- **Tema**: AMOLED negro, Midnight azul, Cálido, Claro, Grafito, Instrumento (aparato de mesa,
  letra condensada), Terminal (fósforo verde) y Neumorfismo (relieves de luz, sin bordes).
- **Tamaño** de letra y tarjetas, **color de acento** (el del tema o uno de 9) y **esquinas**
  de las tarjetas (poco, normal o mucho).
- **Tipo de letra**: Original, Redondeada, Condensada, Mono, JetBrains Mono, VT323 (retro) o
  Share Tech.
- **Superficie de las tarjetas**: Normal, Plana, Sin borde o Vidrio.
- **Barras de uso** lisas o segmentadas, y **medidores** de CPU, RAM, GPU y disco como número
  con barra o como anillo. Las barras y los anillos se ponen ámbar desde 80 % y rojos desde 95 %.
- **Botones de atajos**: colores del tema o personalizados, icono con texto o solo iconos.
- **Pantalla limpia (solo widgets)**: quita la barra de arriba y las pestañas para que el
  Escritorio llene la pantalla. Para volver, mantén presionado el Escritorio y elige
  «Mostrar barras» (ahí mismo están Editar escritorio, Ajustes y las demás páginas).

Todo se guarda solo en `preferencias.json`.

## Cambiar la configuración después

Todo se cambia en la **ventanita** (botones, equipos, clima, descanso, Discord, carpetas) y
se aplica al momento. Si la cerraste, abre `iniciar.cmd` otra vez o entra **en el navegador
de la PC** a `http://localhost:8765/pc`.

Lo que se guarda queda en `config.json` (se crea la primera vez). También puedes editarlo con
el Bloc de notas y pulsar **Reiniciar panel**; `config.ejemplo.json` es la plantilla original
por si quieres volver a empezar. El puerto y los extras de abajo solo se cambian así, a mano.

## Actualizar a una versión nueva

**Desde la ventanita (lo fácil):** en **Inicio → Versión** pulsa **Buscar actualización** (el
panel también lo mira solo al arrancar). Si hay una nueva, pulsa **Actualizar** y el panel se
reinicia ya actualizado. No hace falta cuenta de GitHub.

**A mano:** cierra el panel, descarga el `panel-pc-X.Y.Z.zip` nuevo de la página de versiones
(Releases) y copia el **contenido** de su carpeta `panel-celular` encima de tu carpeta del panel,
aceptando **Reemplazar**. Luego abre `iniciar.cmd`.

En los dos casos **se conservan** tus ajustes y datos: `config.json`, `preferencias.json`,
Discord, los equipos emparejados por Wi-Fi y el certificado nunca vienen en el zip. Desde la
ventanita, además, se guarda una copia de la versión anterior en `respaldos\`.

**La app del celular** solo cambia si el Release trae una APK nueva: instálala **encima** (sin
desinstalar la anterior) y sigue emparejada. La mayoría de las novedades son solo de la PC.

## Extras (apagados; se encienden en `config.json`)

El panel trae funciones que casi nadie necesita y por eso vienen apagadas. Se encienden
agregando su clave a `config.json` y reiniciando el panel. Están explicadas en `README.md`:

| Clave | Qué enciende |
| --- | --- |
| `"claudeCode": true` | Sesiones, avisos y permisos de [Claude Code](https://claude.com/claude-code) en el celular. Con `{ "carpetas": ["~\\.claude", "…"] }` eliges qué carpetas de configuración mira. Además hay que poner los hooks `hook.mjs` y `permiso.mjs` en los ajustes de Claude Code. |
| `"avatar": { "carpeta": "..\\avatar-harness" }` | El widget del personaje 3D (necesita el proyecto avatar-harness en esa carpeta). |
| `"wifi": { "puerto": 8766 }` | Usar el panel sin cable, por el Wi-Fi de casa, desde la app Android: se enciende en la ventanita (Equipos → «Usar el panel por Wi-Fi») y el celular se empareja escaneando un código QR. No hace falta reiniciar. |
| `"red"` | Abrir el panel en un equipo por la red local, solo para mirar (solo lectura). |
| `"internetPorCable": true` | Compartir el internet de la PC con el celular por el cable (necesita la carpeta `gnirehtet`). |
| `"wifi": true` (dentro de un equipo) | adb por Wi-Fi como respaldo del cable. |

Sin esas claves el panel no lee nada de Claude Code, no abre nada a la red y no toca la red
del celular.

## Si algo no funciona

- **«No encuentro adb»** en la ventana negra: ejecuta otra vez `instalar.cmd`.
- **«Esperando un equipo por USB…»**: revisa que el cable pase datos (no solo carga), que la
  Depuración USB esté activada y, al conectar, baja la barra de notificaciones del celular
  y elige **Transferir archivos** si está en «Solo cargar».
- **«Un equipo pide permiso»**: acepta el aviso «Permitir depuración USB» en el celular.
- **El panel no se abre solo en el celular**: abre Chrome en el celular y entra a
  `localhost:8765`.
- **«El puerto 8765 ya está en uso»**: el panel ya está abierto en otra ventana.
- **No veo la ventana negra**: está minimizada en la barra de tareas («Panel del celular»).
  Ahí queda escrito lo que pasa, por si algo falla.
- **La ventanita dice «El panel está apagado»**: abre `iniciar.cmd`; se reconecta sola.
- **Empezar de cero**: cierra el panel, borra `config.json` y abre `iniciar.cmd`; vuelve a
  salir la página de configuración.

## Archivos que NO debes compartir

Se crean en esta carpeta cuando configuras Discord y son solo tuyos:

- `discord-secreto.json` (tu Client Secret)
- `discord-token.json` (el permiso que diste en Discord)

Si le pasas el panel a alguien más, bórralos antes (y también `config.json`,
`preferencias.json` y la carpeta `.ventana-pc`, que es el perfil de Chrome de la ventanita
y se vuelve a crear sola). El archivo `.gitignore` ya deja fuera de git todo eso (y los
demás archivos de datos): si subes la carpeta a un repositorio, solo va el código.

## Créditos y licencias

- Los temas Instrumento, Terminal y Neumorfismo y la superficie de vidrio están adaptados de
  [PhoneBox](https://github.com/ersinkoc/phonebox), © 2026 Ersin KOÇ, licencia MIT (texto
  completo en `public/fuentes/LICENCIA-PhoneBox-MIT.txt`).
- Tipos de letra incluidos en `public/fuentes/`, todos con licencia SIL Open Font License 1.1
  (cada uno con su `OFL-*.txt`): JetBrains Mono, VT323, Share Tech Mono y Varela Round.

## Modo de prueba (para quien quiera revisar el código)

Variables de entorno que entiende `server.js`:

| Variable | Qué hace |
| --- | --- |
| `PANEL_PUERTO=8799` | Usa ese puerto en lugar del de `config.json`. |
| `PANEL_SIN_ADB=1` | No ejecuta adb: ningún celular se conecta ni se le abre Chrome. |
| `PANEL_SIN_NAVEGADOR=1` | No abre el navegador de la PC en el primer arranque. |
| `PANEL_SIN_AUXILIAR=1` | No arranca `worker.ps1` (sin teclas, música, procesos ni video flotante). |
| `PANEL_SIN_LANZAR=1` | El botón «Abrir Spotify» no abre nada: solo responde qué haría. |
| `PANEL_PRUEBA=1` | Las cuatro anteriores a la vez. |
| `PANEL_WIFI_LOCAL=1` | El servidor HTTPS del Wi-Fi escucha también en `127.0.0.1` (para probarlo por el cable: `adb reverse tcp:8766 tcp:8766`). |
| `PANEL_VENTANA=1` | Abre la ventanita al arrancar (lo pone `iniciar.cmd`; con `node server.js` a secas no se abre). |
| `PANEL_PRUEBA_CARPETA=<ruta>` | «Agregar…» y «Elegir carpeta…» usan esa carpeta en vez de abrir el selector de Windows. |
| `PANEL_PRUEBA_ARCHIVO=<ruta>` | Lo mismo para «Elegir archivo…» (destino de un botón). Con `PANEL_PRUEBA=1` nunca se abre un diálogo de Windows. |
| `PANEL_PRUEBA_CIUDAD="Nombre\|lat\|lon"` | Hace de respuesta del buscador de ciudades del clima (para probar sin internet). |
| `PANEL_PRUEBA_BATERIA=1` | Hace como si la PC tuviera batería (para ver las filas «con batería»). |

`Panel del celular.exe` (el programa del icono junto al reloj) e `iniciar.cmd` vuelven a
lanzar el panel si sale con el código 75 (reiniciar) y se cierran con el 76 (Cerrar panel) o el 77 (ya había un panel abierto: solo se mostró la
ventanita). La ventanita (`/pc`, en `pc.js` y `public/pc.html`) solo se sirve al navegador
de la PC: por el túnel del cable contesta 403, y sus acciones piden un token propio.
