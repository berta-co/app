/** `p`, or a rejection with `onTimeout()` if it has not settled in `ms`. `p` itself goes on; what it brings later is ignored. */
export const withTimeout = <T>(p: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> =>
    new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(onTimeout()), ms)
        p.then(resolve, reject).finally(() => clearTimeout(t))
    })
