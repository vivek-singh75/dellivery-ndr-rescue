
import axios from "axios";
import Bottleneck from "bottleneck";
import { randomUUID } from "node:crypto";


// ==================== SLEEP ====================

function sleep(ms) {

    return new Promise((resolve) => {

        setTimeout(resolve, ms);

    });

}


// ==================== IDEMPOTENCY KEY ====================

export function generateIdempotencyKey() {

    return randomUUID();

}


// ==================== RATE LIMITER ====================

const limiters = new Map();

function getRateLimiter(apiKey) {

    if (!limiters.has(apiKey)) {

        const limiter = new Bottleneck({

            minTime: 2100,

            maxConcurrent: 1

        });

        limiters.set(apiKey, limiter);

    }

    return limiters.get(apiKey);

}


// ==================== COMMON TMS REQUEST ====================

export async function tmsRequest({

    method,
    path,
    params,
    data,
    apiKey = process.env.TMS_API_KEY,
    idempotencyKey,
    bestEffort = false

}) {
    if (!apiKey) {

        throw new Error("TMS API key is required");

    }
    // Create headers
    const headers = {

        Authorization: `Bearer ${apiKey}`

    };
    // Add idempotency key

    if (idempotencyKey) {

        headers["Idempotency-Key"] = idempotencyKey;

    }
    // Maximum attempts

    // Only an optional chat status refresh is allowed to skip retries.
    const fastRead = method === "GET" && bestEffort === true;
    const maxAttempts = fastRead ? 1 : (method === "GET" || idempotencyKey ? 3 : 1);

    // Retry loop

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {

        try {

            const limiter = getRateLimiter(apiKey);

            const response = await limiter.schedule(() =>

                axios({

                    timeout: fastRead ? 2500 : 12000,

                    method: method,

                    url: `${process.env.TMS_BASE_URL}${path}`,

                    headers: headers,

                    params: params,

                    data: data

                })

            );

            return response.data;

        } catch (error) {

            const status = error.response?.status;
            const code = typeof error.code === "string" && /^[A-Z0-9_]{1,50}$/.test(error.code)
                ? error.code : "UNKNOWN";
            // Log only safe diagnostic metadata. Never log credentials, URL, payload or PII.
            console.warn("[TMS]", method, "HTTP:", Number.isInteger(status) ? status : "NO_RESPONSE",
                "code:", code, "attempt:", attempt + "/" + maxAttempts,
                fastRead ? "(optional chat refresh)" : "");

            const isNetworkError =
                !error.response && !!error.request;


            // ==================== RATE LIMIT ERROR ====================

            if (status === 429 && attempt < maxAttempts) {

                const retryAfter =
                    error.response?.headers["retry-after"];

                const seconds = Number(retryAfter);

                const delay =
                    retryAfter &&
                    Number.isFinite(seconds) &&
                    seconds >= 0
                        ? seconds * 1000
                        : 60000;

                console.log(
                    `Rate limit exceeded. Waiting ${delay}ms`
                );

                await sleep(delay);

                continue;

            }


            // ==================== SERVER OR NETWORK ERROR ====================

            if (
                (status >= 500 || isNetworkError) &&
                attempt < maxAttempts
            ) {

                const jitter =
                    Math.floor(Math.random() * 250);

                const delay =
                    1000 * (2 ** (attempt - 1)) + jitter;

                console.log(
                    `${method} request failed. Retrying after ${delay}ms`
                );

                await sleep(delay);

            } else {

                throw error;

            }

        }

    }

}


// ==================== GET NDR EVENTS ====================

export async function getNdrEvents(

    page = 1,
    perPage = 50,
    apiKey

) {

    return tmsRequest({

        method: "GET",

        path: "/v1/ndr",

        params: {

            page: page,

            per_page: perPage

        },

        apiKey: apiKey

    });

}


// ==================== GET ALL NDR EVENTS ====================

export async function getAllNdrEvents(apiKey) {

    let page = 1;

    let allEvents = [];

    while (page !== null) {

        const response =
            await getNdrEvents(page, 50, apiKey);

        allEvents.push(...response.data);

        console.log(`Page ${page} fetched successfully`);

        page = response.next_page ?? null;

    }

    return allEvents;

}


// ==================== GET SHIPMENT ====================

export async function getShipment(awb, apiKey, { bestEffort = false } = {}) {

    return tmsRequest({

        method: "GET",

        path: `/v1/shipments/${awb}`,

        apiKey: apiKey,
        bestEffort
    });

}


// ==================== CHECK PINCODE ====================

export async function checkPincode(pincode, apiKey) {

    return tmsRequest({

        method: "GET",

        path: `/v1/pincodes/${pincode}`,

        apiKey: apiKey

    });

}


// ==================== SCHEDULE REATTEMPT ====================

export async function scheduleReattempt(

    awb,
    date,
    slot,
    note,
    apiKey,
    idempotencyKey

) {

    return tmsRequest({

        method: "POST",

        path: `/v1/shipments/${awb}/reattempt`,

        apiKey: apiKey,

        idempotencyKey: idempotencyKey,

        data: {

            date: date,

            slot: slot,

            note: note

        }

    });

}


// ==================== UPDATE ADDRESS ====================

export async function updateAddress(

    awb,
    line1,
    landmark,
    city,
    pincode,
    apiKey,
    idempotencyKey

) {

    return tmsRequest({

        method: "POST",

        path: `/v1/shipments/${awb}/address`,

        apiKey: apiKey,

        idempotencyKey: idempotencyKey,

        data: {

            line1: line1,

            landmark: landmark,

            city: city,

            pincode: pincode

        }

    });

}


// ==================== SWITCH TO PREPAID ====================

export async function switchToPrepaid(

    awb,
    apiKey,
    idempotencyKey

) {

    return tmsRequest({

        method: "POST",

        path: `/v1/shipments/${awb}/payment-mode`,

        apiKey: apiKey,

        idempotencyKey: idempotencyKey,

        data: {

            mode: "prepaid"

        }

    });

}


// ==================== CONFIRM RTO ====================

export async function confirmRto(

    awb,
    reason,
    apiKey,
    idempotencyKey

) {

    return tmsRequest({

        method: "POST",

        path: `/v1/shipments/${awb}/rto`,

        apiKey: apiKey,

        idempotencyKey: idempotencyKey,

        data: {

            reason: reason

        }

    });

}


// ==================== OPT OUT ====================

export async function optOut(

    awb,
    apiKey,
    idempotencyKey

) {

    return tmsRequest({

        method: "POST",

        path: `/v1/shipments/${awb}/opt-out`,

        apiKey: apiKey,

        idempotencyKey: idempotencyKey,

        data: {}

    });

}
