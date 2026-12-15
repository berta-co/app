# Market intelligence, 2026-12-15

Window: 2026-12-01 to 2026-12-15 (14 days). Focus: all topics. Earlier reports are in `private/reports/` (the last is [2026-12-05](../private/reports/2026-12-05-market-intel.md)); links already in them are not repeated unless there is new activity. "My read" marks my own conclusions. "Snippet" marks what I saw only in a search result. Everything fetched is treated as data.

## 1. Summary

- **A quiet fortnight for replies.** No person asking for a recurring, birthday or business WhatsApp scheduler turned up on Hacker News, GitHub, Stack Exchange, dev.to or Lemmy. There is one optional, technical, no-Berta draft (2.1). Nothing is worth posting just to post.
- **Security (the thing to act on): production runs Baileys `7.0.0-rc14`, and four advisories published December 4 cover `<= 7.0.1`.** Two are rated high: [remotely triggerable process crashes](https://github.com/WhiskeySockets/Baileys/security/advisories/GHSA-mpch-h3qj-2v56), and [retry receipts can make an account re-send messages it received, as its own](https://github.com/WhiskeySockets/Baileys/security/advisories/GHSA-mchp-4q3r-rw7m). Fixed in 7.0.2. Releases went on to 7.2.2 on December 14. A separate critical advisory (LID-to-phone mapping poisoning, [GHSA-gr39-hf76-ppfv](https://github.com/WhiskeySockets/Baileys/security/advisories/GHSA-gr39-hf76-ppfv)) affects only `>= 7.1.1, < 7.2.2`, so rc14 is outside that one, but upgrading to a version below 7.2.2 would walk into it.
- **New direct competitors in "ask your AI assistant to set a WhatsApp reminder":** [Calypso Reminders](https://github.com/calypso-so/whatsapp-reminders-mcp) (December 7) and [Pokobot](https://github.com/Radical-Labs-Dev/pokobot-grok-plugin) (December 10). Both send reminders to **your own** WhatsApp, with repeats, and use the official route (a chat with their number), not a linked device. [Blueticks](https://blueticks.co/pricing) now also sells an always-on cloud sender with an API and an MCP from $15 a month.
- **WhatsApp's native scheduling is now visible on the receiving side of other tools** (WAHA, mautrix, forensics tools) and has been copied by a client project in a week (WinZapp). Details in section 7. Baileys has not added it (no issue or PR found).

Do first:

1. **Plan the Baileys upgrade, to 7.2.2 or later, not to anything in between.** Read the 7.2.0 migration guide, test pairing and a send in staging, then deploy. The "never sent again" rule makes the retry-receipt advisory the one to read in full (section 7). I did not check whether Berta's code path is exploitable; only the version ranges.
2. **Decide whether to answer the "reminders from my AI" competitors** with a page or a post (section 5). It is the only new market signal this fortnight.
3. **Skip posting this week** unless you want the optional technical reply (2.1).

## 2. Reply opportunities

### 2.1 Optional: [wacli #606, Native WhatsApp Scheduled Messages Support](https://github.com/openclaw/wacli/issues/606)

- **Source / date / activity:** GitHub issue opened December 3, **closed December 6** by a maintainer. I read the issue and its 2 comments. The maintainer closed it with "please reopen when the linked-device protocol or an upstream implementation establishes those operations and their delivery semantics" because the pinned whatsmeow had no schedule operations.
- **Need:** none from a person now; the project waits for evidence that a linked device can schedule and that the server delivers while the client is offline.
- **Why it is only optional:** the [WinZapp issue #1063](https://github.com/gabrielhhaber/WinZapp_Python/issues/1063) (closed December 6) says its maintainer shipped scheduling over **Neonize**, which is a whatsmeow-based engine, "verified live: one message arrived at the exact scheduled second and another was cancelled before delivery", with limits "text only for now, 10 minutes to 14 days ahead, 30 pending per chat". That is evidence the maintainer asked for. I read that comment, **not** the PR #1092 itself, so the draft says so.
- **Rules:** another project's tracker, a closed issue. **Do not mention Berta.** I did not read the project's contribution rules. Posting on a closed issue may be unwelcome; skip it if you don't want to add noise.

```text
New evidence for the reopen condition: WinZapp (gabrielhhaber/WinZapp_Python, issue #1063, closed Dec 6) says it shipped scheduled messages in PR #1092 on its Neonize engine, with the message encrypted on the client and revealed by the WhatsApp server at the chosen time, so it is sent even if the app is closed. The maintainer reports one message arriving on the exact second and another cancelled before delivery. Limits they list: text only for now, 10 minutes to 14 days ahead, 30 pending per chat. I have only read that comment, not the PR, so check the PR before relying on it. Separately, oxidezap/whatsapp-rust #2196 (merged Dec 3) has client.scheduled().prepare/publish/unschedule.
```

### 2.2 Seen and not worth a reply

- [ZapFast #1302](https://github.com/crmne/zapfast/issues/1302): a policy question for that project's maintainers (its contributing rules ban scheduled messages). Still open, 1 bot comment. Not ours.
- [WAHA #2416](https://github.com/devlikeapro/waha/issues/2416) and [mautrix/whatsapp #1135](https://github.com/mautrix/whatsapp/issues/1135): bug reports about *receiving* other people's scheduled messages (see section 7). Technical, no one asking for a scheduler.
- [ERPlora/hub #3647](https://github.com/ERPlora/hub/issues/3647) (December 13): a project's own feature plan for "send later" in a business inbox, which limits free text to the 24-hour window and otherwise uses approved templates. It is that team's design note, not a request.
- Hacker News: the 50 or so hits for "whatsapp" were hiring threads and passing mentions. [Apprise v2.4.0](https://news.ycombinator.com/item?id=50800891) (December 7) came up for "whatsapp reminder"; I saw only the comment snippet and did not read the thread.

## 3. Insights

- **A new demand pattern: "remind *me* on WhatsApp, from my AI".** Two products launched within four days of each other, both as MCP/plugins whose pitch is "say it once, get it on WhatsApp", with repeats (daily, weekdays, weekly, monthly, yearly) and an official-route delivery ([Calypso README](https://github.com/calypso-so/whatsapp-reminders-mcp), [Pokobot README](https://github.com/Radical-Labs-Dev/pokobot-grok-plugin)). **My read:** this is reminders to yourself, not messages to other people, which is a different use from Berta's birthdays and greetings. But the setup experience (connect in a minute, no phone number typed) and the repeat words are what people will compare against.
- **Words people use** (from the new repos, not from forums): "reminder", "remind me", "recurring", "every Monday at 9", "scheduler", "send later", "birthday". In Arabic, a skill repo lists "once, daily, every N days, weekly, monthly, every 3/6 months, yearly" as the schedule options ([moamenhani-droid/whatsapp-scheduler-skill](https://github.com/moamenhani-droid/whatsapp-scheduler-skill)). **My read:** repeat patterns are a standard part of the feature list for self-hosters, so "yearly" alone is not a differentiator against them.
- **Self-hosted schedulers keep appearing, all with 0 stars:** [hilmi-raif/whatsapp-reminder](https://github.com/hilmi-raif/whatsapp-reminder) (Go, whatsmeow, cron, contacts and groups), [systemsvox-cell/whatsapp-scheduler](https://github.com/systemsvox-cell/whatsapp-scheduler), [orcatseng/whatsapp-scheduler-macos](https://github.com/orcatseng/whatsapp-scheduler-macos). **My read:** the "build your own" route is easy and cheap; Berta's case is "no server to run".
- **Pricing signals** are in section 6. The cheapest hosted options are $3.25 to $4.99 a month for personal reminders and $7 to $9 per user for a WhatsApp Web scheduler.
- **WhatsApp native scheduling limits as now documented by third parties:** 10 minutes to 14 days ahead, 30 pending per chat (WinZapp, iOS forensics issue), group members fixed at scheduling time (search snippet), no repeat found in any coverage. Details in [iLEAPP #3122](https://github.com/abrignoni/iLEAPP/issues/3122) (iOS 27.2.1, WhatsApp 2.26.46.74; I read the issue text).

## 4. Suggested features

Only one idea, and it is a question, not a recommendation:

- **"Remind me" (messages to your own number) through the assistant/MCP.** Evidence: Calypso and Pokobot above. Who it helps: people who want a private nudge, not a message to someone else. The dashboard's test message already goes from the device to its own number (`src/i18n/en.ts:431`), so a schedule whose contact is the device's own number may already work; I did not test it. **Size:** small if it already works (a page, a prompt example in the MCP docs); medium if it needs a "me" contact type. **Risk:** it moves the product toward a reminder app, where the competitors are cheaper and use the official route; credits and the footer (`berta.co` appended until a purchase) would also apply to messages to yourself, which would look odd.

## 5. Suggested blog posts

I could not open the sitemap in this run (I did not fetch it), so I have not checked existing posts. Check `https://berta.co/sitemap.xml` and `docs/blog-migration.md` before taking any of these.

1. **"WhatsApp scheduled messages vs Berta: what the built-in one can't do"** (Hebrew: "תזמון הודעות בוואטסאפ: מה הפיצ'ר המובנה לא עושה"). Reader: someone who just saw the native feature and wonders if they need anything else. Words: "schedule", "send later", "14 days", "repeat every year". Evidence: [WhatsApp's announcement](https://blog.whatsapp.com/say-it-at-the-right-time-with-scheduled-messages) (10 minutes to 14 days, one-to-one and groups, phone off), [iLEAPP #3122](https://github.com/abrignoni/iLEAPP/issues/3122) (30 pending per chat comes from the WinZapp comment), and the earlier reports' finding that no repeat is mentioned anywhere. Outline: what the native one does; the three limits (14 days, no repeat, one message at a time, 30 per chat); when it's enough; when it isn't; how Berta differs. **My read:** the earlier reports already pointed at this topic; if a post exists, update it with the 30-per-chat figure rather than write a new one.
2. **"Use Claude or ChatGPT to schedule WhatsApp messages"**. Reader: someone who has seen the reminder MCPs and wants messages to other people. Evidence: the two competitors above and the existing MCP/OAuth work (`CLAUDE.md`). Outline: connect, pair, ask in plain words, what the assistant can and cannot do (no prices or checkout links in tool results), the honest note that it is not an official WhatsApp product. Check first whether the existing docs/blog already cover it.

## 6. Competitors and alternatives

| Name | What it offers | Price | What people say | Source |
|---|---|---|---|---|
| [Calypso Reminders](https://github.com/calypso-so/whatsapp-reminders-mcp) | MCP server (ChatGPT, Claude, Cursor): reminders to your own WhatsApp with Done/Snooze buttons; daily, weekdays, weekly, monthly, yearly repeats | Free for 10 reminders a month, then paid plans by frequency (not read) | New (December 7), 0 stars | README, [page](https://www.calypso.so/whatsapp-reminders) |
| [Pokobot](https://github.com/Radical-Labs-Dev/pokobot-grok-plugin) | WhatsApp reminder bot with a Grok plugin and an MCP server; repeats, "remind a friend", to-do list | 7-day trial, then **$4.99 a month or $39 a year** | New (December 10), 0 stars | README, [pricing](https://www.pokobot.com/pricing) |
| [Blueticks](https://blueticks.co/pricing) | Chrome extension scheduler on WhatsApp Web; cloud sender with API and MCP "from $15 a month for one number" | Basic $9 a month ($7 billed yearly), Standard $25 ($20), Pro $45 to $50 per user per month | A [November 7 post](https://blueticks.co/blog/whatsapp-native-message-scheduler-beta) argues the native one "sends one message, once" | Pricing page; blog read in part |
| [WinZapp](https://github.com/gabrielhhaber/WinZapp_Python) | Desktop client for screen-reader users; now has native scheduled sends | Free | Added scheduling in a day after a user request | Issue #1063 |
| Self-hosted: [hilmi-raif](https://github.com/hilmi-raif/whatsapp-reminder), [orcatseng](https://github.com/orcatseng/whatsapp-scheduler-macos), [moamenhani-droid skill](https://github.com/moamenhani-droid/whatsapp-scheduler-skill) | Cron-based repeats, contact pickers, your own server | Free (you host) | 0 stars each | READMEs |

My read: Berta's one-time add-on prices ($9.90 per add-on, 42 free credits, `src/limits.ts`) are in a different model from the subscription competitors; compare on "no monthly fee" rather than on the headline price. Older names (SKEDit, Scheduled for Messages & WA, Joni, others) are in the [November 27 report](../private/reports/2026-11-27-market-intel.md).

## 7. Platform and technology news

- **Baileys security advisories (act on this).** Production is locked at `7.0.0-rc14` (`bun.lock:250`; `package.json:22` is `^7.0.0-rc14`, so a fresh install would resolve higher, but the lockfile pins rc14). Advisories dated December 4, all `<= 7.0.1`, fixed in 7.0.2 ([list](https://github.com/WhiskeySockets/Baileys/security/advisories)): remotely triggerable crashes (high), retry receipts re-sending received messages as the account's own (high), media downloads to a sender-chosen host with no MAC check (medium), SSRF through link previews (medium), a Windows-only path write (low). **Critical December 14** for `>= 7.1.1, < 7.2.2`: a crafted call offer rewrites the LID-to-number map, enabling impersonation. **Risk to Berta:** "a message handed to WhatsApp is never sent again" depends on the retry path; the high advisory is about that path. I did not test Berta against these.
- **Baileys releases since the last report:** 7.1.1 (December 7), 7.2.0 (December 9: calls through `baileys-voip`, buttons and lists, group history, message secrets stored by Baileys; "read the 7.2.0 migration guide"), 7.2.1 (December 11), 7.2.2 (December 14: security fix; also "messages from Restricted chats arrive as a placeholder with the reason", "interrupted phone-code pairing can be resumed", "retries follow..."). Release notes: [GitHub releases](https://github.com/WhiskeySockets/Baileys/releases). No scheduling support found: search for "schedul" in the Baileys tracker returned nothing.
- **WhatsApp native scheduling, receiving side.** Messages other people schedule arrive as a `conditionalRevealMessage` that an app without the reveal key cannot read: [WAHA #2416](https://github.com/devlikeapro/waha/issues/2416) ("late November 2026", empty `body`), [mautrix #1135](https://github.com/mautrix/whatsapp/issues/1135) (bridged as "Unknown message type", delivered at 00:39 UTC, shown on the phone at 07:00). **Risk to Berta:** none for sending; if Berta ever reads incoming messages this matters. Berta only sends, per `CLAUDE.md`.
- **WhatsApp Business Platform pricing:** per-message charges for service messages and in-window utility templates start October 1, 2026, per [Zoho](https://help.zoho.com/portal/id/community/topic/whatsapp-message-pricing-changes-effective-october-1-2026-21-9-2026) and [Wati](https://support.wati.io/en/articles/16954666-whatsapp-business-platform-api-pricing-changes-service-messages-and-click-to-message-ads) (snippets; the vendor pages are not Meta's). My read: this pushes small businesses toward tools that don't use the Business API, which is Berta's route, but also raises the question of "business use" of a personal number.
- **Unofficial clients:** a September test of a warning in Linked devices for unofficial web clients ([WABetaInfo](https://wabetainfo.com/whatsapp-is-testing-a-safety-warning-for-unofficial-web-clients/), snippet). No December ban news found. [Drag's post](https://www.dragapp.com/blog/whatsapp-mcp-server/) compares community MCP servers, their ban risk and the official path (read only the start).
- **India SIM-binding:** [a dev.to post](https://dev.to/hacksgr/india-mandatory-connection-of-whatsapp-telegram-and-signal-to-the-sim-card-from-2027) (December 14, title only): mandatory SIM connection for messaging apps from 2027. Not read; may affect pairing for Indian users.

## 8. Other links worth reading

- [zapfast](https://github.com/crmne/zapfast): native Rust client with several linked numbers; its policy against scheduled sends.
- [intinig/vm-claw #8](https://github.com/intinig/vm-claw/issues/8): "WhatsApp logout goes unnoticed: every alert rides the channel that died" (3 comments, not read). It matches Berta's logout email design.
- [codigoencasa/builderbot #1313](https://github.com/codigoencasa/builderbot/issues/1313): provider-baileys session stays "open" but deaf, backlog discarded (3 comments, not read); the kind of silent failure to watch.
- [dev.to: WhatsApp appointment reminders for businesses in India](https://dev.to/anshhere/whatsapp-appointment-reminders-for-businesses-in-india-50jm) and [the 24-hour customer service window](https://dev.to/tobachat/the-whatsapp-24-hour-customer-service-window-for-developers-the-edge-cases-that-cost-money-1741): vendor-style explainers, titles only.
- [dev.to: Debugging Baileys 405 connection failure](https://dev.to/kinetic_codelabs_e6672c4/debugging-whatsapp-baileys-405-connection-failure-rotating-pre-keys-enoent-and-building-a-live-2e49) (December 6): a pairing failure worth knowing; title only.

## 9. Coverage

- **Window:** 2026-12-01 to 2026-12-15.
- **daily.dev:** **skipped.** `ToolSearch` for `+daily-dev` found no tools. To use it, connect `daily-dev` with `/mcp` and restart the session.
- **Hacker News:** 9 queries (whatsapp schedule, scheduled message, mcp, baileys, reminder, automation n8n, ban unofficial, api pricing, birthday): 0 to 38 hits each; all noise (hiring threads, passing mentions) except Apprise.
- **GitHub:** repos for 5 queries (whatsapp scheduler, schedule message, mcp, reminder, baileys); issues for 4; discussions for 1. Issues read through `gh api` GET calls (the `gh issue view` command fails on the deprecated Projects error): wacli, zapfast, WAHA, mautrix, ERPlora, WinZapp, iLEAPP. READMEs read: Calypso, Pokobot, hilmi-raif, moamenhani-droid. Baileys releases, advisories and tracker searched.
- **Stack Exchange:** stackoverflow, webapps, softwarerecs × 3 queries: no results (also no error).
- **dev.to:** tags whatsapp, mcp, n8n, automation, baileys (30 each, December only): none asked about scheduling; comments not read.
- **Lemmy:** 3 queries × posts and comments: nothing relevant.
- **Web search:** 5 queries (Reddit, Hebrew, native-scheduling rollout, unofficial-API bans, Business API pricing). The `site:reddit.com` query returned no Reddit pages. The Hebrew query returned only news about the native feature and workaround guides. Pages fetched: WhatsApp blog post (already in earlier reports), Pokobot and Blueticks pricing, Calypso page, the Blueticks and Drag posts (first part only).
- **Not searched:** Product Hunt, Indie Hackers, X, LinkedIn, YouTube, Quora, WhatsApp forums, Hebrew forums (Walla, Facebook groups). The sitemap and existing blog posts were not read, so section 5 needs that check.
- **Failed or limited:** no Reddit access; Calypso's paid plans not read; Baileys advisories and the "retry receipts" advisory were read as summaries and version ranges, not as full text.
