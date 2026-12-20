import handler, { MAX_PROXY_BODY_BYTES, resolveClassificationApiKey, resolveClassificationApiUrl } from "@/pages/api/classify";
import type { NextApiRequest, NextApiResponse } from "next";
import { Readable } from "stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface MockRes {
    statusCode: number;
    headers: Record<string, string>;
    body: unknown;
    res: NextApiResponse;
}

function createMockRequest(options: {
    method?: string;
    headers?: Record<string, string | string[]>;
    body?: Buffer | string | Buffer[];
    remoteAddress?: string;
}): NextApiRequest {
    const chunks = Array.isArray(options.body) ? options.body : options.body !== undefined ? [Buffer.from(options.body)] : [];
    const stream = Readable.from(chunks) as unknown as NextApiRequest;
    stream.method = options.method ?? "POST";
    stream.headers = options.headers ?? {};
    Object.defineProperty(stream, "socket", {
        value: { remoteAddress: options.remoteAddress ?? "127.0.0.1" },
        configurable: true,
    });
    return stream;
}

function createMockResponse(): MockRes {
    const state: MockRes = {
        statusCode: 200,
        headers: {},
        body: null,
        res: {} as NextApiResponse,
    };

    const res = {
        setHeader(name: string, value: string) {
            state.headers[name.toLowerCase()] = String(value);
            return res;
        },
        status(code: number) {
            state.statusCode = code;
            return res;
        },
        json(payload: unknown) {
            state.body = payload;
            return res;
        },
        send(payload: unknown) {
            state.body = payload;
            return res;
        },
    } as unknown as NextApiResponse;

    state.res = res;
    return state;
}

describe("Next.js server-to-server /api/classify proxy", () => {
    const originalFetch = globalThis.fetch;
    const originalApiUrl = process.env.CLASSIFICATION_API_URL;
    const originalClassificationKey = process.env.CLASSIFICATION_API_KEY;
    const originalApiKey = process.env.API_KEY;

    beforeEach(() => {
        process.env.CLASSIFICATION_API_URL = "http://server-production:7051/api/classify";
        process.env.CLASSIFICATION_API_KEY = "super-secret-server-key";
        delete process.env.API_KEY;
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
        if (originalApiUrl === undefined) delete process.env.CLASSIFICATION_API_URL;
        else process.env.CLASSIFICATION_API_URL = originalApiUrl;
        if (originalClassificationKey === undefined) delete process.env.CLASSIFICATION_API_KEY;
        else process.env.CLASSIFICATION_API_KEY = originalClassificationKey;
        if (originalApiKey === undefined) delete process.env.API_KEY;
        else process.env.API_KEY = originalApiKey;
        vi.restoreAllMocks();
    });

    it("normalizes CLASSIFICATION_API_URL with trailing slash and falls back to API_KEY", () => {
        expect(resolveClassificationApiUrl()).toBe("http://server-production:7051/api/classify/");
        delete process.env.CLASSIFICATION_API_KEY;
        process.env.API_KEY = "shared-env-key";
        expect(resolveClassificationApiKey()).toBe("shared-env-key");
    });

    it("rejects non-POST methods with 405 and Allow: POST", async () => {
        const req = createMockRequest({ method: "GET" });
        const mockRes = createMockResponse();

        await handler(req, mockRes.res);

        expect(mockRes.statusCode).toBe(405);
        expect(mockRes.headers["allow"]).toBe("POST");
        expect(mockRes.body).toMatchObject({ success: false, status: 405 });
    });

    it("fails closed with 503 when server API key is not configured", async () => {
        delete process.env.CLASSIFICATION_API_KEY;
        delete process.env.API_KEY;
        const req = createMockRequest({
            method: "POST",
            headers: { "content-type": "multipart/form-data; boundary=---test" },
            body: "payload",
        });
        const mockRes = createMockResponse();

        await handler(req, mockRes.res);

        expect(mockRes.statusCode).toBe(503);
        expect(mockRes.body).toMatchObject({ success: false, status: 503 });
    });

    it("rejects non-multipart requests with 400", async () => {
        const req = createMockRequest({
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
        });
        const mockRes = createMockResponse();

        await handler(req, mockRes.res);

        expect(mockRes.statusCode).toBe(400);
        expect(mockRes.body).toMatchObject({ success: false, status: 400 });
    });

    it("rejects oversized requests via Content-Length and streamed overflow with 413", async () => {
        const headerReq = createMockRequest({
            method: "POST",
            headers: {
                "content-type": "multipart/form-data; boundary=---test",
                "content-length": String(MAX_PROXY_BODY_BYTES + 1),
            },
        });
        const headerRes = createMockResponse();
        await handler(headerReq, headerRes.res);
        expect(headerRes.statusCode).toBe(413);

        const streamReq = createMockRequest({
            method: "POST",
            headers: { "content-type": "multipart/form-data; boundary=---test" },
            body: [Buffer.alloc(MAX_PROXY_BODY_BYTES), Buffer.alloc(16)],
        });
        const streamRes = createMockResponse();
        await handler(streamReq, streamRes.res);
        expect(streamRes.statusCode).toBe(413);
    });

    it("forwards multipart payload, server X-API-Key, and client telemetry headers to upstream FastAPI", async () => {
        const upstreamPayload = JSON.stringify({
            success: true,
            status: 201,
            message: "Classification successful",
            data: { isAmbulance: true, confidence: 0.99, confidencePercent: "99.0%" },
        });
        const fetchMock = vi.fn().mockResolvedValue({
            status: 201,
            headers: new Headers({ "content-type": "application/json" }),
            text: async () => upstreamPayload,
        });
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        const rawBody = Buffer.from('------boundary\r\nContent-Disposition: form-data; name="file"; filename="a.wav"\r\n\r\nRIFF\r\n------boundary--\r\n');
        const req = createMockRequest({
            method: "POST",
            headers: {
                "content-type": "multipart/form-data; boundary=----boundary",
                "x-api-key": "spoofed-client-key",
                "cf-connecting-ip": "203.0.113.10",
                "cf-ipcountry": "ID",
                "cf-ipcity": "Balikpapan",
                "user-agent": "Mozilla/5.0 Chrome/130.0",
                "sec-ch-ua": '"Chromium";v="130"',
                "origin": "https://ambulance.itk-external.cloud",
                "referer": "https://ambulance.itk-external.cloud/",
            },
            body: rawBody,
        });
        const mockRes = createMockResponse();

        await handler(req, mockRes.res);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [calledUrl, calledInit] = fetchMock.mock.calls[0];
        expect(calledUrl).toBe("http://server-production:7051/api/classify/");
        expect(calledInit.method).toBe("POST");
        expect(calledInit.headers["x-api-key"]).toBe("super-secret-server-key");
        expect(calledInit.headers["content-type"]).toBe("multipart/form-data; boundary=----boundary");
        expect(calledInit.headers["cf-connecting-ip"]).toBe("203.0.113.10");
        expect(calledInit.headers["cf-ipcountry"]).toBe("ID");
        expect(calledInit.headers["cf-ipcity"]).toBe("Balikpapan");
        expect(calledInit.headers["user-agent"]).toBe("Mozilla/5.0 Chrome/130.0");
        expect(calledInit.headers["origin"]).toBe("https://ambulance.itk-external.cloud");
        expect(Buffer.from(calledInit.body as Uint8Array)).toEqual(rawBody);

        expect(mockRes.statusCode).toBe(201);
        expect(mockRes.body).toBe(upstreamPayload);
    });

    it("returns 502 on upstream network errors and 504 on timeout errors", async () => {
        globalThis.fetch = vi.fn().mockRejectedValueOnce(new Error("ECONNREFUSED")) as unknown as typeof fetch;
        const req1 = createMockRequest({
            method: "POST",
            headers: { "content-type": "multipart/form-data; boundary=---b" },
            body: "abc",
        });
        const res1 = createMockResponse();
        await handler(req1, res1.res);
        expect(res1.statusCode).toBe(502);

        const timeoutErr = new Error("The operation timed out");
        timeoutErr.name = "TimeoutError";
        globalThis.fetch = vi.fn().mockRejectedValueOnce(timeoutErr) as unknown as typeof fetch;
        const req2 = createMockRequest({
            method: "POST",
            headers: { "content-type": "multipart/form-data; boundary=---b" },
            body: "abc",
        });
        const res2 = createMockResponse();
        await handler(req2, res2.res);
        expect(res2.statusCode).toBe(504);
    });
});
