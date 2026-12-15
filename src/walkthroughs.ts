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

import enMobileAddContact from "../public/walkthrough/mobile/add-contact/slideshow.json"
import enMobileAddTemplate from "../public/walkthrough/mobile/add-template/slideshow.json"
import enMobilePairDevice from "../public/walkthrough/mobile/pair-device/slideshow.json"
import enMobileSchedule from "../public/walkthrough/mobile/schedule/slideshow.json"
import heMobileAddContact from "../public/walkthrough/mobile/he/add-contact/slideshow.json"
import heMobileAddTemplate from "../public/walkthrough/mobile/he/add-template/slideshow.json"
import heMobilePairDevice from "../public/walkthrough/mobile/he/pair-device/slideshow.json"
import heMobileSchedule from "../public/walkthrough/mobile/he/schedule/slideshow.json"
import esMobileAddContact from "../public/walkthrough/mobile/es/add-contact/slideshow.json"
import esMobileAddTemplate from "../public/walkthrough/mobile/es/add-template/slideshow.json"
import esMobilePairDevice from "../public/walkthrough/mobile/es/pair-device/slideshow.json"
import esMobileSchedule from "../public/walkthrough/mobile/es/schedule/slideshow.json"
import ptMobileAddContact from "../public/walkthrough/mobile/pt/add-contact/slideshow.json"
import ptMobileAddTemplate from "../public/walkthrough/mobile/pt/add-template/slideshow.json"
import ptMobilePairDevice from "../public/walkthrough/mobile/pt/pair-device/slideshow.json"
import ptMobileSchedule from "../public/walkthrough/mobile/pt/schedule/slideshow.json"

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

/** The recordings on a phone (walkthrough/run.ts --mobile): the guide shows them to phones; the chatgpt one is computer-only. */
export const MOBILE_WALKTHROUGHS: Record<Lang, Record<Exclude<WalkthroughId, "chatgpt">, Walkthrough>> = {
    en: {
        "add-contact": walkthrough(enMobileAddContact, "walkthrough/mobile/add-contact"),
        "add-template": walkthrough(enMobileAddTemplate, "walkthrough/mobile/add-template"),
        "pair-device": walkthrough(enMobilePairDevice, "walkthrough/mobile/pair-device"),
        schedule: walkthrough(enMobileSchedule, "walkthrough/mobile/schedule"),
    },
    he: {
        "add-contact": walkthrough(heMobileAddContact, "walkthrough/mobile/he/add-contact"),
        "add-template": walkthrough(heMobileAddTemplate, "walkthrough/mobile/he/add-template"),
        "pair-device": walkthrough(heMobilePairDevice, "walkthrough/mobile/he/pair-device"),
        schedule: walkthrough(heMobileSchedule, "walkthrough/mobile/he/schedule"),
    },
    es: {
        "add-contact": walkthrough(esMobileAddContact, "walkthrough/mobile/es/add-contact"),
        "add-template": walkthrough(esMobileAddTemplate, "walkthrough/mobile/es/add-template"),
        "pair-device": walkthrough(esMobilePairDevice, "walkthrough/mobile/es/pair-device"),
        schedule: walkthrough(esMobileSchedule, "walkthrough/mobile/es/schedule"),
    },
    pt: {
        "add-contact": walkthrough(ptMobileAddContact, "walkthrough/mobile/pt/add-contact"),
        "add-template": walkthrough(ptMobileAddTemplate, "walkthrough/mobile/pt/add-template"),
        "pair-device": walkthrough(ptMobilePairDevice, "walkthrough/mobile/pt/pair-device"),
        schedule: walkthrough(ptMobileSchedule, "walkthrough/mobile/pt/schedule"),
    },
}
