// A new account is on UTC until the browser says where the user is (POST /dash/timezone, which never overrides a choice).

/** When `wanted`, sends the browser's zone. A failure is ignored: the next visit tries again. */
export async function detectTimezone(wanted: boolean, post: (zone: string) => Promise<unknown>, zone: string): Promise<void> {
    if (!wanted) return
    try {
        await post(zone)
    } catch {}
}
