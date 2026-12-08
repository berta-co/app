// The slideshows the guide and the blog show, in each language: written by `bun walkthrough/run.ts <script> [--lang <lang>]`.
import type { Lang } from "./i18n"
import { recordedSlideshow, type SlideshowData } from "./slideshow"
import enAddContact from "../public/walkthrough/add-contact/slideshow.json"
import enAddTemplate from "../public/walkthrough/add-template/slideshow.json"
import enPairDevice from "../public/walkthrough/pair-device/slideshow.json"
import enSchedule from "../public/walkthrough/schedule/slideshow.json"
import enChatgpt from "../public/tutorial/chatgpt/slideshow.json"
import heAddContact from "../public/walkthrough/he/add-contact/slideshow.json"
import heAddTemplate from "../public/walkthrough/he/add-template/slideshow.json"
import hePairDevice from "../public/walkthrough/he/pair-device/slideshow.json"
import heSchedule from "../public/walkthrough/he/schedule/slideshow.json"
import heChatgpt from "../public/tutorial/he/chatgpt/slideshow.json"
import esAddContact from "../public/walkthrough/es/add-contact/slideshow.json"
import esAddTemplate from "../public/walkthrough/es/add-template/slideshow.json"
import esPairDevice from "../public/walkthrough/es/pair-device/slideshow.json"
import esSchedule from "../public/walkthrough/es/schedule/slideshow.json"
import esChatgpt from "../public/tutorial/es/chatgpt/slideshow.json"
import ptAddContact from "../public/walkthrough/pt/add-contact/slideshow.json"
import ptAddTemplate from "../public/walkthrough/pt/add-template/slideshow.json"
import ptPairDevice from "../public/walkthrough/pt/pair-device/slideshow.json"
import ptSchedule from "../public/walkthrough/pt/schedule/slideshow.json"
import ptChatgpt from "../public/tutorial/pt/chatgpt/slideshow.json"

export type WalkthroughId = "add-contact" | "add-template" | "pair-device" | "schedule" | "chatgpt"
export type Walkthrough = { data: SlideshowData; /** The folder of its pictures, as served. */ base: string }

const walkthrough = (data: object, folder: string): Walkthrough => ({ data: recordedSlideshow(data), base: `/${folder}/` })

export const WALKTHROUGHS: Record<Lang, Record<WalkthroughId, Walkthrough>> = {
    en: {
        "add-contact": walkthrough(enAddContact, "walkthrough/add-contact"),
        "add-template": walkthrough(enAddTemplate, "walkthrough/add-template"),
        "pair-device": walkthrough(enPairDevice, "walkthrough/pair-device"),
        schedule: walkthrough(enSchedule, "walkthrough/schedule"),
        chatgpt: walkthrough(enChatgpt, "tutorial/chatgpt"),
    },
    he: {
        "add-contact": walkthrough(heAddContact, "walkthrough/he/add-contact"),
        "add-template": walkthrough(heAddTemplate, "walkthrough/he/add-template"),
        "pair-device": walkthrough(hePairDevice, "walkthrough/he/pair-device"),
        schedule: walkthrough(heSchedule, "walkthrough/he/schedule"),
        chatgpt: walkthrough(heChatgpt, "tutorial/he/chatgpt"),
    },
    es: {
        "add-contact": walkthrough(esAddContact, "walkthrough/es/add-contact"),
        "add-template": walkthrough(esAddTemplate, "walkthrough/es/add-template"),
        "pair-device": walkthrough(esPairDevice, "walkthrough/es/pair-device"),
        schedule: walkthrough(esSchedule, "walkthrough/es/schedule"),
        chatgpt: walkthrough(esChatgpt, "tutorial/es/chatgpt"),
    },
    pt: {
        "add-contact": walkthrough(ptAddContact, "walkthrough/pt/add-contact"),
        "add-template": walkthrough(ptAddTemplate, "walkthrough/pt/add-template"),
        "pair-device": walkthrough(ptPairDevice, "walkthrough/pt/pair-device"),
        schedule: walkthrough(ptSchedule, "walkthrough/pt/schedule"),
        chatgpt: walkthrough(ptChatgpt, "tutorial/pt/chatgpt"),
    },
}
