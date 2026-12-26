
import {

    scheduleReattempt,
    updateAddress,
    switchToPrepaid,
    confirmRto,
    optOut,
    getShipment
} from "./tmsClient.js";


import {

    getOrCreateKey,
    claimOperation,
    markCompleted,
    markFailed,
    markUnknown,
    getOperation

} from "./idempotencyService.js";


import {

    validateReattempt,
    validateAddress,
    validatePincodeServiceability

} from "./validationService.js";


import ValidationError from "../errors/ValidationError.js";


// ==================== COMMON WRITE OPERATION ====================

export async function executeWriteOperation({

    apiKey = process.env.TMS_API_KEY,
    operationId,
    awb,
    endpoint,
    payload = {},
    validate,
    execute,
    reconcile
}) {

    // STEP 1: Get persistent idempotency key

    const operation = await getOrCreateKey({

        apiKey,
        operationId,
        awb,
        endpoint,
        payload

    });


    // STEP 2: Already completed

    if (operation.status === "COMPLETED") {

        return {

            success: true,
            duplicate: true,
            status: "COMPLETED"

        };

    }


    // STEP 3: Already failed

    if (operation.status === "FAILED") {

        return {

            success: false,
            status: "FAILED"

        };

    }


    // STEP 4: Claim operation

    const claimed = await claimOperation(operation.key);


    if (!claimed) {

        const current = await getOperation(
            operationId,
            apiKey
        );

        return {

            success: current?.status === "COMPLETED",
            duplicate: true,
            status: current?.status || "UNKNOWN"

        };

    }


    // STEP 5: Validate before sending a new write

    if (operation.status === "PENDING") {

        try {

            if (typeof validate === "function") {

                await validate();

            }

        } catch (error) {

            if (error instanceof ValidationError) {

                await markFailed(operation.key, 400);

                return {

                    success: false,
                    status: "FAILED",
                    statusCode: 400,
                    message: error.message

                };

            }

            // Validation service unavailable.
            // No write has been sent.

            await markUnknown(operation.key);

            return {

                success: false,
                status: "UNKNOWN",
                message: "Unable to validate operation"

            };

        }

    }


    // STEP 6: Execute TMS write

    let response;

    try {

        // Revalidate recovered operations before replay.
        // If validation now fails, preserve uncertainty.

        if (
            operation.status === "UNKNOWN" &&
            typeof validate === "function"
        ) {

            await validate();

        }

        response = await execute(operation.key);

    } catch (error) {

        const statusCode = error.response?.status;
        const errorCode = typeof error.code === "string" &&
            /^[A-Z0-9_]{1,50}$/.test(error.code) ? error.code : undefined;

        // Confirm the postcondition via a separate GET, never assume success.
        if (typeof reconcile === "function") {
            try {
                if (await reconcile()) {
                    await markCompleted(operation.key);
                    return { success: true, status: "COMPLETED", reconciled: true };
                }
            } catch { /* Still uncertain. */ }
        }
        await markUnknown(operation.key, { statusCode, errorCode });

        return {

            success: false,
            status: "UNKNOWN",
            statusCode,
            errorCode,
            message:
                error instanceof ValidationError
                    ? error.message
                    : "TMS operation could not be confirmed"

        };

    }


    // STEP 7: Save successful operation

    await markCompleted(operation.key);


    // STEP 8: Return response

    return {

        success: true,
        duplicate: false,
        status: "COMPLETED",
        data: response

    };

}


// ==================== SAFE REATTEMPT ====================

export async function safeScheduleReattempt({

    operationId,
    awb,
    date,
    slot,
    note,
    apiKey = process.env.TMS_API_KEY

}) {

    return executeWriteOperation({

        apiKey,
        operationId,
        awb,

        endpoint: `/v1/shipments/${awb}/reattempt`,

        payload: {
            date,
            slot,
            note
        },

        validate: () => validateReattempt(
            date,
            slot
        ),

        execute: (key) => scheduleReattempt(

            awb,
            date,
            slot,
            note,
            apiKey,
            key

        )

    });

}


// ==================== SAFE ADDRESS UPDATE ====================

export async function safeUpdateAddress({

    operationId,
    awb,
    line1,
    landmark,
    city,
    pincode,
    apiKey = process.env.TMS_API_KEY

}) {

    return executeWriteOperation({

        apiKey,
        operationId,
        awb,

        endpoint: `/v1/shipments/${awb}/address`,

        payload: {
            line1,
            landmark,
            city,
            pincode
        },

        validate: async () => {

            validateAddress({

                line1,
                landmark,
                city,
                pincode

            });

            await validatePincodeServiceability(

                pincode,
                apiKey

            );

        },

        execute: (key) => updateAddress(

            awb,
            line1,
            landmark,
            city,
            pincode,
            apiKey,
            key

        )

    });

}


// ==================== SAFE PREPAID ====================

export async function safeSwitchToPrepaid({

    operationId,
    awb,
    apiKey = process.env.TMS_API_KEY

}) {

    return executeWriteOperation({

        apiKey,
        operationId,
        awb,

        endpoint: `/v1/shipments/${awb}/payment-mode`,

        payload: {
            mode: "prepaid"
        },

        reconcile: async () => {
            const current = await getShipment(awb, apiKey);
            return ["PREPAID", "PREPAID_PENDING"].includes(
                String(current.payment_mode || "").toUpperCase()
            );
        },
        execute: (key) => switchToPrepaid(

            awb,
            apiKey,
            key

        )

    });

}


// ==================== SAFE RTO ====================

export async function safeConfirmRto({

    operationId,
    awb,
    reason,
    apiKey = process.env.TMS_API_KEY

}) {

    return executeWriteOperation({

        apiKey,
        operationId,
        awb,

        endpoint: `/v1/shipments/${awb}/rto`,

        payload: {
            reason
        },

        execute: (key) => confirmRto(

            awb,
            reason,
            apiKey,
            key

        )

    });

}


// ==================== SAFE OPT OUT ====================

export async function safeOptOut({

    operationId,
    awb,
    apiKey = process.env.TMS_API_KEY

}) {

    return executeWriteOperation({

        apiKey,
        operationId,
        awb,

        endpoint: `/v1/shipments/${awb}/opt-out`,

        payload: {},

        execute: (key) => optOut(

            awb,
            apiKey,
            key

        )

    });

}
