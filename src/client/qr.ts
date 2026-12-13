import { env } from "./env"

type Qr = { addData(s: string): void; make(): void; createSvgTag(o: { cellSize: number; margin: number; scalable: boolean }): string }
// The QR encoder is a vendored browser module served as-is (not bundled), loaded only when pairing starts.
const loadQr = async (): Promise<(type: number, level: string) => Qr> => {
    return (await import(env().assets.qrcode)).default
}

/** The SVG markup of a pairing QR code (for `QrCode`, components/PairParts.tsx). */
export async function qrSvg(text: string): Promise<string> {
    const make = await loadQr()
    const code = make(0, "M")
    code.addData(text)
    code.make()
    return code.createSvgTag({ cellSize: 6, margin: 2, scalable: true })
}
