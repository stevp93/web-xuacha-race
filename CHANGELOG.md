# Cambios

## 2027.8 · 2 de diciembre de 2026 · cesión del cupo desde el panel

Pruebas: 64 de integración (2 nuevas) y 34 de extremo a extremo (1 nueva). Función `api` versión 12
(huella `608f6e3802ae5bb9`).

- **Cesión del cupo** pedida por correo: en el detalle de una inscripción reservada o pagada, la
  organización escribe los datos del nuevo corredor, el motivo y confirma que este envió por correo
  su autorización de datos y su aceptación del reglamento y los términos. La categoría se asigna
  con los datos del nuevo corredor, el titular anterior pierde el acceso, su contacto de emergencia
  y su EPS no pasan al nuevo, y los dos reciben aviso por WhatsApp; los recordatorios del saldo
  pasan al nuevo número. Borrar los datos de prueba elimina también al titular anterior de una
  cesión de prueba.
- Reglamento (y PDF): cómo se pide la cesión y qué datos debe traer el correo. Política de datos:
  los datos de quien recibe un cupo llegan por correo con su autorización.

## 2027.7 · 2 de diciembre de 2026 · categoría por fecha de nacimiento y códigos desde el panel

Pruebas: 62 de integración (5 nuevas) y 33 de extremo a extremo (3 nuevas). Migración
`20261202000000_birth_date_sex.sql`.

### Categoría automática
- El paso 1 pide fecha de nacimiento (día, mes y año) y rama (femenina o masculina). La categoría
  ya no se elige: la API la calcula con la rama y la edad que la persona cumple en 2027 (año del
  evento menos año de nacimiento, como en la UCI) y la muestra en el paso 2 con su base.
- Mayoría de edad verificada con la fecha (18 años cumplidos el día de la inscripción).
- Antes de pagar, la persona corrige su fecha o su rama en el paso 2; después, la organización lo
  hace desde el detalle de la inscripción en el panel, con motivo obligatorio y registro en el
  historial. El CSV de inscripciones trae fecha de nacimiento, rama y edad para la categoría.
- Reglamento, términos, política de datos, preguntas frecuentes y bot: la categoría se asigna con
  la fecha de nacimiento y la rama, se puede verificar con el documento, y quien registre datos
  que no corresponden queda descalificado; si gana, pierde el puesto y los premios. Versión legal
  `2026-12-02` y PDF del reglamento regenerado.

### Códigos de descuento
- Cada código sin usar tiene en el panel **Desactivar/Activar** y **Cambiar fecha** de
  vencimiento (o sin vencimiento), con registro en la bitácora (`PATCH /admin/promo-codes/:code`).

### WhatsApp
- Publicado el flujo «Xuacha Race · Cobro» en n8n: la `INTERNAL_API_KEY` ya está en Supabase.
- El bot ya no da ninguna información de la SFMTB (esas preguntas se tratan como tema ajeno) y los
  casos que no puede resolver se avisan a un número nuevo del equipo (`numero_humano` en n8n).

## 2027.6 · 1 de diciembre de 2026 · reglamento 2027, PQR por correo y WhatsApp conectado

### Reglamento 2027
- Nueva página `reglamento.html` y PDF para descargar (`Documentos/Reglamento-XUACHA-RACE-2027.pdf`,
  con `tools/pdf_reglamento.py`), a partir del reglamento 2026 con los datos de 2027: domingo 18 de
  abril, salida en la Unidad Deportiva Centro Cívico, Competencia 40 km y Travesía 25 km,
  categorías del formulario, regla del jersey, reserva no reembolsable y cambios por correo hasta
  el miércoles 14 de abril.
- Se corrigieron las cláusulas que la ley no permite: la exoneración total y la renuncia a
  demandar pasan a una declaración de riesgos que deja a salvo la responsabilidad legal del
  organizador; «sin devoluciones» queda sin limitar el retracto ni la reversión; se retiró la
  entrega de teléfonos y correos a patrocinadores.
- El formulario, los términos, la información y el pie de página enlazan el reglamento 2027.

### PQR solo por correo
- Términos, política de datos, preguntas frecuentes y reglamento: las peticiones, quejas y
  reclamos (incluidos retracto, reversión, cambios y datos personales) se reciben solo en
  Xuacharace2026@gmail.com con el asunto «PQR». El WhatsApp da información general.

### WhatsApp
- El bot de la instancia Asistente SPA (323 933 5820) pasa de SFMTB a XUACHA RACE 2027: prompt
  nuevo (sin valores, sin datos de pago por chat, PQR por correo, mensajes automáticos de las
  inscripciones) y publicado en n8n. La configuración de SFMTB queda en el historial del flujo.
- Nuevo flujo «Xuacha Race · Cobro» en n8n para entregar la cola de mensajes de la API por el mismo
  número, sin pausar el bot y con registro en el CRM. Queda sin publicar hasta que la
  `INTERNAL_API_KEY` esté en Supabase.

## 2027.5 · 1 de diciembre de 2026 · modo prueba, trazabilidad, pagos por QR o transferencia y regla del jersey

Pruebas: 57 de integración (10 nuevas) y 30 de extremo a extremo (5 nuevas). Migración
`20261201000000_test_mode_jersey` y función de Supabase redesplegada (huella `72a9f64d7206a89f`).

### Decisiones del organizador aplicadas
- **Sin devoluciones** por desistimiento, inasistencia o por no completar el pago, salvo lo que la
  ley no permite renunciar: retracto (5 días hábiles desde el primer pago), reversión del pago y
  demás derechos del Estatuto del Consumidor. Nueva sección «Devoluciones» en los términos.
- **Teléfonos y correos nunca se entregan a patrocinadores**: dicho expresamente en la política de
  datos y en las preguntas frecuentes.
- **Reserva y jersey**: la reserva no se devuelve si el saldo no se paga. El jersey se incluye
  solo si la inscripción queda pagada por completo a más tardar en el cierre de inscripciones con
  jersey (`events.jersey_deadline_at`); después se puede pagar el saldo hasta la fecha límite y se
  conserva el cupo, sin jersey. La API decide al completar el pago (`registrations.jersey_included`)
  y lo dice en la confirmación. Los recordatorios del saldo van en dos etapas: hasta el cierre del
  jersey y, después, hasta la fecha límite (siempre dentro de la franja de la Ley 2300).
- **Talla del jersey** en el paso 2 (obligatoria mientras el jersey esté abierto), validada contra
  la lista (`JERSEY_SIZES`) y bloqueada después del cierre (`409 JERSEY_CLOSED`).
- **Precio oculto**: con inscripciones cerradas, `GET /event` no publica el valor y el formulario no
  muestra montos.
- Términos y política pasan a la versión `2026-12-01`.

### Panel de administración
- **Inscripciones**: listado con búsqueda, filtro por estado, conteo de tallas para el pedido de
  jerseys y CSV (con talla, jersey, saldo y autorizaciones).
- **Trazabilidad** de cada inscripción: datos, autorizaciones con fecha y versión, cuotas, pagos e
  intentos, mensajes de WhatsApp (sin las llaves de los enlaces) e historial.
- **Registrar pago recibido por QR, transferencia o efectivo** con el número del comprobante: exige
  el valor exacto de la cuota pendiente, no acepta un comprobante ya usado (`409 RECEIPT_USED`) y
  sigue el mismo camino que un pago de la pasarela (cuotas, códigos, mensajes y bitácora).
- **Códigos personales desde una lista de documentos** (pegada o en CSV/TXT): un código de un solo
  uso por documento; recargar la misma lista en el mismo lote no duplica.
- **Datos de prueba**: interruptor para ver solo las pruebas y botón para borrarlas todas.

### Modo prueba
- Con la llave `TEST_MODE_KEY` (encabezado `X-Test-Key`, o `inscripcion.html#prueba=LLAVE`) se puede
  inscribir aunque las inscripciones estén cerradas. Esas inscripciones quedan marcadas
  (`registrations.is_test`), pagan con una pasarela simulada (aprobar o rechazar), no cuentan en
  los totales reales y se borran con `DELETE /admin/test-data`. Una prueba nunca toca un documento
  que tenga una inscripción real (`409 TEST_DOC_IN_USE`).

### Pendiente del organizador
- NIT o cédula, domicilio y dirección del responsable (`ORG` en `tools/generar_paginas.py`).
- Fecha de cierre de inscripciones con jersey, tabla de tallas del proveedor, valor de la
  inscripción y fechas del plan en cuotas.
- Medio de pago: pasarela, o QR fijo de Bre-B conciliado con el registro manual del panel.

## 2027.4 · 30 de noviembre de 2026 · avisos legales, consentimientos y verificación de inyección SQL

Pruebas: 47 de integración (10 nuevas) y 25 de extremo a extremo (4 nuevas). Función de Supabase
redesplegada (versión 5, huella `2b13e14902f84411`) y migración `20261120010000` aplicada.

### Verificación de inyección SQL
- **Revisión del código**: todas las consultas usan plantillas parametrizadas de postgres.js (los
  valores viajan aparte del SQL); no hay `sql.unsafe` ni concatenación de texto en consultas. La
  única consulta con columnas dinámicas (`update ... set ${d(p)}`) solo recibe nombres de columna
  fijados en el servidor.
- **Prueba dinámica con sqlmap 1.10** (nivel 2, riesgo 2, PostgreSQL) contra la API local con la
  misma base de datos: 12 rutas y 44 parámetros, incluidos los del cuerpo JSON, `form_data`, el
  encabezado `Authorization`, el panel, las rutas internas y el webhook. Resultado: ningún
  parámetro inyectable. Valores como `Robert'); DROP TABLE participants;--` se guardan tal cual,
  como texto.

### Normas (Colombia)
- **Ley 1581 de 2012 y Decreto 1377 de 2013**: nueva página `privacidad.html` con la Política de
  tratamiento de datos (responsable, finalidades, datos sensibles, menores, encargados y
  transmisión a Estados Unidos, derechos, consultas en 10 días hábiles y reclamos en 15,
  conservación y seguridad). Aviso de privacidad junto a la autorización del formulario. Cada
  autorización guarda fecha y versión (`participants.consent_version`).
- **Dato sensible (EPS)**: opcional, con autorización expresa y aparte; la API no la guarda sin
  ella (`422 SENSITIVE_CONSENT_REQUIRED`). La EPS y el contacto de emergencia se borran solos
  30 días después de la carrera (cron).
- **Menores**: el reglamento no admite menores; se retira la tarjeta de identidad del formulario y
  la API la rechaza (`422 ADULTS_ONLY`). La autorización incluye la declaración de mayoría de edad.
- **Ley 1480 de 2011 (Estatuto del Consumidor)**: nueva página `terminos.html` (proveedor,
  servicio, precio total, pago seguro, retracto de 5 días hábiles con devolución en 15 días
  calendario, reversión del pago, PQR con radicado y enlace a la SIC). Los términos se aceptan
  antes del primer pago y la API lo exige (`422 TERMS_REQUIRED`) y guarda fecha y versión.
- **No captamos datos de pago**: aviso junto al botón de pago, en los términos, en la política y
  en el pie de todas las páginas, con enlace a la Superintendencia de Industria y Comercio.
- **Ley 2300 de 2023**: recordatorios y avisos solo de lunes a viernes de 8:00 a 18:00 y sábados
  de 8:00 a 14:00 (margen dentro de la franja legal), nunca domingos ni festivos (calendario
  colombiano con Ley Emiliani y la Ley 2578 de 2026) y máximo uno al día por número. Se aplica al
  programarlos y otra vez al entregarlos. Las confirmaciones de pago y los códigos que pide la
  persona salen siempre.
- **Cookies**: Google Analytics y Microsoft Clarity solo se cargan si la persona los acepta en el
  aviso (botón «Cookies» en el pie para cambiar la elección); al retirar el permiso se borran sus
  cookies. Nunca se cargan en inscripción, resultado ni panel. En la portada el aviso aparece al
  pasar la película para no tapar el logo.

### Pendiente del organizador
- Completar en `tools/generar_paginas.py` (`ORG`) el NIT o cédula, el domicilio y la dirección
  del responsable; hoy las páginas legales muestran «Por publicar».
- Ajustar en el reglamento 2027 la cláusula de «no devoluciones por ninguna causa» (no puede
  desconocer el retracto) y la de uso de teléfonos y correos «para fines comerciales de
  patrocinadores» (requiere autorización aparte y opcional).
- Definir qué pasa con el valor de la reserva si el saldo no se paga a tiempo.

## 2027.3 · 30 de noviembre de 2026 · correcciones de contenido de la portada

- Eslogan nuevo: «Xuacha, el legado de los Dioses» (película de portada, cinta y pie de página).
- Fecha oficial: domingo 18 de abril de 2027 (portada, llamado final, preguntas frecuentes y descripción para buscadores).
- Punto de partida: Unidad Deportiva Centro Cívico de Soacha (https://maps.app.goo.gl/abiYoCx13e48va9s5), en lugar del Parque Cagua.
- Se retiran las menciones a «sur de la sabana», «ascensos largos» y «bajadas/descensos técnicos».
- Se retira «Asistencia mecánica» de lo que incluye la inscripción.
- Las rutas en móvil y pantallas táctiles pasan a carrusel horizontal nativo (deslizar con el dedo, con
  ajuste por tarjeta); el scroll vertical ya no desplaza las tarjetas. En escritorio no cambia.

## 2027.2 · 20 de noviembre de 2026 · auditoría de seguridad y pruebas de extremo a extremo

Pruebas: 37 de integración (13 nuevas de regresión) y 21 de extremo a extremo con navegador
contra la API real y un simulador de Wompi (`backend/tests/e2e/`). Producción revisada en modo
de solo lectura: CORS, firma de webhooks, rutas internas, IP del cliente y acceso a la base.

### Seguridad
- **Dependencias**: la función de Supabase corría Hono 4.6.14, con avisos de seguridad publicados
  (entre ellos ReDoS en el middleware de CORS). Pasa a Hono 4.13.19, postgres 3.4.9 y
  `@hono/node-server` 2.1.11 (el respaldo en Node tenía un aviso moderado). `npm audit`: 0.
- **Base de datos**: los roles públicos `anon` y `authenticated` tenían todos los permisos sobre
  las tablas, incluido `TRUNCATE`, frenados solo por RLS. La migración `20261120000000` los retira,
  también para tablas futuras.
- **Nombre**: se aceptaba cualquier texto (HTML, fórmulas de Excel, enlaces) que luego viajaba a
  los mensajes de WhatsApp enviados a un número escrito por quien se inscribe y a los CSV del
  panel. Ahora solo letras, espacios, apóstrofo y guion, y los mensajes usan el primer nombre
  recortado a 20 caracteres.
- **CSV del panel**: las celdas que empiezan por `=`, `+`, `-` o `@` se exportan como texto.
- **Límites de intentos**: nuevo límite de 5 inscripciones por día por número de WhatsApp, para
  que nadie use el formulario para llenar de mensajes un número ajeno. El de IP sube de 10 a 30
  por hora (redes móviles compartidas) y ya no lo gastan los errores de digitación.
- **IP del cliente**: verificado en producción que no se puede falsificar en Supabase. El servidor
  de respaldo ya no confía en encabezados enviados por el cliente (`TRUSTED_IP_HEADER`).
- **Cuerpos de más de 32 KB**: rechazados con 413 sin guardarlos en memoria ni procesarlos (antes
  se leían y se intentaban interpretar hasta 3 MB). Lo que sobra se descarta en lectura antes de
  responder: en Supabase, responder sin leer un cuerpo grande dejaba la conexión colgada.
- **Política de seguridad de contenido (CSP)** en inscripción, resultado y panel; el script y
  los estilos en línea de `resultado.html` pasan a archivos.

### Pagos y lógica de negocio
- Un código de un solo uso agotado, vencido o apagado se seguía cobrando con descuento a quien
  ya lo había aplicado. Ahora se revalida al abrir el pago y el formulario vuelve al paso 2 con
  el motivo.
- Un plan en cuotas elegido antes del cierre se podía pagar después, con el saldo ya vencido.
- Se podía abrir un segundo pago mientras otro seguía en proceso (riesgo de cobro doble).
- El cron podía vencer una inscripción mientras la persona estaba pagando en la pasarela.
- Si un pago se aprobaba sobre una inscripción ya vencida, la página de resultado se quedaba en
  "en proceso"; ahora informa que el pago quedó en revisión con la referencia.
- La API deduce el entorno de Wompi de la llave pública y `/health` avisa si no coinciden.

### Formulario
- **Otra persona en el mismo dispositivo**: no había forma de inscribir a una segunda persona
  desde el mismo teléfono; nuevo botón "Inscribir a otra persona".
- **WhatsApp mal escrito**: quien se equivocaba de número quedaba bloqueado 7 días (el código
  llegaba a otro número y el documento ya estaba ocupado). Nueva opción "Empieza de nuevo",
  solo para borradores sin pagos.
- El aviso "El pago en línea aún no está habilitado" se mostraba como "Sin conexión con el
  servidor".
- Distancias como `constructor` provocaban errores 500; datos inválidos del panel también.

## 2027.1 · 18 de noviembre de 2026

### Calidad de la animación en celular
- Causa: el juego de celular era el video reducido a 900×504. Un teléfono en vertical lo muestra
  por su altura, así que se ampliaba unas 3,3 veces y se veía pixelado.
- Solución: nuevo juego vertical de 720×1076 recortado a la resolución nativa del video, con
  paneo que sigue al ciclista (ampliación ≈1,5 veces). Se elige por orientación, no solo por ancho.
- El juego de escritorio pasa de 1600 px a la resolución nativa (1924×1076) y se activa el
  suavizado de alta calidad del canvas.
- `tools/extraer_fotogramas.sh` actualizado con estos parámetros (`PAN_START` y `PAN_END`).

### Logo oficial
- Logo vectorizado desde `assets/video/logo_xuacha.mp4` (2160 px) en tres versiones:
  `assets/img/brand/xr-logo.svg`, `xr-simbolo.svg` y `xr-palabra.svg`.
- Aplicado en la cabecera de todas las páginas, la pantalla de carga (el símbolo se llena con el
  porcentaje), el primer cuadro de la portada y el pie de página.
- Nuevo favicon, ícono para iPhone (`apple-touch-icon.png`) e imagen para compartir en redes
  (`og-xuacha-race.jpg`, 1200×630).

### Textos
- El sitio público, el formulario y la página de resultado ya no nombran a Wompi, porque la
  plataforma de pagos sigue sin definirse.

## 2027.0 · 18 de noviembre de 2026

Rediseño completo para la edición 2027 e infraestructura de inscripciones.

### Sitio público
- Paso de una sola página a cuatro: Inicio, Recorrido, Experiencia e Información.
- Portada con película controlada por el scroll: 121 fotogramas de un video generado con IA,
  dibujados en `<canvas>`, con textos por etapas y contador de distancia.
- Rutas en desplazamiento horizontal fijado, manifiesto que se ilumina con el scroll, cintas
  diagonales, títulos por líneas, cifras animadas, parallax, cursor propio y transiciones entre
  páginas (View Transitions).
- Versión sin movimiento para `prefers-reduced-motion`.
- Fuentes Oswald y Roboto autoalojadas; analítica (GA4 y Clarity) diferida.
- Se retiraron del sitio los patrocinadores de 2026; solo queda la marca SP Automatizaciones.
  Las imágenes siguen en `assets/img/sponsors/` y pueden borrarse.
- El sitio no muestra fecha ni valores de 2027 hasta que se anuncien.
- Herramientas `tools/generar_paginas.py` y `tools/extraer_fotogramas.sh`.

### Inscripciones
- `inscripcion.html`: inscripción como invitado en tres pasos (datos, carrera, pago), avance
  guardado y recuperación por enlace o código de WhatsApp, códigos de descuento por enlace o QR.
- `resultado.html`: página de regreso después del pago.
- `admin.html`: resumen, libro de pagos con CSV, control de inconsistencias y generación de
  códigos de descuento (generales, por persona o por lote) con QR.

### Backend (`backend/`)
- API en Hono para Supabase Edge Functions con servidor de respaldo en Node/Docker.
- PostgreSQL con RLS: participantes, inscripciones, cuotas, intentos de pago, eventos de webhook
  idempotentes, códigos de descuento, cola de notificaciones y auditoría.
- Cobro en dos cuotas (reserva y saldo) sin intereses, recordatorios por WhatsApp con n8n y
  Evolution API, y conciliación periódica.
- Adaptador de Wompi (Web Checkout con firma de integridad y verificación de eventos).
  **La plataforma de pagos definitiva está pendiente**; el checkout permanece deshabilitado.
- 24 pruebas de integración.

## 2026
- Sitio de una página de la edición 2026 con patrocinadores, documentos y enlaces rápidos.
