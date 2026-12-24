import { randomUUID } from "node:crypto";



import Conversation from "../models/Conversation.js";

import {
    getBrandConfig
} from "../models/BrandConfig.js";

import {
    getBrandHandoffReply
} from "../agent/agentPrompt.js";



import {
    looksLikeAddressDetails,
    formatAddressConfirmation
} from "../agent/addressCollector.js";

import {

    startConversation as startAgent,

    processCustomerMessage as processAgent

} from "../agent/agentService.js";


import {

    STATUS,
    createConversationState

} from "../agent/conversationState.js";


import {

    maskPII

} from "../agent/piiService.js";


import {

    executeApprovedAction

} from "../agent/actionExecutor.js";


import {

    getShipment

} from "./tmsClient.js";


import {

    getTenantId,
    createConversation,
    getConversationById,
    getMessages,
    saveMessage,
    updateConversation,
    addTimelineEvent

} from "./conversationService.js";


// ==================== LANGUAGE MAPPING ====================

const databaseLanguages = {

    ENGLISH: "en",

    HINDI: "hi",

    HINGLISH: "hinglish",

    TAMIL: "ta"

};


const agentLanguages = {

    en: "english",

    hi: "hindi",

    hinglish: "hinglish",

    ta: "tamil"

};


// ==================== CONVERSATION LOCK ====================

// Prevent simultaneous processing in one Node.js process.

const locks = new Map();


export async function withLock(key, task) {

    const previous = locks.get(key) || Promise.resolve();

    let release;

    const current = new Promise(resolve => {

        release = resolve;

    });

    locks.set(key, current);

    await previous;

    try {

        return await task();

    } finally {

        release();

        if (locks.get(key) === current) {

            locks.delete(key);

        }

    }

}


// ==================== STOP CHECK ====================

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
        "இனி செய்தி அனுப்பாதீர்கள்",
        "செய்தி அனுப்ப வேண்டாம்"

    ].includes(normalized);

}


// ==================== PRIVACY ====================

export function sanitizeMessage(text, shipment, state, sender) {

    if (
        sender === "customer" &&
        (
            looksLikeAddressDetails(text) ||
            (
                state?.activeIntent === "ADDRESS_UPDATE" &&
                [
                    "COLLECTING_DETAILS",
                    "AWAITING_CONFIRMATION"
                ].includes(state.status)
            )
        )
    ) {

        return "[PRIVATE_ADDRESS_FIELD]";

    }

    if (

        sender === "customer" &&
        state?.activeIntent === "ADDRESS_UPDATE" &&
        state?.status === STATUS.COLLECTING_DETAILS

    ) {

        return "[PRIVATE_ADDRESS_FIELD]";

    }


    const address = state?.collectedData?.address || {};


    const values = [

        { type: "NAME", value: shipment.customer?.name },

        { type: "PHONE", value: shipment.customer?.phone },

        { type: "EMAIL", value: shipment.customer?.email },

        { type: "ADDRESS", value: shipment.address?.line1 },

        { type: "LANDMARK", value: shipment.address?.landmark },

        { type: "CITY", value: shipment.address?.city },

        { type: "PINCODE", value: shipment.address?.pincode },

        { type: "AWB", value: shipment.awb },

        { type: "ADDRESS", value: address.line1 },

        { type: "LANDMARK", value: address.landmark },

        { type: "PINCODE", value: address.pincode }

    ].filter(item => item.value);


    const { maskedText } = maskPII(text, values);


    const containsAddress =

        /\b(house|flat|plot|room|building)\s*(?:no\.?|number|#)?\s*\d+/i.test(maskedText) ||

        /\b\d+\s+.{0,30}\b(street|road|lane|colony|sector)\b/i.test(maskedText) ||

        /\b(near|opposite|behind)\s+\S+/i.test(maskedText) ||

        /\b[1-9]\d{5}\b/.test(maskedText) ||

        /(?:मकान|घर)\s*(?:नंबर)?\s*\p{Nd}+/u.test(maskedText) ||

        /வீட்டு\s*எண்/u.test(maskedText);


    if (containsAddress) {

        return "[PRIVATE_DETAILS_REMOVED]";

    }

    return maskedText;

}


// ==================== BUILD AGENT STATE ====================

async function buildAgentState(conversation, apiKey) {

    const messages = await getMessages(

        conversation._id,
        apiKey

    );


    const state = createConversationState({

        awb: conversation.awb,

        reasonCode: conversation.failureReason,

        language: agentLanguages[conversation.language]

    });


    state.conversationId = String(conversation._id);


    state.status = conversation.status;


    if (

        conversation.status === "RTO" ||
        conversation.status === "CLOSED_ABUSE"

    ) {

        state.status = STATUS.CLOSED;

    }


    if (conversation.humanTakeover) {

        state.status = STATUS.HUMAN_HANDOFF;

    }


    state.activeIntent = conversation.activeIntent;

    state.pendingAction = conversation.pendingAction;

    state.confirmationAttempts =
        conversation.confirmationAttempts || 0;


    state.collectedData = {

        ...state.collectedData,

        ...conversation.collectedData

    };


    state.history = messages

        .filter(message => message.sender !== "system")

        .slice(-12)

        .map(message => ({

            role: message.sender === "customer"
                ? "user"
                : "model",

            text: message.text,

            createdAt: message.createdAt

        }));


    state.reminderCount = conversation.reminderSent ? 1 : 0;

    state.createdAt = conversation.createdAt;

    state.updatedAt = conversation.updatedAt;


    return state;

}


// ==================== SAVE AGENT STATE ====================


export function estimateLlmCostInr(inputTokens, outputTokens) {

    const inputValue =
        process.env.AI_INPUT_COST_INR_PER_MILLION;

    const outputValue =
        process.env.AI_OUTPUT_COST_INR_PER_MILLION;


    if (!inputValue?.trim() || !outputValue?.trim()) {

        return null;

    }


    const inputRate = Number(inputValue);

    const outputRate = Number(outputValue);


    if (

        !Number.isFinite(inputRate) ||

        !Number.isFinite(outputRate) ||

        inputRate < 0 ||

        outputRate < 0

    ) {

        return null;

    }


    return (

        inputTokens * inputRate +

        outputTokens * outputRate

    ) / 1000000;

}


async function saveAgentState({

    conversation,

    result,

    apiKey

}) {

    const { state, usage, action } = result;


    const metrics = conversation.metrics?.toObject

        ? conversation.metrics.toObject()

        : conversation.metrics || {};


    // Input token tracking

    metrics.tokenInput =

        (metrics.tokenInput || 0) +

        (usage?.inputTokens || 0);


    // Output token tracking

    metrics.tokenOutput =

        (metrics.tokenOutput || 0) +

        (usage?.outputTokens || 0);


    // Calculate estimated cumulative LLM cost

    metrics.estimatedCostInr = estimateLlmCostInr(

        metrics.tokenInput,

        metrics.tokenOutput

    );


    const isOptOut = action?.intent === "OPT_OUT";


    return updateConversation(

        conversation._id,

        apiKey,

        {

            language:

                databaseLanguages[state.language] ||

                conversation.language,


            status: action

                ? STATUS.EXECUTING

                : state.status,


            activeIntent: state.activeIntent,

            collectedData: state.collectedData,

            pendingAction: action || state.pendingAction,

            confirmationAttempts: state.confirmationAttempts,

            optOut: conversation.optOut || isOptOut,

            metrics

        }

    );

}


// ==================== SAVE AGENT REPLY ====================

async function saveReply({

    conversation,
    text,
    shipment,
    state,
    apiKey

}) {

    if (!text) {

        return [];

    }


    const maskedText = sanitizeMessage(
        text,
        shipment,
        state,
        "agent"
    );


    await saveMessage({

        conversationId: conversation._id,

        apiKey,

        sender: "agent",

        maskedText,

        language:
            databaseLanguages[state?.language] ||
            conversation.language

    });


    await addTimelineEvent({

        conversationId: conversation._id,

        apiKey,

        type: "AGENT_REPLY"

    });


    await Conversation.updateOne(

        {
            _id: conversation._id,

            tenantId: getTenantId(apiKey),

            "metrics.firstContactAt": null
        },

        {
            $set: {
                "metrics.firstContactAt": new Date()
            }
        }

    );


    // Show complete address to authorized customer

    if (

        state?.status === "AWAITING_CONFIRMATION" &&

        state.pendingAction?.intent === "ADDRESS_UPDATE"

    ) {

        return [

            {

                text: formatAddressConfirmation(

                    state.pendingAction.payload,

                    state.language

                )

            }

        ];

    }


    return [

        { text: maskedText }

    ];

}

// ==================== VERIFIED ACTION REPLY ====================

// These messages are used only for confirmed TMS results.

function getSuccessReply(result, language) {

    const date = result.outcome?.date;

    const slot = result.outcome?.slot;

    const messages = {

        en: {

            REATTEMPT: `Your delivery has been scheduled for ${date}, ${slot}.`,

            ADDRESS_UPDATE: "Your delivery address has been updated.",

            PREPAID: "Your online payment request has been recorded. Payment is pending.",

            RTO: "Your delivery return request has been confirmed.",

            OPT_OUT: "You have been opted out. We will not send further messages."

        },

        hinglish: {

            REATTEMPT: `Aapki delivery ${date} ko ${slot} slot ke liye schedule ho gayi hai.`,

            ADDRESS_UPDATE: "Aapka delivery address update ho gaya hai.",

            PREPAID: "Online payment ki request record ho gayi hai. Payment abhi pending hai.",

            RTO: "Aapki delivery return request confirm ho gayi hai.",

            OPT_OUT: "Aapko opt out kar diya gaya hai. Ab aur messages nahi bheje jayenge."

        },

        hi: {

            REATTEMPT: `आपकी डिलीवरी ${date} को ${slot} स्लॉट में निर्धारित कर दी गई है।`,

            ADDRESS_UPDATE: "आपका डिलीवरी पता अपडेट कर दिया गया है।",

            PREPAID: "ऑनलाइन भुगतान का अनुरोध दर्ज हो गया है। भुगतान अभी बाकी है।",

            RTO: "आपका डिलीवरी वापसी अनुरोध स्वीकार कर लिया गया है।",

            OPT_OUT: "अब आपको आगे कोई संदेश नहीं भेजा जाएगा।"

        },

        ta: {

            REATTEMPT: `${date} அன்று ${slot} நேரத்தில் உங்கள் டெலிவரி திட்டமிடப்பட்டுள்ளது.`,

            ADDRESS_UPDATE: "உங்கள் டெலிவரி முகவரி புதுப்பிக்கப்பட்டது.",

            PREPAID: "ஆன்லைன் கட்டண கோரிக்கை பதிவு செய்யப்பட்டது. கட்டணம் நிலுவையில் உள்ளது.",

            RTO: "உங்கள் பார்சல் திருப்பி அனுப்பும் கோரிக்கை உறுதி செய்யப்பட்டது.",

            OPT_OUT: "இனி உங்களுக்கு செய்திகள் அனுப்பப்படாது."

        }

    };


    return messages[language]?.[result.intent] ||

        messages.en[result.intent];

}


// ==================== START CONVERSATION ====================

export async function startConversation({

    ndr,
    apiKey

}) {

    const key = `${getTenantId(apiKey)}:${ndr.awb}`;


    return withLock(key, async () => {

        const shipment = await getShipment(

            ndr.awb,
            apiKey

        );


        const conversation = await createConversation(

            ndr,
            apiKey

        );


        const conversationId = String(conversation._id);


        // Never contact opted-out customers

        if (conversation.optOut || shipment.opted_out) {

            await updateConversation(

                conversationId,
                apiKey,

                {

                    optOut: true,

                    status: STATUS.OPTED_OUT

                }

            );

            return {

                conversation_id: conversationId,

                messages: []

            };

        }


        const existingMessages = await getMessages(

            conversationId,
            apiKey

        );


        // Do not generate duplicate opening messages

        if (existingMessages.length > 0) {

            const opening = existingMessages.find(

                message => message.sender === "agent"

            );

            return {

                conversation_id: conversationId,

                messages: opening

                    ? [{ text: opening.text }]

                    : []

            };

        }


        if (conversation.status !== STATUS.ACTIVE) {

            return {

                conversation_id: conversationId,

                messages: []

            };

        }


        // Private context is required for future PII masking.

        const privateContext = {

            awb: ndr.awb,

            customer: {

                name: ndr.customer?.name,

                phone: ndr.customer?.phone,

                email: ndr.customer?.email

            },

            address: {

                line1: ndr.address?.line1,

                landmark: ndr.address?.landmark,

                city: ndr.address?.city,

                pincode: ndr.address?.pincode

            }

        };


        await Conversation.updateOne(

            {

                _id: conversation._id,

                tenantId: getTenantId(apiKey)

            },

            {

                $set: {

                    "tmsSnapshot.privateContext": privateContext

                }

            }

        );
 

        await addTimelineEvent({

            conversationId,

            apiKey,

            type: "NDR_INGESTED"

        });


        // Start existing AI agent

        

const brandConfig = await getBrandConfig(

            conversation.brand

        );


        const result = await startAgent({

            awb: ndr.awb,

            reasonCode: ndr.reason_code,

            language: conversation.language,

            shipment: privateContext,

            brandConfig

        });




        await saveAgentState({

            conversation,

            result,

            apiKey

        });


        await addTimelineEvent({

            conversationId,

            apiKey,

            type: "CONVERSATION_STARTED"

        });


        const messages = await saveReply({

            conversation,

            text: result.reply,

            shipment: privateContext,

            state: result.state,

            apiKey

        });


        return {

            conversation_id: conversationId,

            messages

        };

    });

}


// ==================== PROCESS CUSTOMER MESSAGE ====================

export async function processCustomerMessage({

    conversationId,
    text,
    apiKey

}) {

    if (

        typeof text !== "string" ||
        !text.trim() ||
        text.length > 2000

    ) {

        throw new Error("Invalid customer message");

    }


    const existing = await getConversationById(

        conversationId,
        apiKey

    );


    if (!existing) {

        throw new Error("Conversation not found");

    }


    const key = `${getTenantId(apiKey)}:${existing.awb}`;


    return withLock(key, async () => {

        const conversation = await getConversationById(

            conversationId,
            apiKey

        );


        if (conversation.optOut) {

            return { messages: [] };

        }


        const state = await buildAgentState(

            conversation,
            apiKey

        );


        const shipment =

            conversation.tmsSnapshot?.privateContext || {};


        const stopRequested = isStopRequest(text);


        // Don't start another AI action while one is executing.

        if (

            !stopRequested &&
            conversation.status === STATUS.EXECUTING

        ) {

            return { messages: [] };

        }


        // Save incoming message before processing.

        await saveMessage({

            conversationId,

            apiKey,

            sender: "customer",

            maskedText: sanitizeMessage(

                text,
                shipment,
                state,
                "customer"

            )

        });


        await Conversation.updateOne(

            {

                _id: conversation._id,

                tenantId: getTenantId(apiKey)

            },

            {

                $set: {

                    "metrics.lastInboundAt": new Date()

                }

            }

        );


        await addTimelineEvent({

            conversationId,

            apiKey,

            type: "CUSTOMER_REPLY"

        });


        let result;


        // STOP must not depend on Gemini.

        if (stopRequested) {

            const action = {

                operationId: randomUUID(),

                intent: "OPT_OUT",

                payload: {},

                createdAt: new Date()

            };


            result = {

                state: {

                    ...state,

                    status: STATUS.EXECUTING

                },

                action,

                reply: null,

                usage: {}

            };


            await addTimelineEvent({

                conversationId,

                apiKey,

                type: "OPT_OUT",

                safePayload: {

                    interruptedOperationId:

                        conversation.pendingAction?.operationId

                }

            });

        } else {


            // Human operator is handling conversation.

            if (

                conversation.humanTakeover ||
                state.status === STATUS.HUMAN_HANDOFF

            ) {

                return { messages: [] };

            }


            

state.brandConfig = await getBrandConfig(

                conversation.brand

            );


            result = await processAgent({

                state,

                text,

                shipment,

                apiKey

            });



        }


        // Preserve the latest metrics after storing inbound time.

        const latestConversation = await getConversationById(

            conversationId,
            apiKey

        );


        // Persist state before any TMS write-back.

        const updatedConversation = await saveAgentState({

            conversation: latestConversation,

            result,

            apiKey

        });
 

        if (result.state.status === STATUS.HUMAN_HANDOFF) {

            await addTimelineEvent({

                conversationId,

                apiKey,

                type: "HUMAN_HANDOFF"

            });

        }


        // CASE 1: Normal AI reply

        if (!result.action) {

            const messages = await saveReply({

                conversation: updatedConversation,

                text: result.reply,

                shipment,

                state: result.state,

                apiKey

            });


            return { messages };

        }


        // CASE 2: Customer approved a TMS action

        await addTimelineEvent({

            conversationId,

            apiKey,

            type: "ACTION_CONFIRMED",

            safePayload: {

                intent: result.action.intent,

                operationId: result.action.operationId

            }

        });


        const execution = await executeApprovedAction({

            conversationId,

            approvedAction: result.action,

            apiKey

        });


        let reply = null;


        // STOP suppresses future outreach even if TMS fails.

        if (result.action.intent === "OPT_OUT") {

            reply = getSuccessReply(

                { intent: "OPT_OUT" },

                updatedConversation.language

            );

        

} else if (execution.status === "BLOCKED") {

            reply = getBrandHandoffReply(

                updatedConversation.language

            );

        } else if (execution.success) {



            reply = getSuccessReply(

                execution,

                updatedConversation.language

            );

        }


        const messages = await saveReply({

            conversation: updatedConversation,

            text: reply,

            shipment,

            state: result.state,

            apiKey

        });


        return { messages };

    });

}