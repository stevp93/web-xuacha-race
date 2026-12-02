# Xuacha Race · sistema de cobro

API de inscripciones y pagos con Wompi (Web Checkout alojado), cobro en 2 cuotas
(reserva + saldo), recordatorios por WhatsApp vía n8n + Evolution API, reanudación
del proceso y códigos de descuento.

> **Pasarela de pagos: pendiente de definir (noviembre de 2026).** El adaptador implementado y
> probado es el de Wompi (`_shared/wompi.ts`), elegido en el análisis de costos frente a ePayco.
> La decisión final no está tomada: mientras no se configuren las llaves de una pasarela,
> `POST /api/checkout` responde 503 y las inscripciones siguen cerradas (`registration_open = false`).
> Si se elige otra plataforma, basta con escribir un adaptador equivalente (firma de integridad,
> verificación de eventos y consulta de transacciones) y enlazarlo en `_shared/app.ts` (rutas de checkout y webhook) y `_shared/config.ts` (llaves);
> `_shared/payments.ts` ya es independiente de la pasarela;
> el resto del sistema (cuotas, conciliación, panel, recordatorios) no cambia.

El mismo código corre en dos lugares:

| Dónde | Entrada | Uso |
| --- | --- | --- |
| Supabase Edge Functions (Deno) | `supabase/functions/api/index.ts` | Principal |
| Servidor propio (Node 22 / Docker) | `node/server.ts` | Respaldo |

```
backend/
  supabase/migrations/   esquema PostgreSQL
  supabase/seed.sql      configuración del evento (precio, fechas, categorías)
  supabase/functions/    API (Hono) — _shared/ es el código común
  node/                  servidor de respaldo, Docker y script de backup
  n8n/xuacha-cobro.json  flujo de entrega por WhatsApp y mantenimiento
  tests/                 pruebas de integración
../inscripcion.html, ../resultado.html, ../admin.html, ../assets/   formulario web y panel
```

## Estado del despliegue (2 de diciembre de 2026)

Proyecto de Supabase **Pasarela pagos Xuacha Race 2027** (`bxtmachwamcfugodthef`):

- Base de datos: las siete migraciones aplicadas y el evento `xr2027` con `registration_open = false`.
- Función `api` (versión 12): `https://bxtmachwamcfugodthef.supabase.co/functions/v1/api`
- `GET /api/health` devuelve `build`, la huella del código en ejecución. La versión probada es
  `608f6e3802ae5bb9`; para calcular la huella local: `npm run bundle` y arrancar el resultado con
  Deno (o con Node y un `Deno` simulado que solo exponga `env` y `serve`).
- Secretos: `ADMIN_API_KEY`, `TEST_MODE_KEY` e `INTERNAL_API_KEY` configurados; faltan las llaves
  de la pasarela.

**Cómo se despliega desde la versión 11.** El compilado (`dist/index.js`) está en la rama `api-build`, un
commit que solo contiene ese archivo. La función tiene un `index.ts` de una línea que lo importa por
ese commit fijo desde jsDelivr (`https://cdn.jsdelivr.net/gh/stevp93/web-xuacha-race@<commit>/index.js`)
y el `deno.json` con las versiones de `hono` y `postgres`. Supabase descarga el archivo al desplegar,
no en cada petición; la huella de `/api/health` confirma que lo desplegado es lo probado. Con la
CLI de Supabase también se puede desplegar directamente (sección 2).

Falta, en este orden:

1. **Pasarela de pagos**: sus llaves como secretos (`WOMPI_*`). Sin ellas no hay checkout real;
   `/api/health` lo indica en `gateway_configured`.
2. **Evento**: valor, fechas del plan en cuotas y cierre del jersey (`jersey_deadline_at`); borrar
   los datos de prueba desde el panel y abrir inscripciones:
   `update events set registration_open = true where id = 'xr2027';`

## 1. Configurar el evento

Editar `supabase/seed.sql`: fecha, `base_cents` (precio en centavos), `reserve_pct`,
`balance_due_at`, `split_closes_at` y el catálogo de distancias y categorías.
Las categorías se asignan solas por su nombre: rama (`Femenino`/`Masculino`) y rango de edad
entre paréntesis, `(18-29)` o `(50+)`; sin rango, cualquier edad. La edad que cuenta es la que la
persona cumple en el año del evento (año del evento menos año de nacimiento, como en la UCI) y
para inscribirse debe tener 18 años cumplidos. Lógica y pruebas en `_shared/categories.ts`: si se
cambia el catálogo, la prueba «reglas de categoría» verifica que cada rama y edad tenga exactamente
una categoría.
`jersey_deadline_at` es el cierre de inscripciones con jersey: quien completa el pago después
conserva el cupo sin jersey (`registrations.jersey_included`). Sin esa fecha, todas las
inscripciones pagadas incluyen jersey. Las tallas permitidas están en `JERSEY_SIZES` (`_shared/app.ts`).
Los valores incluidos son provisionales (precio y categorías de 2026).
`registration_open` queda en `false` hasta que se cambie a `true`.

Cambiar el precio más adelante es un `update events set base_cents = ...`;
las inscripciones ya creadas conservan el precio con el que se crearon.

## 2. Desplegar en Supabase

```bash
cd backend
supabase link --project-ref TU-PROYECTO
supabase db push                                   # crea las tablas
psql "$DATABASE_URL" -f supabase/seed.sql          # o pegar seed.sql en el SQL Editor
cp .env.example .env                               # llenar llaves; no subir al repositorio
supabase secrets set --env-file .env
supabase functions deploy api --no-verify-jwt
curl https://TU-PROYECTO.supabase.co/functions/v1/api/health
```

En Supabase no hace falta `DATABASE_URL`: la plataforma entrega `SUPABASE_DB_URL` a la función.

## 3. Configurar Wompi

1. En el panel de comercios, sección de desarrolladores: copiar llave pública, llave privada,
   secreto de integridad y secreto de eventos a `.env` (primero las de sandbox).
2. URL de eventos: `https://TU-PROYECTO.supabase.co/functions/v1/api/webhooks/wompi`
   (una por ambiente).
3. Solicitar a soporte de Wompi la activación de 3D Secure, una solicitud para sandbox y
   otra para producción.
4. Al pasar a producción: llaves `pub_prod_`/`prv_prod_`. Si `WOMPI_API_BASE` no se define,
   la API la deduce de la llave pública (producción para `pub_prod_`, sandbox para el resto).
   `GET /api/health` muestra `gateway_env` y marca `gateway_mismatch: true` si la llave y la
   API quedaron de entornos distintos.

## 4. Conectar el formulario

Editar `../assets/js/xr-config.js` con la URL de la API. Para activar el formulario en el
sitio, en `index.html` reemplazar el formulario de Google:

```js
const GOOGLE_FORM_URL = 'inscripcion.html';
```

## 5. n8n y WhatsApp

Todo sale por la instancia de Evolution API **Asistente SPA** (WhatsApp 323 933 5820). En n8n hay
dos flujos:

- **Asistente Xuacha Race 2027 (WhatsApp)**: el bot con Gemini que responde las preguntas. Su
  prompt está en el nodo **Cargar config** (`system_prompt`) y una copia en
  `../system_prompt_agente_whatsapp.md`; si cambias uno, cambia el otro. No da información de otros
  eventos. Los avisos de «Pasar a humano» van al número de `numero_humano`
  (mismo nodo); el equipo responde citando el aviso, `#bot` reactiva el bot y `#pausa` lo pausa en un chat.
- **Xuacha Race · Cobro: mensajes de WhatsApp y mantenimiento** (`n8n/xuacha-cobro.json`, sin la
  llave): cada minuto lee `GET /internal/outbox/due`, envía por Evolution con la credencial Header
  Auth existente, guarda `enviado:<id>` en Redis para que el bot no tome el mensaje como respuesta
  de una persona (y no se pause), lo registra en el CRM y confirma con `ack`; cada hora llama
  `POST /internal/cron`. No guarda las ejecuciones exitosas y avisa los errores con «SP · Errores».

La `INTERNAL_API_KEY` va en los nodos **Config** y **Mantenimiento** y debe ser igual al secreto de
Supabase. El flujo de cobro se publica solo cuando `/api/health` muestra `internal_configured: true`;
si no, cada minuto fallaría con 401. Opcional: poner en `N8N_WEBHOOK_URL` la URL de un webhook que
dispare el mismo flujo para que las confirmaciones salgan al instante (hoy tardan hasta 1 minuto).

El cuerpo de **Enviar WhatsApp** usa el formato de Evolution API v2 (`{ number, text }`).

## 6. Servidor de respaldo

```bash
cd backend/node
docker compose up -d --build        # usa ../.env con DATABASE_URL apuntando a Supabase
```

Publicarlo con HTTPS detrás de un proxy y poner esa URL en `fallbackApiBase` de
`xr-config.js`. Definir `TRUSTED_IP_HEADER` con el encabezado que escribe ese proxy
(`x-real-ip`, `x-forwarded-for` o `cf-connecting-ip`): sin él, la API usa la dirección de la
conexión y, detrás de un proxy, todos los visitantes compartirían el mismo límite de intentos.
En Supabase no hace falta: Cloudflare fija la IP y rechaza la que mande el cliente. El formulario pasa al respaldo solo si la API principal no responde
(error de red o 502/503/504). Ambas APIs usan la misma base, así que no hay datos divididos.

- Si caen las Edge Functions, Wompi reintenta el evento (30 min, 3 h, 24 h) y, mientras
  tanto, la página de resultado y el cron concilian consultando a Wompi desde el respaldo.
- Si cae la base de Supabase: restaurar el último respaldo en el Postgres local
  (`docker compose --profile standalone up -d`, `pg_restore`) y apuntar `DATABASE_URL` allí.
  `node/backup.sh` genera los respaldos; programarlo con cron.

## 7. Códigos de descuento

```bash
curl -X POST "$API/admin/promo-codes" -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"code":"PREVENTA15","type":"percent","value":15,"max_redemptions":100,"valid_until":"2027-01-31T23:59:00-05:00"}'

curl -X POST "$API/admin/promo-codes" -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"code":"CLUB10K","type":"fixed","value":1000000,"max_redemptions":12,"applies_to":["40K"]}'

curl "$API/admin/summary" -H "Authorization: Bearer $ADMIN_API_KEY"   # recaudo y casos por revisar
```

`value` es el porcentaje (1–100) o el monto en centavos. Repetir el `POST` con el mismo
código lo actualiza. Para desactivarlo, reactivarlo o cambiarle el vencimiento sin tocar lo demás:

```bash
curl -X PATCH "$API/admin/promo-codes/PREVENTA15" -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H "Content-Type: application/json" -d '{"active":false}'
curl -X PATCH "$API/admin/promo-codes/PREVENTA15" -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H "Content-Type: application/json" -d '{"valid_until":"2027-02-14T23:59:59-05:00"}'   # null = sin vencimiento
```

Cada cambio queda en la bitácora (`promo_code_changed`). Lo que ya se pagó con el código no cambia;
quien lo tenga aplicado sin pagar tendrá que quitarlo al pagar.

## 8. Panel de administración

`admin.html` (pide la `ADMIN_API_KEY`; la guarda solo en la pestaña abierta):

- **Resumen**: recaudado, saldos por cobrar, inscripciones por estado, cupos por distancia y
  pagadas con y sin jersey.
- **Inscripciones**: listado con búsqueda, filtro por estado, conteo de tallas y CSV. Al abrir una
  inscripción se ve su trazabilidad: datos, autorizaciones (fecha y versión), cuotas, pagos e
  intentos, mensajes de WhatsApp e historial. Desde ahí se **registra un pago recibido por QR,
  transferencia o efectivo** con el número del comprobante (valor exacto de la cuota pendiente;
  un comprobante no se puede usar dos veces). También se **corrige la fecha de nacimiento, la rama
  o la distancia** pedida por correo, con un motivo obligatorio: la categoría se recalcula y el
  cambio queda en el historial (`POST /admin/registrations/:ref/category`).
- **Cesión del cupo** pedida por correo (solo inscripciones reservadas o pagadas): datos del nuevo
  corredor, motivo y la confirmación de que envió su autorización por correo
  (`POST /admin/registrations/:ref/transfer`). La categoría se asigna con sus datos; el titular
  anterior pierde el acceso (token y enlaces anulados) y sus datos de contacto de emergencia y EPS
  no pasan al nuevo; la talla se conserva (solo cambia si el pedido de jerseys sigue abierto). Los
  dos reciben aviso por WhatsApp y los recordatorios del saldo pasan al nuevo número. Queda en el
  historial como `registration_transferred`.
- **Datos de prueba**: el interruptor muestra solo las inscripciones de prueba en todas las
  pestañas; «Borrar datos de prueba» las elimina con sus pagos, mensajes e historial.
- **Códigos**: lotes de códigos de un solo uso, códigos atados a un documento, **códigos
  personales desde una lista de documentos** (pegada o en CSV/TXT, uno por documento), CSV con el
  enlace de cada código, QR por código (PNG) y hoja de QR para imprimir. El QR abre `inscripcion.html?codigo=XXXX` y el
  formulario aplica el código solo. En la tabla, cada código sin usar tiene **Desactivar/Activar**
  y **Cambiar fecha** (vencimiento hasta las 11:59 p. m. de Colombia del día elegido, o sin vencimiento).
- **Pagos**: libro de pagos aprobados con CSV, para cruzar por referencia con el reporte de la
  pasarela, y los pagos registrados a mano por comprobante con el extracto del banco.
- **Control**: inscripciones cuyo estado no cuadra con lo cobrado, casos para revisión manual
  (pago duplicado, monto distinto, anulaciones) y reservas retenidas de inscripciones vencidas.

### Modo prueba

Con el secreto `TEST_MODE_KEY` (24 caracteres o más) configurado, abrir
`https://www.xuacharace.com/inscripcion.html#prueba=LLAVE` permite inscribirse aunque las
inscripciones estén cerradas. La llave se guarda solo en la pestaña y viaja en el encabezado
`X-Test-Key`. Esas inscripciones quedan con `is_test = true`, pagan con una pasarela simulada
(aprobar o rechazar, `POST /registrations/me/simulate`), sus mensajes se programan igual que los
reales y no cuentan en los totales. Antes de abrir inscripciones se borran desde el panel
(`DELETE /admin/test-data`). Una llave errada responde 401 y cuenta para el límite de intentos.

Un código de un solo uso se consume cuando se aprueba el primer pago. Mientras está aplicado
en una inscripción sin pagar aparece como "Aplicado sin pagar". Los códigos personales solo
los acepta el documento indicado.

## 9. Pruebas

```bash
cd backend && npm install
TEST_DATABASE_URL=postgres://usuario@localhost:5432/postgres npm test
```

Crean una base temporal y la eliminan. Cubren firma alterada, idempotencia, monto
distinto, cuotas, recordatorios, códigos, recuperación, conciliación y vencimientos, y las
regresiones de la auditoría de seguridad, el modo prueba, la trazabilidad, los pagos registrados
a mano, la lista de documentos y la regla del jersey (57 pruebas).

### De extremo a extremo (navegador)

```bash
pip install playwright && playwright install chromium
E2E_PG=postgres://usuario@localhost:5432 tests/e2e/run.sh
```

Levanta una base limpia, la API con y sin pasarela, un simulador de Wompi
(`tests/e2e/mock-wompi.mjs`: checkout que valida la firma de integridad y webhooks firmados) y
el sitio; recorre con Chromium el sitio público, la inscripción completa (pago total, reserva y
saldo, rechazo, pago pendiente, retomar por enlace y por código, empezar de nuevo, otra persona
en el mismo dispositivo), el panel (códigos, QR, CSV, libro, control) y casos de ataque (HTML y
fórmulas en el nombre, webhooks alterados, códigos agotados o apagados), el modo prueba con la
pasarela simulada, el detalle de una inscripción con un pago registrado a mano y los códigos
desde una lista. 30 pruebas; las capturas quedan en `tests/e2e/shots/`.

## Rutas

| Método y ruta (`/api`) | Autenticación |
| --- | --- |
| `GET /event`, `GET /health` | pública |
| `POST /registrations` | pública; 30 por hora por IP y 5 por día por número de WhatsApp |
| `GET`/`PATCH /registrations/me`, `PUT /registrations/me/plan` | token de inscripción |
| `POST /registrations/me/checkout`, `POST /registrations/me/sync`, `POST /promo/validate` | token de inscripción |
| `POST /registrations/me/simulate` | token de una inscripción de prueba y `X-Test-Key` |
| `POST /recovery/request`, `POST /recovery/verify` | pública, con límite por IP |
| `POST /webhooks/wompi` | firma SHA-256 del evento |
| `GET /internal/outbox/due`, `POST /internal/outbox/:id/ack`, `POST /internal/cron` | `INTERNAL_API_KEY` |
| `POST /admin/promo-codes`, `POST /admin/promo-codes/batch`, `GET /admin/promo-codes`, `PATCH /admin/promo-codes/:code` | `ADMIN_API_KEY` |
| `POST /admin/promo-codes/personal` (lista de documentos) | `ADMIN_API_KEY` |
| `GET /admin/summary`, `GET /admin/ledger`, `GET /admin/control` (con `?test=1`, solo pruebas) | `ADMIN_API_KEY` |
| `GET /admin/registrations`, `GET /admin/registrations/:ref`, `POST /admin/registrations/:ref/payments`, `POST /admin/registrations/:ref/category`, `POST /admin/registrations/:ref/transfer` | `ADMIN_API_KEY` |
| `DELETE /admin/test-data` | `ADMIN_API_KEY` |

`GET /event`, `POST /registrations` y `POST /registrations/me/checkout` aceptan además el
encabezado `X-Test-Key` del modo prueba.

`POST /registrations` exige `birth_date` (`AAAA-MM-DD`) y `sex` (`F` o `M`); `PATCH
/registrations/me` los acepta mientras la inscripción es borrador. La categoría no se recibe: el
servidor la calcula con la distancia, la rama y la edad del año del evento (`category` y
`category_age` en la respuesta). Errores: `422 BIRTH_DATE_INVALID`, `422 ADULTS_ONLY`,
`422 NO_CATEGORY`, `422 BIRTH_DATA_REQUIRED` (al elegir el plan sin categoría).

## Seguridad

Auditoría y pruebas de extremo a extremo del 20 de noviembre de 2026 (detalle en `CHANGELOG.md`):

- **Montos y estados**: el navegador nunca envía montos; los pagos solo cambian por un evento
  con firma válida o por consulta servidor a servidor. Al abrir el pago se revalida el código
  de descuento (agotado, vencido, apagado o con otro valor → `409 PROMO_*`), el plan en cuotas
  (`409 PLAN_NOT_AVAILABLE` después del cierre) y que no haya otro pago en proceso para la
  misma cuota (`409 PAYMENT_IN_PROGRESS`, evita cobros dobles con PSE o Nequi).
- **Vencimientos**: el cron no vence borradores ni reservas con un checkout abierto, para no
  cobrar sobre una inscripción ya liberada.
- **Entradas**: nombre solo con letras (sin HTML, números, enlaces ni fórmulas; viaja a
  WhatsApp y a los CSV), distancia solo del catálogo, cuerpos de hasta 32 KB (`413`; el exceso
  se lee y se descarta antes de responder, porque en Supabase una respuesta temprana a un cuerpo
  grande deja la conexión colgada).
- **Empezar de nuevo**: `POST /registrations` con `replace_draft: true` reemplaza un borrador
  sin pagos del mismo documento (WhatsApp mal escrito); nunca uno reservado, pagado o con un
  pago en curso (`409 REGISTRATION_NOT_REPLACEABLE`).
- **Base de datos**: RLS activo y, desde la migración `20261120000000`, sin permisos para los
  roles públicos `anon` y `authenticated` (antes tenían todos, incluido `TRUNCATE`).
- **Dependencias**: Hono 4.13.19 (la 4.6.14 tenía avisos de seguridad publicados, entre ellos
  denegación de servicio en CORS), postgres 3.4.9 y `@hono/node-server` 2.1.11. `npm audit`: 0.
- **Navegador**: inscripción, resultado y panel con política de seguridad de contenido (CSP)
  sin scripts en línea; el CSV del panel neutraliza fórmulas (`=`, `+`, `-`, `@`).

### Normas y consentimientos (30 de noviembre de 2026)

- **Inyección SQL**: consultas parametrizadas en todas las rutas; verificado además con sqlmap
  (12 rutas, 44 parámetros, ninguno inyectable). Ver `CHANGELOG.md`.
- **Autorización de datos**: `POST /registrations` exige `consent: true` y guarda fecha y versión
  (`participants.consent_at`, `consent_version`). No admite tarjeta de identidad (`ADULTS_ONLY`).
- **Términos**: el primer `POST /registrations/me/checkout` exige `accept_terms: true`
  (`TERMS_REQUIRED`) y guarda `registrations.terms_accepted_at` y `terms_version`.
- **EPS (dato sensible)**: `PATCH /registrations/me` con `form_data.eps` exige
  `sensitive_consent: true` la primera vez (`SENSITIVE_CONSENT_REQUIRED`). El cron borra la EPS y
  el contacto de emergencia 30 días después del evento (`RACE_DATA_DAYS`).
- **Ley 2300 de 2023**: `GET /internal/outbox/due` solo entrega recordatorios y avisos dentro de la
  franja (lunes a viernes 8:00–18:00, sábados 8:00–14:00, sin domingos ni festivos) y uno al día
  por número; las confirmaciones de pago y los códigos (`TRANSACTIONAL_TEMPLATES`) salen siempre.
  Festivos en `colombianHolidays()` de `_shared/util.ts`.

### Categoría por fecha de nacimiento (2 de diciembre de 2026)

- La fecha de nacimiento y la rama se piden en el paso 1, quedan en `participants` y en la bitácora
  (`registration_created`, `birth_data_changed`, `category_corrected`). La política de datos y los
  términos (versión `2026-12-02`) lo informan; el reglamento dice que quien registre datos que no
  correspondan queda descalificado y, si gana, pierde el puesto y los premios.
- La mayoría de edad se verifica con la fecha de nacimiento (18 años cumplidos el día de la
  inscripción), además de no aceptar tarjeta de identidad.

### Devoluciones, jersey y patrocinadores (1 de diciembre de 2026)

- Los términos (versión `2026-12-01`) dicen que no hay devoluciones por desistimiento,
  inasistencia o por no completar el pago, sin limitar el retracto, la reversión ni los demás
  derechos irrenunciables. La reserva no se devuelve si el saldo no se paga a tiempo.
- El jersey se incluye solo si el pago se completa antes de `jersey_deadline_at`; la talla no se
  puede cambiar después (`409 JERSEY_CLOSED`).
- La política de datos dice expresamente que teléfonos, WhatsApp y correos nunca se entregan a
  patrocinadores.

## Pendiente de validar con cuentas reales

- Orden de `expiration-time` dentro de la firma de integridad (`_shared/wompi.ts`): si el
  checkout de sandbox responde "firma inválida", mover `expirationTime` al final de la cadena.
- Consulta por referencia `GET /transactions?reference=` con llave privada (conciliación).
- Importación del flujo en la versión instalada de n8n y formato de Evolution API.
- Activación de 3D Secure por parte de Wompi.
