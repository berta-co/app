// Which onboarding questions a device is asked, shared by the server and the dashboard (no imports).

/** Whoever is already on a computer is not asked whether they use one (the `device` question). */
export const askedQuestions = <Q extends { id: string }>(questions: Q[], onComputer: boolean): Q[] =>
    onComputer ? questions.filter((q) => q.id !== "device") : questions
