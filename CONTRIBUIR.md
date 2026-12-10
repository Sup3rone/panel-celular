# Cómo ayudar a mejorar el panel (con Codex u otro agente)

La idea: tú haces los cambios en **tu copia** del proyecto (un *fork*), los subes a una
**rama** y abres un **pull request** (PR). El dueño lo revisa y, si está bien, lo une a
`main`. Así nunca se rompe la versión que usan todos, y tus cambios llegan a todos con
«Buscar actualización» cuando sale una versión nueva.

Tu panel instalado (el que usas a diario) es una carpeta aparte: **no programes en esa**.
Programa en la copia que clonas abajo.

## 1. Lo que hay que instalar (una sola vez)

En PowerShell:

```powershell
winget install --id Git.Git -e
winget install --id GitHub.cli -e
winget install --id OpenJS.NodeJS.LTS -e
```

Cierra y vuelve a abrir PowerShell. Luego:

```powershell
npm install -g @openai/codex
gh auth login        # elige GitHub.com, HTTPS y "Login with a web browser"
```

Necesitas una cuenta de GitHub (gratis) para abrir pull requests, y una cuenta de ChatGPT
para Codex (la primera vez que abras `codex` te pide iniciar sesión).

## 2. Tu copia del proyecto (una sola vez)

```powershell
cd $HOME\Documents
gh repo fork Sup3rone/panel-celular --clone
cd panel-celular
```

Eso crea tu fork en GitHub, lo descarga y deja configurado `upstream` (el original).

## 3. Complementos para que Codex programe mejor (una sola vez)

Son servidores MCP: le dan herramientas extra a Codex.

```powershell
# Documentación al día de librerías y APIs (evita que invente funciones)
codex mcp add context7 -- npx -y @upstash/context7-mcp

# Controlar Chrome para ver la página, la consola y tomar capturas al probar
codex mcp add chrome-devtools -- npx -y chrome-devtools-mcp@latest
```

Dentro de Codex, escribe `/mcp` para ver que estén conectados.

**Límites de seguridad de Codex.** Abre (o crea) `%USERPROFILE%\.codex\config.toml` y pon:

```toml
# Codex solo puede escribir dentro de la carpeta donde lo abres, y pregunta antes de
# salir de ahí o de usar la red.
sandbox_mode = "workspace-write"
approval_policy = "on-request"
```

Y abre Codex **siempre desde la carpeta del proyecto** (`cd $HOME\Documents\panel-celular`).
Si Codex te pregunta algo que no entiendes, contesta: «explícamelo en palabras simples y dime
qué es lo más seguro». El proyecto ya trae
`AGENTS.md`, que Codex lee solo: ahí están las reglas del panel (idioma, compatibilidad con
la tablet, cómo probar sin romper nada, qué archivos nunca subir).

## 4. Cada vez que quieras hacer un cambio

```powershell
cd $HOME\Documents\panel-celular
git checkout main
git pull upstream main          # trae lo último del original
git checkout -b nombre-del-cambio
codex
```

Y le pides a Codex lo que quieres, por ejemplo con este mensaje (cambia la primera línea):

```text
Quiero: <describe el cambio, p. ej. "un widget de calendario con los eventos del día">.

Lee AGENTS.md y README.md antes de empezar y respeta sus reglas.
Primero dame un plan corto (qué archivos vas a tocar y por qué) y espera mi visto bueno.
Después implementa en la rama actual, sin tocar main.
Prueba con una copia en el puerto 8799 (PANEL_SIN_ADB=1, PANEL_SIN_NAVEGADOR=1), revisa la
consola de Chrome en vista de celular 412x915 y en horizontal, y en dos temas.
No agregues dependencias, no subas config.json ni ningún archivo de datos o secretos.
Al final: haz commits en español, sube la rama a mi fork (origin) y abre un pull request
contra Sup3rone/panel-celular main con `gh pr create`, llenando la plantilla con qué cambió,
cómo lo probaste y capturas si es visual.
```

Revisa lo que hizo antes de aceptar cada paso. Si algo no te convence, díselo.

## 5. Después del pull request

- GitHub compila la app automáticamente en el PR; si sale una ✗ roja, entra a ver el error
  (o pídele a Codex: «revisa por qué falló el check del PR y corrígelo»).
- El dueño puede pedirte cambios en el PR: haz los cambios en la misma rama y súbelos
  (`git push`); el PR se actualiza solo.
- Cuando lo una a `main`, borra tu rama y vuelve al paso 4 para el siguiente cambio.

## Reglas rápidas

- Nunca subas `config.json`, `preferencias.json` ni archivos de Discord: son tuyos y llevan
  datos privados (`.gitignore` ya los excluye; no lo cambies).
- Un PR = un cambio. Es más fácil de revisar.
- No uses tu panel diario para probar: usa el puerto 8799.
