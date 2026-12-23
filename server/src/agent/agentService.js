import { randomUUID } from "node:crypto";

import {
    generateAIResponse
} from "./llmClient.js";

import {
    buildSystemPrompt
} from "./agentPrompt.js";

import {
    AgentJsonSchema,
    validateAgentResponse
} from "./agentSchema.js";

import {
    STATUS,
    createConversationState,
    updateLanguage,
    updateActiveIntent,
    mergeCollectedData,
    setPendingAction,
    clearPendingAction,
    addHistory,
    isTerminalState
} from "./conversationState.js";

import {
    getTodayDate,
    validateReattempt,
    validateAddress,
    validatePincodeServiceability
} from "../services/validationService.js";

import {
    resolveDeliveryDate
} from "./dateUtils.js";

import {
    maskPII
} from "./piiService.js";

import {
    getNextAddressField,
    collectAddressField
} from "./addressCollector.js";

import ValidationError from "../errors/ValidationError.js";


// ==================== CONFIGURATION ====================

const MAX_CONFIRMATION_ATTEMPTS = 3;

const CONFIRMATION_EXPIRY_MS = 30 * 60 * 1000;


// ==================== TOKEN USAGE ====================

function emptyUsage() {

    return {

        inputTokens: 0,

        outputTokens: 0,

        totalTokens: 0

    };

}


function mergeUsage(first, second) {

    return {

        inputTokens:
            (first?.inputTokens ?? 0) +
            (second?.inputTokens ?? 0),

        outputTokens:
            (first?.outputTokens ?? 0) +
            (second?.outputTokens ?? 0),

        totalTokens:
            (first?.totalTokens ?? 0) +
            (second?.totalTokens ?? 0)

    };

}


// ==================== COMMON RESULT ====================

function createResult({

    state,

    reply = null,

    action = null,

    usage = emptyUsage()

}) {

    if (reply) {

        state = addHistory(state, "model", reply);

    }

    return {

        state,

        reply,

        action,

        usage

    };

}


// ==================== PRIVACY PROTECTION ====================

function getSensitiveValues(shipment = {}) {

    return [

        {
            type: "NAME",
            value: shipment.customer?.name
        },

        {
            type: "PHONE",
            value: shipment.customer?.phone
        },

        {
            type: "EMAIL",
            value: shipment.customer?.email
        },

        {
            type: "ADDRESS",
            value: shipment.address?.line1
        },

        {
            type: "LANDMARK",
            value: shipment.address?.landmark
        },

        {
            type: "CITY",
            value: shipment.address?.city
        },

        {
            type: "PINCODE",
            value: shipment.address?.pincode
        },

        {
            type: "AWB",
            value: shipment.awb
        }

    ]
        .filter(item => item.value != null)
        .map(item => ({
            ...item,
            value: String(item.value)
        }));

}


function containsPotentialPrivateData(text) {

    return (

        /\b(?:house|flat|plot|room|building)\s*(?:no\.?|number|#)?\s*\d+/i.test(text) ||

        /\b\d+\s+.{0,30}\b(?:street|road|lane|colony|sector)\b/i.test(text) ||

        /\b(?:near|opposite|behind)\s+\S+/i.test(text) ||

        /\b[1-9]\d{5}\b/.test(text) ||

        /(?:मकान|घर)\s*(?:नंबर)?\s*\p{Nd}+/u.test(text) ||

        /வீட்டு\s*எண்/u.test(text)

    );

}


function sanitizeText(text, shipment) {

    if (containsPotentialPrivateData(text)) {

        return "[PRIVATE_DETAILS_REMOVED]";

    }

    const { maskedText } = maskPII(

        text,

        getSensitiveValues(shipment)

    );

    return maskedText;

}


// ==================== STOP ENFORCEMENT ====================

function isStopRequest(text) {

    const normalized = text
        .normalize("NFKC")
        .toLowerCase()
        .trim()
        .replace(/[.!?।]+$/g, "");

    return [

        "stop",

        "unsubscribe",

        "opt out",

        "stop messaging me",

        "don't message me again",

        "message mat karo",

        "dobara message mat karna",

        "मैसेज मत करो",

        "संदेश मत भेजो",

        "இனி செய்தி அனுப்பாதீர்கள்"

    ].includes(normalized);

}


// ==================== SAFE PENDING ACTION ====================

function getSafePendingAction(state) {

    if (!state.pendingAction) {

        return null;

    }

    const action = state.pendingAction;

    if (action.intent === "REATTEMPT") {

        return {

            intent: action.intent,

            date: action.payload.date,

            slot: action.payload.slot

        };

    }

    return {

        intent: action.intent

    };

}


// ==================== CONFIRMATION EXPIRY ====================

function isExpired(action) {

    if (!action) {

        return true;

    }

    const createdAt = new Date(action.createdAt).getTime();

    if (!Number.isFinite(createdAt)) {

        return true;

    }

    const elapsed = Date.now() - createdAt;

    return elapsed < 0 ||
        elapsed >= CONFIRMATION_EXPIRY_MS;

}


// ==================== GEMINI PROCESSING ====================

async function callAgent({

    state,

    shipment = {},

    mode = "CHAT",

    instruction = null,

    addressContext = null,

    generate = generateAIResponse

}) {

    const systemPrompt = buildSystemPrompt({

        reasonCode: state.reasonCode,

        language: state.language,

        today: getTodayDate(),

        status: state.status,

        activeIntent: state.activeIntent,

        pendingAction: getSafePendingAction(state),

        collectedData: {

            date: state.collectedData.date,

            slot: state.collectedData.slot

        },

        addressContext,

        mode

    });


    const messages = (state.history ?? []).map(message => ({

        role: message.role,

        parts: [

            {
                text: sanitizeText(
                    message.text,
                    shipment
                )
            }

        ]

    }));


    if (instruction) {

        messages.push({

            role: "user",

            parts: [

                {
                    text: instruction
                }

            ]

        });

    }


    if (messages.length === 0) {

        messages.push({

            role: "user",

            parts: [

                {
                    text: "Start the customer conversation."
                }

            ]

        });

    }


    const response = await generate({

        systemPrompt,

        messages,

        responseSchema: AgentJsonSchema

    });


    return {

        data: validateAgentResponse(response.data),

        usage: response.usage ?? emptyUsage()

    };

}


// ==================== HUMAN HANDOFF ====================

async function handoff({

    state,

    shipment,

    generate,

    reason,

    usage = emptyUsage()

}) {

    state = {

        ...clearPendingAction(state),

        status: STATUS.HUMAN_HANDOFF,

        handoffReason: reason

    };

    try {

        const response = await callAgent({

            state,

            shipment,

            generate,

            mode: "HANDOFF",

            instruction:
                "Explain politely that human assistance is required."

        });

        return createResult({

            state,

            reply: response.data.reply,

            usage: mergeUsage(usage, response.usage)

        });

    } catch {

        // No fabricated AI reply if the provider is unavailable.

        return createResult({

            state,

            usage

        });

    }

}


// ==================== OPT OUT ====================

async function optOut({

    state,

    shipment,

    generate,

    usage = emptyUsage(),

    reply = null

}) {

    const action = {

        operationId: randomUUID(),

        intent: "OPT_OUT",

        payload: {},

        createdAt: new Date()

    };

    const interruptedOperation =
        state.status === STATUS.EXECUTING
            ? state.pendingAction
            : null;

    state = {

        ...clearPendingAction(state),

        status: STATUS.OPTED_OUT,

        optedOutAt: new Date(),

        optOutOperation: action,

        interruptedOperation

    };


    if (!reply) {

        try {

            const response = await callAgent({

                state,

                shipment,

                generate,

                mode: "OPT_OUT",

                instruction:
                    "Generate only the final opt-out acknowledgement."

            });

            reply = response.data.reply;

            usage = mergeUsage(usage, response.usage);

        } catch {

            // Opt-out must not depend on AI availability.

        }

    }


    return createResult({

        state,

        reply,

        action,

        usage

    });

}


// ==================== START CONVERSATION ====================

export async function startConversation({

    awb,

    reasonCode,

    language,

    optedOut = false,

    shipment = {},

    generate = generateAIResponse

}) {

    let state = createConversationState({

        awb,

        reasonCode,

        language

    });


    if (optedOut) {

        return createResult({

            state: {

                ...state,

                status: STATUS.OPTED_OUT

            }

        });

    }


    try {

        const response = await callAgent({

            state,

            shipment,

            generate,

            mode: "OPENING"

        });


        state = updateLanguage(

            state,

            response.data.language

        );


        return createResult({

            state,

            reply: response.data.reply,

            usage: response.usage

        });

    } catch {

        return createResult({

            state: {

                ...state,

                status: STATUS.HUMAN_HANDOFF,

                handoffReason: "OPENING_GENERATION_FAILED"

            }

        });

    }

}


// ==================== VALIDATION RESPONSE ====================

async function invalidDetails({

    state,

    shipment,

    generate,

    message,

    usage

}) {

    try {

        const response = await callAgent({

            state,

            shipment,

            generate,

            mode: "INVALID_DETAILS",

            instruction: message

        });

        return createResult({

            state,

            reply: response.data.reply,

            usage: mergeUsage(usage, response.usage)

        });

    } catch {

        return createResult({

            state: {

                ...clearPendingAction(state),

                status: STATUS.HUMAN_HANDOFF,

                handoffReason: "VALIDATION_RESPONSE_FAILED"

            },

            usage

        });

    }

}


// ==================== REATTEMPT ====================

async function handleReattempt({

    state,

    ai,

    shipment,

    generate,

    usage

}) {

    state = updateActiveIntent(state, "REATTEMPT");

    state = {

        ...state,

        pendingAction: null,

        status: STATUS.COLLECTING_DETAILS

    };


    try {

        const date = ai.data.dayOffset != null

            ? resolveDeliveryDate(ai.data.dayOffset)

            : null;


        state = mergeCollectedData(state, {

            date,

            slot: ai.data.slot

        });


        const collected = state.collectedData;


        if (!collected.date || !collected.slot) {

            if (ai.decision === "REQUEST_CONFIRMATION") {

                return invalidDetails({

                    state,

                    shipment,

                    generate,

                    message:
                        "Ask for the missing delivery date or slot. Do not confirm yet.",

                    usage

                });

            }

            return createResult({

                state,

                reply: ai.reply,

                usage

            });

        }


        validateReattempt(

            collected.date,

            collected.slot

        );


        if (ai.decision !== "REQUEST_CONFIRMATION") {

            return createResult({

                state,

                reply: ai.reply,

                usage

            });

        }


        if (!ai.reply) {

            throw new ValidationError(
                "Confirmation question is required"
            );

        }


        state = setPendingAction(state, {

            intent: "REATTEMPT",

            payload: {

                date: collected.date,

                slot: collected.slot,

                note: "Customer requested reattempt"

            }

        });


        return createResult({

            state,

            reply: ai.reply,

            usage

        });

    } catch (error) {

        if (!(error instanceof ValidationError)) {

            throw error;

        }

        state = {

            ...state,

            collectedData: {

                ...state.collectedData,

                date: null

            }

        };

        return invalidDetails({

            state,

            shipment,

            generate,

            message:
                "Delivery date or slot is invalid. Ask for a valid date within the next three days, excluding Sunday.",

            usage

        });

    }

}


// ==================== ADDRESS COLLECTION ====================

async function handleAddress({

    state,

    text,

    shipment,

    generate,

    apiKey,

    checkServiceability,

    starting = false,

    usage = emptyUsage()

}) {

    state = updateActiveIntent(

        state,

        "ADDRESS_UPDATE"

    );


    state = {

        ...state,

        pendingAction: null,

        status: STATUS.COLLECTING_DETAILS

    };


    let address = state.collectedData.address;


    if (!starting) {

        try {

            const result = collectAddressField(

                address,

                text

            );

            address = result.address;

            state = {

                ...state,

                collectedData: {

                    ...state.collectedData,

                    address

                }

            };

        } catch {

            return invalidDetails({

                state,

                shipment,

                generate,

                message: `The provided address field is invalid.
Ask again for: ${getNextAddressField(address)}.
Do not request other fields.`,

                usage

            });

        }

    }


    const nextField = getNextAddressField(address);


    if (nextField) {

        const response = await callAgent({

            state,

            shipment,

            generate,

            mode: "ADDRESS_COLLECTION",

            addressContext: {

                nextField

            },

            instruction:
                `Ask only for the customer's ${nextField}.`

        });


        return createResult({

            state,

            reply: response.data.reply,

            usage: mergeUsage(usage, response.usage)

        });

    }


    try {

        validateAddress(address);

        await checkServiceability(

            address.pincode,

            apiKey

        );

    } catch (error) {

        if (!(error instanceof ValidationError)) {

            return handoff({

                state,

                shipment,

                generate,

                reason: "ADDRESS_VALIDATION_FAILED",

                usage

            });

        }


        state = {

            ...state,

            collectedData: {

                ...state.collectedData,

                address: {

                    ...address,

                    pincode: null

                }

            }

        };


        return invalidDetails({

            state,

            shipment,

            generate,

            message:
                "The pincode is invalid or unserviceable. Ask for another pincode.",

            usage

        });

    }


    const response = await callAgent({

        state,

        shipment,

        generate,

        mode: "ADDRESS_CONFIRMATION",

        addressContext: {

            allFieldsCollected: true,

            serviceable: true

        },

        instruction:
            "Ask the customer to confirm the collected address update."

    });


    if (!response.data.reply) {

        return handoff({

            state,

            shipment,

            generate,

            reason: "MISSING_ADDRESS_CONFIRMATION",

            usage: mergeUsage(usage, response.usage)

        });

    }


    state = setPendingAction(state, {

        intent: "ADDRESS_UPDATE",

        payload: address

    });


    return createResult({

        state,

        reply: response.data.reply,

        usage: mergeUsage(usage, response.usage)

    });

}


// ==================== SIMPLE ACTIONS ====================

function proposeAction(state, ai, usage) {

    state = updateActiveIntent(state, ai.intent);


    if (
        ai.decision !== "REQUEST_CONFIRMATION" ||
        !ai.reply
    ) {

        return createResult({

            state,

            reply: ai.reply,

            usage

        });

    }


    const payload = ai.intent === "RTO"

        ? {
            reason: "Customer refused delivery"
        }

        : {};


    state = setPendingAction(state, {

        intent: ai.intent,

        payload

    });


    return createResult({

        state,

        reply: ai.reply,

        usage

    });

}


// ==================== APPROVE ACTION ====================

function approveAction(state, ai, usage) {

    const pending = state.pendingAction;


    const valid =

        state.status === STATUS.AWAITING_CONFIRMATION &&

        pending &&

        !isExpired(pending) &&

        ai.explicitApproval === true &&

        ai.hasChanges === false &&

        ai.intent === pending.intent &&

        ai.data.dayOffset === null &&

        ai.data.slot === null;


    if (!valid) {

        return null;

    }


    if (pending.intent === "REATTEMPT") {

        validateReattempt(

            pending.payload.date,

            pending.payload.slot

        );

    }


    if (pending.intent === "ADDRESS_UPDATE") {

        validateAddress(pending.payload);

    }


    return createResult({

        state: {

            ...state,

            status: STATUS.EXECUTING,

            updatedAt: new Date()

        },

        action: structuredClone(pending),

        usage

    });

}


// ==================== MAIN CUSTOMER PROCESSOR ====================

export async function processCustomerMessage({

    state,

    text,

    shipment = {},

    apiKey,

    generate = generateAIResponse,

    checkServiceability = validatePincodeServiceability

}) {

    let usage = emptyUsage();


    // 1. Never message an opted-out customer.

    if (state.status === STATUS.OPTED_OUT) {

        return createResult({ state });

    }


    // 2. Validate incoming message.

    if (
        typeof text !== "string" ||
        !text.trim() ||
        text.length > 2000
    ) {

        return createResult({ state });

    }


    text = text.trim();


    // 3. STOP is enforced without depending on Gemini.

    if (isStopRequest(text)) {

        return optOut({

            state,

            shipment,

            generate

        });

    }


    // 4. Block duplicate execution and closed conversations.

    if (

        state.status === STATUS.EXECUTING ||

        isTerminalState(state)

    ) {

        return createResult({ state });

    }


    // 5. Remove expired pending actions.

    if (

        state.pendingAction &&

        isExpired(state.pendingAction)

    ) {

        state = clearPendingAction(state);

    }


    try {

        // 6. Local private address collection.

        if (

            state.activeIntent === "ADDRESS_UPDATE" &&

            state.status === STATUS.COLLECTING_DETAILS

        ) {

            state = addHistory(

                state,

                "user",

                "[PRIVATE_ADDRESS_FIELD]"

            );


            return await handleAddress({

                state,

                text,

                shipment,

                generate,

                apiKey,

                checkServiceability

            });

        }


        // 7. Prevent potential raw addresses from entering Gemini.

        if (containsPotentialPrivateData(text)) {

            return handoff({

                state,

                shipment,

                generate,

                reason: "PRIVATE_INFORMATION_DETECTED"

            });

        }


        // 8. Add sanitized customer message to history.

        state = addHistory(

            state,

            "user",

            sanitizeText(text, shipment)

        );


        // 9. Gemini understands the message and generates reply.

        const response = await callAgent({

            state,

            shipment,

            generate

        });


        const ai = response.data;

        usage = response.usage;


        state = updateLanguage(

            state,

            ai.language

        );


        // 10. Handle opt-out.

        if (ai.decision === "OPT_OUT") {

            return optOut({

                state,

                shipment,

                generate,

                reply: ai.reply,

                usage

            });

        }


        // 11. Handle cancellation.

        if (ai.decision === "CANCEL") {

            return createResult({

                state: clearPendingAction(state),

                reply: ai.reply,

                usage

            });

        }


        // 12. Handle closure.

        if (ai.decision === "CLOSE") {

            return createResult({

                state: {

                    ...clearPendingAction(state),

                    status: STATUS.CLOSED

                },

                reply: ai.reply,

                usage

            });

        }


        // 13. Handle human handoff.

        if (ai.decision === "HUMAN_HANDOFF") {

            return createResult({

                state: {

                    ...clearPendingAction(state),

                    status: STATUS.HUMAN_HANDOFF,

                    handoffReason: "AI_REQUESTED_HANDOFF"

                },

                reply: ai.reply,

                usage

            });

        }


        // 14. Approve an existing pending action.

        if (ai.decision === "CONFIRM") {

            const result = approveAction(

                state,

                ai,

                usage

            );

            if (result) {

                return result;

            }


            if (!state.pendingAction) {

                return invalidDetails({

                    state,

                    shipment,

                    generate,

                    message:
                        "There is no valid pending action. Ask what the customer wants to do.",

                    usage

                });

            }

        }


        // 15. Count unresolved confirmation attempts.

        if (

            state.status === STATUS.AWAITING_CONFIRMATION &&

            !ai.hasChanges &&

            ai.decision !== "REQUEST_CONFIRMATION"

        ) {

            state = {

                ...state,

                confirmationAttempts:

                    (state.confirmationAttempts ?? 0) + 1

            };


            if (

                state.confirmationAttempts >=

                MAX_CONFIRMATION_ATTEMPTS

            ) {

                return handoff({

                    state,

                    shipment,

                    generate,

                    reason: "CONFIRMATION_ATTEMPTS_EXHAUSTED",

                    usage

                });

            }


            return createResult({

                state,

                reply: ai.decision === "CONFIRM"
                    ? null
                    : ai.reply,

                usage

            });

        }


        // 16. Modified instructions invalidate the old action.

        if (ai.hasChanges && state.pendingAction) {

            state = {

                ...state,

                pendingAction: null,

                status: STATUS.COLLECTING_DETAILS

            };

            if (ai.decision === "CONFIRM") {

                return invalidDetails({

                    state,

                    shipment,

                    generate,

                    message:
                        "The customer changed the action. Ask for the new details and fresh confirmation.",

                    usage

                });

            }

        }


        // 17. Route according to intent.

        switch (ai.intent) {

            case "REATTEMPT":

                return await handleReattempt({

                    state,

                    ai,

                    shipment,

                    generate,

                    usage

                });


            case "ADDRESS_UPDATE":

                return await handleAddress({

                    state,

                    text,

                    shipment,

                    generate,

                    apiKey,

                    checkServiceability,

                    starting: true,

                    usage

                });


            case "PREPAID":

            case "RTO":

                return proposeAction(

                    state,

                    ai,

                    usage

                );


            case "GENERAL":

            default:

                return createResult({

                    state,

                    reply: ai.reply,

                    usage

                });

        }

    } catch {

        console.error("[Agent] Customer processing failed");

        return handoff({

            state,

            shipment,

            generate,

            reason: "AGENT_PROCESSING_FAILED",

            usage

        });

    }

}