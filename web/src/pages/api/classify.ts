import type { IncomingMessage } from "http";
import type { NextApiRequest, NextApiResponse } from "next";

export const config = {
    api: {
        bodyParser: false,
    },
};

export const MAX_PROXY_BODY_BYTES = 15 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 115_000;

const FORWARDED_CLIENT_HEADERS = [
    "cf-connecting-ip",
    "true-client-ip",
    "x-real-ip",
    "x-forwarded-for",
    "cf-ipcountry",
    "cf-region",
    "cf-ipcity",
    "cf-timezone",
    "cf-asn",
    "cf-ray",
    "user-agent",
    "sec-ch-ua",
    "sec-ch-ua-platform",
    "sec-ch-ua-mobile",
    "accept-language",
    "origin",
    "referer",
] as const;

class PayloadTooLargeError extends Error {
    constructor() {
        super("File too large. Maximum request size exceeded.");
        this.name = "PayloadTooLargeError";
    }
}

export function resolveClassificationApiUrl(): string {
    const raw = (process.env.CLASSIFICATION_API_URL || "http://localhost:3001/api/classify/").trim();
    return raw.endsWith("/") ? raw : `${raw}/`;
}

export function resolveClassificationApiKey(): string {
    return (process.env.CLASSIFICATION_API_KEY || process.env.API_KEY || "").trim();
}

function getHeaderValue(header: string | string[] | undefined): string | null {
    if (!header) return null;
    const value = Array.isArray(header) ? header.join(", ") : header;
    const trimmed = value.trim();
    return trimmed || null;
}

export async function readBoundedBody(req: IncomingMessage, maxBytes: number = MAX_PROXY_BODY_BYTES): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > maxBytes) {
            throw new PayloadTooLargeError();
        }
        chunks.push(buf);
    }

    return Buffer.concat(chunks);
}

export default async function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
    if (req.method !== "POST") {
        res.setHeader("Allow", "POST");
        res.status(405).json({
            success: false,
            status: 405,
            message: "Method Not Allowed",
            data: null,
        });
        return;
    }

    const apiKey = resolveClassificationApiKey();
    if (!apiKey) {
        res.status(503).json({
            success: false,
            status: 503,
            message: "Classification service is not configured",
            data: null,
        });
        return;
    }

    const contentType = getHeaderValue(req.headers["content-type"]);
    if (!contentType || !contentType.toLowerCase().startsWith("multipart/form-data")) {
        res.status(400).json({
            success: false,
            status: 400,
            message: "Invalid Content-Type. Expected multipart/form-data.",
            data: null,
        });
        return;
    }

    const declaredLengthHeader = getHeaderValue(req.headers["content-length"]);
    if (declaredLengthHeader) {
        const declaredLength = Number(declaredLengthHeader);
        if (Number.isFinite(declaredLength) && declaredLength > MAX_PROXY_BODY_BYTES) {
            res.status(413).json({
                success: false,
                status: 413,
                message: "File too large. Maximum request size exceeded.",
                data: null,
            });
            return;
        }
    }

    let bodyBuffer: Buffer;
    try {
        bodyBuffer = await readBoundedBody(req, MAX_PROXY_BODY_BYTES);
    } catch (error) {
        if (error instanceof PayloadTooLargeError) {
            res.status(413).json({
                success: false,
                status: 413,
                message: error.message,
                data: null,
            });
            return;
        }
        res.status(400).json({
            success: false,
            status: 400,
            message: "Failed to read uploaded audio payload.",
            data: null,
        });
        return;
    }

    const upstreamHeaders: Record<string, string> = {
        "content-type": contentType,
        "content-length": String(bodyBuffer.length),
        "x-api-key": apiKey,
    };

    for (const headerName of FORWARDED_CLIENT_HEADERS) {
        const val = getHeaderValue(req.headers[headerName]);
        if (val) {
            upstreamHeaders[headerName] = val;
        }
    }

    const remoteAddr = req.socket?.remoteAddress;
    if (remoteAddr && !upstreamHeaders["x-forwarded-for"] && !upstreamHeaders["x-real-ip"]) {
        upstreamHeaders["x-forwarded-for"] = remoteAddr;
    }

    const upstreamUrl = resolveClassificationApiUrl();

    try {
        const upstreamResponse = await fetch(upstreamUrl, {
            method: "POST",
            headers: upstreamHeaders,
            body: new Uint8Array(bodyBuffer),
            signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });

        const responseText = await upstreamResponse.text();
        const upstreamContentType = upstreamResponse.headers.get("content-type") || "application/json";

        res.status(upstreamResponse.status);
        res.setHeader("Content-Type", upstreamContentType);
        res.send(responseText);
    } catch (error) {
        const isTimeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        const status = isTimeout ? 504 : 502;
        const message = isTimeout ? "Classification request timed out. Please try again." : "Classification service is temporarily unavailable.";

        res.status(status).json({
            success: false,
            status,
            message,
            data: null,
        });
    }
}
