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
    getOperation
} from "./idempotencyService.js";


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
    state.prepaidRequestAccepted = conversation.outcome?.type === "SWITCH_PREPAID";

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


            humanTakeover: state.status === STATUS.HUMAN_HANDOFF || conversation.humanTakeover,
            activeIntent: state.activeIntent,

            collectedData: state.collectedData,

            pendingAction: action || state.pendingAction,
            ...(action ? { writeBackStatus: "PENDING" } : {}),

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
    if (result.intent === "PREPAID" && result.followUpDelivery) {
        const draft = result.nextAction?.payload;
        const labels = {
            en: { morning: "morning", afternoon: "afternoon", evening: "evening" },
            hi: { morning: "सुबह", afternoon: "दोपहर", evening: "शाम" },
            hinglish: { morning: "subah", afternoon: "dopahar", evening: "shaam" },
            ta: { morning: "காலை", afternoon: "மதியம்", evening: "மாலை" }
        };
        const slot = draft ? (labels[language] || labels.en)[draft.slot] : "";
        const replies = {
            en: "Prepaid conversion request has been accepted. Payment is still pending. " +
                (draft ? "Shall I now schedule delivery for " + draft.date + ", " + slot + "?" :
                    "Delivery is not scheduled yet. Which eligible date and slot would you prefer?"),
            hinglish: "Online payment ki request accept ho gayi hai. Payment abhi pending hai. " +
                (draft ? "Kya ab delivery " + draft.date + " ko " + slot + " ke liye schedule kar doon?" :
                    "Delivery abhi schedule nahi hui hai. Kis din aur kis slot mein delivery chahiye?"),
            hi: "ऑनलाइन भुगतान का अनुरोध स्वीकार हो गया है। भुगतान अभी बाकी है। " +
                (draft ? "क्या अब " + draft.date + " को " + slot + " में डिलीवरी निर्धारित कर दूँ?" :
                    "डिलीवरी अभी निर्धारित नहीं हुई है। किस दिन और किस समय डिलीवरी चाहिए?"),
            ta: "ஆன்லைன் கட்டண கோரிக்கை ஏற்கப்பட்டது. கட்டணம் நிலுவையில் உள்ளது. " +
                (draft ? draft.date + " அன்று " + slot + " நேரத்தில் டெலிவரி செய்ய ஏற்பாடு செய்யலாமா?" :
                    "டெலிவரி இன்னும் திட்டமிடப்படவில்லை. எந்த நாளில், எந்த நேரத்தில் டெலிவரி வேண்டும்?")
        };
        return replies[language] || replies.en;
    }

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

                line1: shipment.address?.line1 ?? ndr.address?.line1,

                landmark: shipment.address?.landmark ?? ndr.address?.landmark,

                city: shipment.address?.city ?? ndr.address?.city,

                pincode: shipment.address?.pincode ?? ndr.address?.pincode

            }

        };


        await Conversation.updateOne(

            {

                _id: conversation._id,

                tenantId: getTenantId(apiKey)

            },

            {

                $set: {

                    "tmsSnapshot.privateContext": privateContext,
                    "tmsSnapshot.lastChatStatusCheckAt": new Date(),
                    "tmsSnapshot.lastKnownShipmentStatus": shipment.status,
                    "tmsSnapshot.lastKnownOptedOut": Boolean(shipment.opted_out)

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
    apiKey,
    clientMessageId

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


        let shipment = conversation.tmsSnapshot?.privateContext || {};


        const stopRequested = isStopRequest(text);
        if (!stopRequested && ["RESOLVED", "RTO", "CLOSED", "CLOSED_ABUSE", "OPTED_OUT"].includes(conversation.status)) {
            return { messages: [] };
        }


        // Always save incoming messages before checking pending work.

        await saveMessage({

            conversationId,

            apiKey,

            sender: "customer",

            clientMessageId,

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
            },
            { timestamps: conversation.status !== STATUS.EXECUTING }
        );


        await addTimelineEvent({

            conversationId,

            apiKey,

            type: "CUSTOMER_REPLY"

        });


        // Do not start a second action. The customer message is already saved.
        if (!stopRequested && conversation.status === STATUS.EXECUTING) {
            const messages = await saveReply({
                conversation, text: getWriteStatusReply(conversation.language, false, conversation.pendingAction?.intent, text),
                shipment, state, apiKey
            });
            return { messages };
        }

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


            

            // Chat may continue while TMS is temporarily unavailable.
            // Actual approved writes still require their existing live preflight.
            // Refresh at most once per conversation per two minutes, even after a failure.
            const snapshot = conversation.tmsSnapshot || {};
            let latestShipment = snapshot.lastKnownShipmentStatus
                ? { status: snapshot.lastKnownShipmentStatus, opted_out: snapshot.lastKnownOptedOut === true }
                : null;
            const checkedAt = new Date(snapshot.lastChatStatusCheckAt || 0).getTime();
            if (!Number.isFinite(checkedAt) || Date.now() - checkedAt >= 120000) {
                const filter = { _id: conversation._id, tenantId: getTenantId(apiKey) };
                await Conversation.updateOne(filter, {
                    $set: { "tmsSnapshot.lastChatStatusCheckAt": new Date() }
                }, { timestamps: false });
                try {
                    const checked = await getShipment(conversation.awb, apiKey, { bestEffort: true });
                    if (checked && typeof checked.status === "string") {
                        latestShipment = checked;
                        await Conversation.updateOne(filter, { $set: {
                            "tmsSnapshot.lastKnownShipmentStatus": checked.status,
                            "tmsSnapshot.lastKnownOptedOut": Boolean(checked.opted_out)
                        } }, { timestamps: false });
                    }
                } catch {
                    // Read failure is already logged by tmsClient. Do not block ordinary chat.
                    // No success, delivery date or write-back is inferred from this failure.
                }
            }
            if (latestShipment?.opted_out) {
                await updateConversation(conversationId, apiKey, {
                    optOut: true, status: "OPTED_OUT", nextReminderAt: null
                });
                return { messages: [] };
            }
            if (latestShipment?.status && latestShipment.status !== "NDR") {
                const returned = /RTO|RETURN/i.test(String(latestShipment.status));
                const replies = {
                    en: returned ? "Your shipment is in the return process. I cannot reschedule it. Our support team can review it." : "This shipment is no longer eligible for a new automated delivery action. Our support team can review it.",
                    hinglish: returned ? "Aapka parcel return process mein hai. Main dobara delivery schedule nahi kar sakta. Support team ise check karegi." : "Is shipment par automated delivery action available nahi hai. Support team ise check karegi.",
                    hi: returned ? "आपका पार्सल वापसी प्रक्रिया में है। मैं दोबारा डिलीवरी निर्धारित नहीं कर सकता। सहायता टीम इसकी जांच करेगी।" : "इस पार्सल पर नया स्वचालित डिलीवरी अनुरोध उपलब्ध नहीं है। सहायता टीम इसकी जांच करेगी।",
                    ta: returned ? "உங்கள் பார்சல் திருப்பி அனுப்பும் செயல்முறையில் உள்ளது. மீண்டும் டெலிவரி செய்ய முடியாது. உதவி குழு சரிபார்க்கும்." : "இந்த பார்சலுக்கு புதிய தானியங்கி டெலிவரி நடவடிக்கை கிடைக்கவில்லை. உதவி குழு சரிபார்க்கும்."
                };
                await updateConversation(conversationId, apiKey, {
                    status: "HUMAN_HANDOFF", humanTakeover: true,
                    pendingAction: null, activeIntent: null,
                    collectedData: {}, nextReminderAt: null
                });
                await addTimelineEvent({
                    conversationId, apiKey, type: "HUMAN_HANDOFF",
                    safePayload: { reason: "SHIPMENT_NOT_ELIGIBLE", status: latestShipment.status }
                });
                return { messages: await saveReply({
                    conversation, text: replies[conversation.language] || replies.en,
                    shipment, state: null, apiKey
                }) };
            }
            if (latestShipment?.address) {
                const currentAddress = {
                    line1: latestShipment.address.line1 ?? shipment.address?.line1,
                    landmark: latestShipment.address.landmark ?? shipment.address?.landmark,
                    city: latestShipment.address.city ?? shipment.address?.city,
                    pincode: latestShipment.address.pincode ?? shipment.address?.pincode
                };
                shipment = { ...shipment, address: currentAddress };
                await Conversation.updateOne({
                    _id: conversation._id, tenantId: getTenantId(apiKey)
                }, { $set: { "tmsSnapshot.privateContext.address": currentAddress } }, { timestamps: false });
            }
            state.brandConfig = await getBrandConfig(conversation.brand);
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
        if (result.action.intent !== "OPT_OUT" &&
            (await getConversationById(conversationId, apiKey))?.optOut) {
            return { messages: [] };
        }
        // STOP suppresses future outreach even if TMS fails.

        if (result.action.intent === "OPT_OUT") {

            reply = getSuccessReply(

                { intent: "OPT_OUT" },

                updatedConversation.language

            );

        

} else if (execution.status === "BLOCKED" && execution.reason === "TMS_STATUS_UNAVAILABLE") {
            const unavailable = {
                en: "The delivery system is temporarily unavailable. No change was sent. Our support team can review your request.",
                hinglish: "Delivery system abhi available nahi hai. Koi change nahi bheja gaya hai. Support team aapki request check karegi.",
                hi: "डिलीवरी सिस्टम अभी उपलब्ध नहीं है। कोई बदलाव नहीं भेजा गया है। सहायता टीम आपके अनुरोध की जांच करेगी।",
                ta: "டெலிவரி அமைப்பு தற்போது கிடைக்கவில்லை. எந்த மாற்றமும் அனுப்பப்படவில்லை. உதவி குழு கோரிக்கையைச் சரிபார்க்கும்."
            };
            reply = unavailable[updatedConversation.language] || unavailable.en;
        } else if (execution.status === "BLOCKED") {

            reply = getBrandHandoffReply(

                updatedConversation.language

            );

      } else if (execution.success) {

            reply = getSuccessReply(

                execution,

                updatedConversation.language

            );

        } else {

            reply = getWriteStatusReply(

                updatedConversation.language,

                execution.status === "FAILED",
                result.action.intent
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

// ==================== WRITE STATUS REPLY ====================

function getWriteStatusReply(language, handedOff = false, intent = null, customerText = "") {
    if (intent === "PREPAID") {
        // Read-only clarification; do not issue another TMS action or promise a date.
        if (!handedOff && /\b(?:when|eta|delivery date|delivery time|kab(?:tak| tak)?|k[bv] tak|kab aayega|kab ayega|kbtk)\b|कब|कितने दिन|எப்போது/iu.test(customerText)) {
            const etaReplies = {
                en: "I cannot confirm when your parcel will arrive from this pending prepaid request. It does not schedule a delivery. Prepaid conversion is not confirmed; please wait for verified payment instructions.",
                hinglish: "Abhi order kab aayega, confirm nahi bata sakte. Prepaid request se delivery ka slot book nahi hota. Payment conversion bhi confirm nahi hua hai. Verified instructions milne tak payment mat karein.",
                hi: "अभी पार्सल कब आएगा, इसकी पुष्टि नहीं कर सकते। प्रीपेड अनुरोध से डिलीवरी का समय तय नहीं होता। भुगतान परिवर्तन की भी पुष्टि नहीं हुई है। सत्यापित निर्देश मिलने तक भुगतान न करें।",
                ta: "பார்சல் எப்போது வரும் என்பதை இப்போது உறுதிப்படுத்த முடியாது. கட்டண மாற்றம் டெலிவரி நேரத்தை நிர்ணயிக்காது. கட்டண மாற்றமும் உறுதியாகவில்லை. சரிபார்க்கப்பட்ட வழிமுறைகள் வரும் வரை பணம் செலுத்த வேண்டாம்."
            };
            return etaReplies[language] || etaReplies.en;
        }
        const messages = {
            en: [
                "Your prepaid request is recorded, but the transport system has not confirmed it yet. Please do not pay until you receive verified payment instructions.",
                "We could not confirm the prepaid request. Please do not make a payment based on this chat. Our support team will review it."
            ],
            hinglish: [
                "Prepaid request record ho gayi hai, lekin confirmation abhi nahi mila hai. Verified payment instructions milne tak payment mat karein.",
                "Prepaid request confirm nahi ho payi. Is chat ke aadhar par payment mat karein. Support team ise check karegi."
            ],
            hi: [
                "प्रीपेड अनुरोध दर्ज है, लेकिन पुष्टि अभी नहीं मिली है। सत्यापित भुगतान निर्देश मिलने तक भुगतान न करें।",
                "प्रीपेड अनुरोध की पुष्टि नहीं हो सकी। इस चैट के आधार पर भुगतान न करें। सहायता टीम इसकी जांच करेगी।"
            ],
            ta: [
                "முன்கூட்டிய கட்டண கோரிக்கை பதிவு செய்யப்பட்டுள்ளது. இன்னும் உறுதிப்படுத்தப்படவில்லை. சரிபார்க்கப்பட்ட கட்டண வழிமுறைகள் கிடைக்கும் வரை பணம் செலுத்த வேண்டாம்.",
                "கட்டண கோரிக்கை உறுதிப்படுத்தப்படவில்லை. இந்த உரையாடலின் அடிப்படையில் பணம் செலுத்த வேண்டாம். உதவி குழு சரிபார்க்கும்."
            ]
        };
        return (messages[language] || messages.en)[handedOff ? 1 : 0];
    }

    const messages = {

        en: [

            "Your request is recorded, but the transport system has not confirmed the update yet.",

            "We could not confirm the update. Our support team will review your request."

        ],

        hinglish: [

            "Aapki request record ho gayi hai, lekin delivery system se confirmation abhi nahi mila hai.",

            "Update confirm nahi ho paya. Hamari support team aapki request check karegi."

        ],

        hi: [

            "आपका अनुरोध दर्ज हो गया है, लेकिन अपडेट की पुष्टि अभी नहीं हुई है।",

            "अपडेट की पुष्टि नहीं हो सकी। हमारी सहायता टीम आपके अनुरोध की जांच करेगी।"

        ],

        ta: [

            "உங்கள் கோரிக்கை பதிவு செய்யப்பட்டுள்ளது. புதுப்பிப்பு இன்னும் உறுதிப்படுத்தப்படவில்லை.",

            "புதுப்பிப்பை உறுதிப்படுத்த முடியவில்லை. எங்கள் ஆதரவுக் குழு உங்கள் கோரிக்கையைச் சரிபார்க்கும்."

        ]

    };


    const replies = messages[language] || messages.en;

    return replies[handedOff ? 1 : 0];

}

// ==================== UNCERTAIN WRITE HANDOFF ====================

async function handoffPendingWrite(conversation, apiKey) {

    await updateConversation(

        conversation._id,

        apiKey,

        {

            status: "HUMAN_HANDOFF",

            humanTakeover: true,

            writeBackStatus: "PENDING",

            nextReminderAt: null

        }

    );


    // Do not clear pendingAction.
    // Ops needs the original action for reconciliation.


    await addTimelineEvent({

        conversationId: conversation._id,

        apiKey,

        type: "HUMAN_HANDOFF",

        safePayload: {

            reason: "WRITE_RECOVERY_EXHAUSTED",

            operationId:
                conversation.pendingAction?.operationId,

            intent:
                conversation.pendingAction?.intent

        }

    });


    // Never send additional messages after STOP

    if (!conversation.optOut) {

        await saveReply({

            conversation,

            text: getWriteStatusReply(conversation.language, true, conversation.pendingAction?.intent),

            shipment:
                conversation.tmsSnapshot?.privateContext || {},

            state: null,

            apiKey

        });

    }


    return "HANDED_OFF";

}

// ==================== PENDING WRITE RECOVERY ====================

export async function recoverPendingWritesOnce({

    apiKey = process.env.TMS_API_KEY,

    conversationId = null,

    now = new Date()

} = {}) {


    const summary = {

        recovered: 0,

        handedOff: 0,

        pending: 0,

        errors: 0

    };


    if (!apiKey) {

        return summary;

    }


    const MAX_RECOVERY_ATTEMPTS = 2;

    const RECOVERY_DELAY = Number(

        process.env.WRITE_RECOVERY_DELAY_MS || 60000

    );


    const tenantId = getTenantId(apiKey);


    const filter = {

        tenantId,

        status: "EXECUTING",

        humanTakeover: false,

        "pendingAction.operationId": {

            $type: "string"

        },

        updatedAt: {

            $lte: new Date(
                now.getTime() - RECOVERY_DELAY
            )

        },

        $or: [

            { optOut: false },

            { "pendingAction.intent": "OPT_OUT" }

        ]

    };


    if (conversationId) {

        filter._id = conversationId;

    }


    const conversations = await Conversation.find(filter)

        .sort({ updatedAt: 1 })

        .limit(2);


    for (const candidate of conversations) {


        const key = `${tenantId}:${candidate.awb}`;


        try {

            const result = await withLock(key, async () => {


                // STEP 1: Check current conversation

                const current = await Conversation.findOne({

                    ...filter,

                    _id: candidate._id

                });


                if (!current) {

                    return null;

                }


                const action = current.pendingAction;

                const attempts = action.recoveryAttempts || 0;


                const operation = await getOperation(

                    action.operationId,

                    apiKey

                );


                // STEP 2: Check recovery limit

                if (

                    attempts >= MAX_RECOVERY_ATTEMPTS &&

                    operation?.status !== "COMPLETED"

                ) {

                    return handoffPendingWrite(

                        current,

                        apiKey

                    );

                }


                // STEP 3: Persist recovery attempt

                const nextAttempt = attempts + 1;


                await Conversation.updateOne(

                    {

                        _id: current._id,

                        tenantId,

                        status: "EXECUTING",

                        "pendingAction.operationId":
                            action.operationId

                    },

                    {

                        $set: {

                            "pendingAction.recoveryAttempts":
                                nextAttempt,

                            "pendingAction.lastRecoveryAt":
                                new Date()

                        }

                    }

                );


                await addTimelineEvent({

                    conversationId: current._id,

                    apiKey,

                    type: "TMS_WRITEBACK_RETRY",

                    safePayload: {

                        operationId: action.operationId,

                        intent: action.intent,

                        attempt: nextAttempt

                    }

                });


                // STEP 4: Retry the original approved action

                let execution;

                try {

                    execution = await executeApprovedAction({

                        conversationId: current._id,

                        approvedAction: action,

                        apiKey

                    });

                } catch {

                    // Keep uncertainty if execution throws

                    await addTimelineEvent({

                        conversationId: current._id,

                        apiKey,

                        type: "TMS_ERROR",

                        safePayload: {

                            operationId: action.operationId,

                            reason: "RECOVERY_EXECUTION_ERROR"

                        }

                    });

                }


                // STEP 5: Successful recovery

                if (execution?.success) {


                    if (

                        !current.optOut &&

                        action.intent !== "OPT_OUT"

                    ) {

                        await saveReply({

                            conversation: current,

                            text: getSuccessReply(

                                execution,

                                current.language

                            ),

                            shipment:

                                current.tmsSnapshot
                                    ?.privateContext || {},

                            state: null,

                            apiKey

                        });

                    }


                    return "RECOVERED";

                }


                // STEP 6: Check updated status

                const latest = await getConversationById(

                    current._id,

                    apiKey

                );


                if (!latest) {

                    return null;

                }


                if (latest.status === "HUMAN_HANDOFF") {

                    if (!latest.optOut) {

                        await saveReply({

                            conversation: latest,

                            text: getWriteStatusReply(latest.language, true, action.intent),

                            shipment:

                                latest.tmsSnapshot
                                    ?.privateContext || {},

                            state: null,

                            apiKey

                        });

                    }

                    return "HANDED_OFF";

                }


                if (latest.status !== "EXECUTING") {

                    return null;

                }


                // STEP 7: Maximum retries exhausted

                if (nextAttempt >= MAX_RECOVERY_ATTEMPTS) {

                    const latestOperation = await getOperation(

                        action.operationId,

                        apiKey

                    );


                    // Known successful write can be reconciled
                    // during the next recovery cycle.

                    if (latestOperation?.status === "COMPLETED") {

                        return "PENDING";

                    }


                    return handoffPendingWrite(

                        latest,

                        apiKey

                    );

                }


                return "PENDING";

            });


            if (result === "RECOVERED") {

                summary.recovered++;

            }

            if (result === "HANDED_OFF") {

                summary.handedOff++;

            }

            if (result === "PENDING") {

                summary.pending++;

            }


        } catch (error) {

            summary.errors++;

            console.error(

                "[WRITE RECOVERY]",

                error.name

            );

        }

    }


    return summary;

}


