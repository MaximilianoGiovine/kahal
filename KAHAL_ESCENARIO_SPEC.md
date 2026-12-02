# Kahal Escenario: especificación de traspaso

Módulo de Kahal para proyectar letras, mostrar acordes a los músicos y reproducir videos y pistas durante el culto.
Referencia visual y de comportamiento: `prototype-reference.html` (abrirlo en el navegador; es la fuente de verdad ante cualquier duda). Tokens: `tokens.json`. Fondos: `backgrounds.css`.

## 0. Instrucciones para Claude Code

- Stack de Kahal: Java 21 + Spring Boot, PostgreSQL, Flyway, Spring Security/JWT; React 18 + TypeScript, Vite, Tailwind, shadcn/ui, TanStack Query, React Router. Interfaz y service layer con patrón interface + implementación.
- Implementa por fases (sección 12). No avances de fase sin pasar los criterios de aceptación.
- La lógica de navegación (sección 4), el parser de canciones (sección 5) y la transposición (sección 6) son funciones puras en TypeScript con pruebas unitarias. Cópialas del prototipo y tipalas; no las reescribas desde cero.
- Todo el texto de interfaz está en español de Chile. Tuteo, frases cortas.

## 1. Principio de producto

Quien opera durante el culto suele ser un voluntario sin experiencia técnica. Por eso:

1. **En vivo** muestra solo lo necesario: el orden del servicio, la proyección, un botón grande "Siguiente" y la pantalla en blanco.
2. **Preparar** concentra todo lo demás: armar el servicio, editar canciones, fondo y logo.
3. Cero decisiones técnicas durante el culto. Lo que se puede automatizar se automatiza (por ejemplo, la intro solo para músicos).
4. Un solo botón que avanza, y su texto dice lo que hará.

## 2. Arquitectura

**Estado único, varias salidas.** Existe un único `LiveState`. Cada salida es una vista de solo lectura de ese estado:

| Salida | Quién la ve | Dónde corre |
|---|---|---|
| Control | Operador | Ventana del operador |
| Proyección | Congregación | Ventana a pantalla completa en el proyector |
| Escenario | Cada músico | Navegador de su tablet o celular, ruta `/stage/:serviceId` |

**Motor en vivo local (decisión clave).** Un wifi malo no puede congelar las pantallas. Por eso:

- La gestión (canciones, servicios, medios, apariencia) vive en la nube, en el backend de Kahal.
- Para el culto, una app de escritorio (Electron) descarga el servicio y sus archivos al disco antes de empezar y corre el **motor en vivo** sin depender de internet.
- El motor mantiene el `LiveState`, abre una ventana de proyección a pantalla completa en el segundo monitor (`screen.getAllDisplays()`) y expone un servidor HTTP + WebSocket en la red local. Ahí se sirve `/stage/:serviceId` a las tablets de los músicos.
- Reproducción de video y audio con archivos locales. Permitir elegir la salida de audio por tipo (`setSinkId`): video por el proyector, pista por la mesa de sonido.
- Modo solo web (sin Electron): mismo código, el estado vive en el navegador del operador y se sincroniza por WebSocket con el backend. Es el modo de respaldo, no el recomendado.

**Eventos del motor.** El control no cambia el estado directamente, envía eventos a un reducer puro compartido:

```ts
type LiveEvent =
  | { type: 'NEXT' } | { type: 'PREV' }
  | { type: 'GOTO_ITEM'; index: number } | { type: 'GOTO_SECTION'; index: number }
  | { type: 'TOGGLE_BLANK' }
  | { type: 'VIDEO_ENDED' } | { type: 'VIDEO_ERROR' } | { type: 'STOP_VIDEO' }
  | { type: 'TRACK_PLAY_PAUSE' }
  | { type: 'SEND_MESSAGE'; text: string }
  | { type: 'CLEAR_MESSAGE' };
```

Ajustes personales del músico (vista acordes/números/solo letra, transposición, tamaño de letra) viven solo en su dispositivo (`localStorage`), nunca en el `LiveState`.

## 3. Pantallas

### 3.1 En vivo

```
┌ Kahal Escenario  [En vivo|Preparar]            → siguiente  ← anterior  B en blanco ┐
├────────────┬────────────────────────────────┬──────────────────────────────────────┤
│ Orden del  │ Proyección   [● En pantalla:…] │ Músicos                              │
│ servicio   │ ┌────────────────────────────┐ │ [Acordes|Números|Solo letra] Tono ±  │
│            │ │      16:9 en vivo          │ │ ┌──────────────────────────────────┐ │
│ ♪ Fiel…    │ └────────────────────────────┘ │ │ Fiel eres   Tono G  [Congreg.…]  │ │
│ ♪ Santo…   │ [In][V1][C][V2][C][P][C][F]    │ │ │ CORO                           │ │
│ ▶ Video…   │ ┌ nota contextual (opcional) ┐ │ │   C        G                     │ │
│            │ [◀ Anterior][ Siguiente: Coro ]│ │   Fiel eres, Señor…              │ │
│            │ [Pantalla en blanco (B)]       │ │ SIGUIENTE · VERSO 2 (opaco)      │ │
│            │ Avisar a los músicos: chips    │ └──────────────────────────────────┘ │
└────────────┴────────────────────────────────┴──────────────────────────────────────┘
```

- Columna izquierda: lista de elementos del servicio. Clic salta a ese elemento. El actual con borde accent, los pasados al 50 % de opacidad.
- Etiqueta de estado de la proyección: `● En pantalla: letra`, `● En pantalla: video` o `En pantalla: logo`.
- Chips de partes (`In`, `V1`, `C`…): clic salta a esa parte. Solo para canciones.
- Nota contextual (borde azul): intro → "Intro: los músicos ven los acordes y la congregación solo el logo…". Video en espera → "Video listo. Se proyecta cuando pulses el botón grande."
- Error de reproducción: nota roja.
- Fila de control de video (solo mientras suena un video): Pausa/Reanudar, barra de posición, tiempo `m:ss / m:ss`.
- Botón de pista (`♪ Reproducir pista` / `❚❚ Pausar pista`): solo visible si la canción tiene pista.
- Avisos a músicos: 4 chips fijos (Repetir coro, Subir medio tono, Más suave, Final) más un campo "Otro aviso" (máx. 40 caracteres, Enter envía).
- Móvil/estrecho (<900 px): una columna, la salida va primero.

### 3.2 Preparar

Columna izquierda en tres pasos; derecha igual que En vivo (proyección y músicos como vista previa, sin controles de transporte).

1. **Armar el servicio**: lista con `Editar` (solo canciones), `↑`, `↓`, `✕`. Selector de canciones y videos con `Agregar`. Botones `+ Nueva canción` y `+ Video` (importa y agrega al final).
2. **Editor de canción** (aparece al crear o editar): título, tono (C, C#, D, Eb, E, F, F#, G, Ab, A, Bb, B), un solo cuadro de texto monoespaciado, resumen en vivo de las partes detectadas (`Partes: In · V1 · C · V2 · C`), texto de ayuda del formato, botón "Insertar ejemplo de formato", pista de audio opcional (importar/quitar), `Guardar`, `Cancelar`, `Eliminar canción` (confirmación en dos pulsaciones: "¿Seguro? Pulsa otra vez para eliminar").
3. **Fondo y logo**: cuadrícula de 12 fondos más los importados (imagen o video, con ×), botón "Usar mi propia imagen o video de fondo", nombre de la iglesia, importar/quitar logo.

## 4. Reglas de navegación (reducer)

Estado:

```ts
interface LiveState {
  itemIndex: number;          // elemento actual del servicio
  sectionIndex: number;       // parte actual (solo canciones)
  blank: boolean;             // pantalla en blanco temporal
  videoPlaying: boolean;      // un video está en la proyección
  trackPlaying: boolean;      // la pista de audio suena
  message: string | null;     // aviso a músicos (se limpia a los 6 s)
}
```

**`projState`** (qué ve la congregación), en este orden de prioridad:

1. Elemento video y `videoPlaying` → `video`
2. `blank` → `logo`
3. Elemento canción: si la parte no existe o es de tipo `intro` → `logo`; si no → `lyrics(parte)`
4. Cualquier otro caso → `logo`

**NEXT**

| Situación | Acción |
|---|---|
| Canción y quedan partes | `sectionIndex++`, `blank = false` |
| Canción, última parte, hay otro elemento | `GOTO_ITEM(itemIndex + 1)` |
| Canción, última parte, último elemento | No hace nada (botón deshabilitado: "Fin del servicio") |
| Video en espera | Reproducir video (`videoPlaying = true`, detiene la pista) |
| Video sonando, hay otro elemento | `GOTO_ITEM(itemIndex + 1)` |
| Video sonando, último elemento | Detener video |

**PREV**: canción con `sectionIndex > 0` → `sectionIndex--`; video sonando → detener (queda en espera); en otro caso, `GOTO_ITEM(itemIndex - 1)` si existe.

**GOTO_ITEM(i)**: detiene video y pista, `itemIndex = i`, `sectionIndex = 0`, `blank = false`.
**GOTO_SECTION(n)**: `sectionIndex = n`, `blank = false`.
**TOGGLE_BLANK**: no hace nada si hay video. Cualquier navegación posterior limpia `blank`.
**VIDEO_ENDED**: si hay otro elemento, `GOTO_ITEM(itemIndex + 1)`; si no, detener.
**Intro automática**: no hay interruptor. Una parte `intro` nunca proyecta letra y los músicos sí la ven con acordes. Al pasar a la siguiente parte, sale la letra.

**Texto del botón Siguiente** (`nextLabel`):

- Canción con más partes: `Siguiente: {etiqueta de la próxima parte}`
- Última parte con otro elemento: `Siguiente: {♪|▶} {nombre}`
- Última parte del último elemento: `Fin del servicio` (deshabilitado)
- Video en espera: `▶ Reproducir video`
- Video sonando: `Terminar video y seguir` (o `Terminar video` si es el último)

`Anterior` se deshabilita en el primer elemento sin parte anterior (ni video sonando). `Pantalla en blanco` solo está habilitada si se ve letra o ya está en blanco; su texto alterna con `Mostrar letra (B)`.

## 5. Formato de canción y parser

La letra y los acordes se guardan como **un solo texto**. No hay modelo de partes en base de datos; las partes se derivan al leer.

**Reglas**

1. Las partes se separan con una o más líneas en blanco.
2. La primera línea de una parte puede ser un encabezado. Regex: `^(intro|verso|pre-?coro|coro|puente|interludio|final|tag)\s*(\d+)?\s*:?\s*$` (sin distinguir mayúsculas).
3. Un encabezado **sin contenido** repite la última parte definida con ese mismo nombre. Si no existe, se ignora.
4. Un bloque sin encabezado se llama `Verso n` (n correlativo entre los bloques sin encabezado).
5. Los acordes van entre corchetes antes de la sílaba: `[G]Cuando la noche [D]se hace larga`. Se admiten bajos con barra (`D/F#`).

**Tipos y abreviaturas**: intro→`intro` (`In`), verso→`verse` (`V1`), pre-coro→`verse` (`PC`), coro→`chorus` (`C`), puente→`bridge` (`P`), interludio→`bridge` (`I`), final→`outro` (`F`), tag→`outro` (`T`).

```ts
interface Section { label: string; type: 'intro'|'verse'|'chorus'|'bridge'|'outro'; ab: string; lines: string[]; i: number }
function parseSong(text: string): Section[]   // ver parseSong() en el prototipo
```

**Pruebas obligatorias**

- El texto de "Insertar ejemplo de formato" produce `In · V1 · C · V2 · C`.
- `Coro` repetido después de `Verso 2` crea una segunda entrada `C` con las mismas líneas.
- `Coro` repetido sin definición previa se ignora.
- Texto sin encabezados con dos estrofas produce `V1 · V2`.
- `Pre-coro`, `Precoro` y `pre-coro 2` se normalizan a `Pre-coro` / `Pre-coro 2`.
- Texto vacío produce lista vacía y el botón Guardar muestra "Escribe al menos una parte con letra antes de guardar."

**Proyección**: muestra las líneas de la parte sin acordes (`plain()`: quita `[...]` y colapsa espacios), ignora líneas vacías, una línea por párrafo, centradas.

## 6. Acordes

Funciones puras, copiar de `shiftChord`, `nash` y `parseLine` en el prototipo.

- Regex de acorde: `^([A-G][#b]?)([^/]*)(?:\/([A-G][#b]?))?$`
- Transposición por semitonos (−6 a +6), por dispositivo. Usa bemoles si el tono destino está en `F, Bb, Eb, Ab, Db, Gb`; si no, sostenidos. El acorde del bajo se transpone igual.
- Vista **Números (Nashville)**: grado relativo al tono de la canción (`1, b2, 2, b3, 3, 4, b5, 5, b6, 6, b7, 7`), conservando el sufijo (`6m`, `5/7`). La transposición queda deshabilitada en esta vista.
- Vista **Solo letra**: oculta la fila de acordes.
- Un acorde que no cumple la regex se muestra tal cual.
- Render de línea: cada segmento es una columna `acorde` encima de `texto` (`white-space: pre`), con `padding-right: .6em` en el acorde para que no choquen.

## 7. Vista de músicos (`/stage/:serviceId`)

- Encabezado: título, `Tono X` (ya transpuesto), etiqueta de pista si suena, y una etiqueta con lo que ve la congregación (letra / video / logo).
- Parte actual grande con borde accent y su etiqueta en mayúsculas. Si es `intro`: etiqueta "solo músicos".
- Debajo, la **siguiente parte** al 50 % de opacidad (2 primeras líneas). En la última parte: "Sigue ♪/▶ {nombre del próximo elemento}"; al final: "Fin del servicio".
- Si el elemento actual es un video: título `▶ {nombre}` y el bloque "Sigue".
- Aviso del operador: banner accent sobre la vista durante 6 segundos.
- Barra de ajustes personal (vista, tono ±, tamaño A−/A+). Tamaño de letra = `21px × escala`.
- Debe funcionar con la pantalla encendida durante todo el culto (Wake Lock donde exista) y reconectarse solo si se corta el WebSocket.

## 8. Fondos, medios y logo

**Fondos**: 12 predefinidos (ver `tokens.json` → `backgrounds`, CSS en `backgrounds.css`). Dos son canvas (`particles`, `stars`) y respetan `prefers-reduced-motion` dibujando un solo cuadro. `dawn` es claro y cambia el color de letra y logo.

**Fondo propio**: imagen o video. Videos con `muted loop autoplay playsinline`, `object-fit: cover` al 104 % del contenedor. Capa de oscurecimiento fija al 35 % encima. El fondo es **global** (no por canción). El fondo y la capa de oscurecimiento viven en capas persistentes distintas de las diapositivas, para que un video de fondo no se reinicie al cambiar de diapositiva.

**Capas de la proyección, de abajo hacia arriba**: fondo → oscurecimiento → diapositiva (letra o logo, entra con fundido de 600 ms) → video a pantalla completa (`object-fit: contain`, fondo negro).

**Logo**: imagen (PNG, SVG o JPG) o, si no hay imagen, un círculo con la inicial del nombre. Debajo, el nombre en mayúsculas con espaciado ancho (oculto si el nombre está vacío). Aparece cuando la proyección muestra el logo: inicio del servicio, intro, pantalla en blanco, video en espera. Default de nombre: "Kahal".

**Video** (elemento de servicio): se proyecta a pantalla completa, solo se reproduce al pulsar Siguiente. Pausa/reanudar y búsqueda desde el control. Al terminar, avanza solo al siguiente elemento. Formatos no soportados: nota roja "Este video no se puede reproducir. Prueba con MP4 o WebM."

**Pista de audio** (ligada a una canción): botón en En vivo, suena **sin** cubrir la letra, se detiene al cambiar de elemento, se corta si se reproduce un video. Error: "No se pudo reproducir la pista. Prueba con MP3 o WAV."

## 9. Atajos de teclado (solo en En vivo y fuera de campos de texto)

`→` o `Av Pág`: siguiente. `←` o `Re Pág`: anterior. `B`: pantalla en blanco. `Esc`: detener video (queda en espera). Av Pág y Re Pág son las teclas de los controles remotos de presentación, no los quites.

## 10. Modelo de datos

```ts
interface Song { id: string; organizationId: string; title: string; key: Key; text: string; trackAssetId?: string }
interface MediaAsset { id: string; organizationId: string; kind: 'video'|'audio'|'image'; name: string; storagePath: string; durationSec?: number }
interface Service { id: string; organizationId: string; name: string; date?: string; items: ServiceItem[] }
type ServiceItem = { kind: 'song'; songId: string } | { kind: 'video'; assetId: string }
interface Appearance { organizationId: string; background: string /* preset o 'asset:{id}' */; churchName: string; logoAssetId?: string }
type Key = 'C'|'C#'|'D'|'Eb'|'E'|'F'|'F#'|'G'|'Ab'|'A'|'Bb'|'B'
```

Tablas sugeridas (Flyway): `song`, `media_asset`, `service`, `service_item(service_id, position, kind, song_id, asset_id)`, `appearance`. Todo con `organization_id` y ligado al esquema multi-organización de Kahal.

Endpoints REST sugeridos (Spring Boot, prefijo `/api/worship`): `GET/POST/PUT/DELETE /songs`, `GET/POST/PUT /services`, `POST /assets` (subida) con `GET /assets/{id}`, `GET/PUT /appearance`. Para el motor local: `GET /services/{id}/bundle` entrega servicio, canciones y URLs de descarga de los medios.

WebSocket del motor local: un tópico `/live/{serviceId}` que emite el `LiveState` completo en cada cambio (es pequeño). El control envía `LiveEvent`. Los dispositivos de músicos solo se suscriben.

## 11. Mapa de componentes (React + shadcn/ui + Tailwind)

```
App
├─ ModeSwitch                      (ToggleGroup: En vivo | Preparar)
├─ LiveView
│  ├─ ServiceOrderList
│  ├─ ProjectionCard
│  │  ├─ ProjectionSurface         (REUTILIZABLE: vista previa, ventana del proyector, stream)
│  │  ├─ SectionChips
│  │  ├─ ContextNote / ErrorNote
│  │  ├─ TransportControls         (PrevButton, NextButton, BlankButton, TrackButton)
│  │  ├─ VideoControls
│  │  └─ StageMessages
│  └─ MusicianCard
│     └─ StageView                 (REUTILIZABLE: también ruta /stage/:serviceId)
│        └─ ChordLine
└─ PrepareView
   ├─ ServiceBuilder               (OrderRow, AddItemRow)
   ├─ SongEditor                   (SongTextarea, PartsSummary, TrackPicker)
   └─ AppearancePanel              (BackgroundGrid, LogoSettings)
```

Hooks: `useLiveState` (reducer + transporte WebSocket o IPC de Electron), `useSong(text)` (memoiza `parseSong`), `useHotkeys`, `useStageSettings` (localStorage del músico).

Mapeo a shadcn: Button (variantes default, primary, warn, big), Card, Select, Input, Textarea, ToggleGroup (modo, vista de acordes), Badge (etiquetas de estado), Progress/Slider (video).

## 12. Fases y criterios de aceptación

**Fase 1: núcleo sin red.** Reducer, parser, acordes con pruebas. `ProjectionSurface` y `StageView` con datos de ejemplo. *Aceptación:* las pruebas de las secciones 4, 5 y 6 pasan; recorrer el servicio de ejemplo con Siguiente reproduce el comportamiento del prototipo.
**Fase 2: Preparar.** CRUD de canciones y servicios, editor con resumen de partes, fondo y logo, persistencia en backend. *Aceptación:* crear una canción pegando letra con acordes y verla proyectada en menos de un minuto.
**Fase 3: motor en vivo.** Electron con ventana de proyector, servidor local y `/stage` por WebSocket, descarga previa del servicio. *Aceptación:* con el wifi de internet cortado, el culto completo funciona y 3 tablets siguen la parte actual con menos de 300 ms de retraso.
**Fase 4: medios.** Videos y pistas con archivos locales y salidas de audio separadas. *Aceptación:* un video sigue sonando al cambiar de pestaña y avanza solo al terminar.
**Fase 5: extras.** Fondo por canción, cola con video de bienvenida, biblioteca de versículos, anuncios, pedal Bluetooth o MIDI.

## 13. Fuera de alcance del prototipo (no copiar tal cual)

- El prototipo es una sola página sin servidor: los tres paneles comparten memoria. En producción son tres superficies separadas.
- `localStorage` solo guarda canciones, orden, fondo y logo; los medios se pierden al recargar. En producción todo va a backend y disco.
- Las canciones de ejemplo ("Fiel eres", "Santo y digno") tienen letra original de ejemplo, no son un catálogo.
