// Neutral Latin American Spanish, informal "tú". Glossary: device = dispositivo, contact = contacto, template = plantilla,
// schedule = programación, credit = crédito, pair = vincular (WhatsApp's own word: "Dispositivos vinculados"), dashboard =
// panel, removal link = enlace de baja, opt-out = baja, computer = computadora, phone = teléfono, log in = iniciar sesión.
// ChatGPT's and Claude's menu names stay in English.
import type { Resource, Translation } from "./index"
import { names, parseRule, splitStart } from "./rrule-text"
import { ADDON, BASE, CONTACT_NAME_MAX, DEVICE_NAME_MAX, FEEDBACK_MAX, FREE_CREDITS, GROUPS_FETCH_CREDITS, IMAGE_MAX_BYTES, IMAGE_MAX_SIDE, MESSAGE_MAX, PAIR_CODES_PER_NUMBER_PER_HOUR, PAIR_TIMEOUT_MS, REFERRAL_CREDITS, RUN_LATE_MS, TEMPLATE_NAME_MAX } from "../limits"

// The counts here never reach a million, where Spanish would need its third plural form ("de créditos").
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)
const count = (n: number, one: string, many: string) => `${n} ${plural(n, one, many)}`

/** How long after its time a message may still be sent. */
const late = count(RUN_LATE_MS / 3600_000, "hora", "horas")
const creditCount = (n: number) => count(n, "crédito", "créditos")
const eta = (days: number) => {
    if (days < 1) return "menos de un día"
    const n = Math.round(days)
    return n === 1 ? "un día aproximadamente" : `unos ${n} días`
}

const RESOURCES: Record<Exclude<Resource, "daily_messages">, [string, string]> = {
    contacts: ["contacto", "contactos"],
    groups: ["grupo", "grupos"],
    templates: ["plantilla", "plantillas"],
    schedules: ["programación", "programaciones"],
    devices: ["dispositivo", "dispositivos"],
}
const addon = (r: Resource, n: number) => (r === "daily_messages" ? `+${n} mensajes cada 24 horas` : `+${count(n, ...RESOURCES[r])}`)

/** "a las 09:00", but "a la 01:00". */
const at = (time: string) => `${time.startsWith("01:") ? "a la" : "a las"} ${time}`
const list = (items: string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} y ${items.at(-1)}`)

export const es: Translation = {
    lang: "es",
    dir: "ltr",
    locale: "es-419",
    name: "Español",
    pageTitle: (page) => `${page} — berta.co`,

    emails: {
        tagline: "Programa mensajes de WhatsApp",
        welcome: {
            footer: "Recibes este correo porque te registraste en berta.co.",
            active: {
                subject: "Te damos la bienvenida a berta.co",
                title: "Te damos la bienvenida a berta.co",
                body: "Tu cuenta está lista. Vincula tu número de WhatsApp, agrega un contacto y programa tu primer mensaje.",
                setup: "Configúrala desde tu teléfono o una computadora: en el teléfono ingresas un código en WhatsApp, en la computadora escaneas un código QR.",
                cta: "Abrir el panel",
            },
            waitlisted: {
                subject: "berta.co: estás en la lista de espera",
                title: "Estás en la lista de espera",
                body: "Gracias por registrarte. Estamos dando acceso poco a poco y, cuando haya un lugar libre, te enviaremos un botón que activa tu cuenta.",
                setup: "Cuando lo esté, podrás configurarla desde tu teléfono o una computadora.",
                cta: "Ver tu estado",
            },
        },
        runway: {
            subject: (days) => `berta.co: tus créditos se acabarán en ${eta(days)}`,
            title: (days) => `Tus créditos se acabarán en ${eta(days)}`,
            preview: (credits, days) => `A tu ritmo actual, tienes ${creditCount(credits)} para ${eta(days)}.`,
            text: (credits, days) => `Al ritmo de los últimos 30 días, tienes ${creditCount(credits)}, que se acabarán en ${eta(days)}. Cada mensaje enviado usa un crédito.\n\nCompra más créditos en el panel`,
            body: (credits, days, b) => ["Te quedan ", b(creditCount(credits)), ". Al ritmo de los últimos 30 días, alcanzan para ", b(eta(days)), "."],
            warning: "Cuando se acaben, todas tus programaciones se pondrán en pausa. Recarga ahora para que tus cumpleaños y recordatorios sigan saliendo a tiempo. Los créditos no vencen.",
            cta: "Comprar más créditos",
            footer: "Calculamos esto con los mensajes enviados en los últimos 30 días y te escribimos unos 30, 7 y 2 días antes de que se acaben.",
        },
        outOfCredits: {
            subject: "berta.co: te quedaste sin créditos y tus programaciones están en pausa",
            title: "Te quedaste sin créditos",
            preview: "Te quedaste sin créditos: tus programaciones están en pausa.",
            text: "Tu cuenta de berta.co se quedó sin créditos, así que todas tus programaciones se pusieron en pausa y no se enviará ningún mensaje.\n\nAgrega créditos y luego reanuda tus programaciones en el panel",
            body: (b) => ["Tu cuenta se quedó sin créditos, así que ", b("todas tus programaciones se pusieron en pausa"), " y no se enviará nada."],
            resume: "Agrega créditos y luego reanuda tus programaciones en el panel. No se reanudan solas, y los mensajes perdidos durante la pausa no se envían después.",
            cta: "Comprar más créditos",
            footer: "Te escribimos una sola vez cuando esto pasa, hasta que agregues créditos.",
        },
        loggedOut: {
            subject: (device) => `berta.co: tienes que volver a vincular tu dispositivo "${device}"`,
            title: "Vuelve a vincular tu dispositivo",
            preview: (device) => `WhatsApp cerró la sesión de "${device}". Vincúlalo de nuevo desde tu teléfono o una computadora.`,
            text: (device) => `WhatsApp cerró la sesión de tu dispositivo "${device}", así que berta.co ya no puede enviar mensajes desde él. Los mensajes programados de este dispositivo no se envían hasta que lo vincules de nuevo, y los perdidos no se envían después.`,
            body: (device, b) => ["WhatsApp cerró la sesión de tu dispositivo ", b(device), ", así que berta.co ya no puede enviar mensajes desde él."],
            repair: "Los mensajes programados de este dispositivo no se envían hasta que lo vincules de nuevo, y los perdidos no se envían después. Vincularlo toma unos segundos: abre el panel en tu teléfono o en una computadora.",
            link: "Vincúlalo de nuevo en el panel",
            cta: "Vincular dispositivo",
            footer: "Recibes este correo cuando WhatsApp cierra la sesión de uno de tus dispositivos.",
        },
        invite: {
            subject: "berta.co: hay un lugar libre",
            title: "Hay un lugar libre",
            preview: "Activa tu cuenta mientras haya lugar.",
            text: "Hay un lugar libre en berta.co. Los lugares son para quien confirme primero. Activa tu cuenta",
            body: (b) => ["Hay un lugar libre: ya puedes ", b("activar tu cuenta"), "."],
            next: "Los lugares son para quien confirme primero. Si se ocupan, sigues en la lista de espera y te volveremos a escribir.",
            cta: "Activar mi cuenta",
            footer: "Recibes este correo porque te registraste en berta.co y estás en la lista de espera.",
        },
        reminders: {
            footer: "Recibes consejos de configuración porque te registraste en berta.co.",
            unsubscribe: "Dejar de recibir estos correos",
            phone: {
                subject: "Ahora puedes configurar berta.co desde tu teléfono",
                title: "Configúralo desde tu teléfono",
                body: "Hasta ahora, para conectar WhatsApp con berta.co hacía falta una computadora. Ahora puedes hacer todo desde tu teléfono: pide un código, ingrésalo en WhatsApp y programa tu primer mensaje.",
                cta: "Configurar en mi teléfono",
            },
            pair: {
                subject: "Vincula tu dispositivo para empezar a enviar con berta.co",
                title: "Vincula tu dispositivo",
                body: "Tu cuenta está lista, pero todavía no hay ningún número de WhatsApp vinculado. Abre el panel en tu teléfono o en una computadora. Toma un minuto.",
                cta: "Vincular dispositivo",
            },
            contacts: {
                subject: "Agrega tus contactos a berta.co",
                title: "Agrega contactos",
                body: "Tu dispositivo está vinculado. Ahora agrega a las personas a las que quieres escribir: escríbelas o impórtalas desde Contactos de Google.",
                cta: "Agregar contactos",
            },
            schedule: {
                subject: "Programa tu primer mensaje en berta.co",
                title: "Crea una programación",
                body: "Ya tienes contactos. Elige uno, una plantilla y una fecha, y berta.co envía el mensaje por ti, una vez o cada año.",
                cta: "Crear una programación",
            },
            app: {
                subject: "Deja que tu asistente de IA programe mensajes por ti",
                title: "Conecta una app",
                body: "Conecta Claude, ChatGPT u otro asistente de IA a berta.co y pídele que agregue contactos y programe mensajes. Empieza en Conexiones, en la pestaña Configuración.",
                cta: "Conectar una app",
            },
            questionnaire: {
                subject: "Responde unas preguntas rápidas sobre berta.co",
                title: "Unas preguntas rápidas",
                body: "Antes de empezar, cuéntanos para qué usarás berta.co. Responder lleva menos de un minuto.",
                cta: "Responder las preguntas",
            },
            test: {
                subject: "Envíate un mensaje de prueba en berta.co",
                title: "Envía un mensaje de prueba",
                body: "Tu dispositivo está vinculado. Con un toque, berta.co envía un mensaje de prueba a tu propio WhatsApp, para que veas cómo funciona antes de programar nada.",
                cta: "Enviar mensaje de prueba",
            },
            referral: {
                subject: `${REFERRAL_CREDITS} créditos gratis por cada amigo que traigas a berta.co`,
                title: "Invita a un amigo",
                body: `Qué bueno que berta.co envía tus mensajes. ¿Conoces a alguien que también olvida los cumpleaños? Comparte tu enlace personal desde la pestaña Invita a un amigo: por cada amigo que se registre y vincule un número de WhatsApp, recibes ${REFERRAL_CREDITS} créditos gratis. No hay límite de amigos que puedes invitar.`,
                cta: "Obtener mi enlace",
            },
        },
        surveyInvite: {
            subject: (n) => (n > 0 ? `${n} créditos gratis por un minuto de tu tiempo` : "¿Un minuto de tu tiempo?"),
            title: "Nos gustaría saber tu opinión",
            body: (title, n) => `${title}\n\nTarda menos de un minuto.${n > 0 ? ` Como agradecimiento, añadimos ${n} créditos gratis a tu cuenta cuando respondas.` : ""}`,
            cta: "Responder la encuesta",
            footer: "Recibes este correo porque te registraste en berta.co.",
        },
    },

    unsubscribe: {
        title: "Preferencias de correo",
        ask: "¿Quieres dejar de recibir consejos y correos sobre el producto de berta.co? Seguirás recibiendo los correos sobre tu cuenta, como pocos créditos o un dispositivo desvinculado.",
        confirm: "Cancelar suscripción",
        done: "Listo. Ya no recibirás consejos ni correos sobre el producto de berta.co.",
        invalid: "Este enlace no es válido. Ábrelo de nuevo desde el correo que recibiste.",
    },

    animations: {
        series: "Conviértete en el hijo favorito",
        part: (n) => `Parte ${["I", "II", "III"][n - 1]}`,
        outro: "Prográmalo una vez. Recuérdalo siempre.",
        continued: "Continuará",
        titles: { connect: "Conecta Claude Code con berta", schedule: "Programa desde Claude Code el saludo de cumpleaños para mamá", "pair-code": "Vincula WhatsApp con Claude Code usando un código", "pair-qr": "Vincula WhatsApp con Claude Code usando un código QR" },
        captions: {
            install: "Presenta berta a Claude",
            mcp: "Escribe /mcp y autentícate",
            signIn: "Inicia sesión. Un botón. Tú puedes.",
            allow: "Presiona Allow",
            connected: "Conectado 🎉",
            askQr: "Pide un código QR",
            openQr: "Abre el enlace: un QR recién hecho",
            askCode: "Pide un código de vinculación",
            gotCode: "8 caracteres, solo para tu teléfono 🤫",
            menu: "En WhatsApp: menú, Dispositivos vinculados, Vincular un dispositivo",
            scan: "Apunta. Escanea. Listo.",
            withNumber: "Elige “Vincular con el número de teléfono”",
            typeCode: "Escribe el código",
            linked: "Claude Code, te presento a WhatsApp 🤝",
            schedule: "Ahora conquista a mamá",
            delivered: "6 de julio, 9:00. Tú duermes.",
        },
        prompts: {
            qr: "Conecta mi WhatsApp a berta con un código QR",
            code: (phone) => `Conecta mi WhatsApp ${phone} a berta con un código de vinculación`,
            schedule: (message) => `El cumpleaños de mamá es el 6.7. Cada año a las 9:00 envíale: “${message}”`,
        },
        replies: {
            connected: "berta está conectado.",
            qr: "Abre este enlace y escanea el código QR con tu teléfono:",
            code: "Escribe este código en WhatsApp:",
            linked: "Tu WhatsApp está conectado.",
            scheduled: "Listo. Cada año el 6 de julio a las 9:00, para mamá.",
        },
        codeWarning: "No se lo envíes a nadie.",
        phoneNumber: "+52 55 1234 5678",
        mom: "Mamá",
        message: "Como siempre, mamá, nunca me olvido de ti... 🎂💐❤️",
        momReply: "¡¡Ay, te acordaste!! 🥹❤️",
        date: "6 de julio",
        phone: {
            menu: "Menú",
            linkedDevices: "Dispositivos vinculados",
            linkDevice: "Vincular un dispositivo",
            scanQr: "Escanear código QR",
            withNumber: "Vincular con el número de teléfono",
            enterCode: "Ingresa el código",
            linked: "Dispositivo vinculado",
            today: "Hoy",
        },
        scanWithPhone: "Escanea con WhatsApp",
    },
    slideshow: {
        replay: "Repetir",
        previous: "Paso anterior",
        next: "Paso siguiente",
        step: (n) => `Paso ${n}`,
        position: (n, of) => `${n} de ${of}`,
    },
    common: {
        linkVideo: "Video: cómo vincular un dispositivo",
        add: "Agregar",
        adding: "Agregando…",
        added: "Agregado",
        save: "Guardar",
        saving: "Guardando…",
        saved: "Guardado",
        cancel: "Cancelar",
        delete: "Eliminar",
        deleted: "Eliminado",
        edit: "Editar",
        close: "Cerrar",
        loading: "Cargando…",
        copy: "Copiar",
        copied: "Copiado ✓",
        copyFailed: "No se pudo copiar",
        connectApp: (name) => `Conectar ${name}`,
        pause: "Pausar",
        resume: "Reanudar",
        paused: "En pausa",
        resumed: "Reanudada",
        enable: "Activar",
        somethingWrong: "Algo salió mal. Inténtalo de nuevo.",
        sessionExpired: "Tu sesión venció. Vuelve a iniciar sesión.",
        dash: "Panel",
    },

    layout: {
        description: "Programa mensajes de WhatsApp: cumpleaños y otros mensajes recurrentes, enviados automáticamente.",
        product: "Producto",
        company: "Empresa",
        social: "Redes sociales",
        githubStars: "Estrellas",
        legal: "Legal",
        dashboard: "Panel",
        pricing: "Precios",
        guide: "Guía",
        blog: "Blog",
        about: "Acerca de",
        feedback: "Comentarios",
        privacy: "Privacidad",
        terms: "Términos",
        language: "Idioma",
        englishOnly: "Esta página solo está disponible en inglés.",
    },

    notFound: {
        title: "No encontramos esta página",
        body: "No hay nada en esta dirección. Puede que esté mal escrita o que la página se haya movido.",
        home: "Página de inicio",
    },

    home: {
        title: "Programa mensajes recurrentes de WhatsApp — berta.co",
        today: "Hoy",
        hero: "La mejor forma de programar mensajes de WhatsApp",
        heroSub: "Cumpleaños 🎂, eventos 🎉, recordatorios ⏰ y más…",
        worksWith: "Funciona con ",
        and: " y ",
        ownNumber: "Se envían desde tu propio número 📱",
        freeStart: `Empieza gratis hoy: ${FREE_CREDITS} mensajes van por nuestra cuenta.`,
        start: "Empezar gratis",
        ownNumberAlt: "Tu propio número de teléfono",
        giftAlt: "Un regalo",
        openSourceAlt: "El logo de berta.co con la forma de la cerradura del código abierto",
        openSourceTitle: "Somos de código abierto 🎉",
        openSource: "Cada línea de berta.co es pública. Revisa cómo se tratan tus mensajes, propón una mejora o ejecuta tu propia copia.",
        starOnGithub: "Danos una estrella en GitHub",
        repeatTitle: "Mensajes recurrentes 🔁",
        repeat: "Felicita un cumpleaños cada año, envía un recordatorio cada semana o programa un mensaje una sola vez. Cada uno sale a tiempo, en tu zona horaria.",
        reachTitle: "Contactos y grupos 👥",
        reach: "Escribe una plantilla una vez y cada contacto la recibe con su nombre. También funciona con grupos de WhatsApp.",
        guideLink: "Lee la guía",
        priceTitle: "Sin suscripción 💳",
        price: "Un crédito envía un mensaje, y los créditos no vencen.",
        pricingLink: "Ver precios",
        compareLink: "Compara formas de programar mensajes de WhatsApp",
        howTitle: "Cómo funciona 🛠️",
        how: [
            "Vincula tu WhatsApp escaneando un código QR, como en WhatsApp Web.",
            "Agrega tus contactos o impórtalos de Google.",
            "Escribe un mensaje, elige cuándo sale y cada cuánto se repite.",
        ],
        faqTitle: "Preguntas frecuentes ❓",
        faq: [
            ["¿Qué mensajes se pueden repetir?", "Envíalo una vez, o cada tantos días, semanas, meses o años: una felicitación de cumpleaños cada año, un recordatorio cada semana."],
            ["¿Mi teléfono tiene que estar encendido?", "No, berta.co envía desde sus servidores. Solo conecta tu teléfono a internet de vez en cuando para que WhatsApp mantenga el vínculo."],
            ["¿Y si un mensaje no puede salir a tiempo?", `Seguimos intentando durante ${late}. Después queda como perdido, no se envía más tarde y no cuesta nada.`],
            ["¿Es un producto oficial de WhatsApp?", "No. berta.co no está afiliado a WhatsApp. Se vincula a tu número como otro dispositivo, así que escribe solo a quien espera saber de ti."],
        ],
    },

    removal: {
        line: (url) => `Para dejar de recibir estos mensajes: ${url}`,
        title: "Dejar de recibir estos mensajes",
        ask: "¿Quieres dejar de recibir los mensajes que esta persona envía con berta.co? Esto no se puede deshacer.",
        confirm: "Sí, no quiero recibirlos",
        done: "Listo. Esta persona ya no puede enviarte mensajes con berta.co.",
        invalid: "Este enlace no es válido. Ábrelo de nuevo desde el mensaje que recibiste.",
    },

    login: {
        withGoogle: "Iniciar sesión con Google",
        loggedInTitle: "Iniciaste sesión",
        closeTab: "Ya puedes cerrar esta pestaña.",
        continue: "Continuar a berta.co",
        dashboardPrompt: "Inicia sesión para administrar tus dispositivos, contactos y mensajes de WhatsApp programados.",
        loggedInPageTitle: "Sesión iniciada",
        inAppTitle: "Abre berta.co en tu navegador",
        inAppBody: "Google no permite iniciar sesión desde dentro de la app de Facebook o Instagram. Elige “Abrir en el navegador” en el menú de esta app, o copia la dirección de abajo en Safari o Chrome.",
    },

    terms: {
        title: "Antes de empezar",
        agree: "Al usar este panel aceptas los",
        link: "Términos del servicio",
        unofficial: "berta.co no es un producto oficial de WhatsApp ni usa una API oficial de WhatsApp. No está afiliado a WhatsApp ni a Meta, ni cuenta con su respaldo.",
        accept: "Aceptar",
        reject: "Rechazar",
    },

    waitlist: {
        title: "Estás en la lista de espera",
        body: "Gracias por registrarte. Estamos dando acceso poco a poco. Cuando haya un lugar libre, te enviaremos un botón que activa tu cuenta; los lugares son para quien confirme primero.",
        logout: "Cerrar sesión",
    },

    activate: {
        title: "Activa tu cuenta",
        ask: "Presiona el botón para tomar un lugar libre. Los lugares son para quien confirme primero.",
        confirm: "Activar mi cuenta",
        done: "Tu cuenta está activa. Abre el panel y vincula tu número de WhatsApp.",
        full: "Todos los lugares están ocupados. Sigues en la lista de espera y te volveremos a escribir cuando haya uno libre.",
        invalid: "Este enlace no es válido. Ábrelo de nuevo desde el correo que recibiste.",
        dash: "Abrir el panel",
    },

    feedback: {
        title: "Comentarios",
        description: "Lo que la gente quiere de berta.co. Lee los comentarios públicos y anónimos y vota por lo que te importa.",
        intro: "Lo que la gente quiere de berta.co. Vota por lo que te importa. Los comentarios son públicos y anónimos.",
        loginPlaceholder: "Inicia sesión para enviar comentarios",
        send: "Enviar comentario",
        loginToVote: "Inicia sesión para votar",
        bodyPlaceholder: "Tu comentario (texto sin formato; no se puede editar después, pero sí eliminar)",
        type: "Tipo",
        types: { bug: "Error", feature: "Función", question: "Pregunta", other: "Otro" },
        filter: "Filtrar por tipo",
        all: "Todos",
        noneOfType: "Todavía no hay comentarios de este tipo.",
        left: (n, max) => `${plural(n, "Queda", "Quedan")} ${n} de ${max}`,
        none: "Todavía no hay comentarios.",
        yours: "tuyo",
        limit: (max) => `Ya tienes ${max} comentarios. Elimina uno para enviar otro.`,
        invalid: `Escribe algo (hasta ${FEEDBACK_MAX} caracteres).`,
    },

    survey: {
        login: "Inicia sesión para responder",
        privacy: "Tus respuestas están vinculadas a tu cuenta, para poder escribirte si quieres. Las leemos para mejorar Berta.",
        required: "obligatoria",
        optional: "opcional",
        otherPlaceholder: "Cuéntanos más",
        send: "Enviar",
        reward: (n) => `Como agradecimiento, recibes ${n} créditos gratis cuando envíes tus respuestas.`,
        invalid: "Responde las preguntas obligatorias (y mantén las respuestas cortas) y vuelve a enviar.",
        closed: "Esta encuesta está cerrada. ¡Gracias por tu interés!",
        full: "Esta encuesta ya tiene todas las respuestas que necesita. ¡Gracias por tu interés!",
        answered: "Ya respondiste esta encuesta. ¡Gracias!",
        thanks: "¡Gracias por tus respuestas!",
        thanksCredits: (n) => `¡Gracias por tus respuestas! Se añadieron ${n} créditos gratis a tu cuenta.`,
        dashboard: "Ir al panel",
    },

    pages: {
        lastUpdated: (date) => `Última actualización: ${date}`,
        blog: { title: "Blog", searchTitle: "Guías para programar mensajes de WhatsApp", description: "Guías para programar mensajes de WhatsApp y usar berta.co con asistentes de IA.", feed: "Feed RSS", more: "Más artículos" },
        about: {
            searchTitle: "Sobre nuestro programador de mensajes de WhatsApp",
            title: "Acerca de",
            description: "Qué es berta.co y cómo funciona: vincula tu número de WhatsApp, agrega contactos y plantillas, y programa mensajes únicos o recurrentes.",
            html: `<p>berta.co programa mensajes de WhatsApp para que los cumpleaños, eventos y recordatorios salgan a tiempo sin que tengas que acordarte.</p>
<h2>Cómo funciona</h2>
<ol>
<li>Inicia sesión con Google.</li>
<li>Vincula tu número de WhatsApp escaneando un código QR, igual que cuando vinculas WhatsApp Web.</li>
<li>Agrega contactos y plantillas de mensajes, y prográmalos: una sola vez o de forma recurrente (cada año en un cumpleaños, cada semana, etc.).</li>
</ol>
<p>Los mensajes salen de tu propio número, en tu zona horaria, como si los hubieras escrito tú.</p>
<p>La <a href="{prefix}/guide">guía</a> explica cada paso con capturas. No hay suscripción: mira los <a href="{prefix}/pricing">precios</a> o <a href="{prefix}/blog">lee el blog</a> para saber cómo programar mensajes de WhatsApp.</p>
<h2>Úsalo desde tu asistente de IA</h2>
<p>berta.co tiene un servidor MCP, así que ChatGPT, Claude y Gemini pueden administrar tus contactos, plantillas y programaciones por ti. Conéctalo iniciando sesión con Google, sin copiar claves. <a href="{prefix}/guide#mcp">Guía de configuración</a>.</p>
<h2>Contacto</h2>
<p>Preguntas o comentarios: <a href="mailto:gilad@berta.co">gilad@berta.co</a></p>`,
        },
        guide: {
            searchTitle: "Guía para programar y repetir mensajes de WhatsApp",
            title: "Guía",
            description: "Cómo usar berta.co: vincula WhatsApp, agrega contactos y plantillas, programa mensajes recurrentes y conecta ChatGPT, Claude o Gemini.",
            copyLabel: "URL del servidor MCP",
            intro: "Todo lo que necesitas saber para usar berta.co, desde vincular tu número de WhatsApp hasta dejar que un asistente de IA lo administre por ti.",
            toc: "Contenido",
            sections: {
                start: {
                    title: "Primeros pasos",
                    html: `<ol>
<li>Inicia sesión con Google. Cada cuenta empieza con ${FREE_CREDITS} créditos gratis.</li>
<li>En la pestaña <b>Configuración</b>, agrega un dispositivo y vincula tu número de WhatsApp.</li>
<li>Agrega algunos <b>Contactos</b> y una <b>Plantilla</b> de mensaje.</li>
<li>Crea una <b>programación</b> que una un contacto, una plantilla y una fecha.</li>
</ol>
<p>Los mensajes salen de tu propio número, en tu zona horaria, como si los hubieras escrito tú.</p>
<p><a href="{prefix}/blog/best-ways-to-schedule-whatsapp-messages">Compara formas de programar mensajes de WhatsApp</a></p>`,
                },
                setup: {
                    title: "Configuración",
                    html: `<p>La primera pestaña. Vincula aquí un dispositivo de WhatsApp para desbloquear el resto del panel.</p>
<h3>Zona horaria</h3>
<p>Elige tu zona horaria (las programaciones la usan). Si la cambias, un mensaje que ya está planificado conserva su hora, y cada programación usa la nueva zona a partir del mensaje siguiente.</p>
<h3>Dispositivos</h3>
<p>Un dispositivo es un número de WhatsApp que envía tus mensajes. Agrega uno y escanea el código QR desde WhatsApp en tu teléfono (Configuración → Dispositivos vinculados → Vincular un dispositivo), igual que en WhatsApp Web. Puedes vincular varios números (se incluyen 2, y cada ampliación de la pestaña Uso permite uno más) y elegir uno en cada programación. Si WhatsApp cierra la sesión del dispositivo, berta.co te escribe y lo vinculas de nuevo. Sus programaciones no se pausan, pero sus mensajes no se envían hasta entonces, y los perdidos no se envían después. <b>Enviar mensaje de prueba</b> envía un mensaje corto desde el dispositivo a su propio número, para comprobar que funciona. Es gratis.</p>
{video}
{walkthrough:pair-device}
<h3>Asistentes de IA</h3>
<p>Conecta un <a href="#mcp">asistente de IA</a> y desconecta las apps que conectaste. El selector de idioma en la parte superior de cada página cambia entre inglés, hebreo, español y portugués.</p>`,
                },
                contacts: {
                    title: "Contactos",
                    html: `<p>Un contacto tiene nombre, apellido y un número de teléfono con el código de país. Agrega los contactos uno por uno o presiona <b>Importar de Google</b> para traer los que tengan nombre y número de teléfono. berta.co pide a Google acceso de solo lectura, y solo guarda los contactos que elijas. Puedes retirar el acceso en cualquier momento en tu cuenta de Google.</p>
{walkthrough:add-contact}`,
                },
                groups: {
                    title: "Grupos",
                    html: `<p>Para enviar mensajes a un grupo de WhatsApp, primero agrégalo. En la pestaña <b>Grupos</b>, presiona <b>Importar grupos</b> (si tienes varios números vinculados, elige uno): berta.co le pide a WhatsApp los grupos en los que está ese número y los muestra en una lista. Presiona <b>Agregar</b> junto a cada grupo que quieras y luego <b>Listo</b> para ocultar la lista. Cada importación cuesta ${creditCount(GROUPS_FETCH_CREDITS)}. Solo se guardan los grupos que agregas, con su nombre y su foto. Al volver a importar se actualizan sus nombres, y <b>Actualizar</b> también renueva la foto. No se pueden agregar los grupos en los que solo los administradores pueden enviar si no eres uno. Se incluyen ${BASE.groups} grupos, y cada ampliación en la pestaña Uso permite ${ADDON.groups} más. Quitar un grupo elimina sus mensajes programados; el grupo de WhatsApp no se modifica.</p>`,
                },
                templates: {
                    title: "Plantillas",
                    html: `<p>Una plantilla es el texto de un mensaje. Puede incluir variables que se completan con los datos de cada contacto: <code>{{first_name}}</code> (nombre) y <code>{{full_name}}</code> (nombre completo). Por ejemplo: <code>¡Feliz cumpleaños, {{first_name}}!</code>. Una plantilla también puede tener una imagen (JPEG, PNG, WebP o AVIF; el panel reduce una imagen grande a ${IMAGE_MAX_SIDE} px por lado antes de subirla), que se envía con el texto como pie de foto. Un mensaje puede tener hasta ${MESSAGE_MAX} caracteres, contando cada variable como el nombre más largo posible (${CONTACT_NAME_MAX} caracteres para <code>{{first_name}}</code>, ${2 * CONTACT_NAME_MAX + 1} para <code>{{full_name}}</code>). Las cuentas nuevas reciben una plantilla de bienvenida que puedes editar o eliminar.</p>
{walkthrough:add-template}`,
                },
                scheduling: {
                    title: "Programación",
                    html: `<p>En la pestaña <b>Programación</b>, completa el formulario de nueva programación: un título, una plantilla, quién lo recibe (usa el selector <b>Contacto</b> / <b>Grupo</b>) y, para un contacto, un dispositivo vinculado (los mensajes a un grupo salen del dispositivo que está en él); luego cada cuánto se envía (una vez, o cada cierto número de días, semanas, meses o años; por ejemplo, cada año para los cumpleaños) y cuándo: un día y una hora, como el día 15, el último día del mes o el segundo martes. Indica un número de veces para que se detenga después de esa cantidad de mensajes, o déjalo vacío para que continúe. El formulario muestra cuándo saldrá el primer mensaje. Cada programación aparece como una tarjeta con una vista previa de su mensaje, cada cuánto se repite y cuándo sale la próxima vez, con un color según la frecuencia. Puedes editar una programación que no haya terminado, pausar una recurrente y reanudarla después, y eliminar cualquier programación, lo que también cancela un mensaje único. Una frecuencia que el formulario no puede mostrar (creada por un asistente de IA, por ejemplo cada ciertas horas) se mantiene igual al editar. Cambiar las fechas de una programación con número de veces reinicia la cuenta. Las programaciones terminadas aparecen como Finalizada. Las horas son de tu zona horaria.</p>
<p>Si tu número no logra conectarse cuando toca enviar un mensaje, berta.co lo sigue intentando hasta ${late} después de su hora. Pasado ese plazo, el mensaje no se envía y queda marcado como <b>Perdido</b>. Un mensaje queda marcado como <b>Fallido</b> si WhatsApp lo rechaza o no lo confirma, o si no se puede enviar de ninguna manera, por ejemplo porque está vacío o porque se cerró la sesión del dispositivo. Un mensaje que ya se entregó a WhatsApp nunca se vuelve a enviar. Los mensajes fallidos y perdidos son gratis y no pausan la programación, que continúa con la próxima fecha (quedarte sin créditos sí pausa tus programaciones).</p>
<p>En un mensaje a un grupo, <code>{{first_name}}</code> y <code>{{full_name}}</code> se completan ambas con el nombre del grupo, y no hay enlace de baja.</p>
<p>Puedes agregar un <b>enlace de baja</b> al final de los mensajes de una programación (está desactivado de forma predeterminada). Un destinatario que lo abra y confirme no volverá a recibir mensajes, ni tuyos ni desde ese número de WhatsApp: sus programaciones se pausan para siempre.</p>
{walkthrough:schedule}`,
                },
                queue: {
                    title: "Cola",
                    html: `<p>La pestaña <b>Cola</b> muestra una vista previa de los mensajes que saldrán a continuación, en orden, con el texto final para cada contacto. Desplázate hacia abajo para ver más.</p>`,
                },
                analytics: {
                    title: "Estadísticas",
                    html: `<p>La pestaña <b>Estadísticas</b> muestra cuántos mensajes se enviaron y cuántos fallaron en los últimos 30 días (los perdidos cuentan como fallidos), los destinatarios que se dieron de baja con el enlace y los mensajes más recientes con su estado: enviado, fallido o perdido.</p>`,
                },
                usage: {
                    title: "Uso, créditos y límites",
                    html: `<p>Enviar un mensaje cuesta <b>un crédito</b>. Los créditos no vencen. La barra superior del panel muestra los mensajes que enviaste respecto a tus créditos y cuánto usas de cada límite (mensajes en las últimas 24 horas, contactos, plantillas, programaciones, dispositivos). Cuando la barra se pone amarilla o roja, estás cerca de un límite.</p>
<p>Puedes enviar hasta <b>${BASE.daily_messages} mensajes en cualquier período de 24 horas</b>, sumando todos tus dispositivos. Un mensaje que supere el límite no se envía, ni en ese momento ni después: aparece como fallido, no cuesta créditos y su programación continúa con la próxima fecha.</p>
<p>La pestaña <b>Uso</b> te permite comprar paquetes de créditos y ampliaciones de por vida. Las ampliaciones son pagos únicos, no suscripciones: cada una suma espacio para contactos, plantillas, programaciones, dispositivos o mensajes cada 24 horas. También muestra cuánto deberían durarte los créditos, según los últimos 30 días, y tus compras. Te escribimos 30, 7 y 2 días antes de que se acaben. Cuando se acaban los créditos, todas tus programaciones se pausan; agrega créditos y luego reanúdalas en la pestaña Programación (los mensajes perdidos mientras tanto no se envían). Consulta los <a href="{prefix}/pricing">precios</a>.</p>
<p>Hasta tu primera compra, cada mensaje que envías termina con <b>berta.co</b> en una línea aparte. Cualquier compra (créditos o una ampliación) la quita para siempre. Los créditos gratis y de regalo no cuentan, y tampoco un pago reembolsado.</p>`,
                },
                referral: {
                    title: "Invita a un amigo",
                    html: `<p>Cuando ya hayas enviado un mensaje, la pestaña <b>Invita a un amigo</b> te da un enlace personal. Por cada amigo que se registre con él y vincule un número de WhatsApp recibes <b>${REFERRAL_CREDITS} créditos gratis</b>, y no hay límite de amigos que puedes invitar. La pestaña lista a tus amigos y en qué paso está cada uno: registrado o con dispositivo vinculado (los créditos se suman cuando lo vincula). Los amigos se muestran con la dirección de correo parcialmente oculta.</p>
<p>El enlace recuerda a tu amigo durante 30 días en una cookie pequeña, así que puede mirar el sitio antes de registrarse. Tu asistente de IA también puede leer tu enlace y tus amigos.</p>`,
                },
                mcp: {
                    title: "Asistente de IA (MCP)",
                    html: `<p>berta.co tiene un <b>servidor MCP</b>, así que un asistente de IA como ChatGPT, Claude o Gemini puede administrar tus contactos, plantillas y programaciones, y enviar un mensaje al instante, en tu nombre. Inicias sesión con tu cuenta de Google y apruebas cada app; no hay claves que copiar.</p>
{connect}
<h3>URL del servidor</h3>
{box:url}
<p>La URL es pública. El acceso solo se concede después de que inicies sesión y apruebes la app. La autenticación es OAuth, que las apps suelen detectar por sí solas.</p>
<h3>ChatGPT</h3>
{slideshow}
<ol>
<li>En ChatGPT, abre <b>Plugins</b>, haz clic en <b>Add</b> y elige <b>Add custom MCP server</b>.</li>
<li>Ponle este nombre: {box:app-name}</li>
<li>Pega la URL del servidor en <b>Connection</b>: {box:url}</li>
<li>Deja Authentication en <b>OAuth</b>, marca <b>I understand and want to continue</b> y haz clic en <b>Create as a plugin</b>.</li>
<li>Haz clic en <b>Continue to berta</b>, inicia sesión con Google y aprueba la conexión cuando berta.co lo pida.</li>
<li>En un chat nuevo, escribe esto y a continuación tu mensaje: {box:mention}</li>
</ol>
<p>Paso a paso: <a href="{prefix}/blog/send-schedule-whatsapp-messages-chatgpt">Cómo enviar y programar mensajes de WhatsApp desde ChatGPT</a>.</p>
<h3>Claude</h3>
<ol>
<li>Abre Settings → Connectors → Add custom connector.</li>
<li>Pega la URL del servidor y confirma: {box:url}</li>
<li>Inicia sesión con Google y aprueba la conexión cuando berta.co lo pida.</li>
</ol>
<h3>Claude Code</h3>
<p>Todo pasa en tu terminal, salvo iniciar sesión y unos toques en tu teléfono. Necesitas Claude Code, una cuenta de Google y tu teléfono con WhatsApp.</p>
<h4>1. Agrega berta e inicia sesión</h4>
<p>Ejecuta este comando en tu terminal, no dentro de Claude Code:</p>
{box:claude-code}
<p>Después abre <code>claude</code>, escribe esto, elige <b>berta</b> y autentícate:</p>
{box:mcp-command}
<p>Se abre tu navegador. Inicia sesión con Google y presiona <b>Allow</b>; con eso también aceptas los <a href="{prefix}/terms">términos</a>.</p>
{animation:connect}
<h4>2. Vincula tu WhatsApp</h4>
<p>Se hace una sola vez. Claude agrega un dispositivo y empieza a vincularlo de una de dos formas, así que di cuál quieres. Cada intento termina después de ${PAIR_TIMEOUT_MS / 60_000} minutos: solo vuelve a pedirlo.</p>
<p><b>Con un código de vinculación</b>, todo queda en la conversación. Indica tu número con el código de país: <i>“Conecta mi WhatsApp +52 55 1234 5678 a berta con un código de vinculación”</i>. En WhatsApp abre <b>Dispositivos vinculados</b>, toca <b>Vincular un dispositivo</b>, elige <b>Vincular con el número de teléfono</b> y escribe el código. Ingrésalo solo en tu teléfono y nunca se lo envíes a nadie. Cada número puede recibir ${PAIR_CODES_PER_NUMBER_PER_HOUR} códigos por hora.</p>
{animation:pair-code}
<p><b>Con un código QR</b>: <i>“Conecta mi WhatsApp a berta con un código QR”</i>. Abre en una computadora el enlace que te da Claude, con tu sesión de berta.co iniciada. En WhatsApp abre <b>Dispositivos vinculados</b>, toca <b>Vincular un dispositivo</b> y escanea el código.</p>
{animation:pair-qr}
<h4>3. Programa un mensaje</h4>
<p>Di a quién, cuándo y qué. Por ejemplo: <i>“El cumpleaños de mamá es el 6 de julio. Cada año a las 9:00 envíale: Como siempre, mamá, nunca me olvido de ti... 🎂”</i></p>
<ul>
<li>La persona tiene que estar en tus contactos: si todavía no está, dale su número a Claude.</li>
<li>Las horas son de tu zona horaria. Pregúntale a Claude cuál está configurada y pídele cambiarla si hace falta.</li>
<li>berta.co envía el mensaje, así que tu computadora puede estar apagada. Conecta tu teléfono a internet de vez en cuando para que WhatsApp mantenga vinculado el dispositivo.</li>
<li>Cada mensaje enviado cuesta un crédito (consulta los <a href="{prefix}/pricing">precios</a>).</li>
</ul>
{animation:schedule}
<h3>Otras apps</h3>
<p>Funciona cualquier cliente MCP compatible con servidores remotos (streamable HTTP) con OAuth: agrega la URL del servidor y sigue las indicaciones para iniciar sesión.</p>
{box:url}
<h3>Qué puede hacer</h3>
<ul>
<li>Ver, agregar, editar y eliminar contactos, plantillas y programaciones.</li>
<li>Ver tus dispositivos de WhatsApp y enviar un mensaje de inmediato.</li>
<li>Mostrar o cambiar tu zona horaria, y mostrar tus créditos y tu uso.</li>
</ul>
<p>El asistente puede agregar un dispositivo de WhatsApp y empezar a vincularlo: te muestra un código para ingresar en tu teléfono, o un enlace al código QR. Las compras se hacen en la app web. Enviar sigue costando créditos, como en todas partes. Para desconectar una app, abre Configuración en el panel.</p>
<p>Los nombres de los menús pueden variar un poco a medida que estas apps cambian. Preguntas: <a href="mailto:gilad@berta.co">gilad@berta.co</a></p>`,
                },
            },
        },
        pricing: {
            searchTitle: "Precios para programar mensajes de WhatsApp",
            title: "Precios",
            description: `Un crédito envía un mensaje de WhatsApp. Empieza con ${FREE_CREDITS} créditos gratis. Sin suscripción, y los créditos no vencen.`,
            intro: "Enviar un mensaje cuesta <b>un crédito</b>, así que una felicitación de cumpleaños es un crédito. Cada cuenta empieza con <b>" + FREE_CREDITS + " créditos gratis</b>. No hay suscripciones: los créditos no vencen y los mensajes fallidos son gratis. Hasta tu primera compra, los mensajes enviados terminan con <b>berta.co</b>; cualquier compra lo quita para siempre.",
            packs: "Paquetes de créditos",
            credits: "Créditos",
            price: "Precio",
            birthdays: "Felicitaciones de cumpleaños para 50 amigos",
            years: (n) => count(n, "año", "años"),
            limits: "Límites",
            limitsText: (b, price) => `Cada cuenta puede tener hasta ${b.contacts} contactos, ${b.groups} grupos de WhatsApp, ${b.templates} plantillas, ${b.schedules} programaciones activas y ${b.devices} dispositivos (números de WhatsApp), y puede enviar hasta ${b.daily_messages} mensajes en cualquier período de 24 horas (un mensaje que supere ese número no se envía). ¿Necesitas más? Cada ampliación es un pago <b>único</b> de $${price} (no es una suscripción) y puedes comprarla todas las veces que quieras:`,
            addon,
            footnote: "Los precios están en dólares estadounidenses (USD). Dodo Payments procesa los pagos.",
            start: "Empezar gratis",
        },
        privacy: { title: "Política de privacidad", description: "Qué datos recopila berta.co, cómo se usan, quién más los trata, cuánto tiempo se conservan y cómo eliminarlos." },
        terms: { title: "Términos del servicio", description: "Los términos del servicio de berta.co: el servicio, tus responsabilidades, créditos y pagos, suspensión y responsabilidad." },
    },

    dash: {
        onboarding: {
            deviceName: "Mi teléfono",
            progress: (n, total) => `Paso ${n} de ${total}`,
            dummyNotice: "Vista previa: no se guarda nada y no se envía ningún mensaje.",
            dummyTitle: "Configuración de Berta",
            dummyDoneTitle: "Fin de la vista previa",
            dummyDoneBody: "Ese fue todo el proceso de inicio. No se guardó nada y no se envió ningún mensaje.",
            dummyRestart: "Reiniciar",
            pair: {
                title: "Conecta tu WhatsApp",
                lead: "berta.co envía tus mensajes desde tu propio número de WhatsApp, como lo hace WhatsApp Web.",
                trust: ["Tus chats de WhatsApp nunca se guardan", "Solo se envía lo que tú configuras", "Desconecta cuando quieras, aquí o en WhatsApp, en Dispositivos vinculados"],
                trustTitle: "Antes de conectar",
                recurring: "Mensajes recurrentes fáciles: configúralo una vez",
                recurringExamples: ["🎂 El cumpleaños de mamá, cada año", "⏰ Un recordatorio, cada semana"],
                worksWith: "Funciona con tu asistente de IA",
                continue: "Continuar",
                phoneLabel: "Tu número de WhatsApp, con el código de país",
                phonePlaceholder: "+52 55 1234 5678",
                getCode: "Obtener un código de vinculación",
                gettingCode: "Obteniendo tu código…",
                codeTitle: "Escribe este código en WhatsApp",
                codeStep: "Toca **Vincular con el número de teléfono** y escribe el código",
                codeWarning: "Escríbelo solo en tu propio teléfono. Nunca se lo envíes a nadie.",
                waiting: "Esperando a WhatsApp…",
                newCode: "Obtener un código nuevo",
                expired: "Este código ya no es válido. Obtén uno nuevo.",
                qrTitle: "Escanea este código QR desde WhatsApp",
                useQr: "Mejor escanear un código QR",
                useCode: "Mejor usar un código de vinculación",
                skip: "Omitir por ahora",
                required: "Berta solo puede enviar tus mensajes desde tu propio WhatsApp, así que la configuración termina cuando está conectado. Toma un minuto y puedes desconectarlo cuando quieras.",
                retry: "Intentar de nuevo",
                errors: {
                    invalid: "Escribe tu número con el código de país, por ejemplo +52 55 1234 5678.",
                    rate: "Se pidieron demasiados códigos para este número. Inténtalo en una hora.",
                    busy: "Ya hay otra vinculación en curso. Inténtalo en un minuto.",
                    full: "Hay demasiadas personas vinculando ahora. Inténtalo en un minuto.",
                    limit: "Hay demasiadas vinculaciones en curso. Inténtalo en un minuto.",
                    already_paired: "Este dispositivo ya está vinculado.",
                    terms: "Primero acepta los términos del servicio y luego inténtalo de nuevo.",
                    pairing_failed: "WhatsApp no dio un código. Revisa el número e inténtalo de nuevo.",
                    unavailable: "No se puede conectar con WhatsApp ahora. Inténtalo en un minuto.",
                    not_found: "Algo salió mal. Vuelve a cargar la página.",
                    duplicate: "Este número de WhatsApp ya está vinculado a otro de tus dispositivos.",
                    timeout: "Se agotó el tiempo para vincular. Inténtalo de nuevo.",
                    logged_out: "WhatsApp rechazó la vinculación. Inténtalo de nuevo.",
                    internal: "Algo salió mal. Inténtalo de nuevo.",
                    no_start: "No se pudo iniciar la vinculación. Inténtalo en un minuto.",
                },
            },
            skipReason: {
                title: "¿Por qué omitir?",
                lead: "Berta no puede funcionar sin un WhatsApp conectado, así que lo conectarás a continuación. Cuéntanos qué te frenó, nos ayuda.",
                reasons: {
                    no_phone: "No tengo mi teléfono a mano",
                    not_sure: "No estoy seguro de que sea seguro o de qué hace",
                    later: "Solo quiero mirar primero",
                    privacy: "No quiero conectar mi WhatsApp",
                    other: "Otro motivo",
                },
                otherPlaceholder: "Cuéntanos más (opcional)",
                continue: "Continuar",
                failed: "No se pudo guardar tu respuesta. Inténtalo de nuevo.",
            },
            questionnaire: {
                title: "Unas preguntas rápidas",
                lead: "Nos ayudan a mejorar berta.co para ti.",
                chooseAll: "Elige todas las que correspondan.",
                back: "Atrás",
                position: (n, of) => `Pregunta ${n} de ${of}`,
                continue: "Continuar",
                invalid: "Responde todas las preguntas.",
                failed: "No se pudieron guardar tus respuestas. Inténtalo de nuevo.",
                computerTip: "Consejo: conectar WhatsApp es más fácil en una computadora. Abre berta.co allí, inicia sesión con la misma cuenta de Google y escanea un código con tu teléfono. También puedes seguir aquí.",
            },
            greeting: {
                title: "Tu primera felicitación",
                message: "Mensaje",
                skip: "Saltar al panel",
                occasionTitle: "¿Qué te gustaría enviar?",
                suggested: "Sugerido para ti",
                templateTitle: "Elige una felicitación",
                contactTitle: "¿Para quién es?",
                addContact: "Añadir un contacto",
                google: "Importar desde Google",
                pickContact: "Elige un contacto",
                firstName: "Nombre",
                lastName: "Apellido (opcional)",
                phone: "Teléfono, con código de país",
                add: "Añadir",
                whenTitle: "¿Cuándo se envía?",
                birthday: "Su cumpleaños",
                month: "Mes",
                day: "Día",
                time: "Hora",
                yearly: "Se envía cada año desde tu propio WhatsApp. Puedes cambiarlo o cancelarlo cuando quieras.",
                schedule: "Programar felicitación",
                scheduled: "¡Programado!",
                continue: "Continuar",
                next: "Siguiente",
                back: "Atrás",
                toGroup: "Un grupo de WhatsApp",
                toPerson: "Contactos",
                pickGroup: "Elige tus grupos",
                pickSeveral: "Marca uno o varios.",
                loadingGroups: "Cargando tus grupos…",
                groupLimit: (n) => `Puedes elegir hasta ${n} grupos.`,
                noGroups: "No tienes grupos en los que puedas escribir. Elige una persona.",
                allImported: (n) => `Los ${n} contactos importados la recibirán, cada uno con su nombre.`,
                scheduledCount: (n, group) => `${n} felicitaciones, una para cada ${group ? "grupo" : "persona"}.`,
                fewCredits: (n) => `Te quedan ${n} mensajes, menos de los necesarios.`,
                goesOut: (date, time) => `Sale el ${date} a las ${time}, y cada año después.`,
                occasions: { christmas: "Navidad", newyear: "Año Nuevo", birthday: "Cumpleaños" },
                errors: { too_soon: "Tus grupos se acaban de cargar. Espera un momento e inténtalo de nuevo.", whatsapp_unavailable: "No se puede conectar con WhatsApp ahora. Inténtalo en un minuto.", invalid: "Revisa los datos e inténtalo de nuevo.", duplicate: "Este número ya está en tus contactos: elígelo arriba.", limit: "Has llegado al límite de contactos o programaciones.", unavailable: "Algo salió mal. Inténtalo de nuevo." },
                templates: {
                    christmas_tree: { name: "Árbol de Navidad", body: "¡Feliz Navidad, {{first_name}}! 🎄 Que pases unas fiestas preciosas.", groupBody: "¡Feliz Navidad a todos! 🎄 Que pasen unas fiestas preciosas." },
                    christmas_snow: { name: "Nieve de Navidad", body: "{{first_name}}, ¡feliz Navidad! ⛄ Que tu día esté lleno de alegría y de la gente que quieres.", groupBody: "¡Feliz Navidad! ⛄ Que el día esté lleno de alegría y de la gente que quieren." },
                    newyear_fireworks: { name: "Fuegos de Año Nuevo", body: "¡Feliz Año Nuevo, {{first_name}}! 🎆 Que sea tu mejor año.", groupBody: "¡Feliz Año Nuevo a todos! 🎆 Que sea el mejor año." },
                    newyear_toast: { name: "Brindis de Año Nuevo", body: "¡Brindo por el año nuevo, {{first_name}}! 🥂 Te deseo salud, felicidad y buenas sorpresas.", groupBody: "¡Brindo por el año nuevo! 🥂 Salud, felicidad y buenas sorpresas para todos." },
                    birthday_cake: { name: "Tarta de cumpleaños", body: "¡Feliz cumpleaños, {{first_name}}! 🎂 Que tengas un día genial y un año aún mejor.", groupBody: "¿Quién cumple años hoy? 🎂 Pista: alguien de este grupo." },
                    birthday_balloons: { name: "Globos de cumpleaños", body: "{{first_name}}, ¡felicidades! 🎈 Me acuerdo de ti y te deseo lo mejor.", groupBody: "¡Adivinen quién cumple años hoy! 🎈" },
                },
            },
            test: {
                title: "Envía un mensaje de prueba",
                lead: (phone) => (phone ? `Te enviaremos un mensaje corto desde tu WhatsApp a ti mismo (+${phone}). Nadie más lo ve.` : "Te enviaremos un mensaje corto desde tu WhatsApp a ti mismo. Nadie más lo ve."),
                send: "Enviar mensaje de prueba",
                sending: "Enviando…",
                sent: "¡Enviado! Revisa WhatsApp",
                continue: "Ir al panel",
                retry: "Intentar de nuevo",
                skip: "Omitir por ahora",
                skipHint: "Puedes enviar un mensaje de prueba más tarde, desde la lista de tus dispositivos.",
                errors: {
                    too_soon: "Espera medio minuto antes de enviar otro.",
                    device_not_paired: "Tu WhatsApp ya no está vinculado. Vincúlalo de nuevo.",
                    send_failed: "No se pudo enviar. Asegúrate de que tu teléfono esté en línea e inténtalo de nuevo.",
                    unavailable: "No se pudo enviar. Inténtalo en un minuto.",
                    not_failed: "Primero envía un mensaje de prueba.",
                },
            },
        },
        tabs: { connections: "Conexiones", setup: "Configuración", contacts: "Contactos", groups: "Grupos", templates: "Plantillas", scheduling: "Programación", queue: "Cola", analytics: "Estadísticas", usage: "Uso", referral: "Invita a un amigo" },
        signOut: "Cerrar sesión",
        lowCredits: "Quedan pocos créditos",
        status: {
            aria: "Uso",
            messages: "Mensajes",
            daily_messages: "últimas 24 horas",
            contacts: "contactos",
            groups: "grupos",
            templates: "plantillas",
            schedules: "programaciones",
            devices: "dispositivos",
            messagesTitle: (s, a) => `${s} de ${a} mensajes enviados`,
            usedTitle: (u, m) => `${u} de ${m} en uso`,
        },
        confirm: { title: "¿Seguro?" },
        footerNotice: { text: "Tus mensajes terminan con \"berta.co\". Cualquier compra, de créditos o de una ampliación, lo quita para siempre.", buy: "Ver opciones" },
        live: {
            prompt: "¿Quieres que esta página se actualice sola? Las actualizaciones en vivo necesitan el permiso de tu navegador para recibir notificaciones. Haz clic en Activar y tu navegador te lo preguntará.",
            blocked: "Las notificaciones están bloqueadas para este sitio, así que las actualizaciones en vivo están desactivadas y tienes que recargar para ver los cambios. Permite las notificaciones de berta.co en la configuración del sitio de tu navegador y recarga.",
            enable: "Activar actualizaciones en vivo",
            toggleTitle: "Mantén este panel actualizado sin recargar",
            on: "En vivo: activado",
            off: "Activar actualizaciones en vivo",
            notSupported: "En vivo: no compatible",
            blockedInBrowser: "En vivo: bloqueado en el navegador",
            notSetUp: "En vivo: aún sin configurar",
            failed: "En vivo: falló, reintentar",
        },
        contacts: {
            empty: "Todavía no hay contactos.",
            male: "Masculino",
            female: "Femenino",
            gender: "Género",
            firstName: "Nombre",
            lastName: "Apellido",
            phone: "Teléfono",
            phonePlaceholder: "Teléfono, p. ej. +525512345678",
            newTitle: "Nuevo contacto",
            duplicate: "Ya existe un contacto con este número de teléfono.",
            limit: "Llegaste al límite de contactos.",
            invalid: "Revisa el nombre y el número de teléfono (formato internacional, p. ej. +525512345678).",
            deleteConfirm: (name) => `¿Eliminar "${name}"? También se eliminarán su cumpleaños y sus mensajes programados. Esto no se puede deshacer.`,
            importGoogle: "Importar de Google",
            importGoogleTitle: "Agrega los contactos de Google que tengan número de teléfono (solo lectura, solo se guardan los contactos que elijas)",
            googleImported: (created, skipped) => `${plural(created, "Se importó", "Se importaron")} ${count(created, "contacto", "contactos")} de Google.${skipped ? ` Se ${plural(skipped, "omitió", "omitieron")} ${skipped} (sin número de teléfono, con un número no válido o ya agregados).` : ""}`,
            googleTooMany: (found, room) => `No se importó nada: tus contactos de Google incluyen ${count(found, "contacto nuevo", "contactos nuevos")} con número de teléfono, pero en tu límite de contactos solo ${plural(room, "cabe", "caben")} ${room} más. Elimina algunos contactos o compra más espacio e inténtalo de nuevo.`,
            googleDenied: "No se concedió acceso a tus contactos de Google.",
            googleFailed: "La importación desde Google falló. Inténtalo más tarde.",
            pickTitle: "Elige los contactos que importar",
            pickIntro: "Da a berta.co acceso de solo lectura a tus contactos de Google y elige cuáles importar.",
            pickConnect: "Continuar con Google",
            pickNothingNew: "No se encontraron contactos nuevos con número de teléfono en tus contactos de Google.",
            pickLead: n => `Se encontraron ${n} ${n === 1 ? "contacto nuevo" : "contactos nuevos"} con número de teléfono en tus contactos de Google. Elige los que quieres añadir.`,
            pickFilter: "Filtrar por nombre o teléfono",
            pickCount: "{n} seleccionados, caben {room} más",
            pickOver: "Demasiados: en tu límite de contactos solo caben {room} más. Quita {over}.",
            pickImport: "Importar seleccionados",
            pickNoMatch: "Ningún contacto coincide.",
            pickDone: "Listo. Puedes cerrar esta pestaña.",
        },
        groups: {
            empty: "Todavía no importaste ningún grupo.",
            import: "Importar grupos",
            importNote: (n) => `Trae los grupos de tu número de WhatsApp para que elijas cuáles agregar. Cada consulta cuesta ${creditCount(n)}.`,
            device: "Dispositivo",
            fetching: "Trayendo tus grupos desde WhatsApp...",
            foundTitle: (d) => `Grupos de ${d}`,
            done: "Listo",
            noneFound: "Este número no está en ningún grupo.",
            adminsOnly: "Solo los administradores pueden enviar",
            added: "Agregado",
            update: "Actualizar",
            limit: "Alcanzaste el límite de grupos.",
            noCredits: "Te quedaste sin créditos.",
            tooSoon: "Los grupos de este dispositivo se consultaron hace un momento. Espera medio minuto e inténtalo de nuevo.",
            unavailable: "No se pudo acceder a WhatsApp desde este dispositivo. No se usó ningún crédito. Inténtalo más tarde.",
            notPaired: "Este dispositivo no está vinculado. Vincúlalo en la pestaña Configuración e inténtalo de nuevo.",
            expired: "Esta lista está desactualizada. Presiona Listo y vuelve a importar.",
            deleteConfirm: (name) => `¿Quitar "${name}"? Se eliminarán los mensajes programados para este grupo. El grupo de WhatsApp no se modifica. Esta acción no se puede deshacer.`,
        },
        templates: {
            language: "Idioma del mensaje",
            empty: "Todavía no hay plantillas.",
            limit: "Llegaste al límite de plantillas.",
            invalid: `Escribe un nombre (máx. ${TEMPLATE_NAME_MAX}) y un mensaje de hasta ${MESSAGE_MAX} caracteres, contando cada variable de nombre como el nombre más largo posible.`,
            label: "Nombre",
            message: "Mensaje",
            labelPlaceholder: "Nombre, p. ej. Felicitación de cumpleaños",
            bodyPlaceholder: "Texto del mensaje. Variables: {{first_name}}, {{full_name}}.",
            newTitle: "Nueva plantilla",
            addImage: "Agregar imagen",
            replaceImage: "Cambiar imagen",
            removeImage: "Quitar imagen",
            uploading: "Subiendo…",
            imageSaved: "Imagen guardada",
            imageRemoved: "Imagen eliminada",
            imageErrors: {
                too_big: `El archivo de la imagen es demasiado pesado. Usa uno de hasta ${IMAGE_MAX_BYTES / 1_000_000} MB.`,
                format: "Solo se pueden usar imágenes JPEG, PNG, WebP y AVIF.",
                dimensions: `La imagen es demasiado grande: hasta ${IMAGE_MAX_SIDE} × ${IMAGE_MAX_SIDE} píxeles. Redúcela e inténtalo de nuevo.`,
                invalid: "No pudimos leer este archivo como imagen. Prueba con otro.",
                upload: "No se pudo subir la imagen. Revisa tu conexión e inténtalo de nuevo.",
            },
            counterNote: (nameMax) => `Caracteres usados. {{first_name}} cuenta como ${nameMax} (el nombre más largo posible) y {{full_name}}, como el doble más un espacio.`,
            deleteConfirm: (name) => `¿Eliminar "${name}"? También se eliminarán los mensajes programados que la usan. Esto no se puede deshacer.`,
            placeholders: "Variables",
            fullName: "Nombre completo, p. ej. Ana López",
            firstName: "Nombre, p. ej. Ana",
            unknownPlaceholder: "Las únicas variables que se pueden usar son {{first_name}} y {{full_name}}.",
            placeholdersNote: "Se reemplazan con el nombre del contacto al enviar el mensaje. En un mensaje a un grupo, ambas son el nombre del grupo.",
            sendTest: "Probar",
            testTitle: (name) => `Prueba: "${name}"`,
            testDevice: "Desde el dispositivo",
            testFirstName: "Nombre",
            testLastName: "Apellido",
            testSubmit: "Enviármelo",
            testEmpty: "El mensaje está vacío. Agrega un apellido o edita la plantilla.",
        },
        scheduling: {
            newTitle: "Nueva programación",
            needMore: "Para programar un mensaje primero necesitas un dispositivo vinculado, una plantilla y un contacto o un grupo.",
            sendTo: "Enviar a",
            group: "Grupo",
            needContact: "Primero agrega un contacto en la pestaña Contactos.",
            needGroup: "Primero importa un grupo en la pestaña Grupos.",
            notPaired: "Este dispositivo no está vinculado. Vincúlalo en la pestaña Configuración e inténtalo de nuevo.",
            titlePlaceholder: "Título, p. ej. Cumpleaños de Ana",
            title: "Título",
            template: "Plantilla",
            contact: "Contacto",
            device: "Dispositivo",
            date: "Fecha",
            time: "Hora",
            repeat: "Repetición",
            every: "Cada",
            unit: (r, n) => (r === "once" ? "Una vez" : { daily: ["día", "días"], weekly: ["semana", "semanas"], monthly: ["mes", "meses"], yearly: ["año", "años"] }[r][n === 1 ? 0 : 1]!),
            when: "Cuándo",
            count: "Veces",
            month: "Mes",
            weekday: "Día de la semana",
            dayOfMonth: "Día del mes",
            which: "Qué día",
            patterns: { day: "El día", first: "El primer", second: "El segundo", third: "El tercer", fourth: "El cuarto", last: "El último" },
            ordinalAfterWeekday: false,
            lastDay: "Último día",
            skipsMonths: (d) => `Se omiten los meses sin día ${d}.`,
            leapOnly: "Solo se envía en años bisiestos.",
            firstMessage: "Primer mensaje",
            previewErrors: { incomplete: "Elige una fecha y una hora.", numbers: "El intervalo y las veces deben ser números enteros, 1 o más.", past: "Esa hora ya pasó. Elige una posterior." },
            legend: "El color de la tarjeta indica cada cuánto se repite",
            repeats: { once: "No se repite", hourly: "Cada hora", daily: "Cada día", weekly: "Cada semana", monthly: "Cada mes", yearly: "Cada año" },
            empty: "Todavía no hay programaciones.",
            limit: "Llegaste al límite de programaciones.",
            invalid: "Revisa los campos. El inicio debe tener una fecha en el futuro.",
            notFound: "El dispositivo, el contacto o la plantilla ya no existen.",
            done: "Finalizada",
            removalLink: "Agregar un enlace de baja al final del mensaje",
            removalLinkNote: "El destinatario puede usarlo para dejar de recibir tus mensajes para siempre: cuando lo confirme, no podrás volver a enviar a ese número.",
            optedOut: "El destinatario pidió no recibir más tus mensajes, así que esta programación no se puede reanudar.",
            recipientOptedOut: "Este destinatario pidió no recibir más tus mensajes.",
            timingLocked: "Estas fechas no se pueden cambiar aquí y se mantienen igual. Puedes cambiar todo lo demás.",
            countRestarts: "Al guardar las nuevas fechas, la cuenta empieza de nuevo.",
            describe: (rrule, dtstart, fallback) => {
                const r = parseRule(rrule)
                const { date, time } = splitStart(dtstart)
                if (r.count === 1) return `Una vez, el ${date} ${at(time)}`
                if (!r.simple) return fallback
                const n = names("es")
                const every = (unit: string, units: string) => (r.interval === 1 ? `Cada ${unit}` : `Cada ${r.interval} ${units}`)
                const of = r.freq === "YEARLY" ? ` de ${r.bymonth.map(n.month).join("")}` : ""
                // The weekdays are all masculine in Spanish: "el primer lunes", "el tercer domingo".
                const nth = r.nth && `${({ 1: "primer", 2: "segundo", 3: "tercer", 4: "cuarto", [-1]: "último" } as Record<number, string>)[r.nth.ordinal]} ${n.weekday(r.nth.day)}`
                const end = `${r.until ? `, hasta el ${r.until}` : ""}${r.count ? `, ${r.count} veces` : ""}`
                if (r.freq === "HOURLY") return `${every("hora", "horas")}, a partir del ${date} ${at(time)}${end}`
                const days = (d: number[]) => (d.length === 1 ? `el día ${d[0]}` : `los días ${list(d.map(String))}`)
                let what: string
                if (nth || r.lastDay) what = `${r.freq === "YEARLY" ? every("año", "años") : every("mes", "meses")} el ${nth ?? "último día"}${of}`
                else if (r.freq === "DAILY") what = every("día", "días")
                else if (r.freq === "WEEKLY") what = `${every("semana", "semanas")}${r.byday.length ? ` ${list(r.byday.map((d) => `el ${n.weekday(d)}`))}` : ""}`
                else if (r.freq === "MONTHLY") what = `${every("mes", "meses")}${r.bymonthday.length ? ` ${days(r.bymonthday)}` : ""}`
                else {
                    const months = list(r.bymonth.map(n.month))
                    const when = !r.bymonth.length ? "" : !r.bymonthday.length ? ` en ${months}` : r.bymonthday.length === 1 ? ` el ${r.bymonthday[0]} de ${months}` : ` ${days(r.bymonthday)} de ${months}`
                    what = `${every("año", "años")}${when}`
                }
                return `${what} ${at(time)}, a partir del ${date}${end}`
            },
        },
        queue: { nothing: "No hay envíos pendientes.", loadingMore: "Cargando más…", today: "Hoy", week: "Esta semana", month: "Este mes", later: "Más adelante" },
        analytics: {
            lastDays: (n) => `Últimos ${n} días`,
            sent: "Mensajes enviados",
            failed: "Mensajes fallidos",
            countNote: "Cada mensaje cuenta una vez, y uno perdido cuenta como fallido. No se cuentan los mensajes de programaciones, contactos, plantillas y dispositivos eliminados.",
            optOuts: "Bajas",
            optOutsTotal: "Destinatarios que se dieron de baja",
            noOptOuts: "Nadie se ha dado de baja. Los destinatarios solo pueden hacerlo desde mensajes que incluyan el enlace de baja (una opción del formulario de nueva programación).",
            phone: "Teléfono",
            recent: "Mensajes recientes",
            nothingSent: "Todavía no se ha enviado nada.",
            time: "Hora",
            title: "Título",
            contact: "Contacto",
            status: "Estado",
            statuses: { sent: "Enviado", failed: "Fallido", missed: "Perdido" },
        },
        referral: {
            intro: (n) => `Invita a tus amigos a berta.co. Por cada amigo que se registre con tu enlace y vincule un número de WhatsApp, recibes ${n} créditos gratis. No hay límite de amigos que puedes invitar.`,
            locked: "Invitar amigos se abre cuando ya hayas enviado un mensaje. Envía uno y vuelve por tu enlace.",
            link: "Tu enlace de invitación",
            friends: "Tus amigos",
            none: "Aún no hay amigos. Comparte tu enlace para empezar.",
            summary: (signedUp, paired, credits) => `${signedUp} registrados · ${paired} con dispositivo vinculado · ${credits} créditos ganados`,
            friend: "Amigo",
            status: "Estado",
            signedUp: "Registro",
            statuses: { signed_up: "Registrado", paired: "Vinculó un dispositivo" },
            latest: (n) => `Se muestran los últimos ${n}.`,
        },
        usage: {
            credits: "Créditos",
            creditsLeft: (n) => plural(n, "crédito disponible", "créditos disponibles"),
            sentSoFar: (n) => `${count(n, "mensaje enviado", "mensajes enviados")} hasta ahora`,
            runwayHeadline: (d) => (d < 1 ? "Tienes créditos para menos de un día." : `Tienes créditos para ${count(Math.round(d), "día más, aproximadamente", "días más, aproximadamente")}.`),
            runwayNote: (sent) => `Una estimación basada en ${plural(sent, "el mensaje que enviaste", `los ${sent} mensajes que enviaste`)} en los últimos 30 días. Tu uso real puede ser distinto.`,
            noRunway: "Envía algunos mensajes y calcularemos cuánto te durarán los créditos.",
            outOfCredits: "Te quedaste sin créditos: tus programaciones están en pausa. Agrega créditos y luego reanúdalas en la pestaña Programación.",
            runningLow: (n) => `Quedan pocos (${n} o menos).`,
            pack: (n) => `${n} créditos`,
            buy: "Comprar",
            purchaseHistory: "Historial de compras",
            noPurchases: "Todavía no hay compras.",
            date: "Fecha",
            details: "Detalles",
            addon,
            buyCredits: "Créditos",
            lifetime: "Ampliaciones de por vida (pago único)",
            oneTime: "Un pago único, no una suscripción: pagas una vez y es tuya para siempre. Cada compra aumenta ese límite de forma permanente y puedes comprar todas las que necesites. No se te vuelve a cobrar.",
            payOk: "Recibimos tu pago. ¡Gracias! Las programaciones en pausa siguen así hasta que las reanudes en la pestaña Programación.",
            payUnconfirmed: "Todavía no pudimos confirmar el pago. Si se te cobró, tu compra aparecerá en breve.",
            checkoutFailed: "Algo salió mal con el pago. Inténtalo de nuevo.",
            openingCheckout: "Abriendo el pago…",
            checkoutUnavailable: "No se pudo iniciar el pago. Inténtalo más tarde.",
            sources: { free: "gratis", purchase: "compra", gift: "regalo", refund: "reembolso", groups: "importación de grupos", referral: "invitación" },
        },
        devices: {
            paired: "Vinculados",
            unpaired: "Sin vincular",
            listTitle: "Dispositivos",
            none: "Todavía no hay dispositivos.",
            notPairedYet: "Aún sin vincular",
            name: "Nombre del dispositivo",
            clickToRename: "Haz clic para cambiar el nombre",
            pair: "Vincular",
            pairAgain: "Volver a vincular",
            testButton: "Enviar mensaje de prueba",
            testSending: "Enviando…",
            testSent: "¡Enviado! Revisa WhatsApp",
            testTooSoon: "Espera un momento antes de enviar otro.",
            testNotPaired: "Este dispositivo ya no está vinculado. Vincúlalo de nuevo.",
            testFailed: "No se pudo enviar. ¿Está funcionando el servicio de envío y el teléfono tiene conexión?",
            testMessage: (deviceName) =>
                [
                    `✅ ¡Tu dispositivo "${deviceName}" funciona! Este mensaje salió de tu número hacia ti, así que nadie más lo vio.`,
                    "",
                    "Así empiezas:",
                    "👥 Agrega contactos: https://berta.co/dash",
                    "✍️ Escribe una plantilla: con {{first_name}} suena personal",
                    "📅 Prográmala: repite cada año para los cumpleaños y olvídate",
                    "",
                    "¿Te atascaste? La guía es corta: https://berta.co/es/guide",
                    "Deja el teléfono conectado de vez en cuando para que WhatsApp mantenga vinculado este dispositivo 🎉",
                ].join("\n"),
            namePlaceholder: "Nombre del dispositivo, p. ej. Mi teléfono",
            limit: "Llegaste al límite de dispositivos.",
            invalid: `Escribe un nombre para el dispositivo (máx. ${DEVICE_NAME_MAX} caracteres).`,
            deleteConfirm: (name, n) => `¿Eliminar "${name}"? También ${plural(n, "se eliminará", "se eliminarán")} ${count(n, "mensaje programado", "mensajes programados")} de este dispositivo. Esto no se puede deshacer.`,
        },
        crash: {
            title: "Algo salió mal",
            text: "Cuéntanos qué estabas haciendo para que podamos arreglarlo. Los comentarios son públicos y anónimos: no incluyas nombres, números ni otros datos personales.",
            placeholder: "¿Qué estabas haciendo?",
            sent: "Gracias. Puedes verlo, o eliminarlo, en la página de comentarios.",
            failed: "No se pudo enviar. Inténtalo más tarde.",
        },
        pairing: {
            title: (name) => (name ? `Vincular “${name}”` : "Vincular dispositivo"),
            connecting: "Conectando…",
            waiting: "Esperando el escaneo…",
            paired: "¡Vinculado!",
            noStart: "No se pudo iniciar la vinculación. ¿Está funcionando el servicio de envío?",
            noCamera: "Escanea desde WhatsApp, no con la app Cámara.",
            steps: [
                "Abre WhatsApp en tu teléfono",
                "Toca **Menú** {menu} en Android o **Configuración** {settings} en iPhone",
                "Toca **Dispositivos vinculados** y luego **Vincular un dispositivo**",
                "Apunta tu teléfono a esta pantalla para capturar el código QR",
            ],
            errors: {
                timeout: "Se agotó el tiempo para vincular. Cierra esta ventana e inténtalo de nuevo.",
                logged_out: "WhatsApp rechazó la vinculación. Inténtalo de nuevo.",
                limit: "Hay demasiadas vinculaciones en curso. Inténtalo en un minuto.",
                duplicate: "Este número de WhatsApp ya está vinculado a otro de tus dispositivos.",
                internal: "Algo salió mal. Inténtalo de nuevo.",
            },
        },
        settings: {
            timezone: "Zona horaria",
            couldNotSave: "No se pudo guardar",
            mcp: "Conexiones",
            claudeCodeRun: "Ejecuta este comando en tu terminal:",
            claudeCodeAuth: "Luego, en Claude Code, escribe /mcp, elige berta y autentícate. Se abre tu navegador: inicia sesión con Google y aprueba.",
            otherApps: "Otras apps",
            mcpLead: "Usa esta URL para conectar ChatGPT o Gemini:",
            guideLink: "Ver instrucciones",
            apps: "Apps conectadas",
            noApps: "No hay apps conectadas.",
            disconnect: "Desconectar",
            disconnectConfirm: (name) => `¿Desconectar ${name}? Perderá el acceso de inmediato.`,
            language: "Idioma",
        },
    },

    sampleName: { first_name: "Sofía", last_name: "García" },

    welcome: {
        name: "Bienvenida",
        body: ["¡Hola, {{first_name}}! 👋", "", "Este mensaje se programó con berta.co.", "{{first_name}} y {{full_name}} se completan con los datos de cada contacto, así que una sola plantilla sirve para todos."].join("\n"),
    },
}
