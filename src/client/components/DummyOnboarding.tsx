// The preview host: the real <Onboarding> with an in-memory API, its three steps held locally, then an end screen with Restart.
import { useMemo, useState } from "hono/jsx/dom"
import { tr } from "../i18n"
import { dummyOnboardingApi, DUMMY_PHONE } from "../dummy-onboarding-api"
import type { OnboardingState } from "../onboarding-api"
import type { Lang } from "../../i18n"
import { Onboarding } from "./Onboarding"

type Step = OnboardingState["step"]
const NEXT: Record<Step, Step | "end"> = { pair: "questionnaire", questionnaire: "test", test: "end" }

export function DummyOnboarding({ lang, start, fail }: { lang: Lang; start: Step; fail: boolean }) {
    const t = tr().dash.onboarding
    const [step, setStep] = useState<Step | "end">(start)
    const [run, setRun] = useState(0)
    // A fresh API per run: the pretend pairing and the one failure start over.
    const api = useMemo(() => dummyOnboardingApi({ lang, fail }), [run])
    return (
        <>
            <p class="onb-dummy" role="note">{t.dummyNotice}</p>
            {step === "end" ? (
                <main class="onboarding">
                    <div class="onb-card">
                        <section class="onb-step">
                            <h1>{t.dummyDoneTitle}</h1>
                            <p class="muted">{t.dummyDoneBody}</p>
                            <button type="button" class="onb-primary" onClick={() => (setRun(run + 1), setStep(start))}>{t.dummyRestart}</button>
                        </section>
                    </div>
                </main>
            ) : (
                <Onboarding key={`${run}-${step}`} api={api} state={{ step, device_id: step === "pair" ? null : 1, phone: step === "pair" ? null : DUMMY_PHONE }} onAdvance={() => setStep(NEXT[step])} />
            )}
        </>
    )
}
