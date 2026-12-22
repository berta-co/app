// Brazilian Portuguese, "você". Glossary: device = dispositivo, contact = contato, template = modelo, schedule = agendamento,
// credit = crédito, pair = conectar (WhatsApp's own word: "Dispositivos conectados"), dashboard = painel, removal link =
// link de descadastro, opt-out = descadastro, log in = entrar, queue = fila, usage = uso, computer = computador, phone =
// celular. ChatGPT's and Claude's menu names stay in English.
import type { Resource, Translation } from "./index"
import { names, parseRule, splitStart } from "./rrule-text"
import { ADDON, BASE, CONTACT_NAME_MAX, DEVICE_NAME_MAX, FEEDBACK_MAX, FREE_CREDITS, GROUPS_FETCH_CREDITS, IMAGE_MAX_BYTES, IMAGE_MAX_SIDE, MESSAGE_MAX, PAIR_CODES_PER_NUMBER_PER_HOUR, PAIR_TIMEOUT_MS, REFERRAL_CREDITS, RUN_LATE_MS, TEMPLATE_NAME_MAX } from "../limits"

// The counts here never reach a million, where Portuguese would need its third plural form ("de créditos"). Zero reads as plural.
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)
const count = (n: number, one: string, many: string) => `${n} ${plural(n, one, many)}`

/** How long after its time a message may still be sent. */
const late = count(RUN_LATE_MS / 3600_000, "hora", "horas")
const creditCount = (n: number) => count(n, "crédito", "créditos")
const eta = (days: number) => {
    if (days < 1) return "menos de um dia"
    const n = Math.round(days)
    return n === 1 ? "cerca de um dia" : `cerca de ${n} dias`
}

const RESOURCES: Record<Exclude<Resource, "daily_messages">, [string, string]> = {
    contacts: ["contato", "contatos"],
    groups: ["grupo", "grupos"],
    templates: ["modelo", "modelos"],
    schedules: ["agendamento", "agendamentos"],
    devices: ["dispositivo", "dispositivos"],
}
const UNITS = { daily: ["dia", "dias"], weekly: ["semana", "semanas"], monthly: ["mês", "meses"], yearly: ["ano", "anos"] } satisfies Record<string, [string, string]>
const addon = (r: Resource, n: number) => (r === "daily_messages" ? `+${n} mensagens a cada 24 horas` : `+${count(n, ...RESOURCES[r])}`)

/** "às 09:00", but "à 01:00". */
const at = (time: string) => `${time.startsWith("01:") ? "à" : "às"} ${time}`
const list = (items: string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} e ${items.at(-1)}`)

export const pt: Translation = {
    lang: "pt",
    dir: "ltr",
    locale: "pt-BR",
    name: "Português",
    pageTitle: (page) => `${page} — berta.co`,

    emails: {
        tagline: "Agende mensagens no WhatsApp",
        welcome: {
            footer: "Você recebeu este e-mail porque se cadastrou no berta.co.",
            active: {
                subject: "Boas-vindas ao berta.co",
                title: "Boas-vindas ao berta.co",
                body: "Sua conta está pronta. Conecte seu número do WhatsApp, adicione um contato e agende sua primeira mensagem.",
                setup: "Configure pelo celular ou por um computador: no celular você digita um código no WhatsApp, no computador você escaneia um código QR.",
                cta: "Abrir o painel",
            },
            waitlisted: {
                subject: "berta.co: você está na lista de espera",
                title: "Você está na lista de espera",
                body: "Obrigado por se cadastrar. Estamos liberando o acesso aos poucos e, quando abrir uma vaga, enviaremos por e-mail um botão que ativa sua conta.",
                setup: "Quando isso acontecer, você poderá configurar pelo celular ou por um computador.",
                cta: "Ver minha situação",
            },
        },
        runway: {
            subject: (days) => `berta.co: seus créditos vão acabar em ${eta(days)}`,
            title: (days) => `Seus créditos vão acabar em ${eta(days)}`,
            preview: (credits, days) => `No ritmo atual, ${creditCount(credits)} ${plural(credits, "dura", "duram")} ${eta(days)}.`,
            text: (credits, days) => `No ritmo dos últimos 30 dias, ${plural(credits, "seu", "seus")} ${creditCount(credits)} ${plural(credits, "vai", "vão")} acabar em ${eta(days)}. Cada mensagem enviada usa um crédito.\n\nCompre mais créditos no painel`,
            body: (credits, days, b) => ["Você tem ", b(creditCount(credits)), ". No ritmo dos últimos 30 dias, isso dura ", b(eta(days)), "."],
            warning: "Quando os créditos acabam, todos os seus agendamentos são pausados. Recarregue agora para que aniversários e lembretes continuem saindo na hora. Os créditos não expiram.",
            cta: "Comprar mais créditos",
            footer: "Fazemos essa estimativa com base nas mensagens enviadas nos últimos 30 dias e avisamos cerca de 30, 7 e 2 dias antes de os créditos acabarem.",
        },
        outOfCredits: {
            subject: "berta.co: seus créditos acabaram e os agendamentos foram pausados",
            title: "Seus créditos acabaram",
            preview: "Seus créditos acabaram: os agendamentos estão pausados.",
            text: "Os créditos da sua conta no berta.co acabaram, então todos os agendamentos foram pausados e nenhuma mensagem será enviada.\n\nAdicione créditos e depois retome os agendamentos no painel",
            body: (b) => ["Os créditos da sua conta acabaram, então ", b("todos os agendamentos foram pausados"), " e nada será enviado."],
            resume: "Adicione créditos e depois retome os agendamentos no painel. Eles não voltam sozinhos, e as mensagens perdidas durante a pausa não são enviadas depois.",
            cta: "Comprar mais créditos",
            footer: "Avisamos uma única vez quando isso acontece, até você adicionar créditos.",
        },
        loggedOut: {
            subject: (device) => `berta.co: o dispositivo "${device}" precisa ser conectado de novo`,
            title: "Conecte o dispositivo de novo",
            preview: (device) => `O WhatsApp desconectou "${device}". Conecte de novo pelo celular ou por um computador.`,
            text: (device) => `O WhatsApp desconectou seu dispositivo "${device}", então o berta.co não consegue mais enviar mensagens por ele. As mensagens agendadas neste dispositivo não são enviadas até você conectar de novo, e as perdidas não são enviadas depois.`,
            body: (device, b) => ["O WhatsApp desconectou seu dispositivo ", b(device), ", então o berta.co não consegue mais enviar mensagens por ele."],
            repair: "As mensagens agendadas neste dispositivo não são enviadas até você conectar de novo, e as perdidas não são enviadas depois. Leva poucos segundos: abra o painel no celular ou em um computador.",
            link: "Conecte de novo no painel",
            cta: "Conectar dispositivo",
            footer: "Você recebe este e-mail quando o WhatsApp desconecta um dos seus dispositivos.",
        },
        invite: {
            subject: "berta.co: abriu uma vaga",
            title: "Abriu uma vaga",
            preview: "Ative sua conta enquanto há vaga.",
            text: "Abriu uma vaga no berta.co. As vagas são de quem confirmar primeiro. Ative sua conta",
            body: (b) => ["Abriu uma vaga: você já pode ", b("ativar sua conta"), "."],
            next: "As vagas são de quem confirmar primeiro. Se acabarem, você continua na lista de espera e escreveremos de novo.",
            cta: "Ativar minha conta",
            footer: "Você recebeu este e-mail porque se cadastrou no berta.co e está na lista de espera.",
        },
        reminders: {
            footer: "Você recebe dicas de configuração porque se cadastrou no berta.co.",
            unsubscribe: "Não quero mais receber estes e-mails",
            phone: {
                subject: "Agora você pode configurar o berta.co pelo celular",
                title: "Configure pelo celular",
                body: "Até agora, para conectar o WhatsApp ao berta.co era preciso um computador. Agora você faz tudo pelo celular: pegue um código, digite no WhatsApp e agende sua primeira mensagem.",
                cta: "Configurar no meu celular",
            },
            pair: {
                subject: "Conecte seu dispositivo para começar a enviar com o berta.co",
                title: "Conecte seu dispositivo",
                body: "Sua conta está pronta, mas ainda não há um número do WhatsApp conectado. Abra o painel no celular ou em um computador. Leva um minuto.",
                cta: "Conectar dispositivo",
            },
            contacts: {
                subject: "Adicione seus contatos no berta.co",
                title: "Adicione contatos",
                body: "Seu dispositivo está conectado. Agora adicione as pessoas para quem você quer escrever: digite ou importe do Google Contatos.",
                cta: "Adicionar contatos",
            },
            schedule: {
                subject: "Agende sua primeira mensagem no berta.co",
                title: "Crie um agendamento",
                body: "Seus contatos já estão aí. Escolha um, um modelo e um horário, e o berta.co envia a mensagem por você, uma vez ou todo ano.",
                cta: "Criar um agendamento",
            },
            app: {
                subject: "Deixe seu assistente de IA agendar as mensagens",
                title: "Conecte um app",
                body: "Conecte o Claude, o ChatGPT ou outro assistente de IA ao berta.co e peça para adicionar contatos e agendar mensagens. Comece em Conexões, na aba Configuração.",
                cta: "Conectar um app",
            },
            questionnaire: {
                subject: "Responda algumas perguntas rápidas sobre o berta.co",
                title: "Algumas perguntas rápidas",
                body: "Antes de começar, conte para que você vai usar o berta.co. Responder leva menos de um minuto.",
                cta: "Responder às perguntas",
            },
            test: {
                subject: "Envie uma mensagem de teste para você no berta.co",
                title: "Envie uma mensagem de teste",
                body: "Seu dispositivo está conectado. Com um toque, o berta.co envia uma mensagem de teste para o seu próprio WhatsApp, para você ver como funciona antes de agendar qualquer coisa.",
                cta: "Enviar mensagem de teste",
            },
            referral: {
                subject: `Ganhe ${REFERRAL_CREDITS} créditos grátis por cada amigo que você trouxer para o berta.co`,
                title: "Indique um amigo",
                body: `Que bom que o berta.co está enviando suas mensagens. Conhece mais alguém que esquece aniversários? Compartilhe seu link pessoal da aba Indique um amigo: para cada amigo que se cadastrar e conectar um número do WhatsApp, você ganha ${REFERRAL_CREDITS} créditos grátis. Não há limite de amigos.`,
                cta: "Pegar meu link",
            },
        },
        surveyInvite: {
            subject: (n) => (n > 0 ? `${n} créditos grátis por um minuto do seu tempo` : "Tem um minuto?"),
            title: "Queremos ouvir você",
            body: (title, n) => `${title}\n\nLeva menos de um minuto.${n > 0 ? ` Como agradecimento, adicionamos ${n} créditos grátis à sua conta quando você responder.` : ""}`,
            cta: "Responder à pesquisa",
            footer: "Você recebeu este e-mail porque se cadastrou no berta.co.",
        },
    },

    unsubscribe: {
        title: "Preferências de e-mail",
        ask: "Quer parar de receber dicas e e-mails sobre o produto do berta.co? Os e-mails sobre sua conta, como créditos acabando ou um dispositivo desconectado, continuam sendo enviados.",
        confirm: "Cancelar inscrição",
        done: "Pronto. Você não vai mais receber dicas e e-mails sobre o produto do berta.co.",
        invalid: "Este link não é válido. Abra de novo a partir do e-mail que você recebeu.",
    },

    animations: {
        series: "Vire o filho preferido",
        part: (n) => `Parte ${["I", "II", "III"][n - 1]}`,
        outro: "Agende uma vez. Lembre sempre.",
        continued: "Continua",
        titles: { connect: "Conecte o Claude Code ao berta", schedule: "Agende os parabéns da mãe pelo Claude Code", "pair-code": "Conecte o WhatsApp ao Claude Code com um código", "pair-qr": "Conecte o WhatsApp ao Claude Code com um código QR" },
        captions: {
            install: "Apresente o berta ao Claude",
            mcp: "Digite /mcp e autentique",
            signIn: "Entre. Um botão só. Você consegue.",
            allow: "Clique em Allow",
            connected: "Conectado 🎉",
            askQr: "Peça um código QR",
            openQr: "Abra o link: um código QR novinho",
            askCode: "Peça um código de conexão",
            gotCode: "8 caracteres, só para o seu celular 🤫",
            menu: "No WhatsApp: menu, Dispositivos conectados, Conectar dispositivo",
            scan: "Apontou. Escaneou. Pronto.",
            withNumber: "Escolha “Conectar com número de telefone”",
            typeCode: "Digite o código",
            linked: "Claude Code, este é o WhatsApp 🤝",
            schedule: "Agora vire o filho preferido",
            delivered: "6 de julho, 9:00. Você está dormindo.",
        },
        prompts: {
            qr: "Conecte meu WhatsApp ao berta com um código QR",
            code: (phone) => `Conecte meu WhatsApp ${phone} ao berta com um código de conexão`,
            schedule: (message) => `O aniversário da minha mãe é 6/7. Todo ano às 9:00 envie para ela: “${message}”`,
        },
        replies: {
            connected: "O berta está conectado.",
            qr: "Abra este link e escaneie o código QR com o celular:",
            code: "Digite este código no WhatsApp:",
            linked: "Seu WhatsApp está conectado.",
            scheduled: "Pronto. Todo ano em 6 de julho às 9:00, para a Mãe.",
        },
        codeWarning: "Nunca envie para ninguém.",
        phoneNumber: "+55 11 91234-5678",
        mom: "Mãe",
        message: "Como sempre, mãe, eu nunca me esqueço de você... 🎂💐❤️",
        momReply: "Ahh, você lembrou!! 🥹❤️",
        date: "6 de julho",
        phone: {
            menu: "Menu",
            linkedDevices: "Dispositivos conectados",
            linkDevice: "Conectar dispositivo",
            scanQr: "Escanear código QR",
            withNumber: "Conectar com número de telefone",
            enterCode: "Inserir código",
            linked: "Dispositivo conectado",
            today: "Hoje",
        },
        scanWithPhone: "Escaneie com o WhatsApp",
    },
    slideshow: {
        replay: "Ver de novo",
        previous: "Passo anterior",
        next: "Próximo passo",
        step: (n) => `Passo ${n}`,
        position: (n, of) => `${n} de ${of}`,
    },
    common: {
        linkVideo: "Vídeo: como conectar um dispositivo",
        add: "Adicionar",
        adding: "Adicionando…",
        added: "Adicionado",
        save: "Salvar",
        saving: "Salvando…",
        saved: "Salvo",
        cancel: "Cancelar",
        delete: "Excluir",
        deleted: "Excluído",
        edit: "Editar",
        close: "Fechar",
        loading: "Carregando…",
        copy: "Copiar",
        copied: "Copiado ✓",
        copyFailed: "Falha ao copiar",
        connectApp: (name) => `Conectar ${name}`,
        pause: "Pausar",
        resume: "Retomar",
        paused: "Pausado",
        resumed: "Retomado",
        enable: "Ativar",
        somethingWrong: "Algo deu errado. Tente de novo.",
        sessionExpired: "Sua sessão expirou. Entre de novo.",
        dash: "Painel",
    },

    layout: {
        description: "Agende mensagens no WhatsApp: parabéns de aniversário e outras mensagens recorrentes, enviadas automaticamente.",
        product: "Produto",
        company: "Empresa",
        social: "Redes sociais",
        githubStars: "Estrelas",
        legal: "Jurídico",
        dashboard: "Painel",
        pricing: "Preços",
        guide: "Guia",
        blog: "Blog",
        about: "Sobre",
        feedback: "Feedback",
        privacy: "Privacidade",
        terms: "Termos",
        language: "Idioma",
        englishOnly: "Esta página está disponível apenas em inglês.",
    },

    notFound: {
        title: "Página não encontrada",
        body: "Não há nada neste endereço. Talvez ele tenha sido digitado errado, ou a página mudou de lugar.",
        home: "Página inicial",
    },

    home: {
        title: "Agende mensagens recorrentes no WhatsApp — berta.co",
        today: "Hoje",
        hero: "O melhor jeito de agendar mensagens no WhatsApp",
        heroSub: "Aniversários 🎂, eventos 🎉, lembretes ⏰ e muito mais…",
        worksWith: "Funciona com ",
        and: " e ",
        ownNumber: "Enviadas do seu próprio número 📱",
        freeStart: `Comece grátis hoje, ${FREE_CREDITS} mensagens por nossa conta.`,
        start: "Começar grátis",
        ownNumberAlt: "Seu próprio número de telefone",
        giftAlt: "Um presente",
        openSourceAlt: "O logo do berta.co no formato da fechadura do código aberto",
        openSourceTitle: "Somos open source 🎉",
        openSource: "Cada linha do berta.co é pública. Veja como suas mensagens são tratadas, sugira uma correção ou rode sua própria cópia.",
        starOnGithub: "Dar estrela no GitHub",
        repeatTitle: "Mensagens que se repetem 🔁",
        repeat: "Dê parabéns todo ano, envie um lembrete toda semana ou agende uma mensagem única. Cada uma sai na hora, no seu fuso horário.",
        reachTitle: "Contatos e grupos 👥",
        reach: "Escreva um modelo uma vez e cada contato recebe com o próprio nome. Grupos do WhatsApp também funcionam.",
        guideLink: "Ler o guia",
        priceTitle: "Sem assinatura 💳",
        price: "Um crédito envia uma mensagem, e os créditos não expiram.",
        pricingLink: "Ver preços",
        compareLink: "Compare formas de agendar mensagens no WhatsApp",
        howTitle: "Como funciona 🛠️",
        how: [
            "Conecte seu WhatsApp lendo um código QR, como no WhatsApp Web.",
            "Adicione seus contatos ou importe do Google.",
            "Escreva uma mensagem, escolha quando enviar e de quanto em quanto tempo repetir.",
        ],
        faqTitle: "Perguntas frequentes ❓",
        faq: [
            ["Quais mensagens podem se repetir?", "Envie uma vez, ou a cada tantos dias, semanas, meses ou anos: os parabéns todo ano, um lembrete toda semana."],
            ["Meu celular precisa ficar ligado?", "Não, o berta.co envia pelos próprios servidores. Só conecte o celular à internet de vez em quando para o WhatsApp manter a conexão."],
            ["E se uma mensagem não puder sair na hora?", `Continuamos tentando por ${late}. Depois disso ela fica como perdida, não é enviada mais tarde e não custa nada.`],
            ["É um produto oficial do WhatsApp?", "Não. O berta.co não é afiliado ao WhatsApp. Ele se conecta ao seu número como mais um dispositivo, então envie só para quem espera receber."],
        ],
    },

    removal: {
        line: (url) => `Para não receber mais estas mensagens: ${url}`,
        title: "Parar estas mensagens",
        ask: "Quer parar de receber as mensagens que este remetente envia pelo berta.co? Não é possível desfazer.",
        confirm: "Sim, parar as mensagens",
        done: "Pronto. Este remetente não pode mais enviar mensagens para você pelo berta.co.",
        invalid: "Este link não é válido. Abra de novo a partir da mensagem que você recebeu.",
    },

    login: {
        withGoogle: "Entrar com o Google",
        loggedInTitle: "Você entrou",
        closeTab: "Pode fechar esta aba.",
        continue: "Continuar no berta.co",
        dashboardPrompt: "Entre para gerenciar seus dispositivos, contatos e mensagens agendadas no WhatsApp.",
        loggedInPageTitle: "Conectado",
        inAppTitle: "Abra o berta.co no navegador",
        inAppBody: "O Google não permite fazer login de dentro do app do Facebook ou do Instagram. Escolha “Abrir no navegador” no menu deste app ou copie o endereço abaixo no Safari ou no Chrome.",
    },

    terms: {
        title: "Antes de começar",
        agree: "Ao usar este painel, você concorda com os",
        link: "Termos de Serviço",
        unofficial: "O berta.co não é um produto oficial do WhatsApp e não usa uma API oficial do WhatsApp. Não é afiliado ao WhatsApp ou à Meta, nem endossado por eles.",
        accept: "Aceitar",
        reject: "Recusar",
    },

    waitlist: {
        title: "Você está na lista de espera",
        body: "Obrigado por se cadastrar. Estamos liberando o acesso aos poucos. Quando abrir uma vaga, enviaremos por e-mail um botão que ativa sua conta; as vagas são de quem confirmar primeiro.",
        logout: "Sair",
    },

    activate: {
        title: "Ative sua conta",
        ask: "Aperte o botão para ficar com uma vaga livre. As vagas são de quem confirmar primeiro.",
        confirm: "Ativar minha conta",
        done: "Sua conta está ativa. Abra o painel e conecte seu número do WhatsApp.",
        full: "Todas as vagas estão ocupadas. Você continua na lista de espera e avisaremos por e-mail quando abrir outra.",
        invalid: "Este link não é válido. Abra de novo a partir do e-mail que você recebeu.",
        dash: "Abrir o painel",
    },

    feedback: {
        title: "Feedback",
        description: "O que as pessoas querem do berta.co. Leia o feedback público e anônimo e vote no que importa para você.",
        intro: "O que as pessoas querem do berta.co. Vote no que importa para você. O feedback é público e anônimo.",
        loginPlaceholder: "Entre para enviar feedback",
        send: "Enviar feedback",
        loginToVote: "Entre para votar",
        bodyPlaceholder: "Seu feedback (texto simples, não dá para editar depois, mas dá para excluir)",
        type: "Tipo",
        types: { bug: "Erro", feature: "Recurso", question: "Dúvida", other: "Outro" },
        filter: "Filtrar por tipo",
        all: "Todos",
        noneOfType: "Ainda não há feedback deste tipo.",
        left: (n, max) => `${n} de ${max} restantes`,
        none: "Ainda não há feedback.",
        yours: "seu",
        limit: (max) => `Você já tem ${max} feedbacks. Exclua um para enviar outro.`,
        invalid: `Escreva alguma coisa (até ${FEEDBACK_MAX} caracteres).`,
    },

    survey: {
        login: "Entre para responder",
        privacy: "Suas respostas ficam ligadas à sua conta, para podermos retornar se você quiser. Lemos tudo para melhorar o Berta.",
        required: "obrigatória",
        optional: "opcional",
        otherPlaceholder: "Conte mais",
        send: "Enviar",
        reward: (n) => `Como agradecimento, você ganha ${n} créditos grátis ao enviar as respostas.`,
        invalid: "Responda às perguntas obrigatórias (com respostas curtas) e envie de novo.",
        closed: "Esta pesquisa foi encerrada. Obrigado pelo interesse!",
        full: "Esta pesquisa já tem todas as respostas de que precisa. Obrigado pelo interesse!",
        answered: "Você já respondeu a esta pesquisa. Obrigado!",
        thanks: "Obrigado pelas respostas!",
        thanksCredits: (n) => `Obrigado pelas respostas! ${n} créditos grátis foram adicionados à sua conta.`,
        dashboard: "Ir para o painel",
    },

    pages: {
        lastUpdated: (date) => `Última atualização: ${date}`,
        blog: { title: "Blog", searchTitle: "Guias para agendar mensagens no WhatsApp", description: "Guias sobre como agendar mensagens no WhatsApp e usar o berta.co com assistentes de IA.", feed: "Feed RSS", more: "Mais artigos" },
        about: {
            searchTitle: "Sobre o nosso agendador de mensagens do WhatsApp",
            title: "Sobre",
            description: "O que é o berta.co e como funciona: conecte seu número do WhatsApp, adicione contatos e modelos e agende mensagens únicas ou recorrentes.",
            html: `<p>O berta.co agenda mensagens no WhatsApp, para que parabéns, eventos e lembretes saiam na hora sem você precisar lembrar.</p>
<h2>Como funciona</h2>
<ol>
<li>Entre com o Google.</li>
<li>Conecte seu próprio número do WhatsApp escaneando um código QR, como no WhatsApp Web.</li>
<li>Adicione contatos e modelos de mensagem e agende: uma vez ou com repetição (todo ano num aniversário, toda semana e assim por diante).</li>
</ol>
<p>As mensagens saem do seu próprio número, no seu fuso horário, como se você mesmo tivesse digitado.</p>
<p>O <a href="{prefix}/guide">guia</a> mostra cada passo com imagens da tela. Não há assinatura: veja os <a href="{prefix}/pricing">preços</a> ou <a href="{prefix}/blog">leia o blog</a> para saber como agendar mensagens no WhatsApp.</p>
<h2>Use com seu assistente de IA</h2>
<p>O berta.co tem um servidor MCP, então ChatGPT, Claude e Gemini podem cuidar dos seus contatos, modelos e agendamentos. A conexão é feita com o login do Google, sem chaves para copiar. <a href="{prefix}/guide#mcp">Guia de configuração</a>.</p>
<h2>Contato</h2>
<p>Dúvidas ou sugestões: <a href="mailto:gilad@berta.co">gilad@berta.co</a></p>`,
        },
        guide: {
            searchTitle: "Guia: agendar e repetir mensagens no WhatsApp",
            title: "Guia",
            description: "Como usar o berta.co: conecte o WhatsApp, adicione contatos e modelos, agende mensagens recorrentes e conecte ChatGPT, Claude ou Gemini.",
            copyLabel: "URL do servidor MCP",
            intro: "Tudo o que você precisa saber para usar o berta.co, desde conectar seu número do WhatsApp até deixar um assistente de IA cuidar dele.",
            toc: "Conteúdo",
            sections: {
                start: {
                    title: "Primeiros passos",
                    html: `<ol>
<li>Entre com o Google. Toda conta começa com ${FREE_CREDITS} créditos grátis.</li>
<li>Na aba <b>Configuração</b>, adicione um dispositivo e conecte seu número do WhatsApp.</li>
<li>Adicione alguns contatos em <b>Contatos</b> e uma mensagem em <b>Modelos</b>.</li>
<li>Em <b>Agendamentos</b>, crie um que junte um contato, um modelo e um horário.</li>
</ol>
<p>As mensagens saem do seu próprio número, no seu fuso horário, como se você mesmo tivesse digitado.</p>
<p><a href="{prefix}/blog/best-ways-to-schedule-whatsapp-messages">Compare formas de agendar mensagens no WhatsApp</a></p>`,
                },
                setup: {
                    title: "Configuração",
                    html: `<p>É a primeira aba. Conecte um dispositivo do WhatsApp aqui para liberar o resto do painel.</p>
<h3>Fuso horário</h3>
<p>Escolha seu fuso horário (os agendamentos usam esse). Se você mudar, uma mensagem já planejada mantém o horário, e cada agendamento segue o novo fuso a partir da mensagem seguinte.</p>
<h3>Dispositivos</h3>
<p>Um dispositivo é um número do WhatsApp que envia suas mensagens. Adicione um e escaneie o código QR pelo WhatsApp do celular (Configurações → Dispositivos conectados → Conectar dispositivo), exatamente como no WhatsApp Web. Você pode conectar vários números (2 estão incluídos, e cada adicional na aba Uso libera mais um) e escolher um para cada agendamento. Se o WhatsApp desconectar o dispositivo, o berta.co avisa por e-mail e você conecta de novo. Os agendamentos dele não são pausados, mas as mensagens não saem até você fazer isso, e as perdidas não são enviadas depois. <b>Enviar mensagem de teste</b> envia uma mensagem curta do dispositivo para o próprio número, para conferir se funciona. É grátis.</p>
{video}
{walkthrough:pair-device}
<h3>Assistentes de IA</h3>
<p>Conecte um <a href="#mcp">assistente de IA</a> e desconecte os apps que você conectou. O seletor de idioma no topo de cada página alterna entre inglês, hebraico, espanhol e português.</p>`,
                },
                contacts: {
                    title: "Contatos",
                    html: `<p>Um contato tem nome, sobrenome e um número de telefone com o código do país. Adicione um por um ou use <b>Importar do Google</b> para trazer os que têm nome e telefone. O berta.co pede ao Google acesso somente de leitura, e salva só os contatos que você escolher. Você pode retirar o acesso a qualquer momento na sua conta do Google.</p>
{walkthrough:add-contact}`,
                },
                groups: {
                    title: "Grupos",
                    html: `<p>Para enviar a um grupo do WhatsApp, adicione o grupo primeiro. Na aba <b>Grupos</b>, aperte <b>Importar grupos</b> (se houver mais de um número conectado, escolha um): o berta.co pede ao WhatsApp os grupos em que aquele número está e faz a lista. Aperte <b>Adicionar</b> ao lado de cada grupo que quiser e depois <b>Concluir</b> para fechar a lista. Cada importação custa ${count(GROUPS_FETCH_CREDITS, "crédito", "créditos")}. Só os grupos que você adiciona são salvos, com nome e foto. Importar de novo atualiza os nomes, e <b>Atualizar</b> atualiza também a foto. Grupos em que só os administradores podem enviar, e você não é um, não podem ser adicionados. ${BASE.groups} grupos estão incluídos, e cada adicional na aba Uso libera mais ${ADDON.groups}. Remover um grupo exclui as mensagens agendadas dele; o grupo no WhatsApp não é alterado.</p>`,
                },
                templates: {
                    title: "Modelos",
                    html: `<p>Um modelo é o texto de uma mensagem. Ele pode ter variáveis preenchidas para cada contato: <code>{{first_name}}</code> e <code>{{full_name}}</code>. Por exemplo, <code>Feliz aniversário, {{first_name}}!</code>. Um modelo também pode ter uma imagem (JPEG, PNG, WebP ou AVIF; o painel reduz fotos grandes para ${IMAGE_MAX_SIDE} px por lado antes de enviar), que vai com o texto como legenda. Uma mensagem pode ter até ${MESSAGE_MAX} caracteres, contando cada variável como o maior nome possível (${CONTACT_NAME_MAX} caracteres para <code>{{first_name}}</code>, ${2 * CONTACT_NAME_MAX + 1} para <code>{{full_name}}</code>). Contas novas ganham um modelo de boas-vindas que você pode editar ou excluir.</p>
{walkthrough:add-template}`,
                },
                scheduling: {
                    title: "Agendamentos",
                    html: `<p>Na aba <b>Agendamentos</b>, preencha o formulário de novo agendamento: um título, um modelo, quem recebe (use o seletor <b>Contato</b> / <b>Grupo</b>) e, para um contato, um dispositivo conectado (as mensagens de um grupo saem do dispositivo que está nele); depois, a frequência (uma vez, ou a cada tantos dias, semanas, meses ou anos, por exemplo todo ano para aniversários) e quando: um dia e um horário, como o dia 15, o último dia do mês ou a segunda terça-feira. Defina uma quantidade para parar depois desse número de mensagens, ou deixe em branco para continuar. O formulário mostra quando a primeira mensagem vai sair. Cada agendamento aparece como um cartão com a prévia da mensagem, a repetição e o próximo envio, colorido conforme a frequência. Você pode editar um agendamento que não terminou, pausar um recorrente e retomar depois, e excluir qualquer agendamento, o que também cancela uma mensagem única. Uma frequência que o formulário não consegue representar (definida por um assistente de IA, por exemplo a cada tantas horas) continua como está quando você edita. Mudar a frequência de um agendamento com quantidade definida reinicia a contagem. Agendamentos terminados aparecem como Concluído. Os horários são no seu fuso.</p>
<p>Se o seu número não conseguir se conectar na hora de uma mensagem, o berta.co continua tentando por até ${late} depois do horário. Passado isso, a mensagem não é enviada e fica marcada como <b>Perdida</b>. Uma mensagem fica marcada como <b>Falhou</b> se o WhatsApp recusar ou não confirmar, ou se não puder ser enviada de forma alguma, por exemplo porque está vazia ou o dispositivo foi desconectado. Uma mensagem entregue ao WhatsApp nunca é enviada de novo. Mensagens que falharam ou foram perdidas são grátis e não pausam o agendamento, que segue para a próxima ocorrência (já a falta de créditos pausa seus agendamentos).</p>
<p>Numa mensagem para um grupo, <code>{{first_name}}</code> e <code>{{full_name}}</code> são preenchidos com o nome do grupo, e não há link de descadastro.</p>
<p>Você pode adicionar um <b>link de descadastro</b> no fim das mensagens de um agendamento (vem desativado). Quem abrir e confirmar nunca mais recebe, nem de você nem daquele número do WhatsApp: os agendamentos para essa pessoa são pausados para sempre.</p>
{walkthrough:schedule}`,
                },
                queue: {
                    title: "Fila",
                    html: `<p>A aba <b>Fila</b> mostra a prévia das próximas mensagens, em ordem, com o texto final para cada contato. Role para baixo para ver mais.</p>`,
                },
                analytics: {
                    title: "Estatísticas",
                    html: `<p>A aba <b>Estatísticas</b> mostra quantas mensagens foram enviadas e quantas falharam nos últimos 30 dias (as perdidas contam como falhas), os destinatários que se descadastraram pelo link e as últimas mensagens com a situação de cada uma: enviada, falhou ou perdida.</p>`,
                },
                usage: {
                    title: "Uso, créditos e limites",
                    html: `<p>Enviar uma mensagem custa <b>um crédito</b>. Os créditos não expiram. A barra no topo do painel mostra as mensagens enviadas em relação aos seus créditos e quanto você usa de cada limite (mensagens nas últimas 24 horas, contatos, grupos, modelos, agendamentos, dispositivos). Quando a barra fica amarela ou vermelha, você está perto de um limite.</p>
<p>Você pode enviar até <b>${BASE.daily_messages} mensagens em 24 horas</b>, somando todos os dispositivos. Uma mensagem acima do limite não é enviada, nem depois: ela aparece como falha, não gasta crédito, e o agendamento segue para a próxima ocorrência.</p>
<p>Na aba <b>Uso</b> você compra pacotes de créditos e ampliações vitalícias. As ampliações são pagamentos únicos, não assinaturas: cada uma aumenta o espaço para contatos, grupos, modelos, agendamentos, dispositivos ou mensagens a cada 24 horas. Ali você também vê quanto seus créditos devem durar, com base nos últimos 30 dias, e suas compras. Avisamos por e-mail 30, 7 e 2 dias antes de acabarem. Quando os créditos acabam, todos os agendamentos são pausados; adicione créditos e retome na aba Agendamentos (as mensagens perdidas nesse intervalo não são enviadas). Veja os <a href="{prefix}/pricing">preços</a>.</p>
<p>Até a sua primeira compra, toda mensagem enviada termina com <b>berta.co</b> numa linha própria. Qualquer compra (créditos ou ampliação) remove isso de vez. Créditos gratuitos ou de presente não contam, e um pagamento reembolsado também não.</p>`,
                },
                referral: {
                    title: "Indique um amigo",
                    html: `<p>Depois de enviar uma mensagem, a aba <b>Indique um amigo</b> dá a você um link pessoal. Para cada amigo que se cadastrar por ele e conectar um número do WhatsApp, você ganha <b>${REFERRAL_CREDITS} créditos grátis</b>, sem limite de amigos. A aba lista seus amigos e em que ponto cada um está: cadastrado ou conectado (os créditos entram quando ele conecta). Os amigos aparecem com o e-mail parcialmente oculto.</p>
<p>O link lembra do seu amigo por 30 dias com um pequeno cookie, para ele poder olhar antes. Seu assistente de IA também pode ler seu link e seus amigos.</p>`,
                },
                mcp: {
                    title: "Assistente de IA (MCP)",
                    html: `<p>O berta.co tem um <b>servidor MCP</b>, então um assistente de IA como ChatGPT, Claude ou Gemini pode gerenciar seus contatos, modelos e agendamentos, e enviar uma mensagem na hora, em seu nome. Você entra com sua conta Google e aprova cada app; não há chaves para copiar.</p>
{connect}
<h3>URL do servidor</h3>
{box:url}
<p>A URL é pública. O acesso só é concedido depois que você entra e aprova o app. A autenticação é por OAuth, que os apps costumam detectar sozinhos.</p>
<h3>ChatGPT</h3>
{slideshow}
<ol>
<li>No ChatGPT, abra <b>Plugins</b>, clique em <b>Add</b> e escolha <b>Add custom MCP server</b>.</li>
<li>Dê o nome: {box:app-name}</li>
<li>Cole a URL do servidor em <b>Connection</b>: {box:url}</li>
<li>Deixe a autenticação em <b>OAuth</b>, marque <b>I understand and want to continue</b> e clique em <b>Create as a plugin</b>.</li>
<li>Clique em <b>Continue to berta</b>, entre com o Google e aprove a conexão quando o berta.co pedir.</li>
<li>Numa conversa nova, digite isto e depois escreva sua mensagem: {box:mention}</li>
</ol>
<p>Passo a passo: <a href="{prefix}/blog/send-schedule-whatsapp-messages-chatgpt">Como enviar e agendar mensagens do WhatsApp pelo ChatGPT</a>.</p>
<h3>Claude</h3>
<ol>
<li>Abra Settings → Connectors → Add custom connector.</li>
<li>Cole a URL do servidor e confirme: {box:url}</li>
<li>Entre com o Google e aprove a conexão quando o berta.co pedir.</li>
</ol>
<h3>Claude Code</h3>
<p>Tudo acontece no terminal, menos o login e alguns toques no celular. Você precisa do Claude Code, de uma conta Google e do celular com WhatsApp.</p>
<h4>1. Adicione o berta e entre</h4>
<p>Rode este comando no terminal, não dentro do Claude Code:</p>
{box:claude-code}
<p>Depois abra o <code>claude</code>, digite isto, escolha <b>berta</b> e autentique:</p>
{box:mcp-command}
<p>O navegador abre. Entre com o Google e clique em <b>Allow</b>, o que também aceita os <a href="{prefix}/terms">termos</a>.</p>
{animation:connect}
<h4>2. Conecte seu WhatsApp</h4>
<p>É só uma vez. O Claude adiciona um dispositivo e começa a conexão de uma de duas formas, então diga qual você quer. A tentativa expira depois de ${PAIR_TIMEOUT_MS / 60_000} minutos: é só pedir de novo.</p>
<p><b>Com um código de conexão</b>, tudo fica na conversa. Informe seu número com o código do país: <i>“Conecte meu WhatsApp +55 11 91234-5678 ao berta com um código de conexão”</i>. No WhatsApp, abra <b>Dispositivos conectados</b>, toque em <b>Conectar dispositivo</b>, escolha <b>Conectar com número de telefone</b> e digite o código. Digite só no seu celular e nunca envie para ninguém. Um número pode receber ${PAIR_CODES_PER_NUMBER_PER_HOUR} códigos por hora.</p>
{animation:pair-code}
<p><b>Com um código QR</b>: <i>“Conecte meu WhatsApp ao berta com um código QR”</i>. Abra num computador o link que o Claude der, já conectado ao berta.co. No WhatsApp, abra <b>Dispositivos conectados</b>, toque em <b>Conectar dispositivo</b> e escaneie o código.</p>
{animation:pair-qr}
<h4>3. Agende uma mensagem</h4>
<p>Diga para quem, quando e o quê. Por exemplo: <i>“O aniversário da minha mãe é em 6 de julho. Todo ano às 9:00 envie para ela: Como sempre, mãe, eu nunca me esqueço de você... 🎂”</i></p>
<ul>
<li>A pessoa precisa estar nos seus contatos: se ainda não estiver, dê o número dela ao Claude.</li>
<li>Os horários são no seu fuso. Pergunte ao Claude qual está definido e peça para mudar, se precisar.</li>
<li>Quem envia é o berta.co, então o computador pode estar desligado. Conecte o celular à internet de vez em quando, para o WhatsApp manter o dispositivo conectado.</li>
<li>Cada mensagem enviada custa um crédito (veja os <a href="{prefix}/pricing">preços</a>).</li>
</ul>
{animation:schedule}
<h3>Outros apps</h3>
<p>Qualquer cliente MCP com suporte a servidores remotos (streamable HTTP) com OAuth funciona: adicione a URL do servidor e siga o pedido de login.</p>
{box:url}
<h3>O que ele pode fazer</h3>
<ul>
<li>Listar, adicionar, editar e excluir contatos, modelos e agendamentos.</li>
<li>Listar seus dispositivos do WhatsApp e enviar uma mensagem na hora.</li>
<li>Mostrar ou mudar seu fuso horário e mostrar seus créditos e uso.</li>
</ul>
<p>O assistente pode adicionar um dispositivo do WhatsApp e começar a conexão: ele mostra um código para digitar no celular ou um link para o código QR. As compras são feitas no app web. O envio continua custando créditos, como em qualquer lugar. Para desconectar um app, abra Configuração no painel.</p>
<p>Os nomes dos menus podem mudar um pouco conforme esses apps mudam. Dúvidas: <a href="mailto:gilad@berta.co">gilad@berta.co</a></p>`,
                },
            },
        },
        pricing: {
            searchTitle: "Preços do agendador de WhatsApp, sem assinatura",
            title: "Preços",
            description: `Um crédito envia uma mensagem no WhatsApp. Comece com ${FREE_CREDITS} créditos grátis. Sem assinatura, e os créditos não expiram.`,
            intro: "Enviar uma mensagem custa <b>um crédito</b>: um parabéns de aniversário é um crédito. Toda conta começa com <b>" + FREE_CREDITS + " créditos grátis</b>. Não há assinatura: os créditos não expiram e mensagens que falham são grátis. Até a primeira compra, as mensagens enviadas terminam com <b>berta.co</b>; qualquer compra remove isso de vez.",
            packs: "Pacotes de créditos",
            credits: "Créditos",
            price: "Preço",
            birthdays: "Parabéns para 50 amigos",
            years: (n) => count(n, "ano", "anos"),
            limits: "Limites",
            limitsText: (b, price) => `Cada conta pode ter até ${b.contacts} contatos, ${b.groups} grupos do WhatsApp, ${b.templates} modelos, ${b.schedules} agendamentos ativos e ${b.devices} dispositivos (números do WhatsApp), e pode enviar até ${b.daily_messages} mensagens em 24 horas (uma mensagem além disso não é enviada). Precisa de mais? Cada adicional é um pagamento <b>único</b> de US$ ${price} (não é assinatura) e pode ser comprado quantas vezes você quiser:`,
            addon,
            footnote: "Os preços são em dólares americanos. Os pagamentos são processados pela Dodo Payments.",
            start: "Começar grátis",
        },
        privacy: { title: "Política de Privacidade", description: "O que o berta.co coleta, como usa, quem mais trata os dados, por quanto tempo guarda e como excluir." },
        terms: { title: "Termos de Serviço", description: "Os termos de serviço do berta.co: o serviço, suas responsabilidades, créditos e pagamentos, suspensão e responsabilidade." },
    },

    dash: {
        onboarding: {
            deviceName: "Meu telefone",
            progress: (n, total) => `Passo ${n} de ${total}`,
            dummyNotice: "Pré-visualização: nada é salvo e nenhuma mensagem é enviada.",
            dummyTitle: "Configuração do Berta",
            dummyDoneTitle: "Fim da pré-visualização",
            dummyDoneBody: "Esse foi todo o processo de início. Nada foi salvo e nenhuma mensagem foi enviada.",
            dummyRestart: "Reiniciar",
            pair: {
                title: "Conecte seu WhatsApp",
                lead: "O berta.co envia suas mensagens do seu próprio número de WhatsApp, como o WhatsApp Web.",
                trust: ["As suas conversas do WhatsApp nunca são salvas", "Só é enviado o que você configurar", "Desconecte quando quiser, aqui ou no WhatsApp, em Dispositivos conectados"],
                trustTitle: "Antes de conectar",
                recurring: "Mensagens recorrentes sem complicação: configure uma vez",
                recurringExamples: ["🎂 O aniversário da mãe, todo ano", "⏰ Um lembrete, toda semana"],
                worksWith: "Funciona com o seu assistente de IA",
                continue: "Continuar",
                phoneLabel: "Seu número de WhatsApp, com o código do país",
                phonePlaceholder: "+55 11 91234 5678",
                getCode: "Receber um código de conexão",
                gettingCode: "Gerando seu código…",
                codeTitle: "Digite este código no WhatsApp",
                codeStep: "Toque em **Conectar com número de telefone** e digite o código",
                codeWarning: "Digite só no seu próprio celular. Nunca envie para ninguém.",
                waiting: "Aguardando o WhatsApp…",
                newCode: "Receber um código novo",
                expired: "Este código não vale mais. Peça um novo.",
                qrTitle: "Escaneie este código QR pelo WhatsApp",
                useQr: "Escanear um código QR",
                useCode: "Usar um código de conexão",
                skip: "Pular por agora",
                required: "O Berta só consegue enviar suas mensagens pelo seu próprio WhatsApp, então a configuração só termina com ele conectado. Leva um minuto e você pode desconectar quando quiser.",
                retry: "Tentar de novo",
                errors: {
                    invalid: "Digite seu número com o código do país, por exemplo +55 11 91234 5678.",
                    rate: "Foram pedidos códigos demais para este número. Tente de novo em uma hora.",
                    busy: "Já há outra conexão em andamento. Tente de novo em um minuto.",
                    full: "Muitas pessoas estão conectando agora. Tente de novo em um minuto.",
                    limit: "Há conexões demais em andamento. Tente de novo em um minuto.",
                    already_paired: "Este dispositivo já está conectado.",
                    terms: "Aceite os termos de serviço primeiro e tente de novo.",
                    pairing_failed: "O WhatsApp não gerou um código. Confira o número e tente de novo.",
                    unavailable: "Não foi possível falar com o WhatsApp agora. Tente de novo em um minuto.",
                    not_found: "Algo deu errado. Recarregue a página.",
                    duplicate: "Este número do WhatsApp já está conectado a outro dispositivo seu.",
                    timeout: "A conexão expirou. Tente de novo.",
                    logged_out: "O WhatsApp recusou a conexão. Tente de novo.",
                    internal: "Algo deu errado. Tente de novo.",
                    no_start: "Não foi possível iniciar a conexão. Tente de novo em um minuto.",
                },
            },
            skipReason: {
                title: "Por que pular?",
                lead: "O Berta não funciona sem um WhatsApp conectado, então você vai conectá-lo em seguida. Conte o que te fez hesitar, isso nos ajuda.",
                reasons: {
                    no_phone: "Estou sem meu celular",
                    not_sure: "Não tenho certeza se é seguro ou o que faz",
                    later: "Só quero dar uma olhada antes",
                    privacy: "Não quero conectar meu WhatsApp",
                    other: "Outro motivo",
                },
                otherPlaceholder: "Conte mais (opcional)",
                continue: "Continuar",
                failed: "Não foi possível salvar sua resposta. Tente de novo.",
            },
            questionnaire: {
                title: "Algumas perguntas rápidas",
                lead: "Elas nos ajudam a melhorar o berta.co para você.",
                chooseAll: "Escolha todas as que se aplicam.",
                back: "Voltar",
                position: (n, of) => `Pergunta ${n} de ${of}`,
                continue: "Continuar",
                invalid: "Responda a todas as perguntas.",
                failed: "Não foi possível salvar suas respostas. Tente de novo.",
                computerTip: "Dica: conectar o WhatsApp é mais fácil no computador. Abra o berta.co nele, entre com a mesma conta do Google e escaneie um código com o celular. Você também pode continuar por aqui.",
            },
            greeting: {
                title: "Sua primeira mensagem",
                message: "Mensagem",
                skip: "Pular para o painel",
                occasionTitle: "O que você quer enviar?",
                suggested: "Sugerido para você",
                templateTitle: "Escolha uma mensagem",
                contactTitle: "Para quem é?",
                addContact: "Adicionar um contato",
                google: "Importar do Google",
                pickContact: "Escolha um contato",
                firstName: "Nome",
                lastName: "Sobrenome (opcional)",
                phone: "Telefone, com código do país",
                add: "Adicionar",
                whenTitle: "Quando enviar?",
                birthday: "O aniversário",
                month: "Mês",
                day: "Dia",
                time: "Horário",
                yearly: "É enviada todo ano do seu próprio WhatsApp. Você pode mudar ou cancelar quando quiser.",
                schedule: "Agendar mensagem",
                scheduled: "Agendada!",
                continue: "Continuar",
                next: "Próximo",
                back: "Voltar",
                toGroup: "Um grupo do WhatsApp",
                toPerson: "Contatos",
                pickGroup: "Escolha seus grupos",
                pickSeveral: "Marque um ou mais.",
                loadingGroups: "Carregando seus grupos…",
                groupLimit: (n) => `Você pode escolher até ${n} grupos.`,
                noGroups: "Você não tem grupos em que possa escrever. Escolha uma pessoa.",
                allImported: (n) => `Os ${n} contatos importados vão receber, cada um com o seu nome.`,
                scheduledCount: (n, group) => `${n} mensagens, uma para cada ${group ? "grupo" : "pessoa"}.`,
                fewCredits: (n) => `Restam ${n} mensagens, menos do que o necessário.`,
                goesOut: (date, time) => `Sai em ${date} às ${time}, e depois todo ano.`,
                occasions: { christmas: "Natal", newyear: "Ano Novo", birthday: "Aniversário" },
                errors: { too_soon: "Seus grupos acabaram de ser carregados. Espere um momento e tente de novo.", whatsapp_unavailable: "Não dá para acessar o WhatsApp agora. Tente em um minuto.", invalid: "Confira os dados e tente de novo.", duplicate: "Esse número já está nos seus contatos: escolha acima.", limit: "Você atingiu o limite de contatos ou agendamentos.", unavailable: "Algo deu errado. Tente de novo." },
                templates: {
                    christmas_tree: { name: "Árvore de Natal", body: "Feliz Natal, {{first_name}}! 🎄 Que sua festa seja linda.", groupBody: "Feliz Natal a todos! 🎄 Que a festa de vocês seja linda." },
                    christmas_snow: { name: "Neve de Natal", body: "{{first_name}}, feliz Natal! ⛄ Que seu dia seja cheio de alegria e de quem você ama.", groupBody: "Feliz Natal! ⛄ Que o dia seja cheio de alegria e de quem vocês amam." },
                    newyear_fireworks: { name: "Fogos de Ano Novo", body: "Feliz Ano Novo, {{first_name}}! 🎆 Que seja o seu melhor ano.", groupBody: "Feliz Ano Novo a todos! 🎆 Que seja o melhor ano." },
                    newyear_toast: { name: "Brinde de Ano Novo", body: "Um brinde ao ano novo, {{first_name}}! 🥂 Desejo saúde, felicidade e boas surpresas.", groupBody: "Um brinde ao ano novo! 🥂 Saúde, felicidade e boas surpresas a todos." },
                    birthday_cake: { name: "Bolo de aniversário", body: "Feliz aniversário, {{first_name}}! 🎂 Um dia maravilhoso e um ano melhor ainda.", groupBody: "Quem está de aniversário hoje? 🎂 Dica: alguém deste grupo." },
                    birthday_balloons: { name: "Balões de aniversário", body: "{{first_name}}, parabéns! 🎈 Pensando em você e desejando tudo de bom.", groupBody: "Adivinhem quem faz aniversário hoje! 🎈" },
                },
            },
            test: {
                title: "Envie uma mensagem de teste",
                lead: (phone) => (phone ? `Vamos enviar uma mensagem curta do seu WhatsApp para você mesmo (+${phone}). Ninguém mais vê.` : "Vamos enviar uma mensagem curta do seu WhatsApp para você mesmo. Ninguém mais vê."),
                send: "Enviar mensagem de teste",
                sending: "Enviando…",
                sent: "Enviada! Confira o WhatsApp",
                continue: "Ir para o painel",
                retry: "Tentar de novo",
                skip: "Pular por enquanto",
                skipHint: "Você pode enviar uma mensagem de teste depois, na lista dos seus dispositivos.",
                errors: {
                    too_soon: "Espere meio minuto antes de enviar outra.",
                    device_not_paired: "Seu WhatsApp não está mais conectado. Conecte de novo.",
                    send_failed: "Não foi possível enviar. Verifique se o celular está online e tente de novo.",
                    unavailable: "Não foi possível enviar. Tente de novo em um minuto.",
                    not_failed: "Envie uma mensagem de teste primeiro.",
                },
            },
        },
        tabs: { connections: "Conexões", setup: "Configuração", contacts: "Contatos", groups: "Grupos", templates: "Modelos", scheduling: "Agendamentos", queue: "Fila", analytics: "Estatísticas", usage: "Uso", referral: "Indique um amigo" },
        signOut: "Sair",
        lowCredits: "Poucos créditos",
        status: {
            aria: "Uso",
            messages: "Mensagens",
            daily_messages: "últimas 24 horas",
            contacts: "contatos",
            groups: "grupos",
            templates: "modelos",
            schedules: "agendamentos",
            devices: "dispositivos",
            messagesTitle: (s, a) => `${s} de ${a} mensagens enviadas`,
            usedTitle: (u, m) => `${u} de ${m} em uso`,
        },
        confirm: { title: "Tem certeza?" },
        footerNotice: { text: "As mensagens que você envia terminam com \"berta.co\". Qualquer compra, de créditos ou ampliação, remove isso de vez.", buy: "Ver opções" },
        live: {
            prompt: "Quer que esta página se atualize sozinha? As atualizações ao vivo precisam da permissão do navegador para receber notificações. Clique em Ativar e o navegador vai perguntar.",
            blocked: "As notificações estão bloqueadas para este site, então as atualizações ao vivo estão desligadas e é preciso recarregar para ver as mudanças. Permita notificações do berta.co nas configurações de site do navegador e recarregue.",
            enable: "Ativar atualizações ao vivo",
            toggleTitle: "Manter o painel atualizado sem recarregar",
            on: "Atualizações ao vivo: ligadas",
            off: "Ligar atualizações ao vivo",
            notSupported: "Atualizações ao vivo: sem suporte",
            blockedInBrowser: "Atualizações ao vivo: bloqueadas no navegador",
            notSetUp: "Atualizações ao vivo: ainda não configuradas",
            failed: "Atualizações ao vivo: falhou, tente de novo",
        },
        contacts: {
            empty: "Ainda não há contatos.",
            male: "Masculino",
            female: "Feminino",
            gender: "Gênero",
            firstName: "Nome",
            lastName: "Sobrenome",
            phone: "Telefone",
            phonePlaceholder: "Telefone, ex.: +5511912345678",
            newTitle: "Novo contato",
            duplicate: "Já existe um contato com este número de telefone.",
            limit: "Você atingiu o limite de contatos.",
            invalid: "Confira o nome e o telefone (formato internacional, ex.: +5511912345678).",
            deleteConfirm: (name) => `Excluir "${name}"? O aniversário e as mensagens agendadas dessa pessoa também serão excluídos. Não é possível desfazer.`,
            importGoogle: "Importar do Google",
            importGoogleTitle: "Adicionar os contatos com telefone do seu Google Contatos (somente leitura, só os contatos que você escolher são salvos)",
            googleImported: (created, skipped) => `${count(created, "contato importado", "contatos importados")} do Google.${skipped ? ` ${count(skipped, "ignorado", "ignorados")} (sem telefone, número inválido ou já adicionado).` : ""}`,
            googleTooMany: (found, room) => `Nada foi importado: seus contatos do Google têm ${count(found, "contato novo", "contatos novos")} com telefone, mas no seu limite só ${plural(room, "cabe mais", "cabem mais")} ${room}. Exclua alguns contatos ou compre mais espaço e tente de novo.`,
            googleDenied: "O acesso aos seus contatos do Google não foi concedido.",
            googleFailed: "A importação do Google falhou. Tente de novo mais tarde.",
            pickTitle: "Escolha os contatos a importar",
            pickIntro: "Dê ao berta.co acesso somente de leitura aos seus contatos do Google e escolha quais importar.",
            pickConnect: "Continuar com o Google",
            pickNothingNew: "Nenhum contato novo com número de telefone foi encontrado nos seus contatos do Google.",
            pickLead: n => `Foram encontrados ${n} ${n === 1 ? "contato novo" : "contatos novos"} com número de telefone nos seus contatos do Google. Escolha os que quer adicionar.`,
            pickFilter: "Filtrar por nome ou telefone",
            pickCount: "{n} selecionados, cabem mais {room}",
            pickOver: "Demais: no seu limite de contatos cabem só mais {room}. Desmarque {over}.",
            pickImport: "Importar selecionados",
            pickNoMatch: "Nenhum contato corresponde.",
            pickDone: "Pronto. Você pode fechar esta aba.",
        },
        groups: {
            empty: "Nenhum grupo importado ainda.",
            import: "Importar grupos",
            importNote: (n) => `Busca os grupos do seu número do WhatsApp para você escolher quais adicionar. Cada busca custa ${creditCount(n)}.`,
            device: "Dispositivo",
            fetching: "Buscando seus grupos no WhatsApp...",
            foundTitle: (d) => `Grupos de ${d}`,
            done: "Concluir",
            noneFound: "Este número não está em nenhum grupo.",
            adminsOnly: "Só admins enviam",
            added: "Adicionado",
            update: "Atualizar",
            limit: "Você atingiu o limite de grupos.",
            noCredits: "Seus créditos acabaram.",
            tooSoon: "Os grupos deste dispositivo foram buscados agora há pouco. Espere meio minuto e tente de novo.",
            unavailable: "Não foi possível acessar o WhatsApp por este dispositivo. Nenhum crédito foi usado. Tente mais tarde.",
            notPaired: "Este dispositivo não está conectado. Conecte na aba Configuração e tente de novo.",
            expired: "Esta lista está desatualizada. Aperte Concluir e importe de novo.",
            deleteConfirm: (name) => `Remover "${name}"? As mensagens agendadas para este grupo serão excluídas. O grupo no WhatsApp não é alterado. Não é possível desfazer.`,
        },
        templates: {
            language: "Idioma da mensagem",
            empty: "Ainda não há modelos.",
            limit: "Você atingiu o limite de modelos.",
            invalid: `Informe um nome (máx. ${TEMPLATE_NAME_MAX}) e uma mensagem de até ${MESSAGE_MAX} caracteres, contando cada variável de nome como o maior nome possível.`,
            label: "Nome do modelo",
            message: "Mensagem",
            labelPlaceholder: "Nome do modelo, ex.: Parabéns",
            bodyPlaceholder: "Texto da mensagem. Variáveis: {{first_name}}, {{full_name}}.",
            newTitle: "Novo modelo",
            addImage: "Adicionar imagem",
            replaceImage: "Trocar imagem",
            removeImage: "Remover imagem",
            uploading: "Enviando…",
            imageSaved: "Imagem salva",
            imageRemoved: "Imagem removida",
            imageErrors: {
                too_big: `O arquivo é grande demais. Use uma imagem de até ${IMAGE_MAX_BYTES / 1_000_000} MB.`,
                format: "Só é possível usar imagens JPEG, PNG, WebP e AVIF.",
                dimensions: `A imagem é grande demais: até ${IMAGE_MAX_SIDE} × ${IMAGE_MAX_SIDE} pixels. Diminua e tente de novo.`,
                invalid: "Não foi possível ler este arquivo como imagem. Tente outro.",
                upload: "Não foi possível enviar a imagem. Confira sua conexão e tente de novo.",
            },
            counterNote: (nameMax) => `Caracteres usados. {{first_name}} conta como ${nameMax} (o maior nome possível), {{full_name}} como o dobro mais um espaço.`,
            deleteConfirm: (name) => `Excluir "${name}"? As mensagens agendadas que usam este modelo também serão excluídas. Não é possível desfazer.`,
            placeholders: "Variáveis",
            fullName: "Nome completo, ex.: Ana Silva",
            firstName: "Nome, ex.: Ana",
            unknownPlaceholder: "Só {{first_name}} e {{full_name}} podem ser usadas como variáveis.",
            placeholdersNote: "São trocadas pelo nome do contato na hora do envio. Numa mensagem de grupo, as duas viram o nome do grupo.",
            sendTest: "Testar",
            testTitle: (name) => `Teste: "${name}"`,
            testDevice: "Do dispositivo",
            testFirstName: "Nome",
            testLastName: "Sobrenome",
            testSubmit: "Enviar para mim",
            testEmpty: "A mensagem está vazia. Adicione um sobrenome ou edite o modelo.",
        },
        scheduling: {
            newTitle: "Novo agendamento",
            needMore: "Para agendar uma mensagem, primeiro você precisa de um dispositivo conectado, um modelo e um contato ou grupo.",
            sendTo: "Enviar para",
            group: "Grupo",
            needContact: "Adicione primeiro um contato na aba Contatos.",
            needGroup: "Importe primeiro um grupo na aba Grupos.",
            notPaired: "Este dispositivo não está conectado. Conecte na aba Configuração e tente de novo.",
            titlePlaceholder: "Título, ex.: Aniversário da Ana",
            title: "Título",
            template: "Modelo",
            contact: "Contato",
            device: "Dispositivo",
            date: "Data",
            time: "Horário",
            repeat: "Repetição",
            every: "A cada",
            unit: (r, n) => (r === "once" ? "Uma vez" : plural(n, ...UNITS[r])),
            when: "Quando",
            count: "Quantas vezes",
            month: "Mês",
            weekday: "Dia da semana",
            dayOfMonth: "Dia do mês",
            which: "Qual dia",
            patterns: { day: "Dia", first: "1ª vez", second: "2ª vez", third: "3ª vez", fourth: "4ª vez", last: "Última vez" },
            ordinalAfterWeekday: true,
            lastDay: "Último dia",
            skipsMonths: (d) => `Meses sem o dia ${d} são pulados.`,
            leapOnly: "Envia apenas em anos bissextos.",
            firstMessage: "Primeira mensagem",
            previewErrors: { incomplete: "Escolha uma data e um horário.", numbers: "Intervalo e quantidade devem ser números inteiros, a partir de 1.", past: "Esse horário já passou. Escolha um mais tarde." },
            legend: "A cor do cartão mostra a frequência",
            repeats: { once: "Não se repete", hourly: "Toda hora", daily: "Todo dia", weekly: "Toda semana", monthly: "Todo mês", yearly: "Todo ano" },
            empty: "Ainda não há agendamentos.",
            limit: "Você atingiu o limite de agendamentos.",
            invalid: "Confira os campos. O início precisa ter uma ocorrência no futuro.",
            notFound: "O dispositivo, o contato ou o modelo não existe mais.",
            done: "Concluído",
            removalLink: "Adicionar um link de descadastro no fim da mensagem",
            removalLinkNote: "O destinatário pode usá-lo para parar suas mensagens de vez: depois que confirmar, você não consegue mais enviar para esse número.",
            optedOut: "O destinatário pediu para não receber mais suas mensagens, então este agendamento não pode ser retomado.",
            recipientOptedOut: "Este destinatário pediu para não receber mais suas mensagens.",
            timingLocked: "Esta frequência não pode ser alterada aqui e continua como está. Você pode mudar todo o resto.",
            countRestarts: "Salvar a nova frequência reinicia a contagem.",
            describe: (rrule, dtstart, fallback) => {
                const r = parseRule(rrule)
                const { date, time } = splitStart(dtstart)
                if (r.count === 1) return `Uma vez, em ${date} ${at(time)}`
                if (!r.simple) return fallback
                const n = names("pt-BR")
                const every = (one: string, units: string) => (r.interval === 1 ? one : `A cada ${r.interval} ${units}`)
                // Saturday and Sunday are masculine ("no sábado"), the "-feira" days feminine ("na segunda-feira").
                const masculine = (code: string) => code === "SA" || code === "SU"
                const on = (code: string) => `${masculine(code) ? "no" : "na"} ${n.weekday(code)}`
                const ordinals: Record<number, [string, string]> = { 1: ["no primeiro", "na primeira"], 2: ["no segundo", "na segunda"], 3: ["no terceiro", "na terceira"], 4: ["no quarto", "na quarta"], [-1]: ["no último", "na última"] }
                const nth = r.nth && `${ordinals[r.nth.ordinal]![masculine(r.nth.day) ? 0 : 1]} ${n.weekday(r.nth.day)}`
                const of = r.freq === "YEARLY" ? ` de ${r.bymonth.map(n.month).join("")}` : ""
                const end = `${r.until ? `, até ${r.until}` : ""}${r.count ? `, ${r.count} vezes` : ""}`
                if (r.freq === "HOURLY") return `${every("Toda hora", "horas")}, a partir de ${date} ${at(time)}${end}`
                const days = (items: number[]) => list(items.map(String))
                const monthly = () => every("Todo mês", "meses")
                const yearly = () => every("Todo ano", "anos")
                let what: string
                if (nth || r.lastDay) what = `${r.freq === "YEARLY" ? yearly() : monthly()}, ${nth ?? "no último dia"}${of}`
                else if (r.freq === "DAILY") what = every("Todo dia", "dias")
                else if (r.freq === "WEEKLY") what = `${every("Toda semana", "semanas")}${r.byday.length ? `, ${list(r.byday.map(on))}` : ""}`
                else if (r.freq === "MONTHLY") what = `${monthly()}${r.bymonthday.length ? `, ${r.bymonthday.length === 1 ? "no dia" : "nos dias"} ${days(r.bymonthday)}` : ""}`
                else {
                    const months = list(r.bymonth.map(n.month))
                    const when = !r.bymonth.length ? "" : r.bymonthday.length ? `, em ${days(r.bymonthday)} de ${months}` : `, em ${months}`
                    what = `${yearly()}${when}`
                }
                return `${what} ${at(time)}, a partir de ${date}${end}`
            },
        },
        queue: { nothing: "Nada planejado.", loadingMore: "Carregando mais…", today: "Hoje", week: "Esta semana", month: "Este mês", later: "Mais tarde" },
        analytics: {
            lastDays: (n) => `Últimos ${n} dias`,
            sent: "Mensagens enviadas",
            failed: "Mensagens com falha",
            countNote: "Cada mensagem conta uma vez, e uma perdida conta como falha. Mensagens de agendamentos, contatos, modelos e dispositivos excluídos não são contadas.",
            optOuts: "Descadastros",
            optOutsTotal: "Destinatários que se descadastraram",
            noOptOuts: "Ninguém se descadastrou. Os destinatários só podem fazer isso por mensagens com o link de descadastro (uma opção no formulário de novo agendamento).",
            phone: "Telefone",
            recent: "Mensagens recentes",
            nothingSent: "Nada foi enviado ainda.",
            time: "Horário",
            title: "Título",
            contact: "Contato",
            status: "Situação",
            statuses: { sent: "Enviada", failed: "Falhou", missed: "Perdida" },
        },
        referral: {
            intro: (n) => `Convide amigos para o berta.co. Para cada amigo que se cadastrar pelo seu link e conectar um número do WhatsApp, você ganha ${n} créditos grátis. Não há limite de amigos.`,
            locked: "A indicação é liberada depois que você envia uma mensagem. Envie uma e volte para pegar seu link.",
            link: "Seu link de indicação",
            friends: "Seus amigos",
            none: "Nenhum amigo ainda. Compartilhe seu link para começar.",
            summary: (signedUp, paired, credits) => `Cadastrados: ${signedUp} · Conectados: ${paired} · Créditos ganhos: ${credits}`,
            friend: "Amigo",
            status: "Situação",
            signedUp: "Cadastro",
            statuses: { signed_up: "Cadastrado", paired: "Conectou um dispositivo" },
            latest: (n) => `Mostrando os ${n} mais recentes.`,
        },
        usage: {
            credits: "Créditos",
            creditsLeft: (n) => plural(n, "crédito restante", "créditos restantes"),
            sentSoFar: (n) => `${count(n, "mensagem enviada", "mensagens enviadas")} até agora`,
            runwayHeadline: (d) => `Seus créditos dão para ${d < 1 ? "menos de um dia" : Math.round(d) === 1 ? "cerca de mais um dia" : `cerca de mais ${Math.round(d)} dias`}.`,
            runwayNote: (sent) => `Estimativa com base em ${count(sent, "mensagem enviada", "mensagens enviadas")} nos últimos 30 dias. O uso real pode variar.`,
            noRunway: "Envie algumas mensagens e vamos estimar quanto seus créditos duram.",
            outOfCredits: "Seus créditos acabaram: os agendamentos estão pausados. Adicione créditos e retome na aba Agendamentos.",
            runningLow: (n) => `Acabando (${n} ou menos).`,
            pack: (n) => `${n} créditos`,
            buy: "Comprar",
            purchaseHistory: "Histórico de compras",
            noPurchases: "Nenhuma compra ainda.",
            date: "Data",
            details: "Detalhes",
            addon,
            buyCredits: "Créditos",
            lifetime: "Ampliações vitalícias (compra única)",
            oneTime: "Um pagamento único, não uma assinatura: você paga uma vez e é seu para sempre. Cada compra aumenta aquele limite de forma permanente, e você pode comprar quantas precisar. Você nunca é cobrado de novo.",
            payOk: "Pagamento recebido, obrigado! Os agendamentos pausados continuam assim até você retomar na aba Agendamentos.",
            payUnconfirmed: "Ainda não conseguimos confirmar o pagamento. Se você foi cobrado, a compra vai aparecer em breve.",
            checkoutFailed: "Algo deu errado no pagamento. Tente de novo.",
            openingCheckout: "Abrindo o pagamento…",
            checkoutUnavailable: "Não foi possível iniciar o pagamento. Tente mais tarde.",
            sources: { free: "grátis", purchase: "compra", gift: "presente", refund: "reembolso", groups: "importação de grupos", referral: "indicação" },
        },
        devices: {
            paired: "Conectado",
            unpaired: "Desconectado",
            listTitle: "Dispositivos",
            none: "Ainda não há dispositivos.",
            notPairedYet: "Ainda não conectado",
            name: "Nome do dispositivo",
            clickToRename: "Clique para renomear",
            pair: "Conectar",
            pairAgain: "Conectar de novo",
            testButton: "Enviar mensagem de teste",
            testSending: "Enviando…",
            testSent: "Enviada! Confira o WhatsApp",
            testTooSoon: "Espere um momento antes de enviar outra.",
            testNotPaired: "Este dispositivo não está mais conectado. Conecte de novo.",
            testFailed: "Não foi possível enviar. O worker está rodando e o celular está online?",
            testMessage: (deviceName) =>
                [
                    `✅ Seu dispositivo "${deviceName}" funciona! Esta mensagem saiu do seu número para você, então ninguém mais viu.`,
                    "",
                    "Como começar:",
                    "👥 Adicione contatos: https://berta.co/dash",
                    "✍️ Escreva um modelo: com {{first_name}} fica pessoal",
                    "📅 Agende: repita todo ano nos aniversários e esqueça",
                    "",
                    "Ficou na dúvida? O guia é curto: https://berta.co/pt/guide",
                    "Deixe o telefone conectado de vez em quando para o WhatsApp manter este dispositivo vinculado 🎉",
                ].join("\n"),
            namePlaceholder: "Nome do dispositivo, ex.: Meu celular",
            limit: "Você atingiu o limite de dispositivos.",
            invalid: `Informe o nome do dispositivo (máx. ${DEVICE_NAME_MAX} caracteres).`,
            deleteConfirm: (name, n) => `Excluir "${name}"? ${count(n, "mensagem agendada", "mensagens agendadas")} deste dispositivo também ${plural(n, "será excluída", "serão excluídas")}. Não é possível desfazer.`,
        },
        crash: {
            title: "Algo deu errado",
            text: "Conte o que você estava fazendo para podermos corrigir. O feedback é público e anônimo: não inclua nomes, números ou outros dados pessoais.",
            placeholder: "O que você estava fazendo?",
            sent: "Obrigado. Você pode ver ou excluir na página de feedback.",
            failed: "Não foi possível enviar. Tente mais tarde.",
        },
        pairing: {
            title: (name) => (name ? `Conectar “${name}”` : "Conectar dispositivo"),
            connecting: "Conectando…",
            waiting: "Aguardando a leitura…",
            paired: "Conectado!",
            noStart: "Não foi possível iniciar a conexão. O worker está rodando?",
            noCamera: "Escaneie de dentro do WhatsApp, não com o app Câmera.",
            steps: [
                "Abra o WhatsApp no celular",
                "Toque em **Menu** {menu} no Android ou em **Configurações** {settings} no iPhone",
                "Toque em **Dispositivos conectados** e depois em **Conectar dispositivo**",
                "Aponte o celular para esta tela para ler o código QR",
            ],
            errors: {
                timeout: "A conexão expirou. Feche e tente de novo.",
                logged_out: "O WhatsApp recusou a conexão. Tente de novo.",
                limit: "Há conexões demais em andamento. Tente de novo em um minuto.",
                duplicate: "Este número do WhatsApp já está conectado a outro dispositivo seu.",
                internal: "Algo deu errado. Tente de novo.",
            },
        },
        settings: {
            timezone: "Fuso horário",
            couldNotSave: "Não foi possível salvar",
            mcp: "Conexões",
            claudeCodeRun: "Rode este comando no terminal:",
            claudeCodeAuth: "Depois, no Claude Code, digite /mcp, escolha berta e autentique. O navegador abre: entre com o Google e aprove.",
            otherApps: "Outros apps",
            mcpLead: "Use esta URL para conectar o ChatGPT ou o Gemini:",
            guideLink: "Ver instruções",
            apps: "Apps conectados",
            noApps: "Nenhum app conectado.",
            disconnect: "Desconectar",
            disconnectConfirm: (name) => `Desconectar ${name}? O acesso é perdido imediatamente.`,
            language: "Idioma",
        },
    },

    sampleName: { first_name: "Ana", last_name: "Silva" },

    welcome: {
        name: "Boas-vindas",
        body: ["Oi, {{first_name}}! 👋", "", "Esta mensagem foi agendada com o berta.co.", "{{first_name}} e {{full_name}} são preenchidos para cada contato, então um modelo só serve para todo mundo."].join("\n"),
    },
}
