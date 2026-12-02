# Genera index.html, recorrido.html, experiencia.html e info.html con una sola cabecera y un solo pie.
# Uso:  python tools/generar_paginas.py   (Python 3.12+, sin dependencias)
# Sobrescribe esas cuatro páginas: los cambios de contenido se hacen aquí, no en el HTML generado.
import pathlib
OUT = pathlib.Path(__file__).resolve().parent.parent  # raíz del repositorio
WA = '573239335820'
WA_TXT = 'Hola,%20quiero%20informaci%C3%B3n%20sobre%20XUACHA%20RACE%202027'
ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>'
OUTL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9"/></svg>'

NAV = [('index.html', 'Inicio', '01'), ('recorrido.html', 'Recorrido', '02'), ('experiencia.html', 'Experiencia', '03'), ('info.html', 'Información', '04')]

# ---------- datos legales ----------
# Responsable del tratamiento de datos y proveedor ante el consumidor (Ley 1581 de 2012; Ley 1480 de 2011,
# art. 50). Los campos en None los completa el organizador: mientras falten, el sitio muestra "Por publicar".
ORG = {
    'nombre': 'Comité Organizador de XUACHA RACE',
    'identificacion': None,   # NIT (o cédula si es persona natural)
    'domicilio': None,        # ciudad de domicilio
    'direccion': None,        # dirección física y de notificaciones judiciales
}
EMAIL = 'Xuacharace2026@gmail.com'
WA_SHOW = '+57 323 933 5820'
LEGAL_VERSION = '2026-12-02'           # debe coincidir con POLICY_VERSION y TERMS_VERSION del backend
LEGAL_DATE = '2 de diciembre de 2026'
REGLAMENTO_PDF = 'Documentos/Reglamento-XUACHA-RACE-2027.pdf'
LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 9h-1V7a4 4 0 0 0-8 0v2H7a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2Zm-7-2a2 2 0 0 1 4 0v2h-4V7Zm3 9.7V18h-2v-1.3a2 2 0 1 1 2 0Z"/></svg>'

def page(file, title, desc, body, track):
    links = ''.join(f'<a href="{h}"{" aria-current=\"page\"" if h == file else ""}>{t}</a>' for h, t, _ in NAV)
    mlinks = ''.join(f'<a href="{h}"{" aria-current=\"page\"" if h == file else ""}><small>{n}</small>{t}</a>' for h, t, n in NAV)
    return f'''<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{title}</title>
<meta name="description" content="{desc}">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{desc}">
<meta property="og:type" content="website">
<meta name="theme-color" content="#050505">
<meta property="og:image" content="https://www.xuacharace.com/assets/img/og-xuacha-race.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="apple-touch-icon" href="assets/img/apple-touch-icon.png">
<link rel="icon" href="assets/img/favicon.svg" type="image/svg+xml">
<link rel="preload" href="assets/fonts/oswald-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="assets/css/fonts.css">
<link rel="stylesheet" href="assets/css/site.css">{'<link rel="preload" href="assets/img/scene-1.webp" as="image" fetchpriority="high">' if file == 'index.html' else ''}
<script>document.documentElement.classList.add('js')</script>
<script src="assets/js/site.js" defer></script>
</head>
<body>
<a class="skip" href="#main">Saltar al contenido</a>
{'<div class="loader" id="loader" aria-hidden="true"><div><span class="mark"><img src="assets/img/brand/xr-simbolo.svg" alt=""><img src="assets/img/brand/xr-simbolo.svg" alt=""></span><b>00</b><span>Cargando la montaña</span><i></i></div></div>' if file == 'index.html' else ''}
<header class="nav">
  <div class="wrap">
    <a class="brand" href="index.html" aria-label="XUACHA RACE, inicio"><img class="sym" src="assets/img/brand/xr-simbolo.svg" alt="" width="42" height="38"><img class="wm" src="assets/img/brand/xr-palabra.svg" alt="XUACHA RACE" width="114" height="26"></a>
    <nav class="nav-links" aria-label="Principal">{links}</nav>
    <a class="btn btn-primary btn-sm nav-cta" href="inscripcion.html" data-track="inscripcion_nav">Inscripción</a>
    <button class="menu-btn" id="menu-btn" type="button" aria-expanded="false" aria-controls="menu" aria-label="Abrir menú"><span></span></button>
  </div>
</header>
<nav class="menu" id="menu" aria-label="Menú">{mlinks}<a class="btn btn-primary" href="inscripcion.html" data-track="inscripcion_menu">Inscripción {ARROW}</a></nav>
<main id="main" tabindex="-1">
{body}
</main>
<footer class="footer">
  <div class="wrap">
    <p class="giant" aria-hidden="true">Xuacha <span>Race</span></p>
    <div class="top">
      <div>
        <img class="logo" src="assets/img/brand/xr-logo.svg" alt="XUACHA RACE" width="1408" height="1281" loading="lazy">
        <p class="tagline">Xuacha, el legado de los Dioses. Carrera de MTB en Soacha, Cundinamarca.</p>
      </div>
      <nav aria-label="Pie de página">
        <a href="recorrido.html">Recorrido</a><a href="experiencia.html">Experiencia</a><a href="info.html">Información</a><a href="inscripcion.html">Inscripción</a>
        <a href="https://wa.me/{WA}?text={WA_TXT}" rel="noopener">WhatsApp</a><a href="https://www.instagram.com/xuacharace" rel="noopener">Instagram</a>
      </nav>
    </div>
    <div class="legalbar">
      <p class="paysafe">{LOCK}<span>Esta web no recibe ni guarda datos de tarjetas, claves ni cuentas bancarias: pagas directamente en la página segura de la pasarela de pagos o en la app de tu banco.</span></p>
      <nav aria-label="Información legal">
        <a href="reglamento.html"{" aria-current=\"page\"" if file == 'reglamento.html' else ""}>Reglamento 2027</a><a href="terminos.html"{" aria-current=\"page\"" if file == 'terminos.html' else ""}>Términos y condiciones</a><a href="privacidad.html"{" aria-current=\"page\"" if file == 'privacidad.html' else ""}>Política de datos</a><button type="button" data-cookies>Cookies</button><a href="https://www.sic.gov.co" rel="noopener">Superintendencia de Industria y Comercio</a>
      </nav>
    </div>
    <div class="base">
      <span>© 2027 XUACHA RACE</span>
      <a class="made" href="https://stevp93.github.io/SP-AUTOMATIZACIONES-WEB" rel="noopener" aria-label="Desarrollado por SP Automatizaciones">
        <span>Desarrollado por</span><img src="assets/img/spa/spa-logo-negativo-web.svg" alt="SP Automatizaciones" width="147" height="32" loading="lazy">
      </a>
    </div>
  </div>
</footer>
</body>
</html>
'''

BEATS = [
    (0.24, 0.42, '<p class="say"><small>Xuacha</small>El<br><span class="o">legado</span></p>', ''),
    (0.46, 0.64, '<p class="say"><small>Xuacha</small>De los<br><span class="outline">Dioses</span></p>', ''),
    (0.68, 0.80, '<p class="say"><small>Dos distancias · una montaña</small>40 <span class="o">·</span> 25<br><span class="l">KM</span></p>', ''),
]
HOME = f'''<section class="film" id="film" data-frames="121" data-d="assets/film/d/" data-m="assets/film/m/" aria-label="Presentación">
  <div class="film-stage">
    <img class="poster" src="assets/img/scene-1.webp" alt="" width="1920" height="1074" fetchpriority="high">
    <canvas aria-hidden="true"></canvas>
    <div class="shade"></div>
    <div class="copy">
      <div class="beat" data-a="0" data-b="0.2" style="--o:1">
        <h1 class="title"><img src="assets/img/brand/xr-logo.svg" alt="XUACHA RACE" width="1408" height="1281" fetchpriority="high"></h1>
      </div>
      {"".join(f'<div class="beat" data-a="{a}" data-b="{b}" aria-hidden="true">{h}</div>' for a, b, h, _ in BEATS)}
      <div class="beat final" data-a="0.84" data-b="1" data-keep>
        <h2>La montaña<br><span class="o">te espera</span></h2>
        <p>Domingo 18 de abril de 2027 · Soacha, Cundinamarca. Carrera de MTB con single track y montaña en una sola jornada.</p>
        <div class="actions">
          <a class="btn btn-primary" href="inscripcion.html" data-track="inscripcion_hero">Quiero correr {ARROW}</a>
          <a class="btn btn-ghost" href="recorrido.html">Ver el recorrido</a>
        </div>
      </div>
    </div>
    <div class="hud" aria-hidden="true">
      <div class="km">Distancia<b><span id="km">00.0</span><i>KM</i></b></div>
      <div class="track"></div>
      <div class="hint">Desliza</div>
    </div>
  </div>
</section>

<div class="tapes" aria-hidden="true">
  <div class="tape a"><div>{"".join(f"<span>{w}</span>" for w in ["Xuacha", "El legado de los Dioses", "18 · 04 · 2027", "Soacha"] * 4)}</div></div>
  <div class="tape b"><div>{"".join(f"<span>{w}</span>" for w in ["Single track", "40 km", "Montaña", "25 km", "Comunidad MTB"] * 4)}</div></div>
</div>

<section class="section">
  <div class="wrap">
    <span class="eyebrow rv">Manifiesto</span>
    <p class="manifesto">Aquí no hay atajos. Hay <em>sendero angosto</em>, polvo en la cara y una cima que se gana a pulso. Al final no importa el tiempo: importa que <strong>llegaste</strong>.</p>
  </div>
</section>

<section class="hscroll" aria-label="Las rutas">
  <div class="pin">
    <div class="lbl"><span class="eyebrow" style="margin:0">Las rutas</span><b><span class="swipe" aria-hidden="true">Desliza →</span><span data-hcount>01 / 05</span></b></div>
    <div class="row">
      <article class="panel">
        <img src="assets/img/scene-1.webp" alt="Ciclista en un sendero de cresta al atardecer" width="1920" height="1074" loading="lazy">
        <span class="big o" aria-hidden="true">40</span>
        <h3>Competencia 40 km</h3>
        <p>Alta exigencia. Mucho single track, 1.500+ m de desnivel y seis categorías por edad.</p>
        <a class="btn btn-ghost btn-sm more" href="recorrido.html#40k">Ver la ruta {ARROW}</a>
      </article>
      <article class="panel">
        <img src="assets/img/scene-2.webp" alt="Sendero de montaña entre crestas y polvo dorado" width="1920" height="1074" loading="lazy">
        <span class="big l" aria-hidden="true">25</span>
        <h3>Travesía 25 km</h3>
        <p>La misma montaña con menos kilómetros. Categorías femenina y masculina.</p>
        <a class="btn btn-ghost btn-sm more" href="recorrido.html#25k">Ver la ruta {ARROW}</a>
      </article>
      <article class="panel text">
        <span class="num">60<small style="color:#120400">%</small></span>
        <div><h3>Single track</h3><p>Del recorrido de 40 km en la edición 2026. Sendero de verdad, no carretera.</p></div>
      </article>
      <article class="panel">
        <img src="assets/img/scene-3.webp" alt="Panorama de cordillera con nevados al fondo" width="1920" height="1074" loading="lazy">
        <h3>Centro Cívico</h3>
        <p>Punto de partida en la Unidad Deportiva Centro Cívico de Soacha.</p>
        <a class="btn btn-ghost btn-sm more" href="https://maps.app.goo.gl/abiYoCx13e48va9s5" rel="noopener">Abrir mapa {OUTL}</a>
      </article>
      <article class="panel text lime">
        <span class="num">8</span>
        <div><h3>Categorías</h3><p>Entre las dos distancias, para mujeres y hombres.</p></div>
      </article>
    </div>
  </div>
</section>

<section class="section">
  <div class="wrap">
    <div class="head"><span class="eyebrow rv">Edición 2026 en cifras</span><h2 class="h2 split"><span class="line"><span>Lo que se</span></span><span class="line"><span class="o">vivió</span></span></h2></div>
    <div class="figures">
      <div class="fig rv"><span class="num" data-count="40">40<small>KM</small></span><p>De competencia, de principio a fin en montaña.</p></div>
      <div class="fig rv" style="--d:1"><span class="num" data-count="1500">1500<small>M+</small></span><p>De desnivel positivo en la ruta larga.</p></div>
      <div class="fig rv" style="--d:2"><span class="num" data-count="60">60<small>%</small></span><p>Del recorrido largo por single track.</p></div>
      <div class="fig rv" style="--d:3"><span class="num" data-count="8">8</span><p>Categorías entre las dos distancias.</p></div>
    </div>
  </div>
</section>

<section class="section tight">
  <div class="wrap">
    <div class="head"><span class="eyebrow rv">Inscripción</span><h2 class="h2 split"><span class="line"><span>Tres pasos</span></span><span class="line"><span>y <span class="l">a rodar</span></span></span></h2>
    <p class="lead rv">Sin crear cuenta ni contraseña. Tu avance queda guardado y lo retomas desde el enlace que llega a tu WhatsApp.</p></div>
    <div class="steps">
      <article class="step rv"><b>01</b><h3>Tus datos</h3><p>Nombre, documento, fecha de nacimiento, rama, correo y WhatsApp. Nada más para empezar.</p></article>
      <article class="step rv"><b>02</b><h3>Tu carrera</h3><p>Eliges la distancia y tu categoría se asigna sola con tu edad y tu rama. Si tienes un código de descuento, se aplica aquí.</p></article>
      <article class="step rv"><b>03</b><h3>Tu pago</h3><p>Pago completo o reserva más saldo, sin intereses. Medios de pago y condiciones se publican con la apertura de inscripciones.</p></article>
    </div>
  </div>
</section>

<section class="maker">
  <div class="band" aria-hidden="true"></div>
  <div class="wrap">
    <img class="logo rv" src="assets/img/spa/spa-logo-horizontal.svg" alt="SP Automatizaciones" width="293" height="64" loading="lazy">
    <div class="rv" style="--d:1">
      <span class="eyebrow">Tecnología del evento</span>
      <h2>Inscripciones, pagos y avisos, automatizados</h2>
      <p>La web, el sistema de cobro en cuotas y los recordatorios por WhatsApp de XUACHA RACE son desarrollo de SP Automatizaciones, agencia de automatización e inteligencia artificial de Soacha.</p>
      <a class="btn btn-dark" href="https://stevp93.github.io/SP-AUTOMATIZACIONES-WEB" rel="noopener">Conocer SP Automatizaciones {OUTL}</a>
    </div>
  </div>
</section>

<section class="cta" style="isolation:isolate">
  <img class="bgimg" data-par="-0.12" src="assets/img/scene-3.webp" alt="" width="1920" height="1074" loading="lazy">
  <div class="wrap">
    <span class="eyebrow rv">Edición 2027</span>
    <h2 class="h2 split"><span class="line"><span>¿Subes</span></span><span class="line"><span class="outline">o miras?</span></span></h2>
    <p class="lead rv">Domingo 18 de abril de 2027. Valores por anunciar: escríbenos y te avisamos primero.</p>
    <div class="actions rv">
      <a class="btn btn-primary" href="inscripcion.html" data-track="inscripcion_cta">Inscripción {ARROW}</a>
      <a class="btn btn-ghost" href="https://wa.me/{WA}?text={WA_TXT}" rel="noopener" data-track="whatsapp_cta">Avísame por WhatsApp</a>
    </div>
  </div>
</section>'''

def phero(eyebrow, lines, lead, img):
    h = ''.join(f'<span class="line"><span>{l}</span></span>' for l in lines)
    return f"""<section class="page-hero">
  <img class="bgimg" data-par="-0.18" data-zoom src="assets/img/{img}" alt="" width="1920" height="1074" fetchpriority="high">
  <div class="wrap">
    <span class="eyebrow">{eyebrow}</span>
    <h1 class="split">{h}</h1>
    <p class="lead rv" style="--d:3">{lead}</p>
  </div>
</section>"""

RUTA = phero('Recorrido', ['Elige tu', '<span class="o">distancia</span>'], 'Las dos rutas salen de la Unidad Deportiva Centro Cívico de Soacha. Los datos de terreno y desnivel son los de la edición 2026; el recorrido 2027 se confirma en el libro de ruta.', 'scene-2.webp') + f"""
<div class="tapes" aria-hidden="true" style="height:clamp(160px,20vw,260px)">
  <div class="tape a"><div>{"".join(f"<span>{w}</span>" for w in ["Competencia 40 km", "Travesía 25 km", "Centro Cívico"] * 5)}</div></div>
</div>
<div class="wrap">
  <article class="route" id="40k">
    <div class="big rv">40<small>Competencia</small></div>
    <div class="rv" style="--d:1">
      <h2>Competencia 40 km</h2>
      <p>Para quien viene a pelear la categoría. Mucho sendero y más de 1.500 m de desnivel positivo.</p>
      <div class="stats">
        <div class="stat"><span>Desnivel positivo</span><strong>1.500+ m</strong></div>
        <div class="stat"><span>Nivel</span><strong>Alta exigencia</strong></div>
      </div>
      <div class="bars" aria-label="Composición del terreno">
        <div class="bar"><span>Single track</span><span>60 %</span><i><b style="--v:60%"></b></i></div>
        <div class="bar"><span>Camino rural</span><span>30 %</span><i><b style="--v:30%"></b></i></div>
        <div class="bar"><span>Asfalto</span><span>10 %</span><i><b style="--v:10%"></b></i></div>
      </div>
      <h3 class="sub">Categorías</h3>
      <ul class="chips"><li>Open Femenino · 18–29</li><li>Master A Femenino · 30+</li><li>Open Masculino · 18–29</li><li>Master A Masculino · 30–39</li><li>Master B Masculino · 40–49</li><li>Master C Masculino · 50+</li></ul>
    </div>
  </article>
  <article class="route" id="25k">
    <div class="big rv"><span class="l">25</span><small>Travesía</small></div>
    <div class="rv" style="--d:1">
      <h2>Travesía 25 km</h2>
      <p>La misma montaña con menos kilómetros. Ideal para un primer reto de montaña o para rodar en grupo.</p>
      <div class="stats">
        <div class="stat"><span>Desnivel positivo</span><strong>900+ m</strong></div>
        <div class="stat"><span>Nivel</span><strong>Exigencia media</strong></div>
      </div>
      <h3 class="sub">Categorías</h3>
      <ul class="chips"><li>Femenino</li><li>Masculino</li></ul>
    </div>
  </article>
</div>
<section class="section tight">
  <div class="wrap">
    <div class="links two">
      <a class="linkrow rv" href="https://maps.app.goo.gl/abiYoCx13e48va9s5" rel="noopener"><div><span>Punto de partida</span><strong>Unidad Deportiva Centro Cívico, Soacha</strong></div>{OUTL}</a>
      <a class="linkrow rv" href="Documentos/LIBRO%20DE%20RUTA%20XR%20.pdf" rel="noopener" style="--d:1"><div><span>Referencia</span><strong>Libro de ruta 2026 (PDF)</strong></div>{OUTL}</a>
    </div>
  </div>
</section>"""

INC = [('Número de corredor', 'Tu dorsal para la ruta y la clasificación.'), ('Medalla finisher', 'Para todos los que cruzan la meta.'),
       ('Ruta marcada', 'Señalización completa en todo el recorrido.'), ('Hidratación', 'Puntos de abastecimiento en ruta.'),
       ('Almuerzo', 'Al terminar, en la zona de meta.'),
       ('Seguro de accidentes', 'Cobertura durante la carrera.'), ('Fotografía profesional', 'Fotos de la jornada para cada corredor.')]
SC = ['scene-1.webp', 'scene-2.webp', 'scene-3.webp']
EXP = phero('Experiencia', ['Más que una', '<span class="outline">carrera</span>'], 'Lo que viviste en 2026 y lo que vuelve en 2027. La lista definitiva se confirma al abrir inscripciones.', 'scene-3.webp') + f"""
<section class="section">
  <div class="wrap">
    <span class="eyebrow rv">Actitud</span>
    <p class="manifesto">Llegas con nervios, sales con <em>barro hasta las rodillas</em> y una medalla que nadie te regaló. Eso es <strong>Xuacha</strong>.</p>
  </div>
</section>
<section class="section tight">
  <div class="wrap">
    <div class="head"><span class="eyebrow rv">Tu inscripción incluye</span><h2 class="h2 split"><span class="line"><span>Todo listo</span></span><span class="line"><span>para <span class="o">rodar</span></span></span></h2></div>
    <ol class="inc">{"".join(f'<li class="rv" data-img="assets/img/{SC[i % 3]}"><h3>{a}</h3><p>{b}</p></li>' for i, (a, b) in enumerate(INC))}</ol>
    <p class="note">Contenido incluido en la edición 2026.</p>
  </div>
  <div class="peek" aria-hidden="true"><img src="assets/img/scene-1.webp" alt=""></div>
</section>
<section class="section tight">
  <div class="wrap">
    <div class="duo">
      <article class="card rv"><span class="eyebrow">Seguridad</span><h3>Nadie se queda atrás</h3><p>Personal médico, ambulancia y carro escoba acompañan la carrera de principio a fin.</p></article>
      <article class="card rv" style="--d:1"><span class="eyebrow">Premiación</span><h3>Podio por categoría</h3><p>Reconocimiento para los tres primeros lugares de cada categoría, con ceremonia al cierre de la jornada. Las condiciones de 2027 se publican en el reglamento.</p></article>
      <article class="card rv"><span class="eyebrow">Jersey oficial</span><h3>Diseño exclusivo</h3><p>Incluido si tu inscripción queda pagada antes del cierre de inscripciones con jersey: se fabrica por adelantado con tu talla. La fecha se anuncia con la apertura.</p></article>
      <article class="card rv" style="--d:1"><span class="eyebrow">Kit</span><h3>Entrega antes del evento</h3><p>El kit se recoge en los días previos a la carrera. El día del evento no se entregan kits.</p></article>
    </div>
  </div>
</section>"""

FAQ = [('¿Cuándo es la edición 2027 y cuánto cuesta?', 'La carrera es el domingo 18 de abril de 2027. Los valores se anuncian con la apertura de inscripciones: escríbenos por WhatsApp y te avisamos primero.'),
       ('¿Puedo pagar en cuotas?', 'Sí. Puedes pagar todo de una vez o pagar una reserva hoy y el saldo antes de la fecha límite, sin intereses ni estudio de crédito, y te recordamos el saldo por WhatsApp. Para recibir el jersey, el saldo debe quedar pagado antes del cierre de inscripciones con jersey. Si no pagas el saldo, la inscripción vence y la reserva no se devuelve.'),
       ('¿El jersey está incluido?', 'Sí, si tu inscripción queda pagada por completo antes del cierre de inscripciones con jersey, que se anuncia con la apertura. Los jerseys se fabrican por adelantado con la talla que eliges al inscribirte. Si te inscribes o terminas de pagar después de esa fecha, conservas tu cupo y todo lo demás, sin jersey.'),
       ('¿Cómo se define mi categoría?', 'Por tu rama y tu fecha de nacimiento: el sistema la asigna sola, no se elige. Cuenta la edad que cumples en 2027 (2027 menos tu año de nacimiento): si naciste en 1997, corres en la categoría de 30 años aunque el día de la carrera tengas 29. Si tus datos no coinciden con tu documento quedas descalificado y, si llegas al podio, pierdes el puesto y los premios. Puedes corregirlos en la página de tu inscripción antes de pagar.'),
       ('¿Qué medios de pago aceptan?', 'Los medios de pago se anuncian con la apertura de inscripciones. El pago se hace en la página segura de la pasarela: esta web nunca pide ni guarda datos de tu tarjeta.'),
       ('Empecé mi inscripción y no la terminé. ¿Qué hago?', 'Abre el enlace que te enviamos por WhatsApp, o entra a Inscripción, elige "Ya empecé mi inscripción" y escribe tu documento. Te enviamos un código para retomarla donde quedó.'),
       ('Tengo un código de descuento. ¿Dónde lo uso?', 'En el paso "Tu carrera". Si lo recibiste como enlace o QR, al abrirlo el código se aplica solo.'),
       ('¿Hay devoluciones?', 'No hacemos devoluciones por desistimiento, inasistencia o por no completar el pago a tiempo. La ley sí te da derecho de retracto: dentro de los 5 días hábiles siguientes a tu primer pago puedes desistir y te devolvemos todo lo pagado. Los detalles están en los <a href="terminos.html#devoluciones">Términos y condiciones</a>.'),
       ('¿Cómo presento una petición, queja o reclamo?', f'Solo por correo electrónico, a <a href="mailto:{EMAIL}?subject=PQR">{EMAIL}</a>, con el asunto «PQR». Por ahí también se piden el retracto, los cambios después de pagar y las autorizaciones para reclamar kits. Te respondemos en máximo 15 días hábiles. Por WhatsApp te damos información general, pero no radicamos PQR.'),
       ('¿Dónde está el reglamento?', 'En el <a href="reglamento.html">Reglamento XUACHA RACE 2027</a>, que también puedes descargar en PDF. Lo aceptas al pagar tu inscripción.'),
       ('¿Qué hacen con mis datos?', 'Los usamos para tu inscripción, tus pagos y los mensajes de la carrera. No los vendemos, y tu teléfono y tu correo nunca se entregan a patrocinadores. La EPS es opcional y se borra 30 días después del evento. Todo está en la <a href="privacidad.html">Política de tratamiento de datos</a>.')]
INFO = phero('Información', ['Lo que', '<span class="l">necesitas</span>', 'saber'], 'Pagos, cuotas, inscripción y contacto.', 'scene-1.webp') + f"""
<section class="section">
  <div class="wrap">
    <div class="head"><span class="eyebrow rv">Preguntas frecuentes</span><h2 class="h2 split"><span class="line"><span>Antes de</span></span><span class="line"><span class="o">inscribirte</span></span></h2></div>
    <div class="faq">{"".join(f'<details class="rv"><summary>{q}</summary><p>{a}</p></details>' for q, a in FAQ)}</div>
  </div>
</section>
<section class="section tight">
  <div class="wrap">
    <div class="head"><span class="eyebrow rv">Contacto</span><h2 class="h2 split"><span class="line"><span>Hablemos</span></span></h2></div>
    <div class="links two">
      <a class="linkrow rv" href="https://wa.me/{WA}?text={WA_TXT}" rel="noopener" data-track="whatsapp_info"><div><span>WhatsApp</span><strong>+57 323 933 5820</strong></div>{OUTL}</a>
      <a class="linkrow rv" href="mailto:Xuacharace2026@gmail.com" style="--d:1"><div><span>Correo y PQR</span><strong>Xuacharace2026@gmail.com</strong></div>{OUTL}</a>
      <a class="linkrow rv" href="https://www.instagram.com/xuacharace" rel="noopener"><div><span>Instagram</span><strong>@xuacharace</strong></div>{OUTL}</a>
      <a class="linkrow rv" href="https://maps.app.goo.gl/abiYoCx13e48va9s5" rel="noopener" style="--d:1"><div><span>Punto de partida</span><strong>Unidad Deportiva Centro Cívico, Soacha</strong></div>{OUTL}</a>
    </div>
    <div class="head" style="margin:56px 0 20px"><span class="eyebrow rv">Documentos de referencia</span></div>
    <div class="links two">
      <a class="linkrow rv" href="reglamento.html"><div><span>Edición 2027</span><strong>Reglamento</strong></div>{ARROW}</a>
      <a class="linkrow rv" href="Documentos/LIBRO%20DE%20RUTA%20XR%20.pdf" rel="noopener" style="--d:1"><div><span>PDF · Edición 2026</span><strong>Libro de ruta</strong></div>{OUTL}</a>
      <a class="linkrow rv" href="terminos.html"><div><span>Inscripción y pago</span><strong>Términos y condiciones</strong></div>{ARROW}</a>
      <a class="linkrow rv" href="privacidad.html" style="--d:1"><div><span>Ley 1581 de 2012</span><strong>Política de datos</strong></div>{ARROW}</a>
    </div>
  </div>
</section>"""

# ---------- páginas legales ----------

def tbd(v):
    return v if v else '<em class="tbd">Por publicar</em>'

IDCARD = f'''<dl class="idcard">
  <div><dt>Nombre</dt><dd>{ORG['nombre']}</dd></div>
  <div><dt>NIT o cédula</dt><dd>{tbd(ORG['identificacion'])}</dd></div>
  <div><dt>Domicilio</dt><dd>{tbd(ORG['domicilio'])}</dd></div>
  <div><dt>Dirección y notificaciones</dt><dd>{tbd(ORG['direccion'])}</dd></div>
  <div><dt>Correo</dt><dd><a href="mailto:{EMAIL}">{EMAIL}</a></dd></div>
  <div><dt>WhatsApp</dt><dd><a href="https://wa.me/{WA}" rel="noopener">{WA_SHOW}</a></dd></div>
</dl>'''

NOPAY = f'''<aside class="callout" role="note">{LOCK}<div><strong>No captamos datos de pago</strong>
  <p>Los números de tu tarjeta, su código de seguridad, tus claves y el acceso a tu cuenta bancaria los usas solo en la página segura de la pasarela de pagos o en la app de tu banco. Esta web y el equipo de XUACHA RACE nunca los ven, los reciben ni los guardan: del pago solo conocemos la confirmación (referencia, valor, fecha, estado y medio usado). Nunca te pediremos esos datos por WhatsApp, correo ni teléfono; si alguien lo hace a nombre de XUACHA RACE, no respondas y avísanos.</p></div></aside>'''

def legal(eyebrow, h1, lead, sections):
    toc = ''.join(f'<li><a href="#{sid}">{title}</a></li>' for sid, title, _ in sections)
    body = ''.join(f'<section id="{sid}"><h2><span>{i:02d}</span>{title}</h2>{html}</section>' for i, (sid, title, html) in enumerate(sections, 1))
    return f'''<section class="legal-hero">
  <div class="wrap">
    <span class="eyebrow">{eyebrow}</span>
    <h1>{h1}</h1>
    <p class="meta">Versión {LEGAL_VERSION} · Vigente desde el {LEGAL_DATE}</p>
    <p class="lead">{lead}</p>
  </div>
</section>
<div class="wrap legal">
  <nav class="toc" aria-label="Contenido de la página"><p>Contenido</p><ol>{toc}</ol></nav>
  <article class="doc">{body}</article>
</div>'''

PRIVACIDAD = legal('Información legal', 'Política de tratamiento<br><span class="o">de datos personales</span>',
    'Qué datos tuyos usamos para inscribirte a XUACHA RACE, para qué, con quién los compartimos y cómo ejercer tus derechos. Se rige por la Ley 1581 de 2012 y el Decreto 1377 de 2013, hoy compilado en el Decreto 1074 de 2015.', [
    ('responsable', 'Responsable del tratamiento', f'''<p>El responsable de tus datos es:</p>{IDCARD}
<p>Las consultas y los reclamos sobre datos personales los atiende el equipo organizador, solo por correo electrónico (ver <a href="#procedimiento">Cómo ejercerlos</a>).</p>'''),
    ('datos', 'Qué datos tratamos', f'''<ul>
<li><strong>Para inscribirte:</strong> nombre completo, tipo y número de documento, fecha de nacimiento, rama (femenina o masculina), correo y número de WhatsApp.</li>
<li><strong>Si te ceden un cupo:</strong> los mismos datos de inscripción, que nos llegan por correo junto con tu autorización.</li>
<li><strong>De tu carrera:</strong> distancia y categoría (que se asigna con tu edad y tu rama), el código de descuento si usas uno, el plan de pago y el estado de tus pagos: valor, fecha, referencia y medio de pago.</li>
<li><strong>Para el día de la carrera, si decides darlos:</strong> nombre y teléfono de un contacto de emergencia y el nombre de tu EPS.</li>
<li><strong>Técnicos:</strong> dirección IP y fecha y hora de lo que haces en el formulario, para proteger el sistema, evitar abusos y dejar prueba de tus autorizaciones. En las páginas informativas, datos de navegación solo si aceptas las cookies de analítica.</li>
<li><strong>Tu imagen:</strong> fotografías y videos que se toman durante el evento.</li>
</ul>{NOPAY}'''),
    ('finalidades', 'Para qué los usamos', '''<ol class="alpha">
<li>Crear y gestionar tu inscripción: cupo, distancia, categoría (la asignamos con tu fecha de nacimiento y tu rama), verificar que eres mayor de edad, número de corredor y entrega del kit.</li>
<li>Cobrar la inscripción y conciliar los pagos: pago completo, reserva y saldo, y códigos de descuento.</li>
<li>Enviarte por WhatsApp y correo los mensajes de tu inscripción: confirmaciones de pago, el código para retomarla, recordatorios del saldo e información logística del evento.</li>
<li>Atenderte si tienes una emergencia durante la carrera, con tu contacto de emergencia y tu EPS.</li>
<li>Cronometrar la carrera y publicar los resultados con tu nombre, número, categoría y tiempo.</li>
<li>Proteger el sitio y prevenir fraudes, suplantaciones y abusos.</li>
<li>Atender tus peticiones, quejas y reclamos, y cumplir obligaciones legales, contables y tributarias o los requerimientos de las autoridades.</li>
<li>Divulgar el evento con fotos y videos de la jornada en los canales oficiales de XUACHA RACE.</li>
<li>Si aceptas las cookies de analítica, medir de forma agregada cómo se usa el sitio para mejorarlo.</li>
</ol>
<p>No vendemos tus datos ni los entregamos a patrocinadores u otras marcas. En particular, <strong>tu teléfono, tu número de WhatsApp y tu correo nunca se entregan a patrocinadores</strong> ni a aliados comerciales del evento. Cualquier uso distinto de los anteriores necesita una autorización nueva y aparte.</p>'''),
    ('sensibles', 'Datos sensibles: tu EPS', '''<p>El nombre de tu EPS es un dato relativo a la salud y, por eso, un dato sensible. <strong>No estás obligado a darlo ni a autorizar su tratamiento</strong>, y ninguna parte de la inscripción depende de ello. El reglamento exige que cada corredor tenga EPS o seguro médico, y basta con que lo declares al pagar.</p>
<p>Si decides darla, te pedimos una autorización expresa y aparte. La usamos solo para coordinar tu atención médica si la necesitas durante la carrera; la conocen únicamente la organización y el personal médico, y se borra automáticamente 30 días después del evento, junto con tu contacto de emergencia.</p>'''),
    ('menores', 'Menores de edad', '''<p>XUACHA RACE no está diseñado para menores de edad: la inscripción es solo para mayores de 18 años y no admite tarjeta de identidad. No recolectamos a sabiendas datos de menores; si detectamos la inscripción de un menor, la anulamos y suprimimos sus datos.</p>'''),
    ('terceros', 'Datos de tu contacto de emergencia', '''<p>Si nos das el nombre y el teléfono de otra persona como contacto de emergencia, declaras que ella sabe que nos los entregas y está de acuerdo. Solo la llamaremos si tienes una emergencia durante el evento.</p>'''),
    ('encargados', 'Con quién los compartimos', '''<p>Solo con quienes nos ayudan a prestar el servicio, que deben protegerlos y usarlos únicamente para lo que les encargamos:</p>
<ul>
<li><strong>Supabase</strong>, que aloja la base de datos y el servidor de las inscripciones, con servidores en Estados Unidos.</li>
<li><strong>La entidad que procesa tu pago</strong> (pasarela de pagos o banco), que se anuncia con la apertura de inscripciones. Puede recibir tus datos de identificación y contacto para el cobro; los datos de tu tarjeta o cuenta los recibe directamente ella, bajo sus propias políticas.</li>
<li><strong>Servicios de mensajería y automatización</strong> con los que enviamos los mensajes de WhatsApp, que es un servicio de Meta.</li>
<li><strong>GitHub</strong>, que aloja este sitio, y <strong>Cloudflare</strong>, que verifica en el formulario que no seas un robot. Procesan datos técnicos como tu dirección IP.</li>
<li><strong>Google</strong> (Google Analytics) y <strong>Microsoft</strong> (Clarity), solo si aceptas las cookies de analítica.</li>
<li><strong>La empresa de cronometraje</strong> (nombre, número, categoría y tiempos), <strong>la aseguradora</strong> de la póliza de accidentes del evento (datos de identificación) y <strong>el personal médico y de rescate</strong> (contacto de emergencia y EPS, solo si los necesitas).</li>
<li><strong>Las autoridades</strong> que los soliciten en ejercicio de sus funciones.</li>
</ul>
<p>Los <strong>patrocinadores</strong> y aliados comerciales del evento no reciben tus datos de contacto: tu teléfono, tu WhatsApp y tu correo nunca se les entregan.</p>
<p>Varios de estos proveedores están fuera de Colombia, principalmente en Estados Unidos. Al autorizar el tratamiento aceptas que tus datos se transmitan a ellos solo para las finalidades de esta política.</p>'''),
    ('cookies', 'Cookies y almacenamiento en tu navegador', '''<ul>
<li><strong>Necesarios, siempre activos:</strong> el formulario guarda en tu navegador la llave para retomar tu inscripción, el borrador del primer paso y tu elección sobre las cookies. Sirven para que el sitio funcione y no se usan para seguirte.</li>
<li><strong>Analítica, solo si la aceptas:</strong> Google Analytics 4 (cookies <code>_ga</code> y <code>_ga_*</code>) y Microsoft Clarity (cookies <code>_clck</code> y <code>_clsk</code>, con mapas de calor y grabaciones anónimas de la navegación) para saber qué páginas se visitan y mejorar el sitio. Nunca se cargan en las páginas de inscripción, de resultado del pago ni de administración.</li>
</ul>
<p>Puedes cambiar tu elección cuando quieras con el botón <button type="button" class="inline-link" data-cookies>Cookies</button>, que también está al pie de cada página. Si retiras el permiso, borramos las cookies de analítica de este sitio.</p>'''),
    ('derechos', 'Tus derechos', '''<p>Como titular de los datos puedes, de forma gratuita:</p>
<ul>
<li>Conocer, actualizar y rectificar tus datos.</li>
<li>Pedir prueba de la autorización que nos diste.</li>
<li>Saber cómo hemos usado tus datos.</li>
<li>Revocar la autorización o pedir que suprimamos tus datos, salvo los que debamos conservar por un deber legal o contractual, como los soportes de los pagos.</li>
<li>Presentar quejas ante la Superintendencia de Industria y Comercio, después de haber hecho tu consulta o reclamo ante nosotros.</li>
</ul>'''),
    ('procedimiento', 'Cómo ejercerlos', f'''<p>Las consultas y los reclamos se reciben <strong>solo por correo electrónico</strong>: escríbenos a <a href="mailto:{EMAIL}?subject=PQR%20datos%20personales">{EMAIL}</a> con el asunto «PQR datos personales». Incluye tu nombre, tu documento, lo que pides y cómo quieres que te respondamos. Antes de entregar o cambiar datos verificamos tu identidad. El WhatsApp del evento da información general, pero no recibe estas solicitudes.</p>
<ul>
<li><strong>Consultas:</strong> te respondemos en máximo 10 días hábiles. Si no es posible, te explicamos el motivo y te respondemos dentro de los 5 días hábiles siguientes.</li>
<li><strong>Reclamos</strong> (corregir, actualizar, suprimir o revocar): te respondemos en máximo 15 días hábiles, prorrogables hasta por 8 días hábiles más con aviso. Si al reclamo le falta información, te la pedimos dentro de los 5 días siguientes; si pasan 2 meses sin que la envíes, se entiende que desististe. Mientras lo resolvemos, el dato queda marcado como «reclamo en trámite».</li>
</ul>'''),
    ('conservacion', 'Cuánto tiempo los conservamos', '''<ul>
<li>La EPS y el contacto de emergencia se borran automáticamente 30 días después de la carrera.</li>
<li>Los datos de la inscripción y de los pagos se conservan mientras dure la edición en la que te inscribiste y, después, solo el tiempo que exijan las normas contables, tributarias y de protección al consumidor: hasta 10 años para los soportes contables. Cumplido ese plazo, se suprimen.</li>
<li>La base de datos de inscripciones permanece vigente mientras se organice XUACHA RACE, y cada dato se conserva solo por los plazos anteriores.</li>
</ul>'''),
    ('seguridad', 'Seguridad', '''<p>Usamos conexiones cifradas, una base de datos sin acceso público y con permisos mínimos, enlaces de acceso que solo llegan a tu WhatsApp, códigos de un solo uso, límites contra intentos abusivos y pruebas de seguridad periódicas, y no tratamos datos de tarjetas. Ninguna medida es infalible: si ocurre un incidente que afecte tus datos, te avisaremos y lo informaremos a la Superintendencia de Industria y Comercio como exige la ley.</p>'''),
    ('cambios', 'Cambios a esta política', '''<p>Cada versión se publica en esta página con su fecha, y guardamos la versión que autorizaste. Si cambian el responsable o las finalidades, te avisaremos por WhatsApp o correo antes de aplicar el cambio y, si cambia la finalidad, te pediremos una nueva autorización.</p>'''),
])

MAPA = 'https://maps.app.goo.gl/abiYoCx13e48va9s5'
REGLAMENTO_SECCIONES = [
    ('evento', 'El evento', f'''<p>XUACHA RACE 2027 es la segunda edición de la carrera de ciclomontañismo de Soacha, Cundinamarca: «Xuacha, el legado de los Dioses». Se corre el <strong>domingo 18 de abril de 2027</strong>, con salida en la <a href="{MAPA}" rel="noopener">Unidad Deportiva Centro Cívico de Soacha</a>, en dos recorridos a elección: <strong>Competencia de 40 km</strong> y <strong>Travesía de 25 km</strong>, aproximadamente. Los recorridos pasan por calles, carreteras veredales y senderos del municipio; el trazado definitivo, la meta y los horarios se confirman en el libro de ruta 2027.</p>
<p>Lo organiza el Comité Organizador de XUACHA RACE (en este reglamento, «la organización»), cuyos datos están en los <a href="terminos.html#organizador">Términos y condiciones</a>. Para correr hay que completar la inscripción y cumplir este reglamento.</p>'''),
    ('participacion', 'Participación y riesgos', '''<p>Cada participante corre de manera voluntaria y declara que:</p>
<ul>
<li>es mayor de 18 años: XUACHA RACE no está diseñado para menores de edad;</li>
<li>tiene habilidades intermedias de ciclomontañismo y buenas condiciones médicas, físicas y mentales para la distancia que elige;</li>
<li>tiene EPS o seguro médico vigente;</li>
<li>conoce los riesgos propios de la actividad, entre ellos caídas, accidentes, lesiones, daños a la bicicleta y a otros bienes, el clima, el tránsito vehicular, el estado del terreno y los hechos de terceros, y los asume.</li>
</ul>
<p>La organización responde por lo que la ley le asigna: el montaje del evento, la señalización, el personal de apoyo, la atención de emergencias y el seguro de accidentes que incluye la inscripción. No responde por los daños que se originen en los riesgos propios de la actividad, en las acciones u omisiones del participante o en hechos de terceros fuera de su control. Nada de este reglamento implica renunciar a los derechos que la ley reconoce al participante como consumidor.</p>
<p>La organización puede revocar la inscripción o descalificar a quien incumpla este reglamento de forma grave o tenga conductas que afecten la seguridad o el buen desarrollo del evento. En ese caso no hay devolución del valor pagado.</p>'''),
    ('inscripcion', 'Inscripción y pago', f'''<ul>
<li>La inscripción es personal e intransferible y se hace solo en <a href="inscripcion.html">www.xuacharace.com/inscripcion.html</a>, con cédula de ciudadanía, cédula de extranjería o pasaporte. Está prohibido suplantar a otra persona.</li>
<li>El valor, los medios de pago y las fechas se publican con la apertura de inscripciones y se ven en el resumen antes de pagar.</li>
<li>Se puede pagar completo o en dos cuotas: una reserva y el saldo hasta la fecha límite. Con la reserva el cupo queda reservado; la inscripción queda confirmada cuando se paga el total.</li>
<li>Si el saldo no se paga a tiempo, la inscripción vence, el cupo se libera y <strong>la reserva no se devuelve</strong>.</li>
<li>Los códigos de descuento tienen vigencia y cupos, pueden ser personales y se validan de nuevo al pagar.</li>
<li>La categoría no se elige: la asigna el sistema con la fecha de nacimiento y la rama (ver <a href="#categorias">Distancias, categorías y premiación</a>).</li>
</ul>
<p>El detalle del pago, el retracto y la reversión está en los <a href="terminos.html">Términos y condiciones</a>.</p>{NOPAY}'''),
    ('jersey', 'Jersey oficial', '''<p>El jersey oficial se fabrica por adelantado. Se incluye en las inscripciones que quedan <strong>pagadas por completo a más tardar en la fecha de cierre de inscripciones con jersey</strong>, que se publica con la apertura. La talla se elige al inscribirse y se puede cambiar en la página de la inscripción hasta esa fecha; después no se cambia. Quien se inscribe o termina de pagar después del cierre conserva su cupo y lo demás que incluye la inscripción, sin jersey.</p>'''),
    ('devoluciones', 'Devoluciones, cambios y cesiones', f'''<ul>
<li>No hay devoluciones de dinero por desistimiento, inasistencia, cambio de planes, motivos personales o de salud del participante, ni por no completar el pago, y la inscripción no se aplaza para otra edición.</li>
<li>Esto no limita los derechos que la ley no permite renunciar: el derecho de retracto dentro de los 5 días hábiles siguientes al primer pago, la reversión del pago y los demás del Estatuto del Consumidor (Ley 1480 de 2011), incluidos los que correspondan si el evento no se realiza. Si el evento se aplaza, la inscripción sigue vigente para la nueva fecha.</li>
<li>Antes de pagar, cada participante cambia su distancia y corrige su fecha de nacimiento o su rama en la página. Después de pagar, los cambios de distancia, las correcciones de esos datos y la cesión del cupo a otro corredor (solo por fuerza mayor comprobada) se piden por correo electrónico a <a href="mailto:{EMAIL}?subject=PQR%20cambio">{EMAIL}</a> y deben quedar aprobados antes del <strong>miércoles 14 de abril de 2027</strong>. La cesión no cambia la talla del jersey si ya pasó su cierre.</li>
<li><strong>Cómo se pide la cesión.</strong> El titular escribe a <a href="mailto:{EMAIL}?subject=PQR%20cesi%C3%B3n">{EMAIL}</a> con el asunto «PQR cesión», explica la fuerza mayor y envía estos datos del nuevo corredor: nombre completo, tipo y número de documento, fecha de nacimiento, rama, correo y WhatsApp. El nuevo corredor, en ese mismo correo o en copia, autoriza el tratamiento de sus datos y acepta este reglamento y los <a href="terminos.html">Términos y condiciones</a>. Si se aprueba, la organización hace el cambio: la categoría se asigna con los datos del nuevo corredor, el titular anterior pierde el acceso a la inscripción y el nuevo recibe por WhatsApp el enlace para revisarla. Lo pagado queda con el cupo.</li>
</ul>'''),
    ('kit', 'Lo que incluye y entrega de kits', f'''<p>La lista definitiva de lo incluido se publica con la apertura de inscripciones. Para 2027 se prevé:</p>
<ul>
<li>Número de corredor y chip de cronometraje.</li>
<li>Medalla finisher.</li>
<li>Recorridos señalizados y personal de orientación en los cruces.</li>
<li>Puntos de hidratación.</li>
<li>Almuerzo al terminar.</li>
<li>Seguro de accidentes durante la carrera.</li>
<li>Fotografías de la jornada.</li>
<li>Personal médico, ambulancia, organismos de socorro y carro escoba.</li>
<li>Premiación por categoría.</li>
<li>Jersey oficial, según la regla del <a href="#jersey">jersey</a>.</li>
</ul>
<p>No incluye parqueadero ni asistencia mecánica.</p>
<p><strong>Entrega de kits.</strong> Los kits se entregan en los días previos a la carrera; la fecha, el lugar y el horario se informan por correo y por el grupo de WhatsApp de inscritos. <strong>El día de la carrera no se entregan kits.</strong> El inscrito presenta su cédula para reclamarlo. Si no puede ir, autoriza a otra persona por correo a <a href="mailto:{EMAIL}?subject=Autorizaci%C3%B3n%20kit">{EMAIL}</a> con nombre completo, cédula y teléfono suyos y de quien lo reclama; esa persona presenta su cédula al recogerlo.</p>'''),
    ('agenda', 'Agenda del día de la carrera', '''<p>Domingo 18 de abril de 2027, Unidad Deportiva Centro Cívico de Soacha. Horario previsto, que se confirma en el libro de ruta:</p>
<ul>
<li><strong>7:00 a 7:30 a. m.:</strong> ubicación de los participantes en su corral de salida.</li>
<li><strong>8:00 a. m.:</strong> salida de la Competencia por categorías, cada 5 minutos; al final sale la Travesía.</li>
<li><strong>2:00 p. m.:</strong> premiación y cierre del evento.</li>
</ul>
<p>Quien llegue después de su hora de salida puede correr ubicándose al final, detrás de la Travesía. El escenario es un espacio público: se prohíbe el consumo de bebidas alcohólicas y de sustancias psicoactivas, según el Código Nacional de Seguridad y Convivencia Ciudadana (Ley 1801 de 2016) y las normas de Soacha. Si hay parqueadero, lo administra un tercero, tiene su propio costo y la organización no responde por los objetos dejados en los vehículos. Al llegar a la meta, la empresa de cronometraje recoge los chips.</p>'''),
    ('categorias', 'Distancias, categorías y premiación', f'''<p>Las categorías dependen de la rama (femenina o masculina), la edad y la distancia. <strong>La categoría no se elige:</strong> el sistema de inscripción la asigna con la fecha de nacimiento y la rama que registra cada participante. La edad que cuenta es la que el participante cumple en 2027 (2027 menos su año de nacimiento), como en los reglamentos de la UCI: quien nació en 1997 corre en la categoría de 30 años aunque el día de la carrera tenga 29.</p>
<p><strong>Competencia 40 km</strong>, con más de 1.500 m de desnivel positivo (referencia 2026):</p>
<ul>
<li>Open Femenino: 18 a 29 años.</li>
<li>Master A Femenino: 30 años en adelante.</li>
<li>Open Masculino: 18 a 29 años.</li>
<li>Master A Masculino: 30 a 39 años.</li>
<li>Master B Masculino: 40 a 49 años.</li>
<li>Master C Masculino: 50 años en adelante.</li>
</ul>
<p>Se premian los tres primeros lugares de cada categoría con trofeos y obsequios. Las categorías que completen un mínimo de 15 inscritos reciben además un incentivo en efectivo.</p>
<p><strong>Travesía 25 km</strong>, con más de 900 m de desnivel positivo (referencia 2026): categorías Femenino y Masculino. Se premian con obsequios los tres primeros hombres y las tres primeras mujeres.</p>
<p><strong>Verificación.</strong> La fecha de nacimiento y la rama deben coincidir con el documento de identidad, que la organización puede verificar en la entrega de kits, en la salida y en la premiación. Quien se equivocó puede corregirlas en la página de su inscripción antes de pagar, o por correo a <a href="mailto:{EMAIL}?subject=PQR%20cambio">{EMAIL}</a> antes del miércoles 14 de abril de 2027.</p>
<p><strong>Datos que no corresponden.</strong> Quien registre una fecha de nacimiento, una rama o un documento que no corresponda y quede así en una categoría que no es la suya, queda descalificado. Si resulta ganador, pierde de inmediato el puesto, el trofeo, los obsequios y el incentivo en efectivo, que pasan a quien le sigue en la clasificación de esa categoría, y no hay devolución del valor de la inscripción.</p>'''),
    ('recorrido', 'Recorrido, puntos de corte y señalización', '''<ul>
<li>Los recorridos están marcados con cal, señales y personal de orientación en los cruces importantes. Cada participante debe seguir la señalización.</li>
<li>La organización envía los archivos GPX por correo y por el grupo de WhatsApp de inscritos antes del evento; pueden cambiar a última hora por clima o seguridad.</li>
<li>La Competencia tiene puntos de corte con hora límite, que se informan en el libro de ruta y antes de la salida. Quien no llegue a tiempo es desviado a la ruta corta y su tiempo no cuenta en la clasificación de la Competencia.</li>
<li>Las vías, en especial las veredales, no están cerradas al tránsito: cada participante respeta las normas de tránsito y rueda por el costado derecho.</li>
<li>Hay jueces de carrera a lo largo de la Competencia. Se recomienda a quienes aspiren al podio registrar su recorrido en Strava, que solo se usa para validar el recorrido si hay una reclamación.</li>
</ul>'''),
    ('obligaciones', 'Obligaciones de los participantes', '''<ul>
<li>Cumplir los horarios y llevar el número en la parte frontal de la bicicleta y la manilla de identificación; sin ellos no hay hidratación.</li>
<li>Firmar la declaración de conocimiento de riesgos que se entrega con el kit.</li>
<li>Acatar las indicaciones del personal de logística, de la Policía Nacional y de los organismos de socorro.</li>
<li>No ir acompañado de vehículos o motocicletas particulares ni de personas que no estén inscritas.</li>
<li>Cuidar el medio ambiente: arrojar basura en la ruta se sanciona con 2 horas en el tiempo. En los puntos de hidratación se llenan caramañolas o termos; no se entregan botellas ni bolsas plásticas.</li>
<li>Informar cualquier novedad o situación de riesgo en el punto de control más cercano, al personal de la organización o en el grupo oficial de WhatsApp del evento.</li>
<li>Si se retira de la carrera, avisarlo en un punto de control o a los números de emergencia que se publican en el libro de ruta.</li>
<li>No promover ni facilitar la participación de personas no inscritas ni compartir con ellas la hidratación del evento.</li>
</ul>
<p>Quien recorra la ruta sin estar inscrito lo hace bajo su propia responsabilidad.</p>'''),
    ('equipo', 'Bicicleta y equipo obligatorio', '''<ul>
<li>Bicicleta de montaña en perfectas condiciones, con suspensión delantera como mínimo y rines de máximo 29 pulgadas, sin partes sueltas.</li>
<li>Casco homologado de ciclismo, puesto durante todo el recorrido.</li>
<li>Guantes y ropa adecuada para ciclismo.</li>
<li>Kit de despinche (neumático o tubo, parches e inflador), herramienta y lubricante.</li>
<li>Bloqueador solar.</li>
<li>Número de corredor al frente de la bicicleta, sin modificarlo ni alterarlo.</li>
</ul>
<p>El personal de logística puede revisar las bicicletas en la salida y no deja salir a quien no tenga una bicicleta apta. Quien se quite el casco durante el recorrido es descalificado y retirado de la carrera.</p>'''),
    ('resultados', 'Cronometraje, resultados y reclamaciones', f'''<p>El tiempo oficial es el que registra el chip de la empresa de cronometraje. El personal de logística anota el paso de los participantes a lo largo de los dos recorridos. Las reclamaciones sobre resultados se presentan solo por correo electrónico a <a href="mailto:{EMAIL}?subject=PQR%20resultados">{EMAIL}</a> con el asunto «PQR resultados». Mientras se resuelve una duda, la organización puede retener los trofeos y premios de esa categoría.</p>'''),
    ('descalificaciones', 'Descalificaciones', '''<p>No conocer este reglamento no sirve de excusa. Es causa de descalificación:</p>
<ul>
<li>Tomar atajos, colgarse de vehículos o ser remolcado o empujado por un vehículo o una motocicleta.</li>
<li>Agredir física o verbalmente a otro participante, a jueces, organizadores, personal de apoyo o público. Las faltas de respeto y el lenguaje obsceno dan lugar a un llamado de atención y, si se repiten, a la descalificación.</li>
<li>Transitar en sentido contrario por la ruta durante el evento.</li>
<li>Obstruir la meta o no despejar la ruta y la zona de meta una vez terminada la carrera.</li>
<li>Desobedecer las indicaciones de la organización, de las autoridades o de los organismos de socorro.</li>
<li>Promover o facilitar la participación de personas no inscritas.</li>
<li>No usar el equipo de seguridad (casco y guantes) o no cumplir los requisitos mecánicos.</li>
<li>Quitar, modificar o dañar las señales de la ruta.</li>
<li>Ir acompañado por particulares durante la ruta.</li>
<li>Registrar una fecha de nacimiento, una rama o un documento que no correspondan para quedar en una categoría que no es la suya. Si resulta ganador, pierde el puesto y los premios (ver <a href="#categorias">Distancias, categorías y premiación</a>).</li>
<li>Incumplir de forma grave cualquier otra norma de este reglamento.</li>
</ul>'''),
    ('datos', 'Datos personales e imagen', '''<p>Los datos de cada participante se tratan según la <a href="privacidad.html">Política de tratamiento de datos personales</a>. Con su autorización, el nombre, el número, la categoría y el tiempo se publican en los resultados, y las fotos y los videos de la jornada se usan para divulgar el evento en los canales oficiales de XUACHA RACE. <strong>Los teléfonos y correos de los participantes no se entregan a patrocinadores</strong> ni a otras marcas.</p>'''),
    ('pqr', 'Comunicaciones y PQR', f'''<p>La información oficial llega al correo y al WhatsApp registrados en la inscripción y por el grupo de WhatsApp de inscritos. El WhatsApp del evento, <a href="https://wa.me/{WA}" rel="noopener">{WA_SHOW}</a>, atiende preguntas generales.</p>
<p><strong>Las peticiones, quejas y reclamos (PQR) se reciben solo por correo electrónico</strong>, a <a href="mailto:{EMAIL}?subject=PQR">{EMAIL}</a>, con el asunto «PQR», y se responden en máximo 15 días hábiles. Por ese mismo correo se piden el retracto, la reversión del pago, los cambios y cesiones después de pagar y las autorizaciones para reclamar kits.</p>'''),
    ('aceptacion', 'Aceptación y cambios a este reglamento', f'''<p>Al aceptar los términos en la inscripción, cada participante declara que leyó y acepta este reglamento, que está publicado en www.xuacharace.com y se puede <a href="{REGLAMENTO_PDF}">descargar en PDF</a>. Por seguridad, clima o disposición de las autoridades, la organización puede ajustar horarios, recorridos, puntos de corte y logística, y lo informará por correo y por el grupo de WhatsApp de inscritos. Estos ajustes no cambian las condiciones de pago aceptadas ni los derechos que la ley reconoce.</p>'''),
]
REGLAMENTO = legal('Edición 2027', 'Reglamento<br><span class="o">XUACHA RACE 2027</span>',
    f'Las reglas deportivas y logísticas de la segunda edición: recorridos, categorías, premiación, equipo obligatorio, kits, devoluciones y PQR. Lo aceptas al pagar tu inscripción. <a href="{REGLAMENTO_PDF}">Descargar en PDF</a>.',
    REGLAMENTO_SECCIONES)


def imprimible(secciones):
    """Versión para imprimir o exportar a PDF (tools/pdf_reglamento.py): fondo claro y enlaces absolutos."""
    import re as _re
    cuerpo = ''.join(f'<section><h2><span>{i:02d}</span>{t}</h2>{h}</section>' for i, (_, t, h) in enumerate(secciones, 1))
    cuerpo = _re.sub(r'href="(?!https?:|mailto:|#)([^"]+)"', r'href="https://www.xuacharace.com/\1"', cuerpo)
    cuerpo = _re.sub(r'href="#([^"]+)"', r'href="https://www.xuacharace.com/reglamento.html#\1"', cuerpo)
    cuerpo = cuerpo.replace(LOCK, '')
    return f'''<!DOCTYPE html>
<html lang="es"><head><meta charset="UTF-8"><title>Reglamento XUACHA RACE 2027</title>
<link rel="stylesheet" href="../assets/css/fonts.css">
<style>
@page {{ size: Letter; margin: 22mm 18mm 20mm; }}
* {{ box-sizing: border-box; }}
body {{ margin: 0; color: #1c1b18; font: 10.5pt/1.55 'Roboto', Arial, sans-serif; }}
.marca {{ position: fixed; inset: 0; display: grid; place-items: center; z-index: -1; }}
.marca img {{ width: 128mm; opacity: .07; }}
header {{ padding-bottom: 6mm; margin-bottom: 6mm; border-bottom: 2px solid #ff5722; }}
header img {{ height: 15mm; filter: brightness(0); }}
h1 {{ margin: 4mm 0 1mm; font: 700 24pt/1.05 'Oswald', sans-serif; letter-spacing: .5px; text-transform: uppercase; }}
.lema {{ margin: 0; font: 500 11pt/1.3 'Oswald', sans-serif; letter-spacing: 1px; color: #e64a19; text-transform: uppercase; }}
.meta {{ margin: 2mm 0 0; font-size: 8.5pt; color: #6b6a63; }}
section {{ break-inside: auto; margin-bottom: 5mm; }}
h2 {{ margin: 0 0 2mm; font: 600 13pt/1.2 'Oswald', sans-serif; letter-spacing: .4px; text-transform: uppercase; break-after: avoid; }}
h2 span {{ display: inline-block; min-width: 9mm; color: #ff5722; }}
p, ul {{ margin: 0 0 2.5mm; }}
ul {{ padding-left: 5mm; }}
li {{ margin-bottom: 1mm; }}
a {{ color: #1c1b18; text-decoration: underline; text-decoration-color: #ff5722; }}
.callout {{ display: block; margin: 3mm 0; padding: 3mm 4mm; border-left: 3px solid #ff5722; background: rgba(255, 87, 34, .06); font-size: 9.5pt; }}
.callout strong {{ display: block; margin-bottom: 1mm; }}
.callout p {{ margin: 0; }}
</style></head>
<body>
<div class="marca"><img src="../assets/img/brand/xr-logo.svg" alt=""></div>
<header>
  <img src="../assets/img/brand/xr-palabra.svg" alt="XUACHA RACE">
  <h1>Reglamento XUACHA RACE 2027</h1>
  <p class="lema">Xuacha, el legado de los Dioses · domingo 18 de abril de 2027 · Soacha</p>
  <p class="meta">Versión {LEGAL_VERSION} · Vigente desde el {LEGAL_DATE} · www.xuacharace.com/reglamento.html</p>
</header>
{cuerpo}
</body></html>
'''


TERMINOS = legal('Información legal', 'Términos y condiciones<br><span class="o">de inscripción y pago</span>',
    'Las reglas de la compra de tu inscripción a XUACHA RACE 2027 en www.xuacharace.com. Las aceptas antes de pagar y, con el primer pago aprobado, celebras con el organizador un contrato de prestación de servicios regido por la ley colombiana, en especial por el Estatuto del Consumidor (Ley 1480 de 2011).', [
    ('organizador', 'Quién organiza y vende', f'''{IDCARD}<p>El <a href="reglamento.html">Reglamento XUACHA RACE 2027</a> completa estas condiciones en lo deportivo y logístico.</p>'''),
    ('servicio', 'Qué compras', '''<p>El cupo para correr XUACHA RACE 2027 el domingo 18 de abril de 2027, con salida en la Unidad Deportiva Centro Cívico de Soacha, en la distancia que elijas y la categoría que te corresponde por tu edad y tu rama, con lo que incluya la inscripción según la página <a href="experiencia.html">Experiencia</a> y el <a href="reglamento.html">reglamento de la edición</a>. El valor y la lista definitiva de lo incluido se publican con la apertura de inscripciones y se muestran antes de pagar.</p>
<p><strong>Jersey oficial.</strong> Se fabrica por adelantado, así que se incluye solo en las inscripciones que quedan pagadas por completo a más tardar en la fecha de cierre de inscripciones con jersey. Esa fecha se publica con la apertura y aparece en el resumen antes de pagar y en los recordatorios. Si completas el pago después, conservas tu cupo y lo demás que incluye la inscripción, sin jersey. La talla que registras es la que se manda a fabricar y no se puede cambiar después del cierre.</p>'''),
    ('requisitos', 'Requisitos para inscribirte', '''<ul>
<li>Ser mayor de 18 años.</li>
<li>Tener EPS o seguro médico vigente.</li>
<li>Dar datos verdaderos. Tu fecha de nacimiento y tu rama definen tu categoría: si no corresponden a tu documento, quedas descalificado según el <a href="reglamento.html#categorias">reglamento</a>. La inscripción es personal e intransferible, salvo lo que permita el reglamento.</li>
<li>Aceptar el <a href="reglamento.html">reglamento de la edición 2027</a>.</li>
</ul>'''),
    ('proceso', 'Cómo se hace la inscripción', '''<ol>
<li><strong>Tus datos:</strong> nombre, documento, fecha de nacimiento, rama, correo y WhatsApp, con tu autorización para tratarlos.</li>
<li><strong>Tu carrera:</strong> distancia y, si tienes, un código de descuento. La categoría se asigna sola con tu fecha de nacimiento y tu rama. Puedes cambiar la distancia y corregir esos datos mientras no hayas pagado.</li>
<li><strong>Tu pago:</strong> antes de pagar ves el resumen con el valor de la inscripción, el descuento, el total y lo que pagas hoy, y aceptas estas condiciones. Pagas por el medio que se habilite y, cuando el pago se confirma, te enviamos la confirmación por WhatsApp con la referencia de tu inscripción.</li>
</ol>
<p>Tu inscripción queda guardada y puedes consultarla cuando quieras con el enlace que te enviamos o con tu documento.</p>'''),
    ('precio', 'Precio y formas de pago', '''<ul>
<li>El precio está en pesos colombianos y el valor que ves antes de pagar es el total: no se suman recargos por el medio de pago.</li>
<li><strong>Pago completo</strong> en una sola transacción, o <strong>reserva más saldo</strong>: pagas la reserva hoy y el saldo hasta la fecha límite. Los dos valores y las fechas aparecen en el resumen antes de pagar. No hay intereses ni estudio de crédito, y te recordamos el saldo por WhatsApp.</li>
<li>Para recibir el jersey, el saldo debe quedar pagado a más tardar en la fecha de cierre de inscripciones con jersey. Después de esa fecha puedes pagarlo hasta la fecha límite y conservas tu cupo, sin jersey.</li>
<li>Si el saldo no se paga a tiempo, te avisamos y, vencido el plazo de gracia que indica ese aviso, la inscripción vence y el cupo se libera. <strong>La reserva no se devuelve</strong> en ese caso (ver <a href="#devoluciones">Devoluciones</a>).</li>
<li>Los códigos de descuento tienen vigencia y cupos, pueden ser personales y se validan de nuevo al pagar.</li>
<li>Los medios de pago se anuncian con la apertura de inscripciones.</li>
</ul>'''),
    ('pago-seguro', 'Seguridad del pago', f'''{NOPAY}<p>Tu banco o la pasarela pueden pedirte validaciones adicionales. El organizador responde por la seguridad de los medios de pago que pone a tu disposición, propios o de terceros.</p>'''),
    ('devoluciones', 'Devoluciones', '''<p>Por política de la organización <strong>no hacemos devoluciones</strong> por desistimiento, inasistencia, cambio de planes o por no completar el pago a tiempo. Esta política no limita los derechos que la ley te reconoce y que no se pueden renunciar: el <a href="#retracto">derecho de retracto</a>, la <a href="#reversion">reversión del pago</a> y los demás del Estatuto del Consumidor, incluidos los que correspondan si el evento no se realiza.</p>'''),
    ('retracto', 'Derecho de retracto', f'''<p>Como compras a distancia un servicio que empieza a prestarse más adelante, puedes retractarte <strong>dentro de los 5 días hábiles siguientes a tu primer pago</strong>, sin dar explicaciones (Ley 1480 de 2011, artículo 47). Pídelo por correo electrónico a <a href="mailto:{EMAIL}?subject=PQR%20retracto">{EMAIL}</a> con el asunto «PQR retracto», tu nombre, tu documento y la referencia de tu inscripción.</p>
<p>Te devolvemos todo lo pagado, sin descuentos ni retenciones, a más tardar dentro de los 15 días calendario siguientes, por el mismo medio de pago o el que acordemos contigo.</p>'''),
    ('reversion', 'Reversión del pago', '''<p>Si pagaste con tarjeta de crédito, débito u otro instrumento de pago electrónico y fuiste víctima de fraude, no hiciste la operación, o el servicio no se presta o no corresponde a lo que compraste, puedes pedir que se reverse el pago (Ley 1480 de 2011, artículo 51, y Decreto 587 de 2016). Dentro de los 5 días hábiles siguientes a que te enteres, presenta tu queja ante nosotros por correo electrónico a <a href="mailto:{EMAIL}?subject=PQR%20reversi%C3%B3n">{EMAIL}</a> con el asunto «PQR reversión» y, en ese mismo plazo, avisa a la entidad que emitió tu instrumento de pago.</p>'''),
    ('cambios', 'Cambios, cesiones y cancelación', '''<p>Antes de pagar puedes cambiar la distancia y corregir tu fecha de nacimiento o tu rama en la página. Después del pago, los cambios de distancia, las correcciones de esos datos y la cesión del cupo se piden por correo electrónico y se rigen por el <a href="reglamento.html#devoluciones">reglamento de la edición 2027</a>, igual que lo que ocurre si el evento se aplaza o se cancela. Nada de lo que diga el reglamento limita los derechos que te reconoce la ley.</p>'''),
    ('mensajes', 'Mensajes que te enviamos', '''<p>Por WhatsApp y correo solo te escribimos sobre tu inscripción. Las confirmaciones de pago y el código que pidas para retomarla llegan en el momento. Los recordatorios y demás avisos llegan de lunes a viernes de 8:00 a. m. a 6:00 p. m. y los sábados de 8:00 a. m. a 2:00 p. m., nunca en domingo ni festivo y como máximo uno al día (Ley 2300 de 2023). No te enviamos publicidad sin tu autorización.</p>'''),
    ('pqr', 'Peticiones, quejas y reclamos', f'''<p>Las peticiones, quejas y reclamos (PQR) se reciben <strong>solo por correo electrónico</strong>: escríbenos a <a href="mailto:{EMAIL}?subject=PQR">{EMAIL}</a> con el asunto «PQR». El WhatsApp del evento da información general, pero no radica PQR. Te confirmamos que la recibimos con un número de radicado, la fecha y la hora, para que puedas hacerle seguimiento, y te respondemos dentro de los 15 días hábiles siguientes.</p>
<p>Si no quedas conforme, puedes acudir a la <a href="https://www.sic.gov.co" rel="noopener">Superintendencia de Industria y Comercio</a>, la autoridad de protección al consumidor en Colombia.</p>'''),
    ('datos', 'Tus datos personales', '''<p>Tratamos tus datos según la <a href="privacidad.html">Política de tratamiento de datos personales</a>. La EPS es opcional y solo se guarda con tu autorización expresa.</p>'''),
    ('ley', 'Ley aplicable y versión', f'''<p>Estas condiciones se rigen por las leyes de Colombia. Las publicamos para que puedas consultarlas, imprimirlas y descargarlas antes y después de pagar, y registramos la fecha y la versión que aceptaste. Versión vigente: {LEGAL_VERSION}.</p>'''),
])

D = 'Carrera de MTB en Soacha, Cundinamarca, el 18 de abril de 2027. Competencia de 40 km y travesía de 25 km.'
for f, t, d, b in [('index.html', 'XUACHA RACE 2027 · Carrera MTB en Soacha', D, HOME),
                   ('recorrido.html', 'Recorrido · XUACHA RACE 2027', 'Competencia 40 km y travesía 25 km desde la Unidad Deportiva Centro Cívico de Soacha.', RUTA),
                   ('experiencia.html', 'Experiencia · XUACHA RACE 2027', 'Lo que incluye la inscripción a XUACHA RACE.', EXP),
                   ('info.html', 'Información · XUACHA RACE 2027', 'Pagos en cuotas, inscripción, preguntas frecuentes y contacto de XUACHA RACE.', INFO),
                   ('privacidad.html', 'Política de tratamiento de datos · XUACHA RACE', 'Cómo trata XUACHA RACE los datos personales de quienes se inscriben: finalidades, derechos y procedimiento.', PRIVACIDAD),
                   ('terminos.html', 'Términos y condiciones · XUACHA RACE', 'Condiciones de inscripción y pago de XUACHA RACE 2027: precio, jersey, devoluciones, retracto, reversión y PQR.', TERMINOS),
                   ('reglamento.html', 'Reglamento 2027 · XUACHA RACE', 'Reglamento de XUACHA RACE 2027: recorridos, categorías, premiación, equipo obligatorio, kits, devoluciones y PQR.', REGLAMENTO)]:
    (OUT / f).write_text(page(f, t, d, b, None), encoding='utf-8')
# Versión del reglamento para el PDF (python3 tools/pdf_reglamento.py). No se publica.
(OUT / 'tools' / 'reglamento-imprimible.html').write_text(imprimible(REGLAMENTO_SECCIONES), encoding='utf-8')
print('ok')
