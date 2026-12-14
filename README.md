# Panel del celular

Convierte un celular Android en un panel de escritorio para la PC, conectado por cable USB.
Es una alternativa propia a PhoneBox: sin app que instalar, sin ejecutables sin firma y sin red.
Puede atender varios equipos a la vez (p. ej. un celular moderno y una tablet vieja con un perfil ligero):
ver *Varios equipos y perfiles*. Las únicas excepciones a "sin red" son opcionales y están
apagadas si no se configuran:

- **Wi-Fi con emparejamiento** (`"wifi"`): la app Android «Panel» entra por el Wi-Fi de casa,
  por HTTPS, **solo si el equipo se emparejó** escaneando un código QR que muestra la PC. Tiene
  las mismas funciones que por cable, salvo la cámara (ver *Por Wi-Fi con emparejamiento*).
- **Red de casa, solo lectura** (`"red"`): un equipo de una lista de IP (la tablet) entra por
  el Wi-Fi de casa **solo para mirar** (ver *Tablet por la red local*).

## Cómo se usa

0. La primera vez en una PC: `instalar.cmd` (Node, adb y, si quieres, ffmpeg). Si todavía no
   existe `config.json`, al arrancar se abre en el navegador `http://localhost:8765/configurar`
   para crearlo (Discord, clima y carpetas; todo opcional). Con `config.json` ya hecho esa
   página no aparece.

1. Conecta el celular por USB (la depuración USB ya está autorizada en esta PC).
2. Abre **Panel del celular** (menú Inicio o Escritorio). Se abre la **ventanita de la PC**
   (ver abajo) y queda un **icono junto al reloj**; no hay consola. El registro va a
   `panel.log` (y el del arranque anterior, a `panel-anterior.log`).
   Sin el programa (o para ver el registro en vivo) sirve también **`iniciar.cmd`**, que deja
   una consola minimizada en la barra de tareas.
3. El celular se enciende y abre el panel en Chrome solo. Toca la pantalla una vez para
   ponerla completa. Mientras el panel esté visible, la pantalla no se apaga.

Si desconectas y vuelves a conectar el cable, el panel se vuelve a abrir solo (un corte de
menos de unos 10 s cuenta como parpadeo del cable: el túnel se rehace pero Chrome no se relanza).
Para cerrarlo, pulsa **Cerrar panel** en la ventanita o **Cerrar el panel** en el menú del icono
(o cierra la consola, si lo abriste con `iniciar.cmd`).

### El programa «Panel del celular» (icono junto al reloj)

`Panel del celular.exe` es un lanzador pequeño (`lanzador/Panel.cs`) que `instalar.cmd`
compila en cada PC con el compilador de C# que ya trae Windows (`lanzador/compilar.ps1`; no se
descarga nada y el `.exe` no va al repositorio). Arranca `node server.js` oculto y pone un icono
en la bandeja. Clic en el icono: abre la ventanita. Clic derecho: **Abrir la ventanita**,
**Arrancar con Windows** (marca/desmarca), **Ver el registro**, **Reiniciar el panel** y
**Cerrar el panel**. Abrir el programa otra vez con el panel ya abierto solo vuelve a mostrar
la ventanita.

- **Arrancar con Windows** guarda `"…\Panel del celular.exe" /inicio` en
  `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` (valor `PanelDelCelular`). Con `/inicio`
  el panel arranca callado: el celular se conecta, pero la ventanita no se abre. También se
  apaga en Administrador de tareas › Aplicaciones de arranque.
- En Windows 11 los iconos nuevos de la bandeja quedan escondidos en la flecha `^`: para
  tenerlo siempre a la vista, arrástralo a la barra o actívalo en Configuración › Personalización
  › Barra de tareas › Otros iconos de la bandeja del sistema.
- Para volver a compilarlo (por ejemplo, si cambió `lanzador/Panel.cs` en una actualización):
  cierra el panel y ejecuta
  `powershell -ExecutionPolicy Bypass -File lanzador\compilar.ps1` (con `-AccesosDirectos`
  rehace los accesos directos).

## Extras y cómo se encienden

Sin estas claves en `config.json` el panel se comporta como una instalación limpia: no lee
nada de Claude Code, no sirve el avatar y no abre nada a la red. Cambiarlas pide reiniciar.

| Clave | Qué enciende | Sin la clave |
|---|---|---|
| `"claudeCode": true` o `{ "carpetas": ["~\\.claude", "…"] }` | Pestaña Claude, widgets *Sesiones de Claude* y *Subagentes*, avisos y permisos desde el celular. `carpetas` son las carpetas de configuración de Claude Code que se miran (`~` = tu carpeta de usuario; por defecto solo `~\.claude`; también se mira la de la variable `CLAUDE_CONFIG_DIR` si está puesta al arrancar). Hacen falta además los hooks (`hook.mjs`, `permiso.mjs`) en el `settings.json` de cada una | No se lee `sessions\` ni `eventos.jsonl`, no se escribe `.secreto-hook`, `/api/permiso` da 404 y la pestaña y los widgets no existen |
| `"avatar": { "carpeta": "..\\avatar-harness" }` (o `true`) | Widget Avatar. `carpeta` es el proyecto avatar-harness (relativa a la carpeta del panel o completa) | `/avatar/*` da 404, el widget no se ofrece y la página no carga scripts externos (`script-src` sin `'self'`) |
| `"wifi": { "puerto": 8766 }` (se enciende en la ventanita → Equipos) | Entrar por el Wi-Fi de casa desde la app Android, por HTTPS y solo con el equipo emparejado por QR | Solo escucha en `127.0.0.1` |
| `"red"` | Acceso por la red local, solo lectura, para las IP de una lista | Solo escucha en `127.0.0.1` |
| `"internetPorCable": true` (general o por equipo) | Compartir internet por el cable con gnirehtet (carpeta `gnirehtet\`) | No se toca la red del celular |
| `"wifi": true` (por equipo) | adb por Wi-Fi como respaldo del cable | Solo USB |

Un `preferencias.json` que traiga la pestaña Claude o widgets de un extra que ahora está
apagado se lee igual: esas piezas se saltan sin dar error.

Nada personal está fijo en el código: rutas, series, IP, ciudad y Client ID salen de
`config.json`, que **no va en git** (ver `.gitignore`), igual que `preferencias.json`, los
secretos de Discord, `eventos.jsonl`, los respaldos y el resto de archivos de datos.

## La ventanita de la PC (`/pc`)

Una ventana de Chrome en modo app, de unos 420 × 640, que `iniciar.cmd` abre sola
(`http://localhost:8765/pc`, con perfil propio en `.ventana-pc\`, que se puede borrar; sin
Chrome se abre en el navegador predeterminado). Usa el tema y el acento del panel. Muestra:

- **Equipos**: los de `config.json` y los que adb haya visto, con 🟢 conectado / 🔴
  desconectado, por dónde (USB, Wi-Fi de adb o «red» si solo tiene la página abierta) y su
  batería. Si no hay ninguno conectado, una ayuda breve (cable, depuración USB, aceptar el aviso).
- **Discord**: apagado (sin configurar), falta autorizar, conectado (y el canal) o «abre
  Discord en la PC».
- **Carpetas de fotos y de videos** (`carpetasFotos` y `carpetasVideo` de `config.json`):
  **Abrir** (Explorador), **Quitar** (dos clics; solo la saca de la lista) y **Agregar…**, que
  abre el selector de carpetas de Windows. Al cambiar se escribe `config.json` tocando solo esa
  lista (el resto del archivo y su formato quedan igual; escritura atómica) y se aplica **sin
  reiniciar**: las páginas de los equipos reciben el evento `carpetas` y vuelven a pedir las
  fotos y la lista de videos. Se valida que la ruta sea completa, exista, sea carpeta y no esté
  repetida (máximo 10 por lista).
- **Carpeta del panel** (abre esta carpeta), **Reiniciar panel** y **Cerrar panel** (los dos
  preguntan dentro de la propia ventana).

Eso es la pestaña **Inicio**. Las demás pestañas son la **configuración** (2026-12-08): cada
cambio se valida con las mismas reglas que al arrancar, se escribe en `config.json` tocando
solo su clave (escritura atómica; el resto del archivo y su formato quedan igual) y se aplica
**sin reiniciar**, avisando a las páginas de los equipos:

| Pestaña | Qué cambia (clave de `config.json`) | Cómo se aplica |
|---|---|---|
| **Botones** | `botones`: lista por grupos; **Agregar…**, **Editar**, **Quitar** (dos clics), ▲ ▼ por botón (dentro de su grupo) y por grupo. El editor tiene texto, icono, grupo, tipo (`teclas`, `abrir`, `macro`, `sistema`), color, confirmar y, en «Avanzado», el `id` (vacío = se genera). Para `abrir`: campo de texto y **Elegir archivo…** / **Elegir carpeta…** (diálogo de Windows). Las macros: pasos teclas / escribir / esperar / abrir, hasta 40, con ▲ ▼ ✕ | Se rehace el mapa de botones y sale el evento `config`: la pestaña Control y los widgets se redibujan. Un widget cuyo grupo ya no existe vuelve a «todos». Un error (tecla desconocida, id repetido, espera fuera de rango…) se muestra bajo su campo o su paso y no se guarda nada |
| **Equipos** | `equipos.<serie>.nombre` y `.perfil` (Completo, Ligero o Automático = sin la clave); **Olvidar** borra su entrada (no se puede si lo usa `red`). `internetPorCable` y `wifi` del equipo se conservan. Arriba, **Por Wi-Fi (app Android)**: el interruptor «Usar el panel por Wi-Fi» (`wifi`), **Emparejar celular por Wi-Fi** (QR + código) y la lista de equipos emparejados con **Quitar** (ver *Por Wi-Fi con emparejamiento*) | La página de ese equipo recibe `recargar` y se vuelve a cargar con su nombre y perfil nuevos. El Wi-Fi se abre o se cierra al momento |
| **Ajustes** | `clima` (ciudad → coordenadas con el geocodificador de Open-Meteo, el mismo de `/configurar`; o coordenadas a mano; vacío = sin clima), `descansoMinutos` (1, 3, 5, 10 o **Nunca = 0**), `abrirAlConectar`, `letras`, `musica.botonSpotify` (el botón «Abrir Spotify» del celular), `disco` (menú con las unidades de la PC) | Clima: se vuelve a pedir ya. Descanso: evento `config`. Letras: al apagar se quita la letra en pantalla. Disco: en el siguiente dato de `sistema` |
| **Discord** | `discord.clientId` y el Client Secret (`discord-secreto.json`). El secreto solo se escribe: no vuelve al navegador ni sale en el log. **Guía paso a paso** abre `/configurar` en el navegador. **Quitar Discord** borra la clave, el secreto y el permiso | Se cierra la conexión anterior y se crea otra con los datos nuevos |
| **Claude** (solo con `claudeCode`) | `permisosDesdeCelular`, `permisosSegundos` (15–120 en el menú; el servidor admite 10–300) e `ignorarCarpetas` | Al momento (`permiso.mjs` lee `config.json` en cada pregunta) |

Lo que **no** está en la ventanita y se edita a mano (y pide reiniciar): `puerto`, `red`,
`wifi.puerto`, `internetPorCable`, el `wifi` de cada equipo (adb por Wi-Fi), `claudeCode`,
`avatar`, `adb`, `ffmpeg`.

Rutas: `POST /api/pc/ajuste { clave, valor }` y `POST /api/pc/elegir { que: "archivo"|"carpeta" }`
(la validación y la aplicación están en `server.js`, «Configuración en caliente»). Como todo
`/api/pc/*`: solo desde el navegador de la PC (403 por el túnel de un equipo y por la red),
con el token de la ventanita, `Origin` propio y `Content-Type: application/json`. El celular
no tiene ninguna ruta para cambiar `config.json`.

Cómo funciona el arranque: `iniciar.cmd` se relanza minimizado y pone `PANEL_LANZADOR=1` y
`PANEL_VENTANA=1`; `server.js` abre la ventanita al escuchar (si a los 2,5 s no se reconectó una
que ya estuviera abierta). El panel sale con el código **75** para que `iniciar.cmd` lo vuelva
a lanzar (Reiniciar: la ventanita se reconecta sola y no se abre otra), con **76** al cerrarlo
desde la ventanita y con **77** si ya había un panel abierto: en ese caso solo se vuelve a
mostrar la ventanita, así que abrir `iniciar.cmd` otra vez sirve para recuperarla si la
cerraste. Con `node server.js` a secas no se abre ninguna ventana.

`Panel del celular.exe` hace lo mismo que `iniciar.cmd` con los mismos códigos, sin consola:
pone además `PANEL_LANZADOR_ENTRADA=1`, y con eso `server.js` escucha órdenes en su entrada
estándar (una línea `cerrar` → sale con 76; `reiniciar` → 75). Solo el lanzador tiene esa
entrada. Si el lanzador desaparece, la entrada se cierra y el panel sale también, para no
quedar ocupando el puerto. Si el panel no obedece en 6 s, el lanzador cierra el árbol de
procesos con `taskkill /T /F`. Si el panel se cae solo, el lanzador lo vuelve a lanzar a los
3 s; después de 3 caídas en un minuto se detiene y avisa con una notificación.

Para probar sin abrir ventanas en el escritorio: `PANEL_PRUEBA_CARPETA=<ruta>` hace que
«Agregar…» y «Elegir carpeta…» usen esa carpeta en vez del selector de Windows,
`PANEL_PRUEBA_ARCHIVO=<ruta>` lo mismo para «Elegir archivo…», `PANEL_PRUEBA_CIUDAD="Nombre|lat|lon"`
hace de geocodificador y `PANEL_PRUEBA_BATERIA=1` hace como si la PC tuviera batería. Con
`PANEL_PRUEBA=1` (sin adb, sin `worker.ps1`, sin abrir el navegador) nunca se abre un diálogo;
`PANEL_PUERTO=8799` cambia el puerto. La lista completa está en `LEEME.md`.

### Actualizar desde la ventanita (`actualizar.js`)

**Inicio → Versión → Buscar actualización** (y solo al arrancar, y cada 12 h) consulta el último
Release público de `Sup3rone/panel-celular` en la API de GitHub. Si es más nuevo que el archivo
`VERSION` (lo mete en el zip el workflow al publicar), **Actualizar** descarga
`panel-pc-<versión>.zip` (solo de `github.com` / `*.githubusercontent.com`, siguiendo cada
redirección a mano), lo descomprime en una carpeta temporal, comprueba que trae esa versión y los
archivos básicos, guarda en `respaldos\antes-de-<versión>-…` todo lo que va a reemplazar, copia el
código encima y reinicia el panel (salida 75). Nunca toca `config.json`, `preferencias.json`, los
secretos de Discord, los equipos emparejados, el certificado ni las carpetas `respaldos`,
`.ventana-pc` o `gnirehtet`. Una copia de git (con carpeta `.git`) no se actualiza así: dice que
uses `git pull`. Con el repositorio privado la consulta da 404 y la ventanita lo avisa.

## Pantallas de la PC (apagado de pantalla y suspensión)

El panel lee y cambia, con `powercfg` sobre el plan de energía activo, en cuánto tiempo se
apaga la pantalla (`SUB_VIDEO VIDEOIDLE`) y en cuánto se suspende la PC (`SUB_SLEEP
STANDBYIDLE`). Solo acepta los valores de una lista cerrada: **1, 5, 10, 15, 30 min, 1 h y
Nunca**. Si la PC tiene batería hay dos juegos de valores (enchufada / con batería); esta PC
es de escritorio y solo usa el de corriente. Lee el valor real de Windows al arrancar, cada
60 s y tras cada cambio, y lo difunde a todas las páginas (evento `energia`), así que un
cambio hecho en la Configuración de Windows aparece solo. Está en dos sitios, sincronizados:

- Pestaña **Control**, tarjeta **Pantallas de la PC**: botones de tiempo con el actual
  marcado, la sección Suspender y **Apagar pantallas ya**.
- Widget **Pantallas de la PC** (✎ → Agregar widget; mínimo 2 × 2): en chico muestra el tiempo
  actual y cada toque pasa al siguiente de la lista; desde 4 × 3 muestra todos los botones y
  «Apagar pantallas ya».

«Apagar pantallas ya» hace lo mismo que el botón «Apagar pantalla» de `config.json`
(`"accion": "apagarPantalla"`): es la misma función del servidor. Por la red de casa (solo
lectura) no hay nada de esto: `POST /api/energia` y `/api/energia/apagar` dan 403 y el evento
no se envía.

## Varios equipos y perfiles

El panel atiende a **todos los equipos Android conectados** (p. ej. un celular actual y una tablet
vieja con Android 5.1 y 1 GB de RAM), no solo a uno. Al arrancar, y cada vez que se
conecta uno después, a cada equipo le hace `adb reverse` y le abre el panel (en la app «Panel»
si la tiene instalada, ver *App Android «Panel»*; si no, en Chrome); todos los comandos
llevan `adb -s <serie>`. El Escritorio y las preferencias son los mismos para todos.

**La tablet también entra por la red de casa**, en solo lectura (`"red"`, ver *Tablet por la
red local*). A un equipo de esa sección
el panel **no le abre Chrome ni le cambia la página** por adb; si adb lo ve por USB, solo le
mantiene el túnel (`adb reverse`) y le lee la batería, para que la persona pueda pasarlo al
modo por cable tocando «Solo lectura» (ver *Cambiar entre red y cable*).

Cada equipo puede tener un perfil en `config.json`, por su número de serie (el que sale en
`adb devices`). La sección es opcional; sin ella todo funciona como antes:

```json
"equipos": {
  "<serie-del-celular>": { "nombre": "Mi celular", "perfil": "completo", "internetPorCable": true },
  "0123456789ABCDEF": { "nombre": "Tablet", "perfil": "ligero", "internetPorCable": false, "wifi": false }
}
```

| Clave | Qué hace | Si falta |
|---|---|---|
| `nombre` | Cómo sale en la ventana de `iniciar.cmd` y en Ajustes | La serie |
| `perfil` | `"completo"` o `"ligero"` (ver abajo) | La página decide sola según el equipo |
| `internetPorCable` | Si se le comparte el internet de la PC con gnirehtet | Lo que diga `"internetPorCable"` general |
| `wifi` | Usar adb por Wi-Fi como respaldo del cable (ver el apartado siguiente) | `false` |

- **Perfil ligero** (equipos débiles): el widget Avatar **no carga Three.js ni crea WebGL** (en
  su lugar queda un recuadro «Avatar desactivado en este equipo», sin mover la cuadrícula); el
  video flotante de la PC no se transmite dentro de su widget (desde 2026-12-06 **sí se abre solo** a
  pantalla completa, como en el perfil completo, según *Ajustes → Video flotante*); y todo se refresca más despacio: los widgets cada 1 s en vez de
  4 veces por segundo, el sistema cada 3 s y los procesos cada 6 s (las gráficas del último
  minuto pasan a cubrir unos 3 minutos). En Ajustes sale una nota que dice que ese equipo usa
  el perfil ligero y por qué.
- **Sin perfil en `config.json`** la página se pone ligera sola si el equipo tiene 1 GB de
  memoria o menos (`navigator.deviceMemory`), 2 núcleos o menos, no tiene WebGL 2 o usa un
  Android anterior al 8. Un celular actual no cumple ninguna, así que sigue completo aunque no esté en la lista.
- **Cómo sabe la página qué equipo es**: por el túnel por el que llega. El `adb reverse` de cada
  equipo manda su `localhost:8765` a **un puerto propio** de la PC (en 127.0.0.1, lo elige el
  sistema al arrancar; `adb -s <serie> reverse --list` lo muestra), así que el servidor sabe de
  qué equipo es cada página aunque se abra como `http://localhost:8765/` a secas. De ahí salen
  el nombre, el perfil y **la batería de arriba, que es solo la de ese equipo** (antes dependía
  de `?equipo=<serie>` en la dirección, y una página sin eso mostraba la batería del celular principal en la
  tablet). La PC sigue abriendo `http://localhost:8765/?equipo=<serie>`; en el navegador de la
  PC (fuera de cualquier túnel) `?equipo=` todavía sirve, solo para equipos conocidos. Para
  probar un perfil en cualquier navegador: `http://localhost:8765/?perfil=ligero` (o `completo`).
- **Lectura de la batería**: cada 30 s, con `dumpsys battery` más lo que dice el kernel
  (`/sys/class/power_supply/battery/capacity` y `status`) cuando el shell lo puede leer. La
  tablet imprime en `dumpsys` cada dato dos veces (`level: 30` y `level: 50`); vale el primero,
  que es el que coincide con el kernel. En algunos celulares (p. ej. Samsung recientes) el shell no lee `/sys` y se usa solo `dumpsys`.
- **Chrome viejo**: Android 5 se queda en Chrome 95. La página trae alternativas para lo que
  ese Chrome no tiene (`color-mix()`, *container queries* y unidades `cqw/cqh`, unidades `dvh`,
  `mask-image` sin prefijo); solo se activan donde faltan, así que un Chrome actual no cambia.
- **Cortes del cable** (para la tablet ver además *Cambiar entre red y cable*): cada 5 s el panel rehace el
  `adb reverse` de cada equipo que esté a la vista. Un corte corto (menos de unos 10 s) no hace
  nada más: la página se reconecta sola en cuanto vuelve el túnel. En uno largo la página pasa
  a "PC desconectada" y, al volver el equipo, el panel le rehace el túnel y le vuelve a abrir
  la página. Nada de esto toca a los demás equipos ni reinicia el servidor.
- **Chrome sin instalar**: si un equipo no tiene Chrome, el panel lo dice una vez en la ventana
  y lo abre solo en cuanto aparezca instalado (revisa cada 15 s, sin encender la pantalla).
- **Series repetidas**: muchas tablets MediaTek genéricas traen la misma serie
  (`0123456789ABCDEF`). Dos de esas conectadas a la vez se confundirían entre sí.
- Si `config.json` trae un perfil mal escrito (una clave que no existe, un `perfil` que no es
  `completo` ni `ligero`…), el servidor no arranca y dice cuál.

### adb por Wi-Fi como respaldo del cable (`"wifi": true`)

**Opcional y apagado por defecto** (`"wifi": false`): el cable USB es la conexión principal de
todos los equipos. **Hoy no lo usa ningún equipo y con la tablet no sirve** (2026-12-06): ya
con `adb connect` funcionando, `adb -s <IP-tablet>:5555 reverse tcp:8765 tcp:8765` responde
"more than one device and emulator" mientras haya otro equipo conectado (el celular principal), también con
`-t` y con `ANDROID_SERIAL`. Sin `adb reverse` el panel no llega a la tablet por esta vía, así
que la tablet pasó a entrar por la red local (apartado siguiente). El código sigue aquí por si
sirve con otro equipo; el cambio de vía al fallar el cable quedó sin probar.

No lo combines con `"internetPorCable": true` en el mismo equipo: la VPN de gnirehtet manda
todo el tráfico del equipo por el cable, y es de esperar que la conexión de adb por Wi-Fi no
funcione mientras esté encendida (tampoco se probó).

Pensado para un equipo cuyo puerto USB falla a ratos. **El panel no se abre a la red**: el
servidor sigue escuchando solo en 127.0.0.1; lo que viaja por Wi-Fi es la conexión de `adb`, y
el panel llega al equipo por `adb reverse` igual que con el cable.

1. Con el cable puesto, el panel ejecuta `adb -s <serie> tcpip 5555`, lee la IP de `wlan0`,
   la guarda en `equipos-wifi.json` y hace `adb connect <ip>:5555`. El equipo queda conectado
   por las dos vías.
2. Si el cable falla, en la siguiente revisión (5 s o menos) el panel rehace el `adb reverse`
   por Wi-Fi y la página se reconecta sola, sin recargarse. En la ventana sale
   `Tablet: ahora por Wi-Fi (<ip>:5555)`.
3. Si se cae el Wi-Fi, lo reintenta cada 15 s con la última IP conocida (también al arrancar
   el panel sin cable). Antes de usar una conexión por Wi-Fi comprueba que la serie
   (`ro.serialno`) sea la del equipo esperado: si en esa IP contesta otro, lo desconecta.
4. Un equipo visto por USB y por Wi-Fi a la vez **cuenta como uno solo** (se juntan por la serie
   real), así que no se abre Chrome dos veces ni sale dos veces en la lista.

Cosas que hay que saber:

- **El modo red de adb se pierde al reiniciar el equipo.** Hace falta conectarlo un instante
  por USB para que el panel lo vuelva a activar (lo hace solo en cuanto lo ve por el cable).
- Mientras el modo red está activo, el equipo escucha adb en el puerto 5555 de **su** Wi-Fi.
  Android solo acepta PCs cuya llave ya autorizaste ("Permitir depuración USB"); a cualquier
  otra le muestra ese aviso en la pantalla y no entra si no lo aceptas. Úsalo solo en tu red
  de casa. Para apagarlo: `adb -s <ip>:5555 usb` (o reiniciar el equipo) y poner `"wifi": false`.
- Si el router le cambia la IP al equipo mientras está sin cable, el panel no lo encuentra
  hasta que lo vea otra vez por USB (lee la IP nueva y la guarda). Conviene fijarle la IP en el router.
- Para forzar la vía a mano: `adb devices` muestra la serie (USB) y `ip:5555` (Wi-Fi).

### Tablet por la red local, solo lectura (`"red"`)

**Opcional y cerrado por defecto.** Sin `"red"` en `config.json` (o con la lista vacía) el
panel escucha solo en 127.0.0.1, igual que siempre. Es para la tablet: su puerto USB está
dañado, se queda desconectada de la PC y entra por el Wi-Fi de casa.

```json
"red": {
  "permitir": [ { "ip": "<IP-tablet>", "equipo": "0123456789ABCDEF" } ]
}
```

| Clave | Qué hace |
|---|---|
| `permitir` | Las **únicas** IP que pueden entrar (máximo 16). `equipo` es opcional: una serie de `"equipos"`; de ahí salen el nombre y el perfil de la página (la tablet → `ligero`) |
| `puerto` | Opcional. Puerto del acceso por red; si falta, el mismo del panel (8765) |

Qué hace el panel cuando la lista existe:

- Abre **un segundo punto de escucha solo en la IP que tiene esta PC en la misma red** que la
  IP permitida (hoy `<IP-PC>`, interfaz Ethernet). Nunca en `0.0.0.0`: no escucha en
  Tailscale ni en otras redes. Revisa cada 15 s por si la PC cambia de IP o la red no estaba
  lista al arrancar.
- Al arrancar escribe en su ventana la dirección que debe abrir la tablet:
  `Red local: Tablet (<IP-tablet>) abre el panel en  http://<IP-PC>:8765/  (solo lectura)`.
- **Corta toda conexión que no venga de una IP de la lista**, antes de leerle nada (el socket se
  cierra sin respuesta). El `Host` debe ser exactamente `<IP de la PC>:<puerto>`.
- **Solo lectura, decidido en el servidor**: por la red solo existen estas rutas, todas `GET`:
  la página (`/`), `/favicon.ico`, el flujo de datos en vivo (`/api/stream`) y los cuatro tipos
  de letra de `/fuentes/` (archivos fijos, públicos, sin datos de la PC). **Todo lo demás
  da 403**: cualquier `POST` (botones, macros, teclas de música, cerrar programas, responder
  permisos de Claude Code, guardar preferencias, cámara, mostrar/esconder el video flotante,
  pasar el video de VLC) y también los `GET` de cámara, video flotante, VLC, videos, fotos,
  avatar y preferencias. La lista está en `RUTAS_RED` de `server.js`; para permitir algo más hay
  que agregarlo ahí a propósito.
- Por el flujo en vivo a la tablet solo le llegan: sistema, procesos, sesiones y avisos de
  Claude Code, música y letra, clima, la lista de botones (nombre e icono) y las preferencias.
  **No** le llegan las peticiones de permiso de Claude Code, ni la cámara, ni el video flotante.
  Un permiso de Claude Code solo se manda al celular si hay un panel **con control** abierto
  (uno por cable, o uno emparejado por Wi-Fi); la tablet por la red de casa no
  cuenta, así que con ella sola el permiso se pide en la PC sin esperar.
- La página se sabe en solo lectura: muestra «Solo lectura» arriba, los botones de Control y
  de música salen apagados y no hacen nada (avisan «Solo lectura»), no hay ✕ en Procesos, no
  se puede editar el Escritorio ni cambiar Ajustes, y no salen las pestañas Cámara ni Videos.
  Tema, pestañas y Escritorio son los que se elijan desde el celular principal.
- La tablet recibe **otro token**, distinto del de los equipos por cable: el token que permite
  pulsar botones nunca viaja por el Wi-Fi.
- **adb**: a un equipo que está en `permitir` el panel no le abre Chrome, no le enciende la
  pantalla, no le pone gnirehtet y no usa adb por Wi-Fi con él. Si `permitir` dice qué equipo es
  (`"equipo"`) y adb lo ve **por USB**, sí le mantiene el túnel y le lee la batería (apartado
  siguiente). Si solo se dio la IP, adb no lo toca.

#### Cambiar de vía: red de casa o cable (el indicador de arriba)

La tablet tiene dos vías. **El indicador de arriba a la derecha** dice por cuál llegó la página
y es un botón para cambiar:

| Indicador | Qué significa | Qué puede hacer |
|---|---|---|
| **Solo lectura** | Llegó por la red de casa (`http://<IP-PC>:8765/`) | Solo mirar |
| **Por cable** (con color) | Llegó por el túnel del cable (`http://localhost:8765/?equipo=<serie>`) | Control completo |

(El indicador **Wi-Fi** es otra cosa: la app Android emparejada; ver *Por Wi-Fi con
emparejamiento*. Entre cable y Wi-Fi cambia la app, no la página.)

- **Al tocarlo** la página comprueba la otra vía (hasta 3 s) y, si responde, cambia a ella; si
  no, avisa por qué («No hay conexión por cable. Revisa el cable…») y se queda donde está.
- **Orden de preferencia: cable > red de casa** (con la tablet en su plug de corriente el cable
  es estable, y por cable hay cámara y pantalla siempre encendida). Una página que llegó por la
  red se pasa **sola** al cable si responde (lo comprueba al cargar y cada 30 s); por cable no
  se va a ningún lado mientras funcione. Excepción: si la vía se eligió a mano, se respeta (la
  dirección lleva `?via=manual`) hasta que se recargue sin eso.
- **Regreso automático**: estando por cable, si la página pierde al servidor **más de unos
  8 s** (el cable se soltó), prueba la red de casa y se va a ella si responde, para no quedarse
  en «PC desconectada». Un corte más corto no cambia nada. Si no responde, se queda donde está
  y lo sigue intentando cada 2 s; si lo que pasó fue que se reinició el panel (su vía sí
  responde), se recarga como siempre. Cuando el cable vuelve, la preferencia la regresa al cable.
- **Cómo detecta la página si otra vía responde**: pide su `/favicon.ico` (p. ej.
  `http://localhost:8765/favicon.ico`; en la tablet, `localhost:8765` solo existe si el túnel
  `adb reverse` está puesto) con un `fetch` `no-cors` y 3 s de límite. Es una petición a otro
  origen de la que la página no puede leer nada: solo sabe si alguien contestó. No se abrió CORS
  en ninguna ruta; lo único que cambia es la política de contenido de **esa** página, que permite
  conectar (`connect-src`) a los orígenes de sus otras vías. Probado en Chrome 95 (Android 5.1).
- **Qué hace la PC**: en cada revisión (cada 5 s) le repite `adb -s <serie> reverse tcp:8765
  tcp:<su puerto>` a la tablet si la ve por USB, igual que al celular principal (cada equipo con su puerto, ver
  *Cómo sabe la página qué equipo es*). Si además hay una conexión de adb
  **por TCP** a la tablet (`<IP-tablet>:5555`, de un `adb connect` hecho a mano), la cierra
  (`adb disconnect`): con las dos, el `reverse` de esta tablet falla con "more than one device".
  No le abre Chrome ni le cambia la página: eso lo decide quien toca el indicador.
- La dirección de red que usa «Por cable» **no está escrita fija**: la PC se la pasa a la página
  al servirla (la IP que tiene en la red de la tablet y el puerto de `"red"`).
- Solo aplica a equipos que estén en `"red"` con su `"equipo"`. **Un celular por cable no cambia de vía desde
  la página** (con el Wi-Fi encendido solo muestra por dónde va: «Por cable» o «Wi-Fi»).
- Por cable la tablet sí muestra su batería arriba, puede contestar permisos de Claude Code,
  pulsar botones y cambiar Ajustes. Sigue con el perfil ligero.
- **Batería por la red** (la de casa, o la app por Wi-Fi): sin cable la PC no puede leerla por adb, así que
  la página usa la que da el propio Chrome (`navigator.getBattery()`; en Chrome 95 funciona
  también en una página HTTP): nivel y si carga, **sin temperatura**. Si el cable está puesto y
  adb la lee, se muestra esa (con temperatura). En un navegador sin `getBattery` no sale nada.
- En la ventana del panel sale `Tablet conectado por USB; túnel listo (…)` como mucho una vez
  cada 5 minutos, aunque el cable se corte y vuelva muchas veces.
- **Estado real del cable (2026-12-06)**: durante las pruebas el USB de la tablet se cortaba
  solo cada 10–25 s, con o sin tráfico. Con el cable así, el modo por cable dura esos segundos
  y la página regresa sola a la red; hay que volver a tocar para regresar al cable.

**En la tablet** (una sola vez): abre Chrome, escribe `http://<IP-PC>:8765/` y, con el
panel a la vista, toca **⋮ → Agregar a la pantalla principal → Agregar**. Queda un icono
«Panel» en la pantalla de inicio que abre esa dirección. Toca la pantalla una vez para ponerla
completa. No depende de adb ni de que la tablet esté conectada a la PC.

Cosas que hay que saber:

- **Fija las dos IP en el router** (reserva de DHCP): la de la tablet (`<IP-tablet>`), porque
  es la única que el panel deja entrar, y la de la PC (`<IP-PC>`), porque es la dirección
  guardada en el icono de la tablet. Si cambia la de la tablet, corrige `"red"` y reinicia el
  panel; si cambia la de la PC, la ventana del panel muestra la dirección nueva.
- **Firewall**: en esta PC el firewall lo maneja **Norton 360**, y dejó pasar a la tablet sin
  crear ninguna regla (la red «LEVELUP» está como Privada). No se creó ninguna regla en el
  Firewall de Windows. Si algún día la tablet no carga y la PC sí responde a `ping`, revisa en
  Norton (Seguridad → Firewall → Reglas de programa) que `node.exe` no esté bloqueado. Si se
  usa el Firewall de Windows en vez de Norton, la regla mínima es esta (PowerShell **como
  administrador**): solo esa IP remota, solo ese puerto, solo perfil Privado.

  ```powershell
  New-NetFirewallRule -DisplayName "Panel del celular - tablet" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8765 -RemoteAddress <IP-tablet> -Profile Private -Program "C:\Program Files\nodejs\node.exe"
  ```

  Para quitarla: `Remove-NetFirewallRule -DisplayName "Panel del celular - tablet"`.
- **Cómo apagarlo**: borra `"red"` de `config.json` (o deja `"permitir": []`) y reinicia el
  panel. Vuelve a escuchar solo en 127.0.0.1. Con eso la tablet queda solo por cable, como un
  equipo normal: al no estar en `"red"`, el panel le abre Chrome solo y no hay indicador.
- Si `"red"` está mal escrita (una IP inválida, una clave desconocida, un `equipo` que no está
  en `"equipos"`), el servidor no arranca y dice qué está mal.

### Por Wi-Fi con emparejamiento (`"wifi"`)

Para usar el panel **sin cable** desde la app Android «Panel», en el Wi-Fi de casa, con las
mismas funciones que por cable **menos la cámara** (la webcam para la PC va solo por cable; su
pestaña sigue ahí con los botones apagados y la nota «Solo por cable»). Apagado por defecto.
Sustituye a la antigua «red directa» (la zona Wi-Fi propia de la PC, `"redDirecta"` y
`zona-wifi.ps1`), que ya no existe: si `config.json` aún trae `"redDirecta"`, se ignora y el
panel lo dice al arrancar.

```json
"wifi": { "puerto": 8766 }
```

No hace falta escribirlo: **ventanita → Equipos → «Usar el panel por Wi-Fi»** lo pone y lo
quita, sin reiniciar. (A mano solo hace falta para cambiar el puerto.)

**Qué abre**: un servidor **HTTPS** en cada IP privada que tenga la PC (`192.168.x`, `10.x`,
`172.16–31.x`; nunca `0.0.0.0` ni una IP pública o de VPN), en ese puerto. Solo acepta
conexiones de la misma subred. Lo revisa cada 15 s, por si la PC cambia de IP. El certificado
es **propio y autofirmado**: lo crea el panel la primera vez (`certificado.js`, solo con el
módulo `crypto` de Node: clave ECDSA P-256, válido 20 años) y lo guarda, con su clave privada,
en `certificado-wifi.pem` (git lo ignora; no lo compartas).

#### Emparejar un celular

1. **En la PC**: ventanita → **Equipos** → **Emparejar celular por Wi-Fi**. Sale un **código
   QR** y, debajo, un **código de 6 dígitos**, la **IP** y el **puerto** de la PC y la **huella**
   corta del certificado. Vale **3 minutos**, **un solo uso** y se anula a los **5 intentos**
   fallidos. «Generar otro» lo cambia; «Cancelar» lo quita.
2. **En el celular** (en el mismo Wi-Fi que la PC), en la app Panel: botón **Atrás** →
   **Conectar por Wi-Fi…** → **Escanear el código QR de la PC**. La primera vez pide permiso de
   cámara. Apunta al QR y listo: «Emparejado».
   - **Sin cámara (o si no lee)**: **Escribir código** → la IP, el puerto y los 6 dígitos. La
     app se conecta, muestra la **huella** del certificado de quien contestó y pregunta si es
     igual a la de la ventanita. **Compárala**: si no es igual, no es tu PC (toca «No es
     igual»). Solo al confirmar manda el código.
3. Desde ahí la app elige sola: **cable si responde, y si no, Wi-Fi**. Lo revisa cada 6 s y
   cambia sola cuando el cable se va (dos revisiones seguidas sin respuesta) o vuelve. El
   **indicador de arriba** de la página dice por dónde va: **Por cable** o **Wi-Fi**.

El QR lleva: la(s) IP de la PC, el puerto, una clave de un solo uso (128 bits) y la huella
SHA-256 del certificado: `panelcelular:1?h=<ip>[,<ip>]&p=<puerto>&c=<clave>&f=<huella>`. Lo
genera el propio panel (`qr.js`, sin dependencias) y la ventanita solo lo dibuja. **No es un
secreto duradero** (caduca a los 3 minutos o al usarse), pero mientras vale es la llave para
emparejar: no lo enseñes ni lo mandes por foto.

Al emparejar, la app recibe un **token de equipo** (256 bits) y guarda con él la huella del
certificado. La PC guarda solo el **SHA-256** del token, el modelo del equipo, la fecha y su
última IP, en `equipos-emparejados.json` (máximo 8 equipos). La primera vez que ese equipo va
por cable con la app, la app le dice a la PC cuál es su emparejamiento (solo por su túnel de
adb): así la PC sabe que es el mismo equipo y le pone su nombre, su perfil y una sola fila.

#### Equipos emparejados: lista y Quitar

En la misma tarjeta salen los equipos emparejados con su nombre, si están conectados ahora o
cuándo fue su última conexión, y **Quitar** (dos clics). Quitar es **inmediato**: se borra su
token y se le cortan las conexiones abiertas (el flujo en vivo, un video…). Su siguiente
petición recibe 401 y la app avisa «La PC ya no reconoce a este equipo» y olvida el
emparejamiento. En la app, **Conectar por Wi-Fi… → Olvidar esta PC** hace lo mismo del lado del
celular. Para desemparejar a todos de golpe: cierra el panel y borra
`equipos-emparejados.json`; o borra `certificado-wifi.pem` (certificado nuevo: nadie pasa
hasta emparejar otra vez).

En **Inicio** de la ventanita, cada equipo dice su vía: **USB**, **Wi-Fi**, *adb por Wi-Fi*
(el respaldo de adb, que es otra cosa) o *red* (la tablet en solo lectura).

#### Qué existe por Wi-Fi

- **Sin emparejar**: `GET /favicon.ico` (vacío: lo usa la app para saber si la PC responde) y
  `POST /api/emparejar` (probar un código). **Todo lo demás contesta 401**, sin datos de la PC.
- **Emparejado**: lo mismo que por cable (botones, música, procesos, permisos de Claude Code,
  Discord, videos, fotos, video flotante, preferencias…), cada acción con el token de la página
  **y** el token del equipo. **No existen por Wi-Fi** (403): la cámara (`/api/camara/*`), la
  página `/camara`, la ventanita (`/pc`, `/api/pc/*`: desde el celular no se puede emparejar
  a otro, quitar equipos ni tocar la configuración), `/configurar`, el hook de permisos
  (`/api/permiso`) y `/api/wifi/vincular`.
- Si `"wifi"` está mal escrito (un puerto inválido o el mismo del panel), el servidor no
  arranca y dice qué está mal.

#### Firewall

El puerto del Wi-Fi (8766) tiene que poder recibir conexiones **desde tu red local**. En esta
PC el firewall lo maneja **Norton 360**, que ya dejaba pasar a la tablet hacia `node.exe` sin
reglas; si el celular dice «No encuentro el panel…», revisa en Norton (Seguridad → Firewall →
Reglas de programa) que `node.exe` no esté bloqueado. Con el **Firewall de Windows**, la regla
mínima (PowerShell **como administrador**; solo ese puerto, solo la red local, solo el perfil
Privado):

```powershell
New-NetFirewallRule -DisplayName "Panel del celular - Wi-Fi" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8766 -RemoteAddress LocalSubnet -Profile Private -Program "C:\Program Files\nodejs\node.exe"
```

Para quitarla: `Remove-NetFirewallRule -DisplayName "Panel del celular - Wi-Fi"`.

**Antivirus que revisan HTTPS** (Norton «Web Shield» y parecidos): interceptan las conexiones
HTTPS que **salen de la propia PC** y las vuelven a firmar con un certificado suyo. No afecta a
un celular que entra por Wi-Fi (esa conexión llega de fuera), pero sí a cualquier prueba hecha
*desde la PC* contra `https://<IP-PC>:8766`: verás el certificado del antivirus, no el del
panel, y su huella no coincidirá con la de la ventanita.

## App Android «Panel» (opcional)

En `android/` está el código de una app propia para el celular: una sola pantalla que muestra
el panel **a pantalla completa** (sin la barra de Chrome ni las del sistema), mantiene la
pantalla encendida y vuelve sola cuando el servidor se reinicia. No es obligatoria: sin ella
todo sigue en Chrome como siempre. Funciona **por cable** (`adb reverse`) y, si emparejas el
equipo, **por el Wi-Fi de casa** (ver *Por Wi-Fi con emparejamiento*).

- **Instalarla**: baja `panel-celular-<versión>.apk` de la página *Releases* del repositorio y,
  con el celular conectado, `adb -s <serie> install -r panel-celular-<versión>.apk` (o copia la
  APK al celular y ábrela). Nombre visible: **Panel**; paquete `net.panelcelular.app`.
- **Qué hace el servidor**: al conectar un equipo, `abrirPanel` mira si tiene la app
  (`pm path net.panelcelular.app`). Si la tiene, la abre con
  `am start -n net.panelcelular.app/.AbrirDesdePc -d 'http://localhost:<puerto>/?equipo=<serie>'`;
  si no (o si falla), abre Chrome igual que antes. Túnel, perfiles (`completo` / `ligero`),
  recargas, batería e internet por cable no cambian: la app carga la misma página por el mismo
  túnel. `"abrirAlConectar": false` vale también para la app.
- **Sin servidor**: la app muestra «Buscando el panel…» y reintenta cada 3 s; cuando la PC
  responde, el panel aparece solo. Tras 2 minutos sin panel deja que la pantalla se apague con
  su tiempo normal (al volver, el servidor la enciende). Con el panel a la vista y la PC caída,
  la página avisa a la app a los 30 s («PC desconectada») para lo mismo.
- **Botón Atrás**: no cierra la app; abre un menú con *Recargar el panel*, *Conectar por
  Wi-Fi…*, *Abrir al encender el equipo: sí/no*, *Salir* y, según el equipo, las opciones de abajo.
- **Conectar por Wi-Fi…**: *Escanear el código QR de la PC*, *Escribir código* y, ya
  emparejado, *Olvidar esta PC*. El lector de QR es propio: la cámara clásica de Android
  (`android.hardware.Camera`, la misma API de Android 5 a hoy) y la biblioteca **ZXing «core»
  3.3.3** (Apache 2.0, solo cálculo; es la última versión que funciona en Android 5 sin más
  ajustes). **Sin Google Play Services.** La imagen no sale del equipo ni se guarda.
- **Por Wi-Fi** la app carga `https://<IP de la PC>:<puerto>/` y **solo acepta el certificado
  cuya huella recibió al emparejar**: lo compara en `onReceivedSslError` (WebView) y en un
  `TrustManager` propio (sus comprobaciones y el emparejamiento); cualquier otro certificado
  se rechaza y la app lo dice («presentó otro certificado»). El token del equipo va en una
  cookie `Secure` de ese origen. Si la PC contesta 401 (lo quitaron de la lista), olvida el
  emparejamiento y avisa.
- **Qué vía usa**: el cable si `localhost` responde; si no, el Wi-Fi. Lo revisa cada 6 s con
  el panel a la vista. Solo para pruebas, la PC puede forzar el Wi-Fi aunque haya cable:
  `adb shell am start -n net.panelcelular.app/.AbrirDesdePc --es via wifi` (`--es via auto` lo quita).
- **Cómo la reconoce la página**: el user-agent termina en `PanelApp/<versión>` y existe
  `window.PanelApp` (`version()` y `pantallaEncendida(bool)`). Lo demás del user-agent queda
  igual, así que el perfil automático se decide como en Chrome.
- **Permisos**: internet (HTTP sin cifrar solo hacia `localhost`: `network_security_config.xml`
  no lo deja hacia ningún otro sitio; a la PC por Wi-Fi va siempre por HTTPS), vibrar, cámara
  (la pide al escanear el QR o al usar la pestaña Cámara, que solo funciona por cable) y
  arranque al encender. Sin Google Play Services; la única biblioteca de terceros es ZXing.
- **Enlaces a otra dirección** (p. ej. un equipo con las dos vías que pasa a «red»): la app
  solo muestra `localhost` y la PC emparejada; lo demás lo abre en el navegador del equipo.
- **En un equipo con WebView antiguo** (abajo) el panel vive en Chrome y el Wi-Fi con
  emparejamiento no aplica: Chrome no puede fijar el certificado. Ese equipo sigue por cable o
  por `"red"`.

### Arranque automático

| Cuándo | Android 5 a 7.1 | Android 8 y 9 | Android 10 a 14 | Android 15 o posterior |
|---|---|---|---|---|
| Al conectar el cable con el panel abierto en la PC | sí (servidor, por adb) | sí (servidor) | sí (servidor) | sí (servidor) |
| Al encender el equipo | sí | sí | solo con «Mostrar sobre otras apps» | no |
| Al conectar la corriente | sí | no | no | no |

- **Al conectar el cable** es la vía que siempre funciona y no depende de la app: la abre el
  servidor por adb (enciende la pantalla y lanza la app).
- **Al encender** usa `BOOT_COMPLETED`. Desde Android 10 el sistema no deja que una app abra
  una pantalla por su cuenta desde segundo plano. De Android 10 a 14 lo permite si la app tiene
  el permiso «Mostrar sobre otras apps» (el menú de la app ofrece *Permitir que se abra sola
  al encender…*, que lleva a ese ajuste; la app no dibuja nada encima de otras). En Android 15
  o posterior ese atajo ya no vale para una app normal: ahí queda el cable.
- **Al conectar la corriente** (`ACTION_POWER_CONNECTED`): desde Android 8 ese aviso no se
  entrega a receptores declarados en el manifiesto (habría que dejar un servicio siempre vivo
  solo para escucharlo; no se hizo). En Android 7.1 o anterior sí llega.
- Android solo entrega estos avisos **después de abrir la app a mano una vez**. Las dos
  opciones se apagan en el menú de la app (botón Atrás).

### Equipos con un WebView antiguo (la tablet con Android 5.1)

La app usa el *WebView del sistema*. En una tablet vieja con Android 5.1 ese componente puede ser
`com.android.webview` versión **39** (de 2014), viene en la partición de sistema y no se
actualiza desde la tienda; la página del panel necesita el equivalente a Chrome 80. Por eso
ahí la app no intenta mostrar el panel: dice que el navegador interno es antiguo y **abre el
panel en Chrome** (el Chrome 95 de la tablet sí puede), con el mismo identificador de pestaña
que usa el servidor. Sirve como lanzador (al encender, o cuando la abre el servidor) y no se
pierde nada respecto a hoy, pero tampoco se gana la pantalla completa. Opciones para tenerla en
esa tablet, de menor a mayor esfuerzo: dejarlo así; instalar un WebView más nuevo como app de
sistema (necesita root o una ROM distinta); o hacer que la app lleve su propio motor
(GeckoView: unos 50 MB más y más memoria, mala idea con 1 GB de RAM).

### Compilar y publicar

Nadie necesita Android Studio: compila **GitHub Actions** (`.github/workflows/android.yml`).

- Cada `git push` a cualquier rama compila la APK y la deja como *artifact* de la ejecución:
  `gh run download <id> -n panel-celular-apk`. Versión `0.<número de ejecución>`.
- Un tag `v*` crea además un **Release** con `panel-celular-<versión>.apk` y
  `panel-pc-<versión>.zip` (los archivos de la PC que están en el repositorio, sin `android/`
  ni `.github/`):

  ```
  git tag v1.0.0
  git push origin v1.0.0
  ```

- **Firma**: la APK de release se firma con un keystore que **no está en el repositorio**. Vive
  en `%USERPROFILE%\.panel-celular-firma\` (keystore, sus contraseñas y un LEEME) y en los
  secretos de Actions `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
  `ANDROID_KEY_ALIAS` y `ANDROID_KEY_PASSWORD`. Guarda una copia de esa carpeta: sin esa clave,
  una versión nueva no se instala encima de la anterior (habría que desinstalar la app). Sin
  secretos (un fork) las ramas compilan una APK de depuración y los tags fallan a propósito.
- A mano, con el SDK de Android y JDK 17: `cd android` y `gradlew assembleDebug`.

## Escritorio (pantalla libre)

La primera pestaña es una pantalla tipo escritorio donde acomodas **widgets** donde quieras y del
tamaño que quieras, todo desde el celular (en horizontal):

1. Toca el **lápiz ✎** (arriba a la derecha) o *Ajustes → Editar escritorio*.
2. **Mover**: arrastra el widget. **Tamaño**: arrastra su esquina inferior derecha.
   **Quitar**: la ✕ roja. **Agregar**: botón *＋ Agregar widget* y elige de la lista.
3. Toca **Listo**. No hay que guardar: cada cambio se guarda solo en la PC.

- La cuadrícula tiene 12 columnas; 6 filas llenan la pantalla y puede crecer hasta 24 (la página
  se desliza). Los widgets nunca se enciman: al soltar uno sobre otro, el de abajo se recorre.
  Si arrastras hasta el borde de abajo la página baja sola; mientras editas también puedes
  deslizarla con el dedo en la franja libre de la derecha.
- Widgets: reloj y fecha, CPU, RAM, GPU, Disco (cada uno con su gráfica), música con controles,
  letra de la canción, sesiones de Claude, subagentes (solo los agentes con su %), procesos (más CPU / más memoria), clima, pomodoro,
  batería del celular, video flotante de la PC, **avatar** (personaje 3D, ver abajo) y botones
  de `config.json` (todos, o un widget por cada `grupo`).
  Puedes poner el mismo widget varias veces. Fuera del modo edición funcionan normal: los
  botones pulsan, el pomodoro es el mismo de la pestaña Enfoque, etc.
- *Restablecer* (dos toques) vuelve al diseño inicial. En vertical los widgets se apilan en una
  columna y no se puede editar.

### Barras en la app Android

Esto es opcional: en **Ajustes → Pestañas de abajo (app)** elige «Esconder solas»
(`"pestanasAuto": true` en `preferencias.json`; viene apagado y la opción solo sale en la app).
Con «Siempre visibles» la app se ve como en Chrome, con barra arriba y pestañas abajo.

Con «Esconder solas», la barra de pestañas se muestra al abrir el panel y se oculta tras
cuatro segundos sin usarla. Desliza hacia arriba desde la franja justo encima del gesto de Inicio de Android
para recuperarla. Mientras mantienes el dedo en la barra o recorres las pestañas, sigue
visible. Con movimiento reducido, aparece y desaparece sin animación.

También con «Esconder solas», en **Música**, **Escritorio** y **Escritorio 2** la barra
superior deja espacio al contenido.
Los accesos a edición del escritorio, cambio de conexión y video flotante aparecen dentro
de la vista cuando están disponibles. El resto de las pestañas conserva la barra superior.
En horizontal, el fondo llega a ambos extremos y los controles se apartan del recorte
que reporta Android. En Música, toca o arrastra la barra continua para cambiar la posición
si el reproductor de Windows admite esa acción. En solo lectura se muestra el avance.

### Pantalla limpia (solo widgets)

*Ajustes → Pantalla limpia → Solo widgets* (`soloWidgets` en `preferencias.json`, apagado de
fábrica) quita la barra de arriba y las pestañas: el Escritorio llena la pantalla. Lo que decía
la barra está en widgets: **Reloj**, **Clima** y el nuevo **Estado** (conexión con la PC,
batería del equipo, la vía y el aviso del video flotante). Para moverte:

- Deslizar entre páginas sigue funcionando.
- **Mantén presionado el Escritorio** (~0,6 s, fuera de un botón) y sale una hoja con *Editar
  escritorio*, *Ajustes*, *Mostrar barras* (apaga el modo) y las demás páginas.
- Un escritorio vacío muestra un botón **Opciones** que abre esa misma hoja.
- Fuera del Escritorio queda una franja mínima arriba para volver a él y abrir la hoja.

Como todas las preferencias, vale para todos los equipos que abren el panel.

### Escritorio 2

La segunda pestaña es **otro escritorio igual de libre**, con su propia lista de widgets
(`escritorio2` en `preferencias.json`). Empieza vacío. El ✎ edita el escritorio que estás viendo
(desde *Ajustes → Editar escritorio*, el último que viste). *Restablecer* en el Escritorio 2 lo
deja vacío. Se oculta o se mueve como cualquier pestaña en Ajustes.
El video flotante y el avatar solo funcionan en el escritorio que está a la vista.

## Widget Avatar (personaje 3D)

El widget **Avatar** (🧍, en *＋ Agregar widget*; tamaño mínimo 3 × 3) muestra el personaje del
proyecto hermano `avatar-harness`, dibujado **en el celular** con WebGL (Three.js).

- **Vestuario**: dentro del widget hay una muestra de color por cada outfit y los botones
  **Gorro** y **Capa**. La elección se guarda en `preferencias.json`
  (`"avatar": { "outfit": "Neón", "gorro": true, "capa": false }`; `outfit: ""` es el primero de
  la lista) y se aplica al instante en todos los widgets Avatar y en los demás paneles abiertos.
- **Reacciona a Claude Code**: en reposo está quieto y respira; si alguna sesión está
  trabajando, camina en su lugar; si alguna te espera (permiso pendiente o "Te necesita"),
  saluda cada 4 s hasta que la atiendas; cuando una sesión termina, da un salto. Tocar al
  personaje lo hace saludar.
- **No hay copia del código**: `server.js` sirve `character.js`, `wardrobe.js` y Three.js
  directamente desde la carpeta de `"avatar": { "carpeta": "..\\avatar-harness" }` de `config.json` (sin esa clave el widget no existe).
  Un outfit nuevo en `wardrobe.js` aparece en la app de escritorio y en el panel (al recargar la
  página; no hace falta reiniciar el servidor). Si esa carpeta no existe, el widget lo dice.
- **Cuidado del celular** (calor y batería):
  - Three.js (~700 KB) solo se descarga si hay un widget Avatar en el Escritorio.
  - Sin sombras reales ni mapa de entorno: dos luces y una sombra pintada bajo los pies.
  - Resolución limitada a 1.5× (la pantalla de un celular actual es ~2.8×).
  - 30 cuadros por segundo al moverse y 15 en reposo; la mitad si la batería llega a 40 °C.
  - El dibujo **se detiene** cuando no se ve: otra pestaña del panel, Chrome en segundo plano,
    modo descanso, reposo (PC desconectada), mientras editas el Escritorio y con un video a
    pantalla completa. En modo edición queda una imagen fija.
  - Varios widgets Avatar comparten un solo dibujo 3D: el más grande lo muestra y los demás
    copian la imagen.

## Ajustes (temas, tamaño y pestañas)

La última pestaña, **Ajustes**, cambia la apariencia desde el celular:

- **Tema**: AMOLED negro (el predeterminado), Midnight azul, Cálido, Claro y cuatro más con
  carácter propio:
  - **Grafito**: gris neutro, sin negro puro, con acento azul acero.
  - **Instrumento**: el panel como un aparato de mesa. Grafito cálido, tinta crema, una sola
    señal naranja, letra condensada, nada brilla; cada métrica lleva un cuadrito de su color y
    las barras son una escala de rayitas que se asienta como una aguja (se pasa un poco y vuelve).
  - **Terminal**: fósforo verde con un tono por métrica (los avisos siguen en ámbar y rojo),
    líneas de barrido y viñeta fijas, barras de bloques, títulos con `>` y etiquetas con `$`,
    letra monoespaciada y cifras de píxeles (VT323), tarjetas con marcas en las esquinas.
  - **Neumorfismo**: tarjetas del color de la página que se distinguen solo por la luz (una, arriba
    a la izquierda): lo que sobresale lleva brillo y sombra, lo elegido y las barras se hunden.
    Sin bordes y con más separación. En el perfil ligero la luz no se difumina (queda un bisel).

  El modo descanso siempre es negro, con cualquier tema, porque su trabajo es cuidar la pantalla.
- **Tamaño de letra y tarjetas**: Compacto, Normal o Grande.
- **Color de acento**: *El del tema* (el predeterminado: cada tema usa el suyo) o uno de 9
  (azul, cian, turquesa, verde, lima, ámbar, naranja, rosa, violeta). Con uno elegido, además
  de lo que ya usaba el acento (anillo del Pomodoro, chips, bordes al editar), lo seleccionado
  (botones de modo, pestaña activa) se pinta con él. En el tema Claro cada acento usa un tono
  más oscuro para que se lea sobre blanco. En **Instrumento** el acento elegido sustituye a la
  señal naranja; en **Terminal** pinta los detalles (las marcas de las esquinas, los `>`, lo
  seleccionado) y el texto sigue en verde; con **Vidrio** también tiñe una mancha de la malla.
  Los colores están en el CSS de `public/index.html`
  (bloque "Acento elegido") y los nombres válidos en `ACENTOS` de `server.js`.
- **Esquinas de las tarjetas**: Poco (10 px), Normal (18 px) o Mucho (26 px). Instrumento,
  Terminal y Neumorfismo usan su propia escala (5 / 10 / 16, 0 / 4 / 10 y 12 / 20 / 28 px).
- **Tipo de letra**: *Original* (la del tema: la del sistema, condensada en Instrumento,
  monoespaciada en Terminal), Redondeada, Condensada, Mono, JetBrains Mono, VT323 (retro, de
  píxeles) o Share Tech. Redondeada (Varela Round), JetBrains Mono, VT323 y Share Tech Mono van
  incluidas en `public/fuentes/` (licencia SIL OFL, cada una con su `OFL-*.txt`); el navegador
  solo descarga la que se usa. Condensada y Mono usan las del equipo.
- **Superficie de las tarjetas**: *Normal*, *Plana* (sin relieve), *Sin borde* o *Vidrio*
  (tarjeta translúcida ahumada con brillo a 145° y borde claro, sobre una malla de manchas de
  color fija que toma los colores del tema y del acento). El vidrio no desenfoca nada en vivo
  (sin `backdrop-filter`), así que también vale en el perfil ligero.
- **Barras de uso**: *Las del tema* (segmentadas solo en Terminal e Instrumento), *Lisas* o
  *Segmentadas* (en cualquier tema).
- **Medidores de CPU, RAM, GPU y disco**: *Número y barra* (lo de siempre, con su gráfica) o
  *Anillo* (un anillo con el porcentaje dentro), en Sistema y en los widgets de métrica. El
  anillo usa el color de cada métrica y cambia por nivel igual que la barra.
- **Pestañas**: ▲ ▼ cambian el orden y *Visible / Oculta* decide cuáles aparecen (incluido el
  Escritorio). Ajustes siempre queda al final y no se puede ocultar.

Las tarjetas llevan un relieve sutil (brillo fino arriba, sombra fina abajo, sin desenfoque:
no cuesta nada en el perfil ligero). En Sistema y en los widgets de métricas, la gráfica lleva un
relleno tenue bajo la línea y la barra de uso cambia por nivel: verde, **ámbar desde 80 %** y
**rojo desde 95 %** (el número también cambia de color).

Los temas Instrumento, Terminal y Neumorfismo, el vidrio y parte de sus paletas están adaptados
de [PhoneBox](https://github.com/ersinkoc/phonebox) (© 2026 Ersin KOÇ, licencia MIT); el aviso
va también en el CSS.

Tema, tamaño, acento (`"acento"`), esquinas (`"radio"`), tipo de letra (`"fuente"`), superficie
(`"superficie"`), barras (`"barras"`), medidores (`"medidor"`) y pestañas se guardan en **`preferencias.json`** (junto a `server.js`), así que sobrevive a recargar
la página y a reiniciar el panel, y se aplica al instante en cualquier otro panel abierto.
Si borras ese archivo se vuelve a lo predeterminado; si está dañado, el panel arranca con lo
predeterminado y deja una copia en `preferencias.json.corrupto`.

## Páginas (desliza o toca las pestañas)

| Página | Qué muestra |
|---|---|
| Escritorio | Tus widgets acomodados a tu gusto (ver arriba) |
| Escritorio 2 | Un segundo escritorio, vacío al inicio (ver arriba) |
| Sistema | CPU, RAM, GPU (uso, VRAM, temperatura) y disco C:, con historial del último minuto |
| Claude | Sesiones de Claude Code abiertas: si están trabajando o esperando, tu último pedido, la última respuesta y sus **subagentes** (ver abajo). **Solo lectura** |
| Control | Lo que suena en la PC (anterior / pausa / siguiente) y los botones de `config.json` |
| Enfoque | Pomodoro 25/5, 50/10 o 15/3; vibra y suena al terminar cada bloque |

## Subagentes de Claude Code

Cada sesión de la página Claude (y del widget *Sesiones de Claude*) muestra los subagentes que
lanzó: los que están trabajando y los que terminaron en los últimos 10 minutos.

- **Cronómetro** que corre en vivo mientras trabaja; al terminar queda cuánto tardó.
- **Pasos**: cuántas herramientas lleva usadas, y cuál está usando ahora (p. ej. `Bash: Run tests`
  o `Read: server.js`), más el modelo (Fable, Opus, Sonnet, Haiku).
- **Porcentaje**: un subagente no sabe cuánto le falta, así que el % es del grupo: con 2 o más
  aparece una barra "2 de 3 listos · 67 %".
- En el modo descanso se ve cuántos subagentes trabajan.
- Widget **Subagentes** (🤖) para el escritorio: solo los agentes **activos de todas las sesiones**
  en una lista (cada uno dice de qué sesión es), con su cronómetro y una barra de cuántos de
  los recientes ya terminaron.

Se lee de `subagents/agent-*.meta.json` junto al historial de la sesión (sin hooks nuevos). De la
conversación del subagente solo se cuentan las herramientas; no se manda su texto. Uno que no
escribe nada en 30 minutos sin haber terminado se da por cerrado y se oculta.

## Modo descanso y batería

- Tras `descansoMinutos` (3 por defecto) sin tocar la pantalla, todo se vuelve negro salvo un
  reloj tenue que cambia de lugar cada minuto (y, si aplica, el pomodoro y cuántas sesiones de
  Claude están trabajando). Protege la pantalla AMOLED de quemarse y baja el calor.
  Un toque o un aviso de Claude lo quita; el toque que despierta no pulsa nada. No se activa
  mientras se reproduce un video ni mientras se ve el video flotante de la PC. `0` lo desactiva.
- Arriba a la derecha se ve la batería del celular (nivel, si carga y temperatura; en rojo
  desde 40 °C). Recomendado: en el celular, *Ajustes → Batería → Protección de la batería →
  Máxima*, para que no pase el día al 100 %.

## Más páginas

- **Procesos**: los 10 programas con más CPU y con más memoria (agrupados por nombre). Tocar ✕
  dos veces cierra todas sus ventanas. Windows, el panel y Claude Code están protegidos.
- **Música**: lo que suena en grande, con barra de avance y **letra sincronizada** de LRCLIB
  (solo se envía título, artista, álbum y duración; `"letras": false` lo apaga). Funciona con
  canciones; los videos normales no tienen letra. La **portada** de la canción va detrás del
  título (aquí, en la tarjeta de Control y en el widget) y, desenfocada, de fondo de la pestaña.
  Sale del control multimedia de Windows (no de internet): `worker.ps1 portada` la lee cuando
  cambia la canción y el celular la pide a `/api/musica/portada?t=<token>&v=<id>`.
- **Calma**: respiración guiada (4·6, caja 4·4·4·4, 4·7·8) con vibración en cada cambio.
- **Clima** en el encabezado (Open-Meteo, sin cuenta): pon tu ciudad en `"clima": {"ciudad": "..."}`.
  Tocarlo muestra el pronóstico de 4 días.
- **Fotos en el modo descanso**: carpetas en `"carpetasFotos"`; cambia de foto cada minuto.
- **Reposo**: si la PC deja de responder 30 s, la pantalla queda negra ("PC desconectada") y
  Android la apaga sola. Al volver la PC, el panel se recupera y enciende el celular.

## Permisos de Claude Code desde el celular

`permiso.mjs` está registrado como hook `PermissionRequest`. Cuando una sesión va a pedir
permiso, el celular muestra la herramienta y el comando con **Permitir / Denegar / En la PC** y
una cuenta regresiva (`permisosSegundos`, 45 por defecto). Si eliges *En la PC*, se acaba el
tiempo o el panel está cerrado, aparece el diálogo normal en la terminal (mientras tanto la
terminal espera). Solo el panel puede contestar: el hook usa un secreto local que se renueva en
cada arranque (`.secreto-hook`). Se apaga con `"permisosDesdeCelular": false`.

## Internet por cable

El celular no tiene antena ni Wi-Fi que funcionen, así que el panel arranca **gnirehtet**
(Genymobile, `gnirehtet/`, v2.5.1 con checksum verificado): comparte el internet de la PC por
el cable USB mediante una "VPN" local en el celular (ícono de llave arriba). Así Chrome deja
de mostrar "Sin conexión a Internet". Todo el tráfico del celular sale por la PC.
Se desactiva con `"internetPorCable": false` en `config.json`.

Con varios equipos, en la PC corre solo el servidor de relevo (`gnirehtet relay`) y el cliente
se arranca **equipo por equipo** (`gnirehtet start <serie>`), únicamente en los que lo necesitan.
Hoy solo lo recibe el celular principal. La primera vez, el equipo muestra el aviso de Android para permitir
la VPN: hay que aceptarlo en su pantalla. Si el arranque falla, el panel lo reintenta cada 15 s.
**La tablet lleva `"internetPorCable": false`**: se probó con gnirehtet (2026-12-06) y su puerto
USB se corta con tráfico fuerte (se perdía adb), así que su cable se usa solo para el
`adb reverse` del panel, que es tráfico ligero, y su internet es su propio Wi-Fi.
A un equipo con `"internetPorCable": false` (ver *Varios
equipos y perfiles*) no se le toca la red; si tenía la VPN de gnirehtet encendida de antes, el
panel se la detiene al conectarlo (la app `com.genymobile.gnirehtet` queda instalada; se quita
con `gnirehtet\gnirehtet.exe uninstall <serie>` si ya no se quiere).

## Avisos de Claude Code

`hook.mjs` está registrado como hook (SessionStart, UserPromptSubmit, Stop, Notification y
SessionEnd) en el `settings.json` de cada carpeta de configuración de Claude Code que quieras ver (`~/.claude` y las demás de `claudeCode.carpetas`). Cada sesión anota
sus eventos en `eventos.jsonl` (solo el evento, la carpeta y el aviso de Claude Code, nunca la
conversación) y el panel:

- muestra **todas** las sesiones abiertas, de todas esas carpetas de configuración;
- cuando una sesión **termina** de responder: aviso verde, dos tonos y vibración corta;
- cuando **pide permiso** o necesita algo: aviso naranja que se queda hasta que la atiendas,
  tres tonos y vibración larga; la sesión sube al primer lugar de la lista;
- enciende la pantalla del celular si estaba apagada.

Tocar un aviso lleva a la página Claude. Las carpetas de `ignorarCarpetas` en `config.json`
no se muestran (p. ej. las sesiones automáticas de claude-mem). Para quitar los hooks, borra
las entradas que apuntan a `panel-celular/hook.mjs` (hay respaldo en `settings.json.antes-panel.bak`).

El sonido funciona después de tocar la pantalla una vez (regla de Chrome).

## Cámara como webcam de la PC

**Solo por cable.** Por Wi-Fi la pestaña sale con los botones apagados y la nota «Solo por
cable», y el servidor no acepta la cámara por ahí.

1. En el celular, pestaña **Cámara** → **Encender** (la primera vez Chrome pide permiso).
2. En la PC abre `http://localhost:8765/camara`. En OBS: *Fuente → Navegador*, URL
   `http://localhost:8765/camara?limpio` (sin textos encima), 1920×1080.

El celular solo manda imágenes mientras alguien está viendo esa página; si nadie la ve, la
cámara queda en vista previa y no gasta datos del cable. Es video sin audio, hasta 20 fps.
**Cambiar cámara** alterna entre la trasera y la frontal.

## Videos en el celular

La pestaña **Videos** lista los videos (mp4, webm, mov, mkv, m4v) de las carpetas de
`carpetasVideo` en `config.json` (por defecto `Videos\Panel` y `Descargas`, hasta 3 niveles
de subcarpetas) y los reproduce en el celular por el cable. Solo se pueden abrir archivos
dentro de esas carpetas. Si un video no se reproduce, es por el formato: los mp4 (H.264)
funcionan siempre.

## Video flotante de la PC en el celular (espejo de la ventana PiP)

Cuando pones un video en **ventana flotante** en el navegador de la PC (YouTube, Crunchyroll,
etc.: clic derecho dos veces sobre el video → *Imagen con imagen*, o el botón de la barra de
direcciones), el celular lo muestra por el cable. **El sonido sigue saliendo por la PC.**

- **A pantalla completa**: aparece solo en cuanto se detecta la ventana flotante, con franjas
  negras para conservar la proporción. Un toque muestra los controles: **✕** para cerrar y
  anterior / pausa / siguiente (las mismas teclas multimedia de la pestaña Control: actúan sobre
  lo que Windows considere "lo que está sonando", que puede ser Spotify y no el video).
  Tras cerrarlo, el botón **▶ Video flotante** del encabezado lo vuelve a abrir.
- **Ajustes → Video flotante de la PC**: *Abrir solo* (predeterminado) o *Solo avisar* (no
  interrumpe: solo sale el botón ▶ del encabezado y un aviso corto). Se guarda en
  `preferencias.json` como `espejoAuto`. No se abre solo mientras editas el Escritorio o ves
  un video de la pestaña Videos.
- **Widget "Video flotante de la PC"** para el Escritorio: muestra el video en su recuadro (o
  "Sin video flotante" si no hay); tocarlo lo pone a pantalla completa.
- **La ventana se esconde sola en la PC mientras la ves en el celular** (ver el apartado
  siguiente) y vuelve a su lugar cuando dejas de verla.
- El modo descanso no entra mientras el video se está viendo (completo o en el widget).
- Si cierras la ventana flotante en la PC, la vista del celular se cierra sola. Si la mueves
  no pasa nada; si le cambias el tamaño, la transmisión se reinicia sola en ~1 s.
- Aunque otra ventana tape la flotante, al celular solo llega el video (se captura la ventana,
  no la pantalla). El puntero del ratón no se transmite.

### Esconder la ventana flotante en la PC mientras se ve en el celular

Para no tener el mismo video dos veces, mientras el celular lo está mostrando la ventana
flotante **se mueve sola fuera de la pantalla de la PC** (a la derecha del último monitor); la
captura sigue igual porque se captura la ventana, no la pantalla. Cuando el celular deja de
mostrarlo, la ventana **vuelve exactamente a donde estaba**.

- **Ajustes → Esconder la ventana flotante en la PC mientras se ve en el celular**:
  *Esconderla* (predeterminado) o *Dejarla a la vista*. Se guarda en `preferencias.json` como
  `espejoEsconder`.
- **Cuándo se esconde**: mientras haya al menos un "visor" del video, es decir, la vista a
  pantalla completa abierta o un widget del Escritorio transmitiendo (a la vista). Se decidió
  así, y no "siempre que el panel esté abierto con el celular conectado", porque un panel
  abierto en otra pestaña o en modo descanso no está mostrando el video, y entonces la ventana
  hace falta en la PC. Con *Abrir solo* activado en la práctica es lo mismo: al aparecer la
  ventana flotante el celular la abre y la PC la esconde (tarda ~0.1 s).
- **Cuándo regresa**: 2.5 s después de quedarse sin visores (al cerrar la vista con ✕, cambiar
  de pestaña sin widget a la vista, entrar el modo descanso, cerrar el panel o desconectar el
  celular). La espera evita que la ventana vaya y venga al pasar del widget a pantalla completa.
- **Botón "Mostrar en la PC"** (arriba, en la vista a pantalla completa; aparece al tocar el
  video): la regresa a la pantalla de la PC sin dejar de verla en el celular. El mismo botón
  pasa a decir **"Esconder en la PC"** para volver a esconderla; también se vuelve a esconder
  sola la próxima vez que abras la vista.
- **Si la mueves tú en la PC** mientras está escondida (o la trae a la vista otro programa), el
  panel no pelea: se queda donde la pusiste y no se vuelve a esconder hasta que reabras la
  vista (o pulses "Esconder en la PC"). Si la cierras, no pasa nada.
- No le quita el foco a lo que estés haciendo ni cambia su tamaño: solo la cambia de lugar.

Para que la ventana **nunca se quede perdida** fuera de la pantalla:

| Qué pasa | Qué hace el panel |
|---|---|
| Cierras la vista, el panel o se desconecta el celular | Vuelve a su lugar exacto tras 2.5 s |
| Cierras la ventana de `iniciar.cmd` (cierre normal) | `worker.ps1` nota que el servidor se fue y la regresa a su lugar exacto (~0.1 s) |
| Matan `node` a la fuerza | Lo mismo: `worker.ps1` sobrevive lo justo para regresarla |
| Matan `worker.ps1` | El servidor lo reinicia en ~2 s y, al arrancar, trae la ventana a la esquina inferior derecha del monitor principal (ya no sabe la posición original). Si el celular la sigue viendo, se vuelve a esconder |
| Cambia la configuración de pantallas y su lugar original ya no existe | Vuelve a la esquina inferior derecha del monitor principal |
| Se mueren `node` y `worker.ps1` a la vez (p. ej. se cierra todo el árbol de procesos) | Se queda fuera hasta que vuelvas a abrir `iniciar.cmd`: al arrancar se trae a la esquina del monitor principal. Sin el panel, cierra el video flotante desde su pestaña y ábrelo de nuevo |

Probado con Chrome 158 (2026-12-01), dos monitores: escondida se ven ~29.5 cuadros por segundo
en el celular (igual que a la vista: Chrome no baja el ritmo del video aunque la ventana esté
fuera de la pantalla), la foto fija del video en pausa funciona escondida y la ventana vuelve al
mismo píxel. **Con Edge y Firefox no se ha probado esconderla**: Edge usa el mismo motor que
Chrome; Firefox podría dejar de pintar el video al quedar fuera de la pantalla. Si con alguno
el video se congela en el celular, pon *Dejarla a la vista* en Ajustes.

### Cómo funciona y cuánto cuesta

- Cada segundo, `worker.ps1` revisa si hay una ventana flotante (una pasada por la lista de
  ventanas; solo mientras hay un panel abierto). La regla es estricta a propósito, para no
  capturar nunca otra ventana: debe ser del proceso y la clase de ventana de un navegador
  conocido, estar visible y *siempre encima*, y tener el **título exacto** que el navegador le
  pone a su ventana flotante (ver la tabla).
- Si el video está en pausa cuando abres la vista, se muestra una foto fija de esa misma
  ventana (la captura en vivo solo manda cuadros cuando la imagen cambia).
- **ffmpeg** (filtro `gfxcapture`, Windows Graphics Capture) captura esa ventana por su
  identificador a 30 cuadros por segundo y la manda como MJPEG (`/api/espejo/mjpeg`, un `<img>`
  como el de la cámara). Las ventanas de más de 1280×720 se reducen en la GPU.
- `worker.ps1` corre dentro de un `cmd` (como "nieto" de node) a propósito: Windows mata a los
  hijos directos de node cuando node muere, y así el worker alcanza a regresar la ventana
  escondida aunque maten al servidor a la fuerza.
- ffmpeg **solo corre mientras el celular lo está viendo**: se cierra 1.5 s después de salir de
  la vista (otra pestaña, modo descanso, panel en segundo plano), al cerrar la ventana flotante
  y al cerrar el panel. Medido en esta PC: ffmpeg ≈ 1–1.5 % de la CPU total (10–18 % de un
  hilo), ~29 cuadros por segundo en el celular y ~0.1 s de retraso.
- Requiere ffmpeg 8 o más nuevo (`winget install Gyan.FFmpeg`). Se busca solo en la carpeta de
  winget; si está en otro lado, pon la ruta en `config.json`: `"ffmpeg": "C:\\ruta\\ffmpeg.exe"`.

Qué navegadores cubre:

| Navegador | Título que se reconoce | Estado |
|---|---|---|
| Chrome | *Pantalla en pantalla*, *Imagen en imagen*, *Picture in picture* | Probado (Chrome 158 en español) |
| Edge | *Imagen con imagen*, *Imagen en imagen*, *Picture in picture* | Sin probar con una ventana real; los títulos salen de los archivos de idioma de Edge 158 instalado |
| Firefox | *Picture-in-Picture* (así sale también en español de México), *Imagen en imagen* | Probado con una ventana real (2026-12-01); su ventana PiP es de clase `MozillaDialogClass` |
| Brave, Vivaldi, Opera, Chromium | Los mismos de Chrome | Sin probar (no están instalados); usan el mismo motor y los mismos textos |

Qué **no** cubre:

- Otros reproductores de escritorio (MPC-HC, Películas y TV, etc.); VLC sí, ver abajo.
- **Ventanas flotantes hechas por el sitio** (*Document Picture-in-Picture*: la minillamada de
  Google Meet, el minirreproductor nuevo de algunos sitios): su título lo pone la página, así
  que no se pueden reconocer con una regla fija sin arriesgarse a capturar otra cosa.
- **Minirreproductores dentro de la página** (el de YouTube al bajar en la página, el modo
  teatro): no son una ventana aparte.
- El "video emergente" propio de Opera si usa otro título, y navegadores que no estén en la
  tabla. Para agregar uno hay que editar la lista de `PanelVentanas` en `worker.ps1`.
- Video protegido (Netflix, Prime y similares): sale en negro, como en cualquier captura.
- Si hay dos ventanas flotantes a la vez (p. ej. una de Chrome y otra de Edge) se muestra una sola.

### VLC

Lo que reproduce **VLC** en la PC también se puede ver en el celular, por el mismo camino que el
video flotante:

- Mientras VLC tiene un video en pantalla, arriba en el panel aparece **▶ VLC**. Tócalo para verlo.
  VLC **nunca se abre solo** en el celular (aunque esté puesto *Abrir solo* en Ajustes): abrir
  VLC en la PC no quiere decir que lo quieras ver en el celular, y abrir la vista lo esconde de
  la PC.
- Se manda **solo el video**: ffmpeg captura la ventana de VLC y recorta la zona del video (la
  ventana hija `VLC video main`), sin menú ni controles. Si cambias el tamaño de VLC o muestras
  u ocultas la lista de reproducción, el recorte se ajusta solo en ~1 s.
- Con *Esconderla* en Ajustes, VLC se va fuera de la pantalla de la PC mientras lo ves en el
  celular y vuelve a su lugar al cerrar la vista, con las mismas garantías de la tabla de arriba.
- La calidad depende del **tamaño de la ventana de VLC**: se captura lo que VLC dibuja, así que
  con la ventana chica el celular ve una imagen ampliada. Agranda VLC antes de mandarlo.
- Regla de reconocimiento: proceso `vlc.exe`, ventana Qt visible y sin minimizar, título que
  termina en *- Reproductor multimedia VLC* o *- VLC media player*, y con una zona de video visible.
- No cubre VLC en **pantalla completa** (VLC pasa el video a otra ventana) ni VLC minimizado.

#### 📱 Pasar al celular (el archivo, no la captura)

En la vista de VLC está el botón **📱 Pasar al celular**: el celular reproduce el **mismo
archivo** por el cable, con su calidad original (resolución y cuadros por segundo del video, sin
volver a comprimirlo), y VLC se **pausa y se minimiza** en la PC. El sonido sale **del celular**.

- La PC decide qué archivo es: el título de la ventana de VLC debe coincidir con el archivo más
  reciente de VLC (`%APPDATA%\vlc\vlc-qt-interface.ini`, lista *RecentsMRL*). Si en VLC está
  desactivado *Guardar elementos recientes*, no lo encuentra. El celular no manda rutas: solo
  pide "pásalo", y recibe un id al azar que solo sirve para ese archivo.
- La pausa se manda **solo a la ventana de VLC** (`WM_APPCOMMAND`), no como tecla multimedia
  global, así que Spotify u otro reproductor no se enteran.
- Según el formato:
  | Archivo | Qué hace la PC | Adelantar en el celular |
  |---|---|---|
  | mp4/m4v/mov con H.264 (8 bits) o AV1, y audio AAC/MP3/Opus/FLAC; webm con VP8/VP9/AV1 | Nada: manda el archivo tal cual | La barra normal |
  | H.264/VP9 en otro contenedor (mkv…) o con otro audio | ffmpeg lo reempaqueta al vuelo (el video se copia; el audio, si hace falta, se pasa a AAC) | Botones −5 min / −30 s / +30 s / +5 min |
  | HEVC, avi viejos, etc. | La NVIDIA lo convierte a H.264 (hasta 1080p) | Los mismos botones |
- La posición se guarda en el celular: si cierras y lo vuelves a pasar, sigue donde ibas. No
  sabe en qué minuto iba VLC (para eso habría que activar la interfaz web de VLC).
- Medido el 2026-12-01 con un mp4 H.264: VLC 0.1 % de CPU (en pausa), servidor 0.05 %, sin ffmpeg.
- Probado el 2026-12-01 con VLC 3 en español: recorte correcto, foto fija en pausa correcta,
  escondido a la derecha del escritorio y de regreso al mismo píxel.

## Discord (tu llamada de voz)

El widget **Discord (llamada de voz)** del Escritorio muestra el canal de voz en el que estás en
la app de Discord de la PC: quién está, quién habla en ese momento (anillo verde en su foto),
quién tiene el micrófono o los audífonos apagados, y abajo dos botones grandes: **🎤 Silenciar /
Activar micrófono** y **🎧 Ensordecer / Volver a oír**, que muestran el estado real (también si
lo cambias desde Discord).

Funciona con la **RPC local oficial de Discord** (la tubería `\\?\pipe\discord-ipc-0` … `-9`
que abre la app de escritorio). No hay bot ni se usa tu contraseña ni tu token de usuario:
Discord te enseña un aviso de autorización en su propia app y tú lo aceptas una vez. Todo el
código está en `discord.js`.

### Ponerlo a andar (una sola vez)

1. Entra a <https://discord.com/developers/applications> con **la misma cuenta** que usas en la
   app de Discord de la PC → **New Application** → ponle un nombre (por ejemplo «Panel»).
   Tiene que ser tu cuenta: una aplicación sin aprobar por Discord solo puede usar estos
   permisos (`rpc`) con su dueño y con las cuentas que agregues en **App Testers**.
2. En **OAuth2**: copia el **Client ID**; pulsa **Reset Secret** y copia el **Client Secret**;
   en **Redirects** agrega exactamente `http://localhost` y guarda los cambios. (Nadie abre esa
   dirección: Discord solo exige que haya una registrada y que sea la misma al pedir el token.)
3. En `config.json` agrega la clave `"discord"` (el Client ID va entre comillas):

   ```json
   "discord": { "clientId": "123456789012345678", "redirectUri": "http://localhost" }
   ```

   `redirectUri` es opcional (por defecto `http://localhost`); si pones otra, debe ser idéntica
   a la de **Redirects**. Sin la clave `"discord"` la función queda apagada: no se abre ninguna
   tubería ni se hace ninguna petición. Si la clave está mal escrita, el servidor no arranca y
   dice qué falla.
4. Crea, junto a `server.js`, el archivo **`discord-secreto.json`** con el Client Secret:

   ```json
   { "clientSecret": "pega-aquí-el-client-secret" }
   ```

   El secreto **no va en `config.json`** (el servidor lo rechaza si lo encuentra ahí).
5. Reinicia el panel (cierra la ventana de `iniciar.cmd` y ábrela otra vez) y agrega el widget:
   Escritorio → ✎ → **Agregar** → «Discord (llamada de voz)».
6. Con Discord abierto en la PC, toca **Conectar Discord** en el widget. En la app de Discord
   aparece un aviso («Panel quiere acceder a tu cuenta»): pulsa **Autorizar**. Solo se pide una
   vez; el permiso queda guardado en `discord-token.json` y se renueva solo.

### Qué muestra el widget según el caso

| Texto | Qué pasa |
| --- | --- |
| «Discord no está configurado en la PC» | Falta `"discord"` en `config.json` (o no has reiniciado el panel). |
| «Abre Discord en la PC» | La app de escritorio está cerrada. El panel la busca cada 15 s, sin llenar el log. |
| Botón **Conectar Discord** | Falta autorizar (o el permiso caducó y no se pudo renovar). Debajo sale el motivo si hubo un error: secreto mal copiado, `redirectUri` distinto, sin internet… |
| «Acepta el aviso en la app de Discord de la PC…» | El aviso está abierto en Discord esperándote (hasta 3 minutos). |
| «No estás en un canal de voz» | Conectado, pero sin llamada. Los botones de micrófono y audífonos sí funcionan. |
| «Discord no está disponible» + motivo | Discord no reconoce el `clientId`: revisa el Client ID de `config.json`. |
| «Discord solo se ve por el cable o por Wi-Fi con el equipo emparejado…» | Abriste el panel por la red de casa (solo lectura). |

### Por dónde viaja

- **Por cable y por Wi-Fi emparejado** (las vías con control y token): sí. El evento `discord`
  lleva el nombre del canal y, de cada persona, su nombre, su id de Discord y si habla / está
  silenciada. Las fotos las descarga **la PC** (`cdn.discordapp.com`) y se las da al equipo en
  `/api/discord/avatar/<id>`; la tablet no sale a internet. Solo se sirven fotos de quien está
  en tu canal en ese momento (no es un proxy), con caché en memoria de hasta 100.
- **Por la red de casa (solo lectura): nada.** Ni el evento, ni las fotos, ni los botones (el
  evento no está en `EVENTOS_RED` y las rutas no están en `RUTAS_RED`).
- La PC solo habla con internet para esto en dos casos: `discord.com` al autorizar y al renovar
  el permiso (cada ~7 días), y `cdn.discordapp.com` para las fotos. Se verifica el certificado
  con las autoridades de Node más las de Windows (por el antivirus, que inspecciona el HTTPS).

### Rutas y permisos

- `POST /api/discord/silenciar` y `POST /api/discord/ensordecer`, cuerpo `{"activo": true|false}`.
- `POST /api/discord/conectar` (sin cuerpo): abre el aviso de autorización en Discord.
- `GET /api/discord/avatar/<id>?t=<token>`: la foto (PNG de 64 px) o 404.
- Todas piden el token del panel, igual que los demás botones. El celular nunca manda ni recibe
  el Client Secret ni los tokens de Discord, y tampoco se escriben en el log.
- Permisos que se le piden a Discord: `rpc`, `rpc.voice.read`, `rpc.voice.write`, `identify`.
  Para quitarle el acceso: Discord → Ajustes de usuario → **Aplicaciones autorizadas** →
  Desautorizar, y borra `discord-token.json`.

### Archivos con secretos (no los compartas ni los subas a ningún lado)

- `discord-secreto.json`: el Client Secret de tu aplicación (lo creas tú).
- `discord-token.json`: el permiso que diste (lo escribe el servidor; borrarlo obliga a
  autorizar otra vez).

## Brillo HDR del monitor

Widget **«Brillo HDR del monitor»** (Escritorio → ✎ → Agregar): cambia desde el celular o la
tablet el **brillo del contenido SDR** de Windows (*Configuración → Pantalla → HDR*), el que se
pone tenue o claro el escritorio cuando el HDR está activo. Agregado el 2026-12-06.

- Barra de 0 a 100 % (la misma escala que Windows: 0 % = 80 nits, 100 % = 480 nits) y botones
  − / + que mueven 10 %. Al arrastrar manda el valor cada 300 ms y al soltar.
- Muestra el monitor (p. ej. *Mi Monitor · 256 nits*). Solo toca a los monitores que tienen
  **HDR activo**; si ninguno lo tiene, el widget lo dice y se desactiva. Con varios con HDR
  activo, el cambio va a todos y el widget muestra el primero.
- `worker.ps1` (comando `hdr [nivel]`) lee el valor con la API documentada de Windows
  (`DisplayConfigGetDeviceInfo`, *SDR white level*) y lo cambia con `DisplayConfigSetDeviceInfo`
  y el tipo no documentado `0xFFFFFFEE`, el mismo que usa la app de Configuración. El valor
  cambia en vivo (probado 2026-12-06 en *Mi Monitor*: 256 → 288 → 256 nits).
- El servidor lo relee cada 10 s (por si lo cambias en Windows) y lo manda en el evento `hdr`.
  El celular solo manda un entero 0–100 (`POST /api/hdr`, con token); el servidor lo convierte.
- Por cable y por Wi-Fi emparejado; **no** por la red de casa (solo lectura).
- No es el brillo real de la pantalla (la luz del panel del monitor); ese se controla en el
  menú del monitor o, si lo soporta, por DDC/CI (no implementado).

## Portada y canciones recientes

**Música** muestra la portada completa como fondo de una tarjeta cuadrada, con los controles
superpuestos. El borde de la portada se funde suavemente con el fondo. En horizontal,
la letra queda más cerca de la portada y el verso activo aparece en blanco con una ampliación suave.
El icono **Recientes**
muestra hasta 20 pistas que sonaron desde el último arranque del panel, con su portada cuando esté disponible. El historial queda en
memoria y se borra al reiniciar.

## Abrir Spotify desde el celular

En la pestaña **Música**, los controles de reproducción quedan centrados. Debajo aparece el botón
pequeño **Abrir Spotify** solo cuando la PC no tiene una sesión multimedia. Una canción en pausa
sigue contando como sesión. En **Control** y en el widget Música, el botón aparece junto a los
controles como icono si hay sesión y con su nombre si no hay. El botón pide
`POST /api/spotify/abrir` (con el token, como cualquier botón; la red de solo lectura no puede)
y la PC hace siempre lo mismo, sin aceptar nada de la petición: si Spotify ya está abierto lo
trae al frente; si no, abre la app de la Microsoft Store
(`shell:AppsFolder\SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify`), o `%APPDATA%\Spotify\Spotify.exe`,
o el enlace `spotify:`. Se quita con `"musica": { "botonSpotify": false }` en `config.json`
o en la ventanita (*Ajustes*). Para probar sin lanzar nada: `PANEL_SIN_LANZAR=1` (o
`PANEL_PRUEBA=1`, que lo incluye): responde qué haría, con `"simulado": true`.

## Agregar o cambiar botones

Lo normal: en la **ventanita de la PC, pestaña Botones** (se aplican sin reiniciar). También
se puede editar `config.json` a mano y pulsar **Reiniciar panel**. Las reglas son las mismas
en los dos casos. Hay cuatro tipos:

```json
{ "id": "captura", "texto": "Recorte", "icono": "tijeras", "tipo": "teclas", "teclas": "win+shift+s" }
{ "id": "claude",  "texto": "Claude",  "icono": "✳️", "tipo": "abrir",  "destino": "https://claude.ai" }
{ "id": "pestana-claude", "texto": "Pestaña Claude", "icono": "🌐", "tipo": "macro",
  "pasos": [ { "teclas": "ctrl+t" }, { "esperar": 400 }, { "escribir": "claude.ai\n" } ] }
```

- `teclas`: combinación con `+`. Vale: `ctrl shift alt win`, letras, números, `f1`–`f12`,
  `esc enter tab space backspace delete printscreen left up right down`,
  `home end pageup pagedown insert`,
  `volume_up volume_down volume_mute play_pause next prev stop`.
- `abrir`: una URL, una carpeta o un archivo (se abre con su programa predeterminado).
- `macro`: hasta 40 `pasos` que se ejecutan en orden. Cada paso lleva **una** clave:
  `teclas` (como arriba), `escribir` (texto tal cual, con acentos y emojis; `\n` es Enter,
  hasta 2000 caracteres), `esperar` (milisegundos, máximo 10000) o `abrir` (como arriba).
  Mientras corre, el botón muestra un circulito girando y no se puede lanzar otra vez.
- `sistema` (2026-12-06): energía de la PC, con `"accion"`:
  - `apagarPantalla`: apaga el monitor (mensaje `SC_MONITORPOWER`); vuelve al mover el mouse o
    tocar una tecla. La PC sigue encendida.
  - `hibernar`: `shutdown /h` (la PC tiene Hibernar disponible, ver `powercfg /a`). Ponle
    `"confirmar": true`. Al hibernar, el panel se va con la PC: la tablet se queda en
    «Buscando el panel…» / «PC desconectada» hasta que la PC despierte.
  Ambas esperan un momento (0,6 s y 1,5 s) para que la respuesta llegue antes a la tablet.

Opciones para cualquier botón:

- `"grupo": "Macros"`: los botones con el mismo grupo salen juntos bajo ese título (en el
  orden en que aparecen en `config.json`). En horizontal, los grupos cortos van lado a lado.
- `"color": "#d97757"`: tiñe el botón (formato `#rgb` o `#rrggbb`).
- `"confirmar": true`: hay que tocarlo dos veces (en 3 s). Para lo peligroso, como `alt+f4`.

### Iconos y colores de los botones

`"icono"` puede ser el **nombre de un icono de línea** del panel (se dibuja con el color del
tema), un emoji (como antes) o faltar: entonces el panel elige uno según lo que hace el botón
(subir volumen, abrir una web, una macro…). En la ventanita, el editor trae la rejilla de
iconos, **Automático** y una casilla para un emoji propio. Los nombres (están en `iconos.js`,
la única lista, que usan el celular y la ventanita):

`volumen-mas`, `volumen-menos`, `silencio`, `volumen`, `play`, `pausa`, `play-pausa`, `siguiente`, `anterior`, `musica`, `audifonos`, `microfono`, `spotify`, `camara`, `captura`, `tijeras`, `foto`, `video`, `escritorio`, `pantalla-apagada`, `ventanas`, `brillo`, `candado`, `apagar`, `reiniciar`, `suspender`, `ajustes`, `engranaje`, `grafica`, `reloj`, `carpeta`, `archivo`, `web`, `buscar`, `terminal`, `codigo`, `discord`, `mando`, `chat`, `correo`, `calculadora`, `casa`, `teclado`, `copiar`, `pegar`, `deshacer`, `editar`, `cerrar`, `rayo`, `estrella`, `generico`.

En el celular, *Ajustes → Apariencia* decide cómo se ven (se guarda en `preferencias.json`):

- **Colores** (`botonesColor`): *Del tema* (predeterminado; todos iguales, con el acento del
  tema) o *Personalizados* (el `"color"` de cada botón tiñe solo su icono y su borde).
- **Texto** (`botonesTexto`): *Icono y texto* o *Solo iconos* (más botones por fila).
- **Emojis de la PC** (`botonesIcono`): *Iconos del tema* cambia los emojis conocidos (🔊, ✂️,
  📋…) por su dibujo equivalente; *Emojis tal cual* los deja como están. Un emoji sin
  equivalente siempre se ve tal cual.

Si `config.json` tiene un error, el servidor no arranca y dice qué botón y qué paso fallan
(desde la ventanita el error sale bajo el campo y no se guarda). Límites: 120 botones, `id` de
hasta 60 caracteres, `texto` 60, `icono` 16, `grupo` 40.

## Seguridad

- El servidor escucha **solo en 127.0.0.1**. El celular llega por el cable con `adb reverse`;
  nada queda expuesto al Wi-Fi ni a internet. (Además del 8765 hay un puerto de 127.0.0.1 por
  cada equipo con cable, destino de su túnel; aplica las mismas reglas de `Host` y token.) **Excepción, solo si `config.json` trae `"red"`**
  (hoy sí, para la tablet): un segundo punto de escucha en la IP de la PC dentro de la red de
  casa, solo para las IP de la lista y solo de lectura. Modelo de amenazas de ese acceso:
  - **Va por HTTP sin cifrar.** Cualquiera conectado al mismo Wi-Fi/red que pueda espiar el
    tráfico entre la tablet y la PC puede **leer lo que el panel le manda a la tablet**: uso de
    CPU/RAM/GPU/disco, los programas que más consumen, las sesiones de Claude Code (carpeta,
    título, estado y el comienzo del último mensaje), los avisos de Claude Code, qué música
    suena y su letra, el clima con la ciudad, los nombres de los botones y las preferencias.
    No viajan: las teclas, textos y rutas de los botones, las peticiones de permiso de Claude
    Code, la cámara, el video flotante, videos, fotos ni nada de Discord (quién está en tu
    llamada).
  - **Suplantar la IP de la tablet solo da lectura.** El filtro por IP no es una contraseña:
    alguien en la red puede ponerse `<IP-tablet>` (sobre todo con la tablet apagada) y ver lo
    mismo que ella. No puede hacer nada más: el servidor contesta 403 a todo lo que no sea la
    página y el flujo de datos, sin importar el token. El token de la red es distinto del de
    los equipos por cable y no abre ninguna ruta de acción.
  - **Qué no cambia**: por la red de casa nunca hay control de la PC (botones, macros, teclas,
    cerrar programas, permisos de Claude Code, preferencias): eso existe solo en 127.0.0.1 (el
    cable) y, para equipos emparejados, por Wi-Fi con HTTPS (ver el punto siguiente).
    Desde internet no se llega: es una IP privada y no se abre ningún puerto en el router.
  - **Ojo con a quién le das el Wi-Fi**: úsalo solo en la red de casa. En una red compartida
    (visitas, oficina) borra `"red"`.
  - Cómo apagarlo: borrar `"red"` de `config.json` y reiniciar el panel.
- **Wi-Fi con emparejamiento (`"wifi"`, apagado si no se enciende)**: un servidor HTTPS en las
  IP privadas de la PC, con **control para equipos emparejados**. Es la única vía fuera del
  cable por la que se puede actuar sobre la PC. Modelo de amenazas:
  - **Va cifrado (TLS 1.2 o 1.3) y el celular sabe con quién habla.** El certificado es
    autofirmado, así que nadie lo valida por su firma: la app guarda su **huella SHA-256**, que
    le llega en el QR (por la cámara, no por la red), y rechaza cualquier otro certificado.
    Quien esté en tu Wi-Fi no puede leer el tráfico ni ponerse en medio sin que la app lo note.
  - **Emparejar escribiendo el código** no trae la huella: la app la toma de quien conteste y
    **tú la comparas** con la de la ventanita. Si alguien en tu red se hace pasar por la PC en
    ese momento, las huellas no coinciden; si aceptas sin mirar, podría quedarse con el código
    y emparejarse él. Por eso el camino normal es el QR.
  - **El código** (6 dígitos, o la clave de 128 bits del QR) solo se muestra en la ventanita de
    la PC, solo existe cuando alguien lo pide ahí, vale 3 minutos y un uso, y se anula a los 5
    fallos: adivinar los 6 dígitos es 5 entre un millón por cada código que **tú** generes. No
    hay forma de pedir un código desde la red ni desde un celular.
  - **El token de equipo** (256 bits al azar) vive en los datos privados de la app; viaja en
    una cookie `Secure` solo por HTTPS hacia la PC. La PC guarda solo su SHA-256
    (`equipos-emparejados.json`): quien lea ese archivo no puede hacerse pasar por el equipo.
    Además, cada página lleva un **token de sesión** propio de ese equipo (cambia en cada
    arranque del panel) que hay que mandar en cada acción y solo vale junto con la cookie.
    **El token de control de `localhost` nunca se sirve por Wi-Fi** y no vale ahí; el del
    equipo tampoco vale en `localhost`.
  - **`Host` y `Origin`**: se rechaza cualquier `Host` que no sea `<IP de la PC>:<puerto>`
    (421) y cualquier petición cuyo `Origin` no sea ese mismo origen HTTPS (403). No hay
    cabeceras CORS en ninguna ruta.
  - **Sin emparejar no hay nada que ver**: todo contesta 401 salvo `/favicon.ico` (vacío) y
    `POST /api/emparejar`, que sin un código vigente contesta 410.
  - **Qué NO se puede por Wi-Fi ni emparejado**: la cámara, la ventanita y sus acciones
    (emparejar, quitar equipos, cambiar `config.json`), `/configurar` y el hook de permisos.
  - **Celular perdido o prestado**: quien lo tenga desbloqueado y en tu Wi-Fi tiene el control
    que tiene él. **Quítalo** en la ventanita (Equipos → Quitar): es inmediato.
  - **`certificado-wifi.pem` lleva la clave privada**: quien la copie puede hacerse pasar por
    la PC ante tus celulares emparejados (no al revés: no le da control de la PC). No lo
    compartas; si se filtró, bórralo (se crea otro) y empareja de nuevo.
  - Desde internet no se llega: solo IP privadas, solo la misma subred, y no se abre ningún
    puerto en el router. **Úsalo solo en la red de casa**: en una red compartida apágalo.
  - Cómo apagarlo: ventanita → Equipos → «Usar el panel por Wi-Fi» (o borrar `"wifi"` de
    `config.json`). El puerto se cierra al momento.
- **Cambio de vía de la tablet** (el indicador de arriba): no relaja nada del acceso por la
  red de casa. Por ella siguen existiendo solo las tres rutas `GET` y todo lo demás da 403. La página
  de red lleva **solo el token de la red** y, de nuevo, la dirección `http://localhost:8765/?equipo=<serie>`,
  que no es secreta y solo sirve dentro de la propia tablet con el cable puesto. **El token de
  control solo sale en la página que se sirve por 127.0.0.1**, es decir por el túnel USB: al
  tocar «Solo lectura» la tablet lo recibe por el cable, nunca por el Wi-Fi (comprobado: el
  token de localhost no aparece en el HTML que se sirve por la red). Quien suplante la IP de la
  tablet en la red no gana nada con esto: su `localhost` no es el túnel de la PC. La página por
  cable recibe la dirección de red de la PC (`http://<IP-PC>:8765/`), que ya conocía. La
  comprobación de «¿responde la otra vía?» es un `fetch` `no-cors` a `/favicon.ico` (sin CORS,
  sin token, respuesta vacía que la página no puede leer); la política de contenido solo se abre
  (`connect-src`) al origen de la otra vía y solo en las páginas de un equipo con las dos vías.
- **Varios equipos**: cada uno llega por su propio `adb reverse`. La serie que viene en la URL
  (`?equipo=`) se compara con la lista de equipos conocidos (los de `config.json` y los que adb
  tiene conectados) y solo elige nombre, perfil y qué batería mostrar; `?perfil=` solo acepta
  `completo` o `ligero`. Nada de eso da más permisos: el token y la verificación de `Host`
  siguen igual para todos.
- **adb por Wi-Fi** (`"wifi": true`): no abre el panel a la red. Lo que queda escuchando en la
  red es el `adbd` **del equipo** (puerto 5555), protegido por las llaves de depuración que ya
  autorizaste; el panel solo se conecta a la IP que él mismo leyó del equipo por USB y verifica
  la serie antes de usarla. `equipos-wifi.json` lo escribe solo el servidor (serie → última IP).
- El celular solo manda el *id* de un botón. Qué hace cada id lo decide `config.json` en la PC:
  desde el celular no se puede ejecutar nada que no esté ahí. Al celular solo le llegan nombre,
  icono, color y grupo; nunca las teclas, los textos de las macros ni las rutas.
- Cada arranque genera un token nuevo; sin él no se pueden pulsar botones. Eso impide que una
  página web abierta en la PC use el panel. También se rechazan peticiones con otro `Host`
  (protección contra DNS rebinding).
- **Ventanita de la PC** (`/pc` y `/api/pc/*`, en `pc.js`): solo se atiende al navegador de la
  PC. Por la red de casa, por Wi-Fi (aunque el equipo esté emparejado) y por el túnel
  del cable de un equipo (cada túnel llega a su propio puerto, ver `puertoDeCable`) contesta
  **403**. Sus acciones piden un token propio (`X-Pc-Token`, distinto del de los equipos, nuevo
  en cada arranque), cuerpo JSON y que el `Origin`, si viene, sea el del panel; además de la
  verificación de `Host` de siempre. La página nunca manda rutas libres: «Agregar…» no lleva
  ruta (la elige el selector de Windows en la PC), y «Abrir» y «Quitar» solo valen para rutas
  que ya están en la lista guardada. Único caso sin separar: si el puerto propio del túnel de
  un equipo no se pudo abrir (se avisa en la consola: «uso el general»), ese equipo entra por
  el puerto general y el servidor no lo distingue del navegador de la PC.
- **Pantallas de la PC**: el celular solo puede mandar `pantalla` o `suspender`, `ac` o `dc`
  y uno de los siete tiempos de la lista; nada de eso llega a una línea de comandos como texto
  libre (se ejecuta `powercfg.exe` con argumentos fijos y el número validado).
- Las sesiones de Claude Code se leen en modo solo lectura y nunca se leen los archivos `.key`.
- **`preferencias.json` es lo único que el celular puede escribir en la PC**, y solo guarda
  apariencia (tema, tamaño, pestañas, el Escritorio, el vestuario del avatar, si el video flotante se abre solo y si su ventana se esconde en la PC). `config.json` —que decide qué hace cada
  botón— no se puede cambiar desde el celular. `GET`/`POST /api/preferencias` piden el mismo
  token que los botones y la misma verificación de `Host`; el cuerpo se limita a 64 KB y el
  servidor valida todo contra listas cerradas: solo las claves conocidas, temas y tamaños de
  una lista, pestañas y tipos de widget de una lista, posiciones y tamaños enteros dentro de la
  cuadrícula (máximo 40 widgets, sin encimarse) y grupos de botones que existan en
  `config.json`. Si algo no pasa, se rechaza completo y no se guarda nada. La escritura es
  atómica (archivo temporal + renombrar), así que un corte de luz no deja el archivo a medias.
- **Avatar**: el servidor sirve, de **solo lectura** (`GET`/`HEAD`), exactamente cuatro archivos
  de `avatar-harness`: `/avatar/character.js`, `/avatar/wardrobe.js`,
  `/avatar/three.module.min.js` y `/avatar/three.core.min.js`. La ruta pedida se busca tal cual
  en esa lista fija; nunca se arma una ruta de disco con algo que venga de la URL, así que
  cualquier otra cosa bajo `/avatar/` (incluidos `..` y variantes codificadas) da 404. No piden
  token porque es código sin secretos (igual que la página), pero sí pasan la verificación de
  `Host`. Por ellos la política de contenido de la página (`script-src`) ahora incluye `'self'`:
  el panel solo puede cargar scripts de su propio servidor, que solo sirve como JavaScript esos
  cuatro archivos. El `avatar` de `preferencias.json` se valida como lo demás: solo las claves
  `outfit`, `gorro` y `capa`; `gorro`/`capa` booleanos y `outfit` vacío o un **nombre que exista
  en `wardrobe.js`** (el servidor lee la lista con `import()` y la vuelve a leer si el archivo
  cambia). Un outfit desconocido rechaza el guardado completo; si el outfit guardado deja de
  existir, se vuelve al predeterminado. Un `preferencias.json` viejo sin `avatar` carga normal.

- **Video flotante**: el celular no elige qué ventana se captura ni le pasa nada a ffmpeg; el
  stream no acepta parámetros (solo el token, igual que la cámara). El servidor captura
  únicamente la ventana que `worker.ps1` reconoce como flotante de un navegador con reglas fijas
  (proceso, clase de ventana y título exacto), nunca la pantalla completa ni otra ventana, y
  solo mientras el panel la está mostrando. La foto fija del video en pausa pasa por la misma
  comprobación.
- **Esconder la ventana flotante**: lo único que el panel le hace a una ventana de la PC es
  cambiarla de lugar, y solo a la que `worker.ps1` reconoce en ese momento como flotante de un
  navegador (la misma regla de arriba, comprobada otra vez antes de moverla). El celular no
  manda ni ventana ni coordenadas: "Mostrar en la PC" y "Esconder en la PC" son dos acciones
  fijas sin parámetros (`POST /api/espejo/mostrar` y `/api/espejo/esconder`, con el token), y
  el servidor tampoco manda coordenadas: la posición escondida y la de regreso las calcula
  `worker.ps1`. No se cambia el tamaño, el orden ni el foco de la ventana.

## Archivos

- `server.js`: servidor (Node, sin dependencias).
- `worker.ps1`: proceso de PowerShell que pulsa teclas, lee la música de Windows y detecta la
  ventana flotante de video (y la esconde / regresa en la PC).
- `discord.js`: la conexión con la app de Discord de la PC (ver «Discord»).
- `discord-secreto.json` y `discord-token.json`: el Client Secret de tu aplicación de Discord y
  el permiso que diste (secretos: no los compartas; solo existen si usas el widget Discord).
- `public/index.html`: el panel.
- `android/`: la app Android «Panel» (Kotlin, sin dependencias): `MainActivity.kt` (WebView a
  pantalla completa, «Buscando el panel…», menú), `ArranqueReceiver.kt` (abrir al encender) y
  `Ajustes.kt` (lo que recuerda; ahí se añadirá la dirección por Wi-Fi). Ver «App Android».
- `.github/workflows/android.yml`: compila la APK en cada push y publica el Release en un tag `v*`.
- `pc.js` y `public/pc.html`: la ventanita de la PC (equipos, Discord, carpetas, la
  configuración en caliente, reiniciar y cerrar) y los tiempos de apagado de pantalla (`powercfg`). `.ventana-pc\` es el perfil de
  Chrome de esa ventanita (se crea solo; se puede borrar con la ventanita cerrada).
- `actualizar.js`: «Buscar actualización» de la ventanita (descarga e instala el último Release).
  `VERSION` (solo en el zip de un Release) dice qué versión está instalada.
- `iniciar.cmd`: lanza el panel minimizado y lo vuelve a lanzar cuando sale con el código 75.
- `lanzador/Panel.cs` y `lanzador/compilar.ps1`: el programa «Panel del celular» (icono junto
  al reloj, sin consola, arranque con Windows).
- `instalar.cmd` / `instalar.ps1`: revisan e instalan con winget lo que falte (Node, adb, ffmpeg).
- `configurar.js`: la página `/configurar` del primer arranque (y la guía de Discord); sus
  validaciones de Discord y clima las reutiliza la ventanita.
- `config.ejemplo.json`: la plantilla de la que sale el primer `config.json`.
- `hook.mjs` y `permiso.mjs`: los hooks de Claude Code (solo sirven con `"claudeCode"`).
- `LEEME.md`: instrucciones para quien lo instala. `.gitignore`: deja fuera de git todos los
  archivos de datos y secretos de esta lista.
- `public/fuentes/`: tipos de letra incluidos (JetBrains Mono, VT323, Share Tech Mono y Varela
  Round) con su licencia SIL OFL (`OFL-*.txt`), y la licencia MIT de PhoneBox
  (`LICENCIA-PhoneBox-MIT.txt`), de donde se adaptaron tres temas y el vidrio. El servidor solo sirve esos cuatro archivos
  (`/fuentes/…`, lista fija `FUENTES_ARCHIVOS`), también a los equipos de la red local.
- `config.json`: puerto, disco, botones, perfiles de equipos, `"red"` (quién entra por la red
  local, solo lectura) y `"wifi"` (el acceso por Wi-Fi con emparejamiento)
  (solo se edita en la PC).
  Claves poco usadas: `"adb"` (ruta de `adb.exe` si no está el de winget ni en el PATH).
- `certificado.js`: crea el certificado TLS autofirmado del acceso por Wi-Fi (solo `crypto` de
  Node). `certificado-wifi.pem`: ese certificado con su clave privada (lo escribe el servidor;
  no lo compartas; borrarlo obliga a emparejar todo otra vez).
- `qr.js`: generador de códigos QR propio (modo byte, nivel M, versiones 1–15), para el QR de
  emparejar.
- `equipos-emparejados.json`: equipos emparejados por Wi-Fi (modelo, fecha, última IP, serie
  si se sabe y el SHA-256 de su token; lo escribe el servidor; borrarlo los desempareja a todos).
- `equipos-wifi.json`: última IP de Wi-Fi de cada equipo con `"wifi": true` (lo escribe el
  servidor; se puede borrar, se vuelve a crear al conectar el equipo por USB).
- `preferencias.json`: tema, tamaño, pestañas, Escritorio, vestuario del avatar, si el video flotante se abre solo y si se esconde en la PC
  (lo escribe el panel desde el celular; se crea solo la primera vez que cambias algo).
- `..\avatar-harness\renderer\character.js` y `wardrobe.js` (más Three.js de su `node_modules`):
  el widget Avatar los usa directamente desde ese proyecto; aquí no hay copia.

Requisitos: Node 18+ y `adb` (instalado con `winget install Google.PlatformTools`). Para el
video flotante, además ffmpeg 8+ (`winget install Gyan.FFmpeg`).

## Colaborar

Para proponer cambios (a mano o con un agente como Codex) lee [`CONTRIBUIR.md`](CONTRIBUIR.md).
Las reglas para los agentes de código están en [`AGENTS.md`](AGENTS.md).
