declare module "heic-convert" {
    type ConvertParams = {
        buffer: Buffer
        format: "JPEG" | "PNG"
        quality?: number
    }

    export default function convert(
        params: ConvertParams
    ): Promise<ArrayBuffer>
}