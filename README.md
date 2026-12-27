<p align="center">
  <img src="docs/img/banner.png" alt="Kahal: toda tu iglesia, en un solo lugar" width="100%">
</p>

<p align="center">
  <strong>La plataforma para administrar tu iglesia y mantener conectada a tu congregación.</strong><br>
  Finanzas, membresía, agenda, transmisiones y citas pastorales, desde la computadora o el teléfono.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-15-0b0d12?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js 15">
  <img src="https://img.shields.io/badge/NestJS-11-0b0d12?style=flat-square&logo=nestjs&logoColor=e0234e" alt="NestJS 11">
  <img src="https://img.shields.io/badge/PostgreSQL-17-0b0d12?style=flat-square&logo=postgresql&logoColor=6ea8d8" alt="PostgreSQL 17">
  <img src="https://img.shields.io/badge/PWA-instalable-8b5cf6?style=flat-square&logo=pwa&logoColor=white" alt="PWA instalable">
  <img src="https://img.shields.io/badge/multi--iglesia-c84bd8?style=flat-square" alt="Multi-iglesia">
  <img src="https://img.shields.io/badge/Docker-Compose-0b0d12?style=flat-square&logo=docker&logoColor=2496ed" alt="Docker Compose">
</p>

<p align="center">
  <a href="#-funcionalidades">Funcionalidades</a> ·
  <a href="#-un-vistazo">Capturas</a> ·
  <a href="#-una-experiencia-para-cada-persona">Roles</a> ·
  <a href="#-stack-tecnológico">Stack</a> ·
  <a href="docs/INSTALACION.md">Instalación</a>
</p>

<br>

<p align="center">
  <img src="docs/img/inicio.jpg" alt="Pantalla de inicio de Kahal con transmisión en vivo, indicadores, novedades y citas" width="100%">
</p>

## ✨ ¿Qué es Kahal?

**Kahal** (קהל) significa *congregación* en hebreo. Reúne en una sola app lo que muchas iglesias llevan repartido entre hojas de cálculo, grupos de chat y cuadernos: la tesorería, el registro de miembros, los anuncios, la agenda y las citas con el pastor.

Una misma instalación atiende a muchas iglesias, cada una con sus datos aislados, su logo, su color y su propia forma de organizarse. Los miembros se unen escaneando un código QR y tienen la iglesia en el teléfono, sin pasar por ninguna tienda de aplicaciones.

<table>
  <tr>
    <td width="33%" valign="top"><strong>⛪ Para quienes lideran</strong><br>Una mirada clara de la congregación y de las finanzas, con la tarea repartida según los roles que definas.</td>
    <td width="33%" valign="top"><strong>📱 Para la congregación</strong><br>Novedades, actividades, cultos en vivo y citas pastorales, siempre a mano.</td>
    <td width="33%" valign="top"><strong>🚀 Para quien la instala</strong><br>Un solo stack de Docker, con HTTPS automático, migraciones y backups diarios.</td>
  </tr>
</table>

## 🧩 Funcionalidades

### 💰 Finanzas
- Ingresos y egresos en cuentas de **más de 150 monedas**, con categorías propias.
- **Diezmos asociados a cada miembro** y comprobantes adjuntos a cada movimiento.
- Resumen por período con gráfico de los últimos 12 meses.
- **Exportación a Excel** con resumen, movimientos, totales por categoría y por mes, y diezmos por miembro.

### 👥 Membresía
- **Importación de planillas de Excel**: Kahal interpreta los listados de miembros y los libros de caja, permite revisarlos antes de guardar y deshacerlos después.
- Registro de miembros con búsqueda y filtros por estado, ministerio y origen, exportable a Excel.
- **Familias y ministerios**, con líder por ministerio.
- **Estados a medida**, con nombre y color, y varios a la vez por persona (por ejemplo, Miembro y Bautizado).
- La ficha de cada persona está sincronizada con su cuenta: lo que edita en *Mi perfil* y lo que edita la iglesia es lo mismo.

### 🔔 Notificaciones push
- Avisos en Android y iPhone de novedades, eventos, transmisiones en vivo y citas.
- Cada persona las activa en su dispositivo desde *Mi perfil*. En iPhone hace falta iOS 16.4 o posterior y agregar Kahal a la pantalla de inicio.

### 📲 Registro con QR
- **Código QR fijo por iglesia**, descargable en PNG o SVG e imprimible como cartel A4.
- Registro en dos pasos, sin aprobación manual, con consentimiento de datos personales (Ley 25.326).
- La sesión queda iniciada y se renueva sola: solo vence tras 180 días sin abrir la app.

### 🔑 Ingreso con Google y Apple
- Registro e ingreso sin contraseña, o con contraseña si la persona lo prefiere.
- Cuentas de Google y Apple conectables desde *Mi perfil*.
- Es opcional: los botones aparecen cuando la instalación tiene configuradas las credenciales.

### 📅 Agenda y calendario personal
- Cultos, reuniones y actividades con lugar, imagen y descripción.
- Eventos públicos o solo para miembros.
- **Suscripción a Google Calendar, Apple Calendar y Outlook**: los cambios llegan solos, con un enlace personal que se puede reemplazar.

### 📣 Novedades
- Anuncios destacados, borradores y publicaciones, visibles en el inicio de cada persona.

### 🔴 En vivo
- Transmisiones de **YouTube, Facebook y Twitch** embebidas dentro de la app.
- Canales de la iglesia, transmisiones programadas e historial de las anteriores.
- Aviso en el inicio cuando hay una transmisión en curso.

### 🎤 Escenario
- **Proyección de letras** en una ventana para el proyector, con 12 fondos o una imagen o video propio, y el logo de la iglesia.
- **Vista de músicos** en cada tablet o teléfono: la parte actual con acordes, lo que sigue y los avisos del operador. Cada músico elige acordes, números o solo letra, el tono y el tamaño.
- Un botón grande que avanza y dice lo que hará, atajos de teclado y compatibilidad con controles remotos de presentación.
- **Todo sincronizado**: varios operadores pueden manejar el mismo culto desde cualquier equipo o teléfono; los controles, el proyector y los músicos muestran siempre lo mismo.
- **Buscador en vivo**: encuentra cualquier canción de la biblioteca de la iglesia por título, autor o letra, y la muestra en el momento o la deja a continuación.
- Videos a pantalla completa y pistas de audio por canción.
- **Diapositivas de sermones**: sube un PowerPoint (.pptx o .ppt), Impress (.odp) o PDF y se proyecta diapositiva por diapositiva con el mismo botón. Quien predica puede seguirla, con la siguiente, desde su tablet.
- **Importación de letras con acordes**: texto con los acordes encima, ChordPro, OpenSong, OpenLyrics, Word o PDF, en cifrado americano o latino. Kahal reconoce las partes y el tono.
- Los músicos abren su vista desde la app, en pantalla completa, y avisan al equipo con sus mensajes rápidos.
- Permisos separados para músicos, para quien opera la proyección y para quien prepara el culto.
- Cancionero con transposición para toda la iglesia, según los permisos de cada rol.

### 🗓️ Citas pastorales
- Reserva de citas con el pastor, el equipo pastoral o los líderes.
- Disponibilidad semanal por persona, sin citas duplicadas.
- Confirmación y **recordatorios por email y notificación push**.

### 📖 Artículos
- Editor de texto enriquecido, o generación desde un archivo **Word (`.docx`) o PDF**.
- Exportación a PDF con **marca de agua** con el nombre de la iglesia.

### 🛡️ Roles, permisos y registro de actividad
- Cada iglesia crea **sus propios roles** y elige qué puede hacer cada uno.
- Una persona puede tener varios roles, y sus permisos son la suma de todos.
- Nadie puede otorgar permisos que no tiene, y siempre queda al menos un usuario activo con el rol de administración.
- **Registro de actividad**: quién creó, modificó o eliminó novedades, artículos, eventos y transmisiones, más las citas de cada persona.

### 📊 Nuevos registros
El super admin ve cuántas cuentas nuevas se crean por día y la tasa de crecimiento, en total o por iglesia.

### 💝 Donaciones de las iglesias
Kahal se sostiene con una donación mensual de cada iglesia, que se coordina a mano por WhatsApp: no hay pasarelas de pago en la app.

- Al enviar la solicitud de alta, una ventana invita a escribir por WhatsApp para coordinar la donación.
- Una iglesia aprobada queda **sin activar** hasta que el super admin registra su primera donación en **Donaciones**, indicando hasta cuándo queda activa (1, 3, 6 o 12 meses, o una fecha). Mientras tanto, sus usuarios solo ven el aviso para coordinarla.
- Cada donación registrada extiende la activación. Siete días antes del vencimiento, quien administra la iglesia ve una ventana que le recuerda preparar la donación y recibe un correo; al vencer, la iglesia queda bloqueada hasta la próxima donación, sin perder datos.
- El super admin puede eximir iglesias, corregir la fecha de activación y quitar donaciones del historial.

Define `SUPPORT_WHATSAPP` con tu número (código de país y solo dígitos) para mostrar los botones de WhatsApp, y `PUBLIC_URL` para los enlaces de los correos. Las iglesias que ya existían al pasar a donaciones tienen al menos 30 días de activación.

### 🌐 Presencia de cada iglesia
- Página pública con la descripción, los datos de contacto, los canales, las próximas actividades y el aviso de transmisión en vivo.
- Directorio de iglesias en la portada.
- Logo, color de acento y zona horaria propios.

### 🎨 Una app cuidada
- Diseño *liquid glass* con **tema oscuro y claro**.
- **PWA instalable** en el teléfono, con navegación inferior y página sin conexión.

## 📸 Un vistazo

<table>
  <tr>
    <td width="50%"><img src="docs/img/finanzas.jpg" alt="Resumen de finanzas con ingresos, egresos y gráfico de los últimos 12 meses"><p align="center"><strong>Finanzas</strong></p></td>
    <td width="50%"><img src="docs/img/miembros.jpg" alt="Registro de miembros con filtros, estados, ministerios y familias"><p align="center"><strong>Membresía</strong></p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/img/agenda.jpg" alt="Agenda de actividades con la opción de agregar a mi calendario"><p align="center"><strong>Agenda</strong></p></td>
    <td width="50%"><img src="docs/img/citas.jpg" alt="Citas pastorales por confirmar"><p align="center"><strong>Citas pastorales</strong></p></td>
  </tr>
</table>

<h3 align="center">En el teléfono, como una app</h3>

<table align="center">
  <tr>
    <td width="33%"><img src="docs/img/movil-inicio.jpg" alt="Inicio en el teléfono"></td>
    <td width="33%"><img src="docs/img/movil-agenda.jpg" alt="Agenda en el teléfono"></td>
    <td width="33%"><img src="docs/img/movil-citas.jpg" alt="Citas en el teléfono"></td>
  </tr>
</table>

<p align="center"><sub>Capturas de la app con datos ficticios de demostración.</sub></p>

## 🙌 Una experiencia para cada persona

Cada iglesia nueva arranca con estos roles, que puede editar o eliminar. El de Pastor no se puede eliminar, porque es el de administración.

| Rol | Qué puede hacer de entrada |
|---|---|
| **Pastor** | Acceso total |
| **Equipo pastoral** | Miembros, ver usuarios, contenido y artículos; recibe citas |
| **Líder** | Miembros, contenido y artículos; recibe citas |
| **Tesorería** | Finanzas |
| **Secretaría** | Miembros, ver usuarios, contenido y artículos |
| **Miembro** *(sin roles)* | Novedades, agenda, artículos, en vivo y pedir citas |
| **Super admin** *(de la plataforma)* | Aprueba las solicitudes de iglesias nuevas, crea iglesias y opera sobre cualquiera de ellas |

## 🛠️ Stack tecnológico

| Capa | Tecnología |
|---|---|
| **Frontend** | Next.js 15, React 19, Tailwind CSS 4, TanStack Query, Lucide |
| **API** | NestJS 11, TypeScript, Prisma 6 |
| **Datos** | PostgreSQL 17 |
| **Colas y tareas** | Redis 7, BullMQ, tareas programadas de NestJS |
| **Autenticación** | JWT en cookies `httpOnly`, bcrypt, OpenID Connect con `jose` (Google y Apple) |
| **Documentos** | ExcelJS (Excel), PDFKit (PDF), Mammoth y pdf-parse (importación) |
| **Calendario** | Feed iCalendar (`.ics`) propio, por persona |
| **Email** | Nodemailer sobre cualquier SMTP |
| **Archivos** | Volumen local o compatible con S3 (AWS S3, Cloudflare R2, Backblaze) |
| **Infraestructura** | Docker Compose, Caddy 2 con HTTPS automático, backups de PostgreSQL |

### Arquitectura

```mermaid
flowchart LR
    U["Navegador o PWA"] -->|HTTPS| C["Caddy"]
    K["Google, Apple Calendar y Outlook"] -->|"Feed .ics"| C
    C -->|"/api/*"| A["API NestJS"]
    C -->|"Resto"| W["Web Next.js"]
    A --> P[("PostgreSQL")]
    A --> R[("Redis y BullMQ")]
    A --> F["Archivos: volumen o S3"]
    A --> M["Email por SMTP"]
    A <-->|"Ingreso OIDC"| O["Google y Apple"]
    B["Backups diarios"] --> P
```

### Estructura del repositorio

```text
apps/api       API NestJS, con el esquema, las migraciones y los datos de demo de Prisma
apps/web       Frontend Next.js y PWA
docker/caddy   Imagen de Caddy con su configuración
docs           Guía de instalación e imágenes
```

## 🔒 Seguridad y datos

- **Datos aislados por iglesia** dentro de una misma instalación.
- **Sesiones en cookies `httpOnly`**, con límite de intentos en el ingreso y el registro.
- **Permisos verificados en cada pedido**: un cambio de roles aplica al instante.
- **Consentimiento registrado** con la versión aceptada de la Política de Privacidad.
- **Avales**: quien solicita el alta de una iglesia acepta el contrato, y el super admin conserva una constancia con el texto íntegro y su huella.
- **Borrado**: cada persona elimina su cuenta, las iglesias tienen 30 días para cancelar su baja, y los registros sin terminar se borran a los 30 días.
- **Backups automáticos** de la base: 7 diarios, 4 semanales y 6 mensuales.

## 🚀 Instalación

Kahal se levanta con un solo stack de Docker: Portainer construye y arranca todo desde este repositorio.

```bash
cp .env.example .env   # completa los secretos
docker compose up -d --build
```

En la **[guía de instalación](docs/INSTALACION.md)** está el paso a paso con Portainer, el dominio y HTTPS, Nginx Proxy Manager, el ingreso con Google y Apple, los backups, los usuarios de demo y el desarrollo local.

<br>

<p align="center">
  <sub>Hecho para que cada iglesia dedique menos tiempo a administrar y más a su gente.</sub>
</p>


