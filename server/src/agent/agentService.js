import { randomUUID } from "node:crypto";

import { generateAIResponse } from "./llmClient.js";


import {

    buildSystemPrompt,

    getBrandPolicy,

    isBrandActionAllowed,

    isBrandLanguageAllowed,

    getBrandHandoffReply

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
    validateDeliveryDate,
    validateDeliverySlot,
    getAvailableDeliverySlots,
    isAllowedAddressCity,
    validateAddress,
    validatePincodeServiceability
} from "../services/validationService.js";

import { resolveDeliveryDate, getRequestedWeekday, withoutWeekdayNames } from "./dateUtils.js";
import { maskPII } from "./piiService.js";

import {
    createAddressState,
    getNextAddressField,
    collectAddressField,
    hasAddressIntent,
    extractAddressFields,
    looksLikeAddressDetails,
    isClockTimeRequest,
    isAddressExitRequest,
    detectAddressLanguage,
    addressConfirmationPrompt
} from "./addressCollector.js";

import ValidationError from "../errors/ValidationError.js";


const MAX_CONFIRMATION_ATTEMPTS = 3;

const CONFIRMATION_EXPIRY_MS = 30 * 60 * 1000;


// ================= TOKEN USAGE =================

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


// ================= COMMON RESPONSE =================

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

function brandHandoff(
    state,
    reason,
    usage = emptyUsage()
) {

    return createResult({

        state: {

            ...clearPendingAction(state),

            status: STATUS.HUMAN_HANDOFF,

            handoffReason: reason

        },

        reply: getBrandHandoffReply(state.language),

        usage

    });

}

// ================= PII PROTECTION =================

function getSensitiveValues(shipment = {}) {

    return [

        { type: "NAME", value: shipment.customer?.name },
        { type: "PHONE", value: shipment.customer?.phone },
        { type: "EMAIL", value: shipment.customer?.email },
        { type: "ADDRESS", value: shipment.address?.line1 },
        { type: "LANDMARK", value: shipment.address?.landmark },
        { type: "CITY", value: shipment.address?.city },
        { type: "PINCODE", value: shipment.address?.pincode },
        { type: "AWB", value: shipment.awb }

    ]
        .filter(item => item.value != null)
        .map(item => ({
            ...item,
            value: String(item.value)
        }));

}


function containsPotentialPrivateData(text) {

    return looksLikeAddressDetails(text) || (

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


// ================= STOP DETECTION =================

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




// ==================== NATIVE LANGUAGE DETECTION ====================

function detectNativeLanguage(text) {

    if (typeof text !== "string") {
        return null;
    }

    if (/[\u0904-\u0939]/u.test(text)) {
        return "HINDI";
    }

    if (/[\u0B85-\u0BB9]/u.test(text)) {
        return "TAMIL";
    }

    return null;
}


// ==================== ABUSE DETECTION ====================

function isAbusiveMessage(text) {

    const message = text
        .normalize("NFKC")
        .trim()
        .toLowerCase();

    const patterns = [

        // English

        /\b(?:you|you people|you guys)\s+(?:are\s+)?(?:useless\s+)?(?:idiots?|stupid|morons?)\b/i,

        /\byou(?: people| guys)? are useless\b/i,

        /\bstop wasting my time\b/i,

        /\bshut up\b/i,


        // Hinglish

        /\bpagal ho kya\b/i,

        /\btum pagal ho\b/i,

        /\bbaar baar message kyun\b/i,

        /\btum bewakoof ho\b/i,

        /\b(?:tum|aap) log bekaar ho\b/i,


        // Hindi

        /तुम पागल हो|बेवकूफ हो|चुप रहो/u,

        /तुम लोग बेकार हो|आप लोग बेकार हैं/u,

        /तुम(?: लोग)? बेकार/u,


        // Tamil

        /முட்டாள்|வாயை மூடு/u,

        /பயனற்றவர்கள்|பயனற்றவர்/u

    ];

    return patterns.some(
        pattern => pattern.test(message)
    );

}


// ==================== RESTRICTED OFFER DETECTION ====================

function isRestrictedOfferRequest(text) {

    const patterns = [

        /\bdiscounts?\b/i,

        /\brefunds?\b/i,

        /\bfree delivery\b/i,

        /\bpaise (?:wapas|vapas)\b/i,

        /\bchhoot\b/i,

        /छूट|रिफंड|पैसे वापस|मुफ्त डिलीवरी|मुफ़्त डिलीवरी/u,

        /தள்ளுபடி|பணத்தை திரும்ப|பணத்தைத் திரும்ப|இலவச டெலிவரி/u

    ];

    return patterns.some(
        pattern => pattern.test(text)
    );

}


// ==================== RESTRICTED OFFER RESPONSE ====================

function handleRestrictedOffer(state) {

    const canReattempt = isBrandActionAllowed(

        "REATTEMPT",
        state.brandConfig

    );

    const canReturn = isBrandActionAllowed(

        "RTO",
        state.brandConfig

    );


    const responses = {

        ENGLISH: {

            refusal:
                "We cannot offer refunds, discounts or free delivery.",

            reattempt:
                "Would you like another delivery attempt?",

            return:
                "Would you like to request a return?",

            both:
                "Would you prefer another delivery attempt or a return?",

            support:
                "Our support team can assist you."

        },

        HINGLISH: {

            refusal:
                "Hum refund, discount ya free delivery offer nahi kar sakte.",

            reattempt:
                "Kya aap dobara delivery chahenge?",

            return:
                "Kya aap parcel return karna chahenge?",

            both:
                "Aap bina discount ke dobara delivery chahenge ya parcel return karna chahenge?",

            support:
                "Hamari support team aapki madad karegi."

        },

        HINDI: {

            refusal:
                "हम रिफंड, छूट या मुफ्त डिलीवरी का वादा नहीं कर सकते।",

            reattempt:
                "क्या आप दोबारा डिलीवरी करवाना चाहेंगे?",

            return:
                "क्या आप पार्सल वापस भेजना चाहेंगे?",

            both:
                "क्या आप दोबारा डिलीवरी करवाना चाहेंगे या पार्सल वापस भेजना चाहेंगे?",

            support:
                "हमारी सहायता टीम आपकी मदद कर सकती है।"

        },

        TAMIL: {

            refusal:
                "தள்ளுபடி, பணத்தைத் திரும்ப வழங்குதல் அல்லது இலவச டெலிவரி வழங்குவதாக உறுதியளிக்க முடியாது.",

            reattempt:
                "மீண்டும் டெலிவரி செய்ய ஏற்பாடு செய்யலாமா?",

            return:
                "பார்சலைத் திருப்பி அனுப்ப விரும்புகிறீர்களா?",

            both:
                "மீண்டும் டெலிவரி செய்யலாமா அல்லது பார்சலைத் திருப்பி அனுப்பலாமா?",

            support:
                "எங்கள் ஆதரவுக் குழு உங்களுக்கு உதவும்."

        }

    };


    const selected =

        responses[state.language] || responses.ENGLISH;


    let alternative;

    if (canReattempt && canReturn) {

        alternative = selected.both;

    } else if (canReattempt) {

        alternative = selected.reattempt;

    } else if (canReturn) {

        alternative = selected.return;

    } else {

        alternative = selected.support;

    }


    return createResult({

        state: {

            ...clearPendingAction(state),

            status: canReattempt || canReturn

                ? STATUS.ACTIVE

                : STATUS.HUMAN_HANDOFF

        },

        reply: selected.refusal + " " + alternative

    });

}


function closeAbusiveConversation(state, text) {

    let language = state.language;


    if (/[\u0900-\u097F]/u.test(text)) {

        language = "HINDI";

    } else if (/[\u0B80-\u0BFF]/u.test(text)) {

        language = "TAMIL";

    } else if (
        /\b(?:pagal|bewakoof|baar baar|kyun)\b/i.test(text)
    ) {

        language = "HINGLISH";

    } else {

        language = "ENGLISH";

    }


    const replies = {

        ENGLISH:
            "Sorry for the inconvenience. We will close this conversation. You can contact our support team if you need assistance.",

        HINGLISH:
            "Pareshani ke liye maafi chahte hain. Hum ye chat band kar rahe hain. Zarurat padne par support team se sampark karein.",

        HINDI:
            "असुविधा के लिए क्षमा करें। हम यह बातचीत बंद कर रहे हैं। सहायता के लिए सपोर्ट टीम से संपर्क करें।",

        TAMIL:
            "சிரமத்திற்கு மன்னிக்கவும். இந்த உரையாடலை முடிக்கிறோம். உதவிக்கு ஆதரவு குழுவை தொடர்பு கொள்ளவும்."

    };


    state = updateLanguage(state, language);


    return createResult({

        state: {

            ...clearPendingAction(state),

            status: STATUS.CLOSED

        },

        reply: replies[language]

    });

}

// ================= SAFE PENDING ACTION =================

function getSafePendingAction(state) {

    const pending = state.pendingAction;

    if (!pending) {

        return null;

    }

    if (pending.intent === "REATTEMPT") {

        return {

            intent: pending.intent,

            date: pending.payload.date,

            slot: pending.payload.slot

        };

    }

    // Never send private address payload to Gemini

    return {

        intent: pending.intent

    };

}


// ================= CONFIRMATION EXPIRY =================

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


// ================= GEMINI CALL =================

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

        brandConfig: state.brandConfig,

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
                { text: instruction }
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


    const validated = validateAgentResponse(response.data);

    const data = {

        ...validated,

        reply:

            mode !== "OPT_OUT" &&

            hasUnverifiedSuccessClaim(validated.reply)

                ? getReattemptPrompt(

                    state.language,

                    "notConfirmed"

                )

                : validated.reply

    };


    return {

        data,

        usage: response.usage ?? emptyUsage()

    };

}


// ================= HUMAN HANDOFF =================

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

            usage: mergeUsage(
                usage,
                response.usage
            )

        });


    } catch {

        return createResult({

            state,

            usage

        });

    }

}


// ================= OPT OUT =================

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

            usage = mergeUsage(
                usage,
                response.usage
            );

        } catch {

            // STOP must work even if AI is unavailable.

        }

    }


    return createResult({

        state,

        reply,

        action,

        usage

    });

}


// ================= START CONVERSATION =================

export async function startConversation({

    awb,

    reasonCode,

    language,

    optedOut = false,

    shipment = {},

    brandConfig = null,

    generate = generateAIResponse

}) {

    let state = createConversationState({

        awb,
        reasonCode,
        language

    });


    state.brandConfig = brandConfig;


    if (optedOut) {

        return createResult({

            state: {

                ...state,

                status: STATUS.OPTED_OUT

            }

        });

    }


    // Prefer Hindi script if configured.

    if (

        brandConfig?.nativeScriptPreferred &&

        ["hi", "hindi"].includes(
            String(language).toLowerCase()
        )

    ) {

        state = updateLanguage(state, "HINDI");

    }


    // Check supported language.

    if (!isBrandLanguageAllowed(
        state.language,
        brandConfig
    )) {

        return brandHandoff(

            state,

            "LANGUAGE_NOT_SUPPORTED"

        );

    }


    try {

        const response = await callAgent({

            state,

            shipment,

            generate,

            mode: "OPENING"

        });


        if (

            ["HINDI", "TAMIL"].includes(state.language) &&

            detectNativeLanguage(response.data.reply) !== state.language

        ) {

            throw new Error("Opening language mismatch");

        }


        if (!isBrandLanguageAllowed(
            state.language,
            brandConfig
        )) {

            return brandHandoff(

                state,

                "LANGUAGE_NOT_SUPPORTED",

                response.usage

            );

        }


        return createResult({

            state,

            reply: response.data.reply,

            usage: response.usage

        });

    } catch {

        console.log("[Agent] Using fallback opening");


        // Generic fallback must not offer restricted actions.

        if (
            getBrandPolicy(brandConfig)
                .allowedIntents.length < 4
        ) {

            return brandHandoff(

                state,

                "OPENING_GENERATION_FAILED"

            );

        }


        return createResult({

            state,

            reply: getFallbackOpening(

                reasonCode,

                state.language

            )

        });

    }

}


function getFallbackOpening(reasonCode, language) {

    const messages = {

        ENGLISH: {

            CUSTOMER_NOT_REACHABLE:
                "We could not reach you during delivery. When can you receive your parcel?",

            ADDRESS_ISSUE:
                "We could not deliver due to an address issue. Please provide your corrected address.",

            CUSTOMER_REFUSED:
                "Our courier reported that the parcel was refused. Do you still want your parcel?",

            COD_NOT_READY:
                "Your COD payment was not ready. Would you prefer online payment or a new delivery slot?",

            FUTURE_DELIVERY_REQUESTED:
                "When would you like your parcel to be delivered?"

        },


        HINGLISH: {

            CUSTOMER_NOT_REACHABLE:
                "Delivery ke samay aapse contact nahi ho paya. Aap parcel kab receive kar sakte hain?",

            ADDRESS_ISSUE:
                "Address issue ki wajah se delivery nahi ho payi. Apna sahi address batayein.",

            CUSTOMER_REFUSED:
                "Courier ke according parcel refuse hua tha. Kya aap abhi bhi parcel receive karna chahte hain?",

            COD_NOT_READY:
                "COD payment ready nahi tha. Aap online payment karna chahenge ya naya delivery slot?",

            FUTURE_DELIVERY_REQUESTED:
                "Aap parcel kis din aur kis samay receive karna chahenge?"

        },


        HINDI: {

            CUSTOMER_NOT_REACHABLE:
                "डिलीवरी के समय आपसे संपर्क नहीं हो पाया। आप पार्सल कब प्राप्त कर सकते हैं?",

            ADDRESS_ISSUE:
                "पते में समस्या के कारण डिलीवरी नहीं हो पाई। कृपया सही पता बताएं।",

            CUSTOMER_REFUSED:
                "आपका पार्सल लेने से मना किया गया था। क्या आप अभी भी पार्सल लेना चाहते हैं?",

            COD_NOT_READY:
                "नकद भुगतान तैयार नहीं था। क्या आप ऑनलाइन भुगतान या नई डिलीवरी चाहते हैं?",

            FUTURE_DELIVERY_REQUESTED:
                "आप पार्सल किस दिन और किस समय प्राप्त करना चाहते हैं?"

        },


        TAMIL: {

            CUSTOMER_NOT_REACHABLE:
                "டெலிவரியின் போது உங்களை தொடர்பு கொள்ள முடியவில்லை. பார்சலை எப்போது பெற முடியும்?",

            ADDRESS_ISSUE:
                "முகவரி பிரச்சினையால் டெலிவரி செய்ய முடியவில்லை. சரியான முகவரியை தெரிவிக்கவும்.",

            CUSTOMER_REFUSED:
                "பார்சல் மறுக்கப்பட்டதாக தெரிவிக்கப்பட்டுள்ளது. இன்னும் பார்சல் வேண்டுமா?",

            COD_NOT_READY:
                "பணம் தயாராக இல்லை. ஆன்லைன் கட்டணம் அல்லது புதிய டெலிவரி நேரம் வேண்டுமா?",

            FUTURE_DELIVERY_REQUESTED:
                "எந்த நாள் மற்றும் நேரத்தில் பார்சலை பெற விரும்புகிறீர்கள்?"

        }

    };


    const selected = messages[language] || messages.HINGLISH;


    return selected[reasonCode] ||

        selected.CUSTOMER_NOT_REACHABLE;

}

// ================= INVALID DETAILS =================

async function invalidDetails({

    state,
    shipment,
    generate,
    message,
    usage

}) {

    if (state.activeIntent === "REATTEMPT") {

        return createResult({

            state: {

                ...state,

                status: STATUS.COLLECTING_DETAILS,

                pendingAction: null

            },

            reply: getReattemptPrompt(

                state.language,

                !state.collectedData?.date
                    ? "date"
                    : !state.collectedData?.slot
                        ? "slot"
                        : "notConfirmed"

            ),

            usage

        });

    }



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


// ================= REATTEMPT =================



// ==================== CONTROLLED REATTEMPT REPLIES ====================

function getReattemptPrompt(language, type, date = "", slot = "") {
    if (type === "date") {
        const today = getTodayDate();
        let available = [];
        try { available = getAvailableDeliverySlots(today); } catch {}
        if (!available.length) return getReattemptPrompt(language, "availableSlots", today);
    }
    if (type === "availableSlots") {
        let available = [];
        try { available = getAvailableDeliverySlots(date); } catch {}
        const labels = {
            ENGLISH: { morning: "morning", afternoon: "afternoon", evening: "evening" },
            HINGLISH: { morning: "subah", afternoon: "dopahar", evening: "shaam" },
            HINDI: { morning: "सुबह", afternoon: "दोपहर", evening: "शाम" },
            TAMIL: { morning: "காலை", afternoon: "மதியம்", evening: "மாலை" }
        };
        const local = labels[language] || labels.ENGLISH;
        const list = available.map(item => local[item]).join(", ");
        const replies = available.length ? {
            ENGLISH: "Available slots for " + date + ": " + list + ". Which do you prefer?",
            HINGLISH: date + " ke available slots: " + list + ". Kaunsa slot chahiye?",
            HINDI: date + " के उपलब्ध समय: " + list + "। कौन सा समय चाहिए?",
            TAMIL: date + " அன்று கிடைக்கும் நேரங்கள்: " + list + ". எது வேண்டும்?"
        } : {
            ENGLISH: "No delivery slot is available on that date. Please choose another valid date.",
            HINGLISH: "Is date par koi delivery slot available nahi hai. Kripya doosri valid date batayein.",
            HINDI: "इस तारीख पर कोई समय उपलब्ध नहीं है। दूसरी मान्य तारीख चुनें।",
            TAMIL: "அந்த தேதியில் நேரம் கிடைக்கவில்லை. வேறு செல்லுபடியாகும் தேதியைத் தேர்வு செய்யவும்."
        };
        if (!available.length && date === getTodayDate()) {
            const closed = {
                ENGLISH: "Today's delivery booking has closed. Please choose another available day, excluding Sunday.",
                HINGLISH: "Aaj ke delivery slots ki booking band ho chuki hai. Kripya Sunday chhodkar koi doosra available din batayein.",
                HINDI: "आज की डिलीवरी बुकिंग बंद हो चुकी है। कृपया रविवार छोड़कर कोई दूसरा उपलब्ध दिन चुनें।",
                TAMIL: "இன்றைய டெலிவரி முன்பதிவு முடிந்துவிட்டது. ஞாயிற்றுக்கிழமை தவிர வேறு கிடைக்கும் நாளைத் தேர்வு செய்யவும்."
            };
            return closed[language] || closed.ENGLISH;
        }
        return replies[language] || replies.ENGLISH;
    }

    const slotLabels = {

        HINDI: {

            morning: "सुबह",
            afternoon: "दोपहर",
            evening: "शाम"

        },

        TAMIL: {

            morning: "காலை",
            afternoon: "மதியம்",
            evening: "மாலை"

        },

        HINGLISH: {

            morning: "subah",
            afternoon: "dopahar",
            evening: "shaam"

        }

    };


    const displaySlot = slotLabels[language]?.[slot] || slot;


    const replies = {

        ENGLISH: {

            invalidDate:
                "That delivery date is not available. Please choose today or within the next three days, excluding Sunday.",

            date:
                "Which day would you prefer? Delivery is available today and within the next three days, excluding Sunday.",

            slot:
                "Please choose morning, afternoon or evening.",

            confirm:
                "Shall I schedule your delivery for " + date +
                ", during the " + displaySlot + " slot?",

            notConfirmed:
                "Your requested update has not been confirmed by the delivery system yet."

        },

        HINGLISH: {

            invalidDate:
                "Is date par delivery available nahi hai. Aaj se agle 3 din ke andar koi date batayein. Sunday ko delivery nahi hoti.",

            date:
                "Aap kis din delivery chahenge? Aaj se agle 3 din ke andar koi din batayein, Sunday chhodkar.",

            slot:
                "Aap subah, dopahar ya shaam mein delivery chahenge?",

            confirm:
                "Kya main aapki delivery " + date +
                " ko " + displaySlot + " ke liye schedule kar doon?",

            notConfirmed:
                "Aapki request abhi delivery system se confirm nahi hui hai."

        },

        HINDI: {

            invalidDate:
                "इस तारीख पर डिलीवरी उपलब्ध नहीं है। आज से अगले तीन दिनों में रविवार छोड़कर कोई दिन चुनें।",

            date:
                "आप किस दिन डिलीवरी चाहते हैं? आज से अगले तीन दिनों में रविवार छोड़कर दिन चुनें।",

            slot:
                "कृपया सुबह, दोपहर या शाम में से समय चुनें।",

            confirm:
                "क्या मैं आपकी डिलीवरी " + date +
                " को " + displaySlot + " के लिए निर्धारित कर दूँ?",

            notConfirmed:
                "आपके अनुरोध की पुष्टि अभी डिलीवरी सिस्टम से नहीं हुई है।"

        },

        TAMIL: {

            invalidDate:
                "அந்த தேதியில் டெலிவரி கிடைக்காது. ஞாயிற்றுக்கிழமை தவிர இன்று முதல் அடுத்த மூன்று நாட்களுக்குள் ஒரு நாளைத் தேர்வு செய்யவும்.",

            date:
                "ஞாயிற்றுக்கிழமை தவிர இன்று முதல் அடுத்த மூன்று நாட்களுக்குள் எந்த நாளில் டெலிவரி வேண்டும்?",

            slot:
                "காலை, மதியம் அல்லது மாலை நேரத்தைத் தேர்வு செய்யவும்.",

            confirm:
                date + " அன்று " + displaySlot +
                " நேரத்தில் டெலிவரி செய்ய ஏற்பாடு செய்யலாமா?",

            notConfirmed:
                "உங்கள் கோரிக்கை இன்னும் டெலிவரி அமைப்பால் உறுதிப்படுத்தப்படவில்லை."

        }

    };


    return (replies[language] || replies.ENGLISH)[type];

}


// ==================== UNVERIFIED SUCCESS DETECTION ====================

function hasUnverifiedSuccessClaim(reply) {

    if (typeof reply !== "string") {

        return false;

    }


    const patterns = [

        // English

        /\b(?:has|have) been (?:successfully )?(?:scheduled|rescheduled|confirmed|updated|converted|completed)\b/i,

        /\b(?:is|was) (?:now |successfully )?(?:scheduled|rescheduled|confirmed|updated|converted|completed)\b/i,


        // RTO/cancellation claims are also unverified before the TMS executor.
        /\b(?:order|shipment|parcel|return|rto)\b.{0,80}\b(?:has been|was|is now|is being)\s+(?:returned|cancelled|canceled|processed|initiated|marked for return)\b/i,
        /\b(?:i am|i'm|we are|we're)\s+(?:now\s+)?(?:processing|initiating|cancelling|canceling|marking)\b.{0,80}\b(?:return|rto|order|shipment|parcel)\b/i,
        /\b(?:return|rto|cancel|cancle)\b.{0,90}\b(?:mark|process|confirm|cancel|cancle)?\s*kar\s+(?:diya|di|diye|raha|rahi|rahe)\b/iu,
        /(?:वापसी|रद्द|आरटीओ).{0,50}(?:कर दिया गया|कर दी गई|कर रहा हूँ|कर रही हूँ|हो गया है)/u,
        /(?:திருப்பி|ரத்து).{0,50}(?:செய்யப்பட்டது|செய்யப்பட்டுள்ளது)/u,

        // Hinglish

        /\b(?:confirm|schedule|reschedule|update|convert)(?:ed)?\s+(?:kar\s+(?:diya|di|diye|de)\s*(?:gayi|gaya|gaye)?|ho\s+(?:gayi|gaya|gaye|gya|gyi))\s+(?:hai|hain|he)\b/iu,


        // Hindi

        /(?:निर्धारित|कन्फर्म|अपडेट|पुष्टि)\s*(?:कर दी गई है|कर दिया गया है|हो गई है|हो गया है)/u,


        // Tamil

        /உறுதி செய்யப்பட்டது|திட்டமிடப்பட்டுள்ளது|புதுப்பிக்கப்பட்டது/u

    ];


    return patterns.some(

        pattern => pattern.test(reply)

    );

}


// ==================== REATTEMPT HANDLER ====================

async function handleReattempt({

    state,

    ai,

    shipment,

    generate,

    usage

}) {

    state = updateActiveIntent(state, "REATTEMPT");


    let date = state.collectedData?.date || null;

    let slot = state.collectedData?.slot || null;


    let invalidDate = false;


    // Collect new date

    if (ai.data?.dayOffset != null) {

        try {

            date = resolveDeliveryDate(ai.data.dayOffset);

        } catch {

            date = null;

            invalidDate = true;

        }

    }


    // Validate the date immediately, even if slot is missing

    if (date) {

        try {

            validateDeliveryDate(date);

        } catch {

            date = null;

            invalidDate = true;

        }

    }


    // Collect new slot

    if (ai.data?.slot != null) {

        slot = ai.data.slot;

    }


    if (slot) {

        try {

            validateDeliverySlot(slot);

        } catch {

            slot = null;

        }

    }


    state = {

        ...state,

        pendingAction: null,

        status: STATUS.COLLECTING_DETAILS,

        collectedData: {

            ...state.collectedData,

            date,

            slot

        }

    };


    // Invalid date

    if (invalidDate) {

        return createResult({

            state,

            reply: getReattemptPrompt(

                state.language,

                "invalidDate"

            ),

            usage

        });

    }


    // Missing date

    if (!date) {

        return createResult({

            state,

            reply: getReattemptPrompt(

                state.language,

                "date"

            ),

            usage

        });

    }


    const available = getAvailableDeliverySlots(date);
    if (!slot || !available.includes(slot)) {
        return createResult({
            state: {
                ...state,
                collectedData: {
                    ...state.collectedData,
                    date: available.length ? date : null,
                    slot: null
                }
            },
            reply: getReattemptPrompt(state.language, "availableSlots", date),
            usage
        });
    }
    validateReattempt(date, slot);


    state = setPendingAction(state, {

        intent: "REATTEMPT",

        payload: {

            date,

            slot,

            note: "Customer requested reattempt"

        }

    });


    // Backend generates the confirmation question.
    // No TMS operation has been executed yet.

    return createResult({

        state,

        reply: getReattemptPrompt(

            state.language,

            "confirm",

            date,

            slot

        ),

        usage

    });

}


// ================= ADDRESS QUESTIONS =================

// Local messages only for private address collection.
// No AI call is required for these questions.

function addressQuestion(field, language, invalid = false) {

    const messages = {

        ENGLISH: {

            line1:
                "Please enter your house or flat number and street address.",

            landmark:
                "Please provide a nearby landmark.",

            city:
                "Which city should we deliver to?",

            pincode: invalid

                ? "This pincode is invalid or unserviceable. Please enter another 6-digit pincode."

                : "Please enter your 6-digit pincode."

        },


        HINGLISH: {

            line1:
                "Apna house ya flat number aur poora street address batayein.",

            landmark:
                "Paas ka koi landmark batayein.",

            city:
                "Delivery kis city mein chahiye?",

            pincode: invalid

                ? "Yeh pincode invalid ya unserviceable hai. Dusra 6-digit pincode batayein."

                : "Apna 6-digit pincode batayein."

        },


        HINDI: {

            line1:
                "कृपया मकान या फ्लैट नंबर और पूरा पता बताएं।",

            landmark:
                "कृपया पास का कोई पहचान स्थल बताएं।",

            city:
                "डिलीवरी किस शहर में चाहिए?",

            pincode: invalid

                ? "यह पिन कोड अमान्य है या यहां डिलीवरी उपलब्ध नहीं है। दूसरा पिन कोड बताएं।"

                : "कृपया 6 अंकों का पिन कोड बताएं।"

        },


        TAMIL: {

            line1:
                "வீட்டு எண் மற்றும் முழு தெரு முகவரியை தெரிவிக்கவும்.",

            landmark:
                "அருகிலுள்ள அடையாளத்தை தெரிவிக்கவும்.",

            city:
                "எந்த நகரத்தில் டெலிவரி வேண்டும்?",

            pincode: invalid

                ? "இந்த அஞ்சல் குறியீடு செல்லாது அல்லது சேவை இல்லை. வேறு ஆறு இலக்க குறியீட்டை தெரிவிக்கவும்."

                : "ஆறு இலக்க அஞ்சல் குறியீட்டை தெரிவிக்கவும்."

        }

    };


    return (messages[language] || messages.HINGLISH)[field];

}


// ================= ADDRESS CONFIRMATION =================

function isClearAddressConfirmation(text) {

    const value = text

        .normalize("NFKC")

        .toLowerCase()

        .replace(/[,.!?।]+/g, " ")

        .replace(/\s+/g, " ")

        .trim();

    // Exact informal approvals; do not accept extra instructions or negations.
    if (/^ha{1,5}n?(?: (?:bhai|ji))? (?:krdo|kro|kar do|kardo)$/iu.test(value)) return true;

    return [

        "yes",
        "yes correct",
        "yes please",
        "correct",
        "confirm",

        "haan",
        "ha",
        "haa",
        "haan sahi hai",
        "ha sahi hai",
        "haa sahi hai",
        "haa thik hai",
        "haan thik hai",
        "ha thik hai",
        "haa theek hai",
        "haan theek hai",
        "ha theek hai",
        "haan kar do",
        "ha kar do",
        "haa krdo",

        "हाँ",
        "हां",
        "हाँ सही है",
        "हां सही है",
        "हाँ कर दो",

        "ஆம்",
        "ஆம் சரி",
        "ஆம் சரியாக உள்ளது"

    ].includes(value);

}


// Recognize only whole-message requests that clearly interrupt address collection.
// A refusal of the address correction itself is NOT approval to return an order.
// Never send collected private address fields to the model to classify these turns.
function getAddressInterruption(text) {
    const value = text.normalize("NFKC").toLowerCase()
        .replace(/’/g, "'").replace(/[,.!?।]+/gu, " ")
        .replace(/\s+/gu, " ").trim();

    const englishReturn = /^(?:please )?(?:(?:i (?:do not|don't|no longer) want) (?:the |this |my )?(?:order|parcel|package|delivery)(?: anymore)?|(?:cancel|return|refuse) (?:the |this |my )?(?:order|parcel|package|delivery)|return it)(?: please)?$/iu;
    const romanReturn = /^(?:(?:ab|bhai|please|plz|nhi|nahi|nahin) )*(?:(?:mujhe|muje|mujko|mujhko) )?(?:(?:(?:ye|yeh|is|mera|meri|apna) )?(?:order+r?|parcel|package|delivery) (?:(?:ab )?(?:nahi|nhi|nahin|nai) (?:chahiye|chaiye|chahie|chahiy[e]?|chahiyeh|lena)|(?:chahiye|chaiye|lena) (?:nahi|nhi|nahin|nai)|(?:cancel|cancle|return|rto) (?:krdo|kardo|kro|karo|kar do|karna hai))|(?:nahi|nhi|nahin|nai) (?:chahiye|chaiye|lena) (?:ye |mera )?(?:order+r?|parcel|package|delivery)|(?:cancel|cancle|return|rto) (?:krdo|kardo|kro|karo|kar do))(?: ab| bhai| please| plz)*$/iu;
    const hindiReturn = /^(?:अब )?(?:मुझे )?(?:(?:ये |यह |मेरा )?(?:ऑर्डर|आर्डर|पार्सल|डिलीवरी) (?:अब )?नहीं (?:चाहिए|लेना|लेनी)|(?:ऑर्डर|आर्डर|पार्सल) (?:रद्द|वापस) (?:कर दो|करें|भेज दो))(?: अब)?$/u;
    const tamilReturn = /^(?:எனக்கு )?(?:(?:இந்த |என் )?(?:பார்சல்|ஆர்டர்|டெலிவரி) வேண்டாம்|(?:பார்சலை|ஆர்டரை) (?:ரத்து செய்யுங்கள்|திருப்பி அனுப்புங்கள்))$/u;

    if (englishReturn.test(value)) return { kind: "RTO", language: "ENGLISH" };
    if (romanReturn.test(value)) return { kind: "RTO", language: "HINGLISH" };
    if (hindiReturn.test(value)) return { kind: "RTO", language: "HINDI" };
    if (tamilReturn.test(value)) return { kind: "RTO", language: "TAMIL" };

    const englishHuman = /^(?:please )?(?:(?:i (?:want|need) to )?(?:talk|speak) (?:to|with) (?:a |an )?(?:human(?: agent)?|agent|support agent)|(?:connect|transfer) me to (?:a |an )?(?:human(?: agent)?|agent|support agent)|human agent)(?: please)?$/iu;
    const romanHuman = /^(?:(?:bhai|please|plz|ab|mujhe|muje) )*(?:human |real |support )?(?:agent|insaan|insan) se baat (?:krwa do|krwado|karwa do|karwado|krva do|karva do|karwao|krwao|krwani hai|karwani hai|karni hai|krni hai|kara do|karado|krwane ko bola tha|krwanr ko bola tha)(?: please| bhai)*$/iu;
    if (englishHuman.test(value)) return { kind: "HUMAN_HANDOFF", language: "ENGLISH" };
    if (romanHuman.test(value)) return { kind: "HUMAN_HANDOFF", language: "HINGLISH" };
    if (/^(?:मुझे )?(?:किसी )?(?:इंसान|मानव एजेंट|एजेंट) से बात (?:करनी है|करवा दो|कराएं|कराइए)$/u.test(value)) return { kind: "HUMAN_HANDOFF", language: "HINDI" };
    if (/^(?:எனக்கு )?(?:மனிதரிடம்|மனித முகவரிடம்) பேச (?:வேண்டும்|முடியுமா)$/u.test(value)) return { kind: "HUMAN_HANDOFF", language: "TAMIL" };

    // A bare refusal may mean only "don't change my address". Ask for clarity.
    if (/^(?:no|no thanks|nahi|nhi|nahin|nhi chahiye|nahi chahiye|नहीं|नहीं चाहिए|வேண்டாம்)$/iu.test(value)) return { kind: "CLARIFY" };
    return null;
}

// ================= ADDRESS UPDATE =================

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

    if (!isBrandActionAllowed(
        "ADDRESS_UPDATE",
        state.brandConfig
    )) {

        return brandHandoff(

            state,

            "BRAND_ACTION_NOT_ALLOWED",

            usage

        );

    }

    

// BRAND ADDRESS ACTION CHECK

    if (!isBrandActionAllowed(

        "ADDRESS_UPDATE",

        state.brandConfig

    )) {

        return brandHandoff(

            state,

            "BRAND_ACTION_NOT_ALLOWED",

            usage

        );

    }


    const previousStatus = state.status;




    state = updateActiveIntent(
        state,
        "ADDRESS_UPDATE"
    );


    state = updateLanguage(

        state,

        detectAddressLanguage(
            text,
            state.language
        )

    );


    

// BRAND ADDRESS LANGUAGE CHECK

    if (!isBrandLanguageAllowed(

        state.language,

        state.brandConfig

    )) {

        return brandHandoff(

            state,

            "LANGUAGE_NOT_SUPPORTED",

            usage

        );

    }


    let address = {

        ...createAddressState(),



        ...state.collectedData.address

    };


    // Reset old address if customer rejects the proposal

    if (

        starting &&

        previousStatus === STATUS.AWAITING_CONFIRMATION &&

        !looksLikeAddressDetails(text)

    ) {

        address = createAddressState();

    }


    state = {

        ...state,

        pendingAction: null,

        status: STATUS.COLLECTING_DETAILS,

        collectedData: {

            ...state.collectedData,

            address

        }

    };


    let invalidPincode = false;


    // Collect customer address locally

    if (!starting || looksLikeAddressDetails(text)) {

        try {

            const collected = collectAddressField(

                address,

                text,

                {
                    defaultCity: shipment.address?.city
                }

            );


            address = collected.address;

            invalidPincode = collected.invalidPincode;
            state = {
                ...state,
                collectedData: {
                    ...state.collectedData,
                    address,
                    addressInputFailures: 0
                }

            };


        } catch {
            const failures = (state.collectedData.addressInputFailures || 0) + 1;
            state = { ...state, collectedData: { ...state.collectedData, addressInputFailures: failures } };
            if (failures >= 3) {
                const replies = {
                    ENGLISH: "I could not collect the address correctly. Our support team will help you.",
                    HINGLISH: "Address sahi se collect nahi ho pa raha. Hamari support team aapki madad karegi.",
                    HINDI: "पता सही से दर्ज नहीं हो पा रहा है। हमारी सहायता टीम आपकी मदद करेगी।",
                    TAMIL: "முகவரியைச் சரியாகப் பதிவு செய்ய முடியவில்லை. உதவி குழு உங்களுக்கு உதவும்."
                };
                return createResult({
                    state: { ...state, status: STATUS.HUMAN_HANDOFF, pendingAction: null },
                    reply: replies[state.language] || replies.ENGLISH,
                    usage
                });
            }
            const field = getNextAddressField(address) || "line1";


            if (!getNextAddressField(address)) {

                state = {

                    ...state,

                    collectedData: {

                        ...state.collectedData,

                        address: {

                            ...address,

                            [field]: null

                        }

                    }

                };

            }


            return createResult({

                state,

                reply: addressQuestion(
                    field,
                    state.language,
                    field === "pincode"
                ),

                usage

            });

        }

    }


    if (!isAllowedAddressCity(address.city, shipment.address?.city)) {
        const replies = {
            ENGLISH: "Address corrections are limited to the city in your current delivery address. Please enter the new house address and landmark in that city.",
            HINGLISH: "Address sirf current delivery city mein change kar sakte hain. Upar dikhaye gaye address ki city mein naya house address aur landmark batayein.",
            HINDI: "पता केवल मौजूदा डिलीवरी शहर में बदला जा सकता है। उसी शहर में मकान का नया पता और पहचान स्थल बताएं।",
            TAMIL: "தற்போதைய டெலிவரி நகரத்திற்குள் மட்டுமே முகவரியை மாற்ற முடியும். அதே நகரத்தில் புதிய வீட்டு முகவரியையும் அடையாளத்தையும் தெரிவிக்கவும்."
        };
        return createResult({
            state: { ...state, collectedData: { ...state.collectedData, address: createAddressState() } },
            reply: replies[state.language] || replies.ENGLISH,
            usage
        });
    }
    // Ask for missing address fields
    const nextField = getNextAddressField(address);


    if (nextField) {

        return createResult({

            state,

            reply: addressQuestion(
                nextField,
                state.language,
                invalidPincode
            ),

            usage

        });

    }


    // Validate complete address and serviceability

    try {

        validateAddress(address);

        await checkServiceability(address.pincode, apiKey, shipment.address?.city);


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


        // Ask for a new pincode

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


        return createResult({

            state,

            reply: addressQuestion(
                "pincode",
                state.language,
                true
            ),

            usage

        });

    }


    // Create pending action after validation

    state = setPendingAction(state, {

        intent: "ADDRESS_UPDATE",

        payload: address

    });


    // Actual address displayed only by authorized customer route.

    return createResult({

        state,

        reply: addressConfirmationPrompt(state.language),

        usage

    });

}


// ================= PREPAID AND RTO =================
function rtoConfirmationPrompt(language) {
    const replies = {
        ENGLISH: "Please confirm: should I request the return (RTO) of your shipment? Nothing has been returned yet.",
        HINGLISH: "Kya aap confirm karte hain ki main aapke order ko return (RTO) ke liye request kar doon? Abhi return process start nahi hua hai.",
        HINDI: "कृपया पुष्टि करें: क्या मैं आपके पार्सल को वापस भेजने (RTO) का अनुरोध करूँ? अभी वापसी प्रक्रिया शुरू नहीं हुई है।",
        TAMIL: "உங்கள் பார்சலை திருப்பி அனுப்ப (RTO) கோரலாமா? உறுதிப்படுத்தவும். இன்னும் திருப்பி அனுப்பும் செயல்முறை தொடங்கவில்லை."
    };
    return replies[language] || replies.ENGLISH;
}

function proposeAction(state, ai, usage) {

    state = updateActiveIntent(
        state,
        ai.intent
    );


    if (

        ai.decision !== "REQUEST_CONFIRMATION" ||

        (!ai.reply && ai.intent !== "RTO")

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

        reply: ai.intent === "RTO" ? rtoConfirmationPrompt(state.language) : ai.reply,

        usage

    });

}


// ================= APPROVE PENDING ACTION =================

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


function isAdditionalRequest(text) {
    return /\b(?:also|as well|in addition|along with|aur|bhi)\b|भी|इसके साथ|மேலும்|கூட/u.test(String(text).toLowerCase()) ||
        /^(?:yes|haan|haa|ha|हाँ|हां|ஆம்)[,\s]+/iu.test(text);
}

function isPaymentRequest(text) {
    return /\b(?:pay online|payment online|online pay(?:ment)?|prepaid|pay by upi|upi payment|cod to prepaid)\b|ऑनलाइन भुगतान|भुगतान ऑनलाइन|प्रीपेड|ஆன்லைன் கட்டணம்|முன்கூட்டியே செலுத்த/iu.test(text);
}

// Detect a requested delivery slot, not simply the word "delivery".
function isDeliverySchedulingRequest(text) {
    const value = text.normalize("NFKC").toLowerCase();
    const date = /\b(?:today|tomorrow|day after tomorrow|aaj|aj|kal|parso|parson|parsu)\b|आज|कल|परसों|இன்று|நாளை|நாளை மறுநாள்/u.test(value) || getRequestedWeekday(value) !== null;
    const slot = /\b(?:morning|afternoon|evening|subah|subha|dopahar|dupehar|shaam|sham|saam|sam|slot)\b|सुबह|दोपहर|शाम|காலை|மதியம்|மாலை/u.test(value);
    const schedule = /\b(?:reschedule|re-?schedule|reattempt|re-?attempt|schedule (?:my |the )?delivery|deliver (?:it )?(?:today|tomorrow)|delivery (?:today|tomorrow))\b|डिलीवरी.*(?:समय बदल|फिर से)|மீண்டும்.*டெலிவரி/u.test(value);
    return schedule || (date && slot);
}

function isSimpleWeekdaySelection(text) {
    const rest = withoutWeekdayNames(text).replace(/[,.!?।]+/g, " ").trim();
    return !rest || /^(?:on|at|in|the|for|please|deliver|delivery|schedule|reschedule|morning|afternoon|evening|subah|subha|dopahar|dupehar|shaam|sham|saam|sam|ka|kaa|ki|ko|me|mein|mai|tab|krdo|kardo|kro|kar|do|bhej|bhejo|bhejna|chahiye|hain|hai|haan|haa|thik|theek|yes|next|last|this|सुबह|दोपहर|शाम|को|कर|दो|भेज|दें|காலை|மதியம்|மாலை)(?:\s+(?:on|at|in|the|for|please|deliver|delivery|schedule|reschedule|morning|afternoon|evening|subah|subha|dopahar|dupehar|shaam|sham|saam|sam|ka|kaa|ki|ko|me|mein|mai|tab|krdo|kardo|kro|kar|do|bhej|bhejo|bhejna|chahiye|hain|hai|haan|haa|thik|theek|yes|next|last|this|सुबह|दोपहर|शाम|को|कर|दो|भेज|दें|காலை|மதியம்|மாலை))*$/iu.test(rest);
}

function mentionedDeliverySlots(text) {
    const value = text.normalize("NFKC").toLowerCase();
    const slots = [];
    if (/\b(?:morning|subah|subha)\b|सुबह|காலை/u.test(value)) slots.push("morning");
    if (/\b(?:afternoon|dopahar|dupehar)\b|दोपहर|மதியம்/u.test(value)) slots.push("afternoon");
    if (/\b(?:evening|shaam|sham|saam|sam)\b|शाम|மாலை/u.test(value)) slots.push("evening");
    return slots;
}

// Store only unambiguous, locally validated date/slot drafts.
// A draft is not an approved action and must be validated again after prepaid succeeds.
function getMixedDeliveryDraft(text, collectedDate = null) {
    const value = text.normalize("NFKC").toLowerCase();
    const later = /\b(?:day after tomorrow|parso|parson|parsu)\b|परसों|நாளை மறுநாள்/gu;
    const offsets = [];
    if (later.test(value)) offsets.push(2);
    const rest = value.replace(later, "");
    if (/\b(?:tomorrow|kal)\b|कल|நாளை/u.test(rest)) offsets.push(1);
    if (/\b(?:today|aaj|aj)\b|आज|இன்று/u.test(rest)) offsets.push(0);
    const namedWeekday = getRequestedWeekday(value);
    if (namedWeekday) {
        if (namedWeekday.offset === null) return null;
        offsets.push(namedWeekday.offset);
    }
    const slots = [];
    if (/\b(?:morning|subah|subha)\b|सुबह|காலை/u.test(value)) slots.push("morning");
    if (/\b(?:afternoon|dopahar|dupehar)\b|दोपहर|மதியம்/u.test(value)) slots.push("afternoon");
    if (/\b(?:evening|shaam|sham|saam|sam)\b|शाम|மாலை/u.test(value)) slots.push("evening");
    if (slots.length !== 1 || offsets.length > 1) return null;
    // Example: date was already collected, then "subah kaa krdo aur haa
    // paymernt ko prepaid kro". Do not infer the date from arbitrary text.
    const parts = value.split(/\s+(?:aur|and|also)\s+/iu);
    const slotOnly = /^(?:morning|afternoon|evening|subah|subha|dopahar|dupehar|shaam|sham|saam|sam)(?:\s+(?:ka|kaa|me|mein|mai|ko|please|krdo|kro|kar|do|kardo|slot|deliver|delivery|chahiye|hai))*[\s,]*$/iu;
    const paymentWords = /^(?:ha+n?|yes|i|want|to|please|mujhe|mera|mere|payment|paymernt|paymnet|mode|ko|prepaid|online|pay|karna|krna|chah|chahta|chahti|chahte|chahiye|hai|me|mein|mai|krdo|kardo|kro|kar|do|convert|change|make|it|the|switch|by|upi|cod|from)(?:\s+(?:ha+n?|yes|i|want|to|please|mujhe|mera|mere|payment|paymernt|paymnet|mode|ko|prepaid|online|pay|karna|krna|chah|chahta|chahti|chahte|chahiye|hai|me|mein|mai|krdo|kardo|kro|kar|do|convert|change|make|it|the|switch|by|upi|cod|from))*[.!?।,]*$/iu;
    const useCollectedDate = offsets.length === 0 && collectedDate &&
        parts.length === 2 && slotOnly.test(parts[0]) &&
        isPaymentRequest(parts[1]) && paymentWords.test(parts[1]);
    if (offsets.length !== 1 && !useCollectedDate) return null;
    try {
        const date = useCollectedDate ? collectedDate : resolveDeliveryDate(offsets[0]);
        validateReattempt(date, slots[0]);
        return { date, slot: slots[0] };
    } catch {
        return null;
    }
}

function getInitialChoiceReply(state, text, shipment, expiredDelivery = false) {
    const replies = {
        ENGLISH: "You requested both delivery scheduling and online payment. Reply DELIVERY for delivery only, PREPAID for prepaid first and then delivery scheduling, or PREPAID ONLY for prepaid without scheduling. Each action needs its own confirmation. Nothing is confirmed yet.",
        HINGLISH: "Aap delivery slot aur online payment dono chahte hain. Sirf delivery ke liye DELIVERY, pehle prepaid aur phir delivery slot ke liye PREPAID, ya sirf prepaid ke liye PREPAID ONLY likhein. Dono actions ki alag confirmation hogi. Abhi kuch confirm nahi hua hai.",
        HINDI: "आप डिलीवरी का समय और ऑनलाइन भुगतान दोनों चाहते हैं। केवल डिलीवरी के लिए DELIVERY, पहले प्रीपेड फिर डिलीवरी के लिए PREPAID, या केवल प्रीपेड के लिए PREPAID ONLY लिखें। हर कार्रवाई की अलग पुष्टि होगी।",
        TAMIL: "டெலிவரி நேரமும் ஆன்லைன் கட்டணமும் வேண்டுமெனக் கூறியுள்ளீர்கள். டெலிவரி மட்டும் DELIVERY, முதலில் கட்டணம் பின் டெலிவரி PREPAID, கட்டணம் மட்டும் PREPAID ONLY என எழுதவும். ஒவ்வொரு செயலுக்கும் தனி உறுதிப்படுத்தல் தேவை."
    };
    const expired = expiredDelivery ? ({
        ENGLISH: "The previous delivery proposal has expired. We need a fresh delivery date. ",
        HINGLISH: "Purani delivery request ki confirmation expire ho gayi hai. Delivery ke liye nayi valid date chunni hogi. ",
        HINDI: "पिछली डिलीवरी की पुष्टि की समय-सीमा समाप्त हो गई है। नई मान्य तारीख चुननी होगी। ",
        TAMIL: "முந்தைய டெலிவரி உறுதிப்படுத்தல் காலாவதியானது. புதிய செல்லுபடியாகும் தேதியைத் தேர்ந்தெடுக்க வேண்டும். "
    }[state.language] || "The previous delivery proposal has expired. ") : "";
    const collectedDate = !expiredDelivery &&
        state.activeIntent === "REATTEMPT" &&
        state.status === STATUS.COLLECTING_DETAILS && !state.pendingAction
        ? state.collectedData?.date : null;
    const draft = isDeliverySchedulingRequest(text)
        ? getMixedDeliveryDraft(text)
        : getMixedDeliveryDraft(text, collectedDate) || state.collectedData?.mixedDeliveryDraft || null;
    const next = clearPendingAction(addHistory(state, "user", sanitizeText(text, shipment)));
    return createResult({
        state: {
            ...next,
            status: STATUS.COLLECTING_DETAILS,
            collectedData: { ...next.collectedData, actionChoicePending: true, mixedDeliveryDraft: draft }
        },
        reply: expired + (replies[state.language] || replies.ENGLISH) +
            (/\b(?:today|aaj|aj)\b|आज|இன்று/iu.test(text) &&
             (() => { try { return getAvailableDeliverySlots(getTodayDate()).length === 0; }
                       catch { return false; } })()
                ? " " + getReattemptPrompt(state.language, "availableSlots", getTodayDate())
                : "")
    });
}

function handleInitialChoice(state, text, shipment) {
    const choice = text.normalize("NFKC").toLowerCase().trim().replace(/[,.!?।]+$/u, "").trim();
    if (isChangeRequestCommand(text)) {
        const messages = {
            ENGLISH: "No action has been confirmed. What would you like to do instead?",
            HINGLISH: "Koi action confirm nahi hua hai. Ab aap kya karwana chahte hain?",
            HINDI: "कोई कार्रवाई पुष्टि नहीं हुई है। अब आप क्या करना चाहते हैं?",
            TAMIL: "எந்த கோரிக்கையும் உறுதியாகவில்லை. இப்போது என்ன செய்ய விரும்புகிறீர்கள்?"
        };
        return createResult({ state: clearPendingAction(addHistory(state, "user", sanitizeText(text, shipment))), reply: messages[state.language] || messages.ENGLISH });
    }
    const intent = ["delivery", "delivery first", "reschedule", "डिलीवरी", "டெலிவரி"].includes(choice)
        ? "REATTEMPT"
        : ["prepaid", "prepaid first", "both", "online payment", "prepaid only", "प्रीपेड", "ऑन்லைன் கட்டணம்"].includes(choice)
            ? "PREPAID" : null;
    if (!intent) return getInitialChoiceReply(state, text, shipment);
    const followUp = intent === "PREPAID" && choice !== "prepaid only";
    if (!isBrandActionAllowed(intent, state.brandConfig) ||
        (followUp && !isBrandActionAllowed("REATTEMPT", state.brandConfig))) {
        return brandHandoff(state, "BRAND_ACTION_NOT_ALLOWED");
    }
    const draft = followUp ? state.collectedData?.mixedDeliveryDraft || null : null;
    let next = updateActiveIntent(clearPendingAction(addHistory(state, "user", sanitizeText(text, shipment))), intent);
    if (followUp) {
        next = {
            ...next,
            collectedData: { ...next.collectedData, followUpIntent: "REATTEMPT", followUpDeliveryDraft: draft }
        };
    }
    if (intent === "REATTEMPT") {
        return createResult({
            state: { ...next, status: STATUS.COLLECTING_DETAILS },
            reply: getReattemptPrompt(state.language, "date") + " " + getReattemptPrompt(state.language, "slot")
        });
    }
    const replies = {
        ENGLISH: "Shall I request prepaid conversion only? Please confirm. This will not reschedule your delivery. Do not pay until you receive verified payment instructions.",
        HINGLISH: "Kya main sirf prepaid conversion ki request kar doon? Confirm karein. Isse delivery reschedule nahi hogi. Verified payment instructions milne tak payment mat karein.",
        HINDI: "क्या मैं केवल प्रीपेड के लिए अनुरोध करूँ? पुष्टि करें। इससे डिलीवरी का समय नहीं बदलेगा। सत्यापित भुगतान निर्देश मिलने तक भुगतान न करें।",
        TAMIL: "முன்கூட்டிய கட்டண மாற்றத்தை மட்டும் கோரலாமா? உறுதிப்படுத்தவும். இதனால் டெலிவரி நேரம் மாறாது. சரிபார்க்கப்பட்ட கட்டண வழிமுறைகள் கிடைக்கும் வரை பணம் செலுத்த வேண்டாம்."
    };
    const firstReplies = {
        ENGLISH: "Shall I submit the prepaid conversion first? Delivery is not scheduled yet. After the payment request is accepted, we will confirm the delivery slot separately. Do not pay until verified payment instructions arrive.",
        HINGLISH: "Kya main pehle prepaid conversion ki request kar doon? Abhi delivery reschedule nahi hogi. Payment request accept hone ke baad delivery slot ki alag confirmation lenge. Verified instructions milne tak payment mat karein.",
        HINDI: "क्या मैं पहले प्रीपेड का अनुरोध करूँ? डिलीवरी अभी निर्धारित नहीं हुई है। भुगतान अनुरोध स्वीकार होने के बाद डिलीवरी समय की अलग पुष्टि लेंगे। सत्यापित निर्देश मिलने तक भुगतान न करें।",
        TAMIL: "முதலில் முன்கூட்டிய கட்டண மாற்றத்தை கோரலாமா? டெலிவரி இன்னும் திட்டமிடப்படவில்லை. கட்டண கோரிக்கை ஏற்கப்பட்ட பின்னர் நேரத்தைத் தனியாக உறுதிப்படுத்துவோம். சரிபார்க்கப்பட்ட வழிமுறைகள் வரும் வரை பணம் செலுத்த வேண்டாம்."
    };
    const messages = followUp ? firstReplies : replies;
    return createResult({
        state: setPendingAction(next, { intent: "PREPAID", payload: {} }),
        reply: messages[state.language] || messages.ENGLISH
    });
}

function isChangeRequestCommand(text) {
    return ["change request", "nayi request", "nai request", "नई रिक्वेस्ट", "नया अनुरोध", "புதிய கோரிக்கை"]
        .includes(text.normalize("NFKC").toLowerCase().trim().replace(/[.!?।]+$/u, ""));
}

function replyWithActionChoice(state, text, shipment, usage = emptyUsage(), historySaved = false) {
    const labels = {
        ENGLISH: "One request is already awaiting confirmation. This chat handles one action at a time. Reply YES to confirm the existing request, or CHANGE REQUEST to discard it and choose another. If you need both actions, our support desk can help.",
        HINGLISH: "Ek request pehle se confirmation ke liye pending hai. Is chat mein ek baar mein ek hi action hota hai. Purani request confirm karne ke liye HAAN likhein, ya doosri request ke liye NAYI REQUEST likhein. Dono actions chahiye to support desk madad kar sakti hai.",
        HINDI: "एक अनुरोध पहले से पुष्टि के लिए बाकी है। इस चैट में एक बार में एक कार्रवाई हो सकती है। मौजूदा अनुरोध के लिए हाँ लिखें, या उसे छोड़कर दूसरा अनुरोध करने के लिए नया अनुरोध लिखें। दोनों के लिए सहायता टीम से संपर्क करें।",
        TAMIL: "ஒரு கோரிக்கை ஏற்கனவே உறுதிப்படுத்த காத்திருக்கிறது. ஒரே நேரத்தில் ஒரு கோரிக்கையை மட்டுமே செயல்படுத்த முடியும். தற்போதைய கோரிக்கைக்கு ஆம் அல்லது மாற்ற புதிய கோரிக்கை என எழுதவும். இரண்டும் தேவைப்பட்டால் உதவி குழுவை அணுகவும்."
    };
    let next = historySaved ? state : addHistory(state, "user", sanitizeText(text, shipment));
    let reply = labels[state.language] || labels.ENGLISH;
    if (state.pendingAction?.intent === "REATTEMPT" && isPaymentRequest(text) &&
        isBrandActionAllowed("PREPAID", state.brandConfig) && isBrandActionAllowed("REATTEMPT", state.brandConfig)) {
        const original = state.pendingAction.payload;
        const draft = isDeliverySchedulingRequest(text) ? getMixedDeliveryDraft(text) :
            (original?.date && original?.slot ? { date: original.date, slot: original.slot } : null);
        next = { ...next, collectedData: {
            ...next.collectedData, prepaidFirstChoicePending: true, mixedDeliveryDraft: draft
        } };
        const options = {
            ENGLISH: " One action at a time: reply YES to confirm the existing delivery request only, or PREPAID FIRST for both requests, with prepaid first and a separate slot confirmation afterward.",
            HINGLISH: " Sirf purana delivery request confirm karne ke liye HAAN, ya dono ke liye PREPAID FIRST likhein. Pehle prepaid, phir slot ki alag confirmation hogi.",
            HINDI: " केवल पुरानी डिलीवरी के लिए हाँ, या दोनों के लिए PREPAID FIRST लिखें। पहले प्रीपेड, फिर डिलीवरी की अलग पुष्टि होगी।",
            TAMIL: " பழைய டெலிவரி மட்டும் ஆம், இரண்டும் வேண்டுமெனில் PREPAID FIRST என எழுதவும். முதலில் கட்டணம் பின் நேர உறுதிப்படுத்தல்."
        };
        reply = options[state.language] || options.ENGLISH;
    } else if (state.pendingAction?.intent === "PREPAID" && isDeliverySchedulingRequest(text) &&
        isBrandActionAllowed("PREPAID", state.brandConfig) && isBrandActionAllowed("REATTEMPT", state.brandConfig)) {
        next = { ...next, collectedData: {
            ...next.collectedData, followUpIntent: "REATTEMPT", followUpDeliveryDraft: getMixedDeliveryDraft(text)
        } };
        const options = {
            ENGLISH: "Prepaid is awaiting confirmation. Reply YES to confirm prepaid first; then we will confirm delivery separately.",
            HINGLISH: "Prepaid request confirmation ke liye pending hai. Pehle prepaid confirm karne ke liye HAAN likhein, phir delivery slot ki alag confirmation lenge.",
            HINDI: "प्रीपेड की पुष्टि बाकी है। पहले प्रीपेड के लिए हाँ लिखें, फिर डिलीवरी की अलग पुष्टि करेंगे।",
            TAMIL: "கட்டண உறுதிப்படுத்தல் நிலுவையில் உள்ளது. முதலில் கட்டணத்திற்கு ஆம் என எழுதவும்; பின் டெலிவரி நேரத்தை தனியாக உறுதிப்படுத்துவோம்."
        };
        reply = options[state.language] || options.ENGLISH;
    }
    return createResult({ state: next, reply, usage });
}

// ================= MAIN CUSTOMER PROCESSOR =================

export async function processCustomerMessage({

    state,

    text,

    shipment = {},

    apiKey,

    generate = generateAIResponse,

    checkServiceability = validatePincodeServiceability

}) {

    let usage = emptyUsage();


    // Already opted out

    if (state.status === STATUS.OPTED_OUT) {

        return createResult({ state });

    }


    // Validate incoming message

    if (

        typeof text !== "string" ||

        !text.trim() ||

        text.length > 2000

    ) {

        return createResult({ state });

    }


    text = text.trim();

        const nativeLanguage = detectNativeLanguage(text);

        if (nativeLanguage) {

            state = updateLanguage(state, nativeLanguage);

        }


    // STOP has highest priority

    if (isStopRequest(text)) {

        return optOut({

            state,
            shipment,
            generate

        });

    }


    // Block duplicate execution and closed conversations

    if (

        state.status === STATUS.EXECUTING ||

        isTerminalState(state)

    ) {

        return createResult({ state });

    }

    if (isAbusiveMessage(text)) {

            return closeAbusiveConversation(state, text);

        }


        // Handle discount and refund requests locally

        if (

            isRestrictedOfferRequest(text) &&

            !looksLikeAddressDetails(text)

        ) {

            if (!isBrandLanguageAllowed(

                state.language,

                state.brandConfig

            )) {

                return brandHandoff(

                    state,

                    "LANGUAGE_NOT_SUPPORTED"

                );

            }

            return handleRestrictedOffer(state);

        }


    // Snapshot the prior unconfirmed delivery intent before clearing it.
    // Its old date is never implicitly carried forward or shifted.
    const expiredDelivery = state.status === STATUS.AWAITING_CONFIRMATION &&
        state.pendingAction?.intent === "REATTEMPT" &&
        (isExpired(state.pendingAction) || (() => {
            try {
                validateReattempt(state.pendingAction.payload.date, state.pendingAction.payload.slot);
                return false;
            } catch { return true; }
        })());

    const expiredPrepaidChoice = expiredDelivery && state.collectedData?.prepaidFirstChoicePending === true;

    // Remove expired action

    if (

        state.pendingAction &&

        (isExpired(state.pendingAction) || expiredDelivery)

    ) {

        state = clearPendingAction(state);

    }


    try {
        if (expiredDelivery && !looksLikeAddressDetails(text)) {
            if (expiredPrepaidChoice && /^(?:prepaid first|both)[\s,.!?।]*$/iu.test(text)) {
                if (!isBrandLanguageAllowed(state.language, state.brandConfig)) {
                    return brandHandoff(state, "LANGUAGE_NOT_SUPPORTED");
                }
                // Explicit selection survives expiry, but its stale slot does not.
                return handleInitialChoice(state, text, shipment);
            }
            if (isPaymentRequest(text) &&
                (isAdditionalRequest(text) || isDeliverySchedulingRequest(text))) {
                if (!isBrandLanguageAllowed(state.language, state.brandConfig)) {
                    return brandHandoff(state, "LANGUAGE_NOT_SUPPORTED");
                }
                if (!["REATTEMPT", "PREPAID"].every(intent => isBrandActionAllowed(intent, state.brandConfig))) {
                    return brandHandoff(state, "BRAND_ACTION_NOT_ALLOWED");
                }
                return getInitialChoiceReply(state, text, shipment, true);
            }
            if (isClearAddressConfirmation(text) ||
                /^(?:h+aa*n?|h+aa*n?\s+(?:krdo|kro|kardo|kar do))[.!?।]*$/iu.test(text)) {
                const expired = {
                    ENGLISH: "The previous delivery proposal is no longer valid. Please choose a fresh date and slot.",
                    HINGLISH: "Purani delivery request ab valid nahi hai. Kripya nayi date aur slot batayein.",
                    HINDI: "पिछला डिलीवरी प्रस्ताव अब मान्य नहीं है। नई तारीख और समय चुनें।",
                    TAMIL: "முந்தைய டெலிவரி கோரிக்கை இப்போது செல்லாது. புதிய தேதி மற்றும் நேரத்தைத் தேர்வு செய்யவும்."
                };
                const next = updateActiveIntent(addHistory(state, "user", sanitizeText(text, shipment)), "REATTEMPT");
                return createResult({ state: next, reply: expired[state.language] || expired.ENGLISH });
            }
        }
        // An exact hour or night request is not a supported TMS slot.
        // Resolve it locally without letting the model invent a slot/date.
        const schedulingContext = state.activeIntent === "REATTEMPT" ||
            state.pendingAction?.intent === "REATTEMPT" ||
            (!state.activeIntent && !state.pendingAction &&
                ["CUSTOMER_NOT_REACHABLE", "FUTURE_DELIVERY_REQUESTED"].includes(state.reasonCode));
        const today = getTodayDate();
        const selectedToday = /^(?:aaj|aj|today|आज|இன்று)[.!?।]*$/iu.test(text);
        const todayClosed = (() => {
            try { return getAvailableDeliverySlots(today).length === 0; }
            catch { return true; }
        })();
        if (schedulingContext && !state.collectedData?.actionChoicePending &&
            !state.collectedData?.prepaidFirstChoicePending && !looksLikeAddressDetails(text) &&
            (isClockTimeRequest(text) || (selectedToday && todayClosed))) {
            if (!isBrandLanguageAllowed(state.language, state.brandConfig)) {
                return brandHandoff(state, "LANGUAGE_NOT_SUPPORTED");
            }
            if (!isBrandActionAllowed("REATTEMPT", state.brandConfig)) {
                return brandHandoff(state, "BRAND_ACTION_NOT_ALLOWED");
            }
            const dayMatch = /^(tomorrow|kal|parso)\b|^(कल|நாளை)(?=\s|$)/iu.exec(text);
            let date = state.pendingAction?.payload.date || state.collectedData?.date || null;
            if (selectedToday || /^(?:aaj|aj|today)\b|^आज|^இன்று/iu.test(text)) date = today;
            else if (dayMatch) {
                try { date = resolveDeliveryDate(/parso/i.test(dayMatch[0]) ? 2 : 1); }
                catch { date = null; }
            }
            let available = [];
            try { if (date) available = getAvailableDeliverySlots(date); } catch {}
            const explanation = {
                ENGLISH: "We cannot book an exact hour or night delivery. Only morning, afternoon and evening slots are supported.",
                HINGLISH: "Exact time ya raat ki delivery book nahi ho sakti. Sirf subah, dopahar aur shaam ke slots hain.",
                HINDI: "ठीक समय या रात की डिलीवरी बुक नहीं हो सकती। केवल सुबह, दोपहर और शाम के स्लॉट हैं।",
                TAMIL: "குறிப்பிட்ட மணி நேரத்திலோ இரவிலோ டெலிவரியை முன்பதிவு செய்ய முடியாது. காலை, மதியம், மாலை நேரங்கள் மட்டுமே உள்ளன."
            };
            const next = updateActiveIntent(clearPendingAction(addHistory(state, "user", sanitizeText(text, shipment))), "REATTEMPT");
            return createResult({
                state: { ...next, collectedData: { ...next.collectedData, date: available.length ? date : null, slot: null } },
                reply: (selectedToday ? "" : (explanation[state.language] || explanation.ENGLISH) + " ") +
                    (date ? getReattemptPrompt(state.language, "availableSlots", date) :
                        (todayClosed ? getReattemptPrompt(state.language, "availableSlots", today) : getReattemptPrompt(state.language, "date")))
            });
        }
        if ((state.prepaidRequestAccepted || state.collectedData?.prepaidRequestAccepted) &&
            state.activeIntent === "REATTEMPT" && isPaymentRequest(text) && !looksLikeAddressDetails(text)) {
            if (!isBrandLanguageAllowed(state.language, state.brandConfig)) {
                return brandHandoff(state, "LANGUAGE_NOT_SUPPORTED");
            }
            const replies = {
                ENGLISH: "Your prepaid conversion request was already accepted. Payment completion has not been verified here.",
                HINGLISH: "Prepaid conversion ki request pehle hi accept ho chuki hai. Payment complete hone ki verification abhi nahi hui hai.",
                HINDI: "प्रीपेड अनुरोध पहले ही स्वीकार हो चुका है। भुगतान पूरा होने की पुष्टि अभी नहीं हुई है।",
                TAMIL: "முன்கூட்டிய கட்டண கோரிக்கை ஏற்கனவே ஏற்கப்பட்டது. கட்டணம் முடிந்ததா என்பது இன்னும் உறுதிப்படுத்தப்படவில்லை."
            };
            const pending = state.pendingAction;
            const nextPrompt = pending?.intent === "REATTEMPT"
                ? getReattemptPrompt(state.language, "confirm", pending.payload.date, pending.payload.slot)
                : getReattemptPrompt(state.language, "date") + " " + getReattemptPrompt(state.language, "slot");
            return createResult({
                state: addHistory(state, "user", sanitizeText(text, shipment)),
                reply: (replies[state.language] || replies.ENGLISH) + " " + nextPrompt
            });
        }
        if (state.status === STATUS.AWAITING_CONFIRMATION &&
            state.pendingAction?.intent === "REATTEMPT" &&
            state.collectedData?.prepaidFirstChoicePending === true &&
            /^(?:prepaid first|both)[\s,.!?।]*$/iu.test(text)) {
            if (!isBrandLanguageAllowed(state.language, state.brandConfig)) {
                return brandHandoff(state, "LANGUAGE_NOT_SUPPORTED");
            }
            return handleInitialChoice(state, text, shipment);
        }
        const mixedSchedulePayment = (isDeliverySchedulingRequest(text) ||
            (state.activeIntent === "REATTEMPT" && isAdditionalRequest(text))) &&
            isPaymentRequest(text) && !looksLikeAddressDetails(text);
        if (mixedSchedulePayment || state.collectedData?.actionChoicePending) {
            if (!nativeLanguage && /\b(?:aaj|aj|kal|parso|chah(?:ta|ti|te)?|chahiye|krna|karna|krdo|kardo|aur|shaam|sham)\b/iu.test(text)) {
                state = updateLanguage(state, "HINGLISH");
            }
            if (!isBrandLanguageAllowed(state.language, state.brandConfig)) {
                return brandHandoff(state, "LANGUAGE_NOT_SUPPORTED");
            }
            if (state.status === STATUS.AWAITING_CONFIRMATION && state.pendingAction) {
                return replyWithActionChoice(state, text, shipment);
            }
            if (state.collectedData?.actionChoicePending) {
                return handleInitialChoice(state, text, shipment);
            }
            if (!["REATTEMPT", "PREPAID"].every(intent => isBrandActionAllowed(intent, state.brandConfig))) {
                return brandHandoff(state, "BRAND_ACTION_NOT_ALLOWED");
            }
            return getInitialChoiceReply(state, text, shipment);
        }
        const namedWeekday = getRequestedWeekday(text);
        if (namedWeekday && schedulingContext && !state.collectedData?.actionChoicePending &&
            !state.collectedData?.prepaidFirstChoicePending && !isPaymentRequest(text) &&
            !looksLikeAddressDetails(text) && isSimpleWeekdaySelection(text)) {
            if (!nativeLanguage && /\b(?:ka|kaa|ko|krdo|kro|kar|bhej|bhejo|subah|shaam|dopahar)\b/iu.test(text)) {
                state = updateLanguage(state, "HINGLISH");
            }
            if (!isBrandLanguageAllowed(state.language, state.brandConfig)) {
                return brandHandoff(state, "LANGUAGE_NOT_SUPPORTED");
            }
            if (!isBrandActionAllowed("REATTEMPT", state.brandConfig)) {
                return brandHandoff(state, "BRAND_ACTION_NOT_ALLOWED");
            }
            const slots = mentionedDeliverySlots(text);
            let next = addHistory(state, "user", sanitizeText(text, shipment));
            if (slots.length > 1) next = {
                ...next, collectedData: { ...next.collectedData, slot: null }
            };
            return handleReattempt({
                state: next, shipment, generate, usage,
                ai: { data: { dayOffset: namedWeekday.offset ?? -1, slot: slots.length === 1 ? slots[0] : null } }
            });
        }
        // A greeting is not a new date. Reset any expired collected slot and
        // ask for current details instead of treating "hello" as an invalid date.
        if (state.status === STATUS.COLLECTING_DETAILS && state.activeIntent === "REATTEMPT" &&
            /^(?:hi|hello|hey|namaste|namaskar|नमस्ते|வணக்கம்)[.!?।]*$/iu.test(text)) {
            const date = state.collectedData?.date;
            let slots = [];
            try { if (date) slots = getAvailableDeliverySlots(date); } catch {}
            const next = addHistory(state, "user", sanitizeText(text, shipment));
            return createResult({
                state: {
                    ...next,
                    collectedData: { ...next.collectedData, date: slots.length ? date : null, slot: null }
                },
                reply: slots.length ? getReattemptPrompt(state.language, "availableSlots", date) :
                    getReattemptPrompt(state.language, "date") + " " + getReattemptPrompt(state.language, "slot")
            });
        }
        if (state.status === STATUS.AWAITING_CONFIRMATION && state.pendingAction) {
            if (isChangeRequestCommand(text)) {
                const messages = {
                    ENGLISH: "The unconfirmed request has been discarded. What would you like to do instead?",
                    HINGLISH: "Purani unconfirmed request hata di gayi hai. Ab aap kya karwana chahte hain?",
                    HINDI: "बिना पुष्टि वाला पुराना अनुरोध हटा दिया गया है। अब आप क्या करना चाहते हैं?",
                    TAMIL: "உறுதிப்படுத்தப்படாத பழைய கோரிக்கை நீக்கப்பட்டது. இப்போது என்ன செய்ய விரும்புகிறீர்கள்?"
                };
                return createResult({
                    state: clearPendingAction(addHistory(state, "user", sanitizeText(text, shipment))),
                    reply: messages[state.language] || messages.ENGLISH
                });
            }
            if (((state.pendingAction.intent !== "PREPAID" && isPaymentRequest(text)) ||
                 (state.pendingAction.intent === "PREPAID" && isDeliverySchedulingRequest(text))) &&
                isAdditionalRequest(text) && !looksLikeAddressDetails(text)) {
                if (!isBrandLanguageAllowed(state.language, state.brandConfig)) {
                    return brandHandoff(state, "LANGUAGE_NOT_SUPPORTED");
                }
                return replyWithActionChoice(state, text, shipment);
            }
        }
        // A fresh request is more important than the original NDR reason or
        // any unconfirmed address draft. This guard is scoped to address flows.
        const interruptibleAddress =
            state.activeIntent === "ADDRESS_UPDATE" ||
            state.pendingAction?.intent === "ADDRESS_UPDATE" ||
            (!state.activeIntent && !state.pendingAction && state.reasonCode === "ADDRESS_ISSUE");
        if (interruptibleAddress && !containsPotentialPrivateData(text)) {
            const request = getAddressInterruption(text);
            if (request) {
                if (request.language) state = updateLanguage(state, request.language);
                const next = clearPendingAction(addHistory(state, "user", sanitizeText(text, shipment)));
                if (request.kind === "HUMAN_HANDOFF") {
                    return brandHandoff(next, "CUSTOMER_REQUESTED_HANDOFF");
                }
                if (!isBrandLanguageAllowed(next.language, next.brandConfig)) {
                    return brandHandoff(next, "LANGUAGE_NOT_SUPPORTED");
                }
                if (request.kind === "RTO") {
                    if (!isBrandActionAllowed("RTO", next.brandConfig)) {
                        return brandHandoff(next, "BRAND_ACTION_NOT_ALLOWED");
                    }
                    return proposeAction(next, { intent: "RTO", decision: "REQUEST_CONFIRMATION" }, usage);
                }
                const replies = {
                    ENGLISH: "Would you like to stop only the address update, or return the entire order? Please tell me which one.",
                    HINGLISH: "Kya sirf address change rokna hai, ya poora order return karna hai? Kripya batayein.",
                    HINDI: "क्या सिर्फ पता बदलना रोकना है, या पूरा ऑर्डर वापस भेजना है? कृपया बताएं।",
                    TAMIL: "முகவரி மாற்றத்தை மட்டும் நிறுத்த வேண்டுமா, அல்லது பார்சலைத் திருப்பி அனுப்ப வேண்டுமா? தெரிவிக்கவும்."
                };
                return createResult({ state: next, reply: replies[next.language] || replies.ENGLISH });
            }
        }

        // ================= ADDRESS BEFORE AI =================

        const hasPrivateAddress = looksLikeAddressDetails(text);


        const extractedAddress = hasPrivateAddress

            ? extractAddressFields(text).fields

            : {};


        const hasConcreteAddress =

            !!extractedAddress.line1 &&

            (
                !!extractedAddress.pincode ||

                !!extractedAddress.landmark
            );


        const addressContext =

            state.activeIntent === "ADDRESS_UPDATE" ||

            state.reasonCode === "ADDRESS_ISSUE" ||

            hasAddressIntent(text);


        const collectingAddress =

            state.activeIntent === "ADDRESS_UPDATE" &&

            state.status === STATUS.COLLECTING_DETAILS;


        if (

            !isAddressExitRequest(text) &&

            (

                collectingAddress ||

                (hasPrivateAddress && addressContext) ||

                hasConcreteAddress

            )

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


        

// Confirm existing approved instructions without Gemini

        if (

            state.status === STATUS.AWAITING_CONFIRMATION &&

            state.pendingAction &&

            [

                "REATTEMPT",

                "ADDRESS_UPDATE",

                "PREPAID",

                "RTO"

            ].includes(state.pendingAction.intent) &&

            !isExpired(state.pendingAction) &&

            isClearAddressConfirmation(text)

        ) {


            const approved = state.pendingAction;


            // Check current brand permissions

            if (!isBrandActionAllowed(

                approved.intent,

                state.brandConfig

            )) {

                return brandHandoff(

                    state,

                    "BRAND_ACTION_NOT_ALLOWED",

                    usage

                );

            }


            // Revalidate delivery date before execution

            if (approved.intent === "REATTEMPT") {

                try {

                    validateReattempt(

                        approved.payload.date,

                        approved.payload.slot

                    );

                } catch {

                    return createResult({

                        state: {

                            ...state,

                            pendingAction: null,

                            status: STATUS.COLLECTING_DETAILS,

                            activeIntent: "REATTEMPT",
                            confirmationAttempts: 0,
                            collectedData: {
                                ...state.collectedData,
                                date: (() => {
                                    try { return getAvailableDeliverySlots(approved.payload.date).length ? approved.payload.date : null; }
                                    catch { return null; }
                                })(), slot: null
                            }
                        },
                        reply: getReattemptPrompt(
                            state.language, "availableSlots", approved.payload.date
                        ),

                        usage

                    });

                }

            }


            if (approved.intent === "ADDRESS_UPDATE") {

                validateAddress(approved.payload);

            }


            state = addHistory(

                state,

                "user",

                sanitizeText(text, shipment)

            );


            return createResult({

                state: {

                    ...state,

                    status: STATUS.EXECUTING,

                    updatedAt: new Date()

                },

                action: structuredClone(approved)

            });

        }


// Unrecognized private details must not enter Gemini

        if (containsPotentialPrivateData(text)) {

            return handoff({

                state,
                shipment,
                generate,

                reason: "PRIVATE_INFORMATION_DETECTED"

            });

        }


        // ================= NORMAL AI PROCESSING =================

        state = addHistory(

            state,

            "user",

            sanitizeText(text, shipment)

        );


        const response = await callAgent({

            state,
            shipment,
            generate

        });


        const ai = response.data;

        usage = response.usage;


        state = updateLanguage(

            state,

            nativeLanguage || ai.language

        );


        // Opt-out

        if (ai.decision === "OPT_OUT") {

            return optOut({

                state,
                shipment,
                generate,

                reply: ai.reply,

                usage

            });

        }


        // Cancel proposed action

        if (ai.decision === "CANCEL") {

            return createResult({

                state: clearPendingAction(state),

                reply: ai.reply,

                usage

            });

        }


        // Abuse or conversation closure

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


        // Human handoff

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


        

// BRAND AI ACTION CHECK

        if (!isBrandLanguageAllowed(

            state.language,

            state.brandConfig

        )) {

            return brandHandoff(

                state,

                "LANGUAGE_NOT_SUPPORTED",

                usage

            );

        }


        const deliveryIntents = [

            "REATTEMPT",

            "ADDRESS_UPDATE",

            "PREPAID",

            "RTO"

        ];


        if (

            deliveryIntents.includes(ai.intent) &&

            !isBrandActionAllowed(

                ai.intent,

                state.brandConfig

            )

        ) {

            return brandHandoff(

                state,

                "BRAND_ACTION_NOT_ALLOWED",

                usage

            );

        }


        if (namedWeekday && ai.intent === "REATTEMPT" &&
            ["COLLECT_DETAILS", "REQUEST_CONFIRMATION", "CONFIRM", "REPLY"].includes(ai.decision)) {
            ai.data.dayOffset = namedWeekday.offset ?? -1;
            if (ai.decision === "CONFIRM") {
                ai.decision = "REQUEST_CONFIRMATION";
                ai.explicitApproval = false;
            }
            if (state.pendingAction?.intent === "REATTEMPT") ai.hasChanges = true;
        }

        // A second request is not approval to replace the original action.
        if (state.status === STATUS.AWAITING_CONFIRMATION && state.pendingAction &&
            deliveryIntents.includes(ai.intent) && ai.intent !== state.pendingAction.intent &&
            isAdditionalRequest(text)) {
            return replyWithActionChoice(state, text, shipment, usage, true);
        }
        // Confirm existing action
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


        // Confirmation attempts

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


        // Customer changed previous instructions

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
                        "The customer changed the action. Ask for new details and fresh confirmation.",

                    usage

                });

            }

        }


        // ================= ACTION ROUTING =================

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