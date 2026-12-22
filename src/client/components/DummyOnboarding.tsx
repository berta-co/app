// The preview host: the real <Onboarding> with an in-memory API, its three steps held locally, then an end screen with Restart.
import { useMemo, useRef, useState } from "hono/jsx/dom"
import { tr } from "../i18n"
import { dummyOnboardingApi, DUMMY_PHONE } from "../dummy-onboarding-api"
import type { OnboardingState } from "../onboarding-api"
import type { Lang } from "../../i18n"
import { Onboarding } from "./Onboarding"

type Step = OnboardingState["step"]
const NEXT: Record<Step, Step | "end"> = { questionnaire: "pair", pair: "test", skipreason: "pair", greeting: "end", test: "end" }

export function DummyOnboarding({ lang, start, fail }: { lang: Lang; start: Step; fail: boolean }) {
    const t = tr().dash.onboarding
    const [step, setStep] = useState<Step | "end">(start)
    const [run, setRun] = useState(0)
    // A fresh API per run: the pretend pairing and the one failure start over.
    // The preview's Skip leads to the question, then back to pairing without Skip.
    const clicked = useRef(false)
    const [skipped, setSkipped] = useState(false)
    const api = useMemo(() => ({ ...dummyOnboardingApi({ lang, fail }), skipPair: async () => void (clicked.current = true) }), [run])
    const advance = () => {
        if (step === "pair" && clicked.current) return void ((clicked.current = false), setSkipped(true), setStep("skipreason"))
        // As the server: whoever asked for greetings schedules one instead of the test message.
        setStep(step === "pair" && api.wantsGreeting() ? "greeting" : NEXT[step as Step])
    }
    return (
        <>
            <p class="onb-dummy" role="note">{t.dummyNotice}</p>
            {step === "end" ? (
                <main class="onboarding">
                    <div class="onb-card">
                        <section class="onb-step">
                            <h1>{t.dummyDoneTitle}</h1>
                            <p class="muted">{t.dummyDoneBody}</p>
                            <button type="button" class="onb-primary" onClick={() => (clicked.current = false, setSkipped(false), setRun(run + 1), setStep(start))}>{t.dummyRestart}</button>
                        </section>
                    </div>
                </main>
            ) : (
                <Onboarding key={`${run}-${step}`} api={api} state={{ step, device_id: step === "test" ? 1 : null, phone: step === "test" ? DUMMY_PHONE : null, pair_skipped: skipped }} onAdvance={advance} />
            )}
        </>
    )
}
