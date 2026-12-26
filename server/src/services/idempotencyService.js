
import { createHash, randomUUID } from "node:crypto";

import IdempotencyKey from "../models/IdempotencyKey.js";


// ==================== GENERATE HASH ====================

export function generateHash(value) {

    const text = typeof value === "string"
        ? value
        : JSON.stringify(value);

    return createHash("sha256")
        .update(text)
        .digest("hex");

}


// ==================== NORMALIZE PAYLOAD ====================

function normalizePayload(value) {

    if (Array.isArray(value)) {

        return value.map(normalizePayload);

    }

    if (value !== null && typeof value === "object") {

        return Object.fromEntries(

            Object.keys(value)
                .sort()
                .map(key => [

                    key,
                    normalizePayload(value[key])

                ])

        );

    }

    return value;

}


// ==================== GET OR CREATE KEY ====================

export async function getOrCreateKey({

    apiKey = process.env.TMS_API_KEY,
    operationId,
    awb,
    endpoint,
    payload = {}

}) {

    if (!apiKey || !operationId || !awb || !endpoint) {

        throw new Error("Required operation details are missing");

    }


    // Generate tenant identifier

    const tenantId = generateHash(apiKey);


    // Generate payload hash

    const payloadHash = generateHash(
        normalizePayload(payload)
    );


    // Search existing operation

    let operation = await IdempotencyKey.findOne({

        tenantId,
        operationId

    });


    // Create operation if it does not exist

    if (!operation) {

        try {

            operation = await IdempotencyKey.create({

                tenantId,
                operationId,
                key: randomUUID(),
                awb,
                endpoint,
                payloadHash,
                status: "PENDING"

            });

        } catch (error) {

            // Handle concurrent duplicate creation

            if (error.code !== 11000) {

                throw error;

            }

            operation = await IdempotencyKey.findOne({

                tenantId,
                operationId

            });

            if (!operation) {

                throw error;

            }

        }

    }


    // Prevent operation ID reuse with different data

    if (

        operation.payloadHash !== payloadHash ||

        operation.awb !== awb ||

        operation.endpoint !== endpoint

    ) {

        throw new Error(
            "Operation ID already exists with different data"
        );

    }


    return operation;

}


// ==================== CLAIM OPERATION ====================

export async function claimOperation(key) {

    const operation = await IdempotencyKey.findOneAndUpdate(

        {
            key: key,
            status: {
                $in: ["PENDING", "UNKNOWN"]
            }
        },

        {
            $set: {
                status: "IN_FLIGHT"
            }
        },

        {
            returnDocument: "after"
        }

    );

    return operation;

}


// ==================== MARK COMPLETED ====================

export async function markCompleted(key) {

    return IdempotencyKey.findOneAndUpdate(

        {

            key: key,

            status: "IN_FLIGHT"

        },

        {

            $set: {

                status: "COMPLETED",

                responseSnapshot: {
                    success: true
                }

            }

        },

        {

            returnDocument: "after"

        }

    );

}


// ==================== MARK FAILED ====================

export async function markFailed(key, statusCode) {

    return IdempotencyKey.findOneAndUpdate(

        {

            key: key,

            status: "IN_FLIGHT"

        },

        {

            $set: {

                status: "FAILED",

                responseSnapshot: {

                    success: false,

                    statusCode: statusCode

                }

            }

        },

        {

            returnDocument: "after"

        }

    );

}


// ==================== MARK UNKNOWN ====================

export async function markUnknown(key, diagnostic = {}) {

    return IdempotencyKey.findOneAndUpdate(

        {

            key: key,

            status: "IN_FLIGHT"

        },

        {

            $set: {

                status: "UNKNOWN",

                responseSnapshot: {
                    success: null,
                    statusCode: diagnostic.statusCode,
                    errorCode: diagnostic.errorCode
                }

            }

        },

        {

            returnDocument: "after"

        }

    );

}


// ==================== GET OPERATION ====================

export async function getOperation(

    operationId,

    apiKey = process.env.TMS_API_KEY

) {

    if (!apiKey || !operationId) {

        throw new Error("Operation ID and API key are required");

    }
  
    const tenantId = generateHash(apiKey);

    return IdempotencyKey.findOne({

        tenantId,

        operationId

    });

}


// ==================== CRASH RECOVERY ====================

export async function recoverInterruptedOperations() {

    const result = await IdempotencyKey.updateMany(

        {
            status: "IN_FLIGHT"
        },

        {
            $set: {
                status: "UNKNOWN",

                responseSnapshot: {
                    success: null
                }
            }
        }

    );

    console.log(
        `[Recovery] ${result.modifiedCount} interrupted operations recovered`
    );

    return result.modifiedCount;

}