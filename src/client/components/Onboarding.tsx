// The onboarding (docs/superpowers/specs/2026-12-13-onboarding-design.md): one step at a time, full screen, mobile first. The server
// knows the step; each screen reports its end through `onAdvance`, and the host fetches the state again (the dashboard: its store;
// the dummy page: its own). It owns no store and talks to the server only through `api`.
import type { OnboardingProps } from "../onboarding-api"
import { tr } from "../i18n"
import { OnboardingPair } from "./OnboardingPair"
import { OnboardingSkipReason } from "./OnboardingSkipReason"
import { OnboardingQuestionnaire } from "./OnboardingQuestionnaire"
import { OnboardingTest } from "./OnboardingTest"
import { OnboardingGreeting } from "./OnboardingGreeting"

/** Sign-in is step 1, done by the time this shows. */
const STEP_NUMBER = { questionnaire: 2, pair: 3, skipreason: 3, greeting: 4, test: 4 } as const
const STEPS = 4

/** `testDone`: the host keeps the test or greeting step showing after the server marked it done, until the user continues. */
export function Onboarding({ api, state, onAdvance, testDone }: OnboardingProps & { testDone?: boolean }) {
    const t = tr().dash.onboarding
    const n = STEP_NUMBER[state.step]
    return (
        <main class="onboarding">
            <div class="onb-card">
                <header class="onb-head">
                    <p class="onb-brand">berta.co</p>
                    <p class="onb-progress muted small" id="onb-progress">{t.progress(n, STEPS)}</p>
                    <ol class="onb-bar" role="progressbar" aria-labelledby="onb-progress" aria-valuemin={1} aria-valuemax={STEPS} aria-valuenow={n}>
                        {Array.from({ length: STEPS }, (_, i) => <li class={i < n ? "on" : ""}></li>)}
                    </ol>
                </header>
                {state.step === "pair" ? (
                    <OnboardingPair api={api} state={state} onAdvance={onAdvance} />
                ) : state.step === "skipreason" ? (
                    <OnboardingSkipReason api={api} state={state} onAdvance={onAdvance} />
                ) : state.step === "questionnaire" ? (
                    <OnboardingQuestionnaire api={api} state={state} onAdvance={onAdvance} />
                ) : state.step === "greeting" ? (
                    <OnboardingGreeting api={api} state={state} onAdvance={onAdvance} done={testDone} />
                ) : (
                    <OnboardingTest api={api} state={state} onAdvance={onAdvance} done={testDone} />
                )}
            </div>
        </main>
    )
}
