import express from "express";
import crypto from "node:crypto";

import Conversation from "../models/Conversation.js";
import Message from "../models/Message.js";
import TimelineEvent from "../models/TimelineEvent.js";
import { getOperation } from "../services/idempotencyService.js";

import {
    getTenantId,
    getConversationById,
    updateConversation,
    saveMessage,
    addTimelineEvent
} from "../services/conversationService.js";

import {

    estimateLlmCostInr

} from "../services/conversationOrchestrator.js";

import {
    processCustomerMessage,
    withLock,
    sanitizeMessage
} from "../services/conversationOrchestrator.js";

import {
    formatAddressConfirmation,
    addressConfirmationPrompt
} from "../agent/addressCollector.js";


const router = express.Router();


// ================= CONFIG =================

function getApiKey() {

    const apiKey = process.env.TMS_API_KEY;

    if (!apiKey) {
        throw new Error("TMS API key missing");
    }

    return apiKey;
}


// ================= OPS AUTH =================

function safeEqual(a, b) {

    const first = Buffer.from(a || "");
    const second = Buffer.from(b || "");

    return first.length === second.length &&
        crypto.timingSafeEqual(first, second);
}


function isOpsAuthorized(req) {

    const token = req.headers.authorization
        ?.replace(/^Bearer\s+/i, "");

    return Boolean(process.env.OPS_ACCESS_TOKEN) &&
        safeEqual(token, process.env.OPS_ACCESS_TOKEN);
}


function requireOps(req, res, next) {

    if (!isOpsAuthorized(req)) {

        return res.status(401).json({
            message: "Unauthorized operator"
        });

    }

    next();
}


router.use("/ops", requireOps);


// ================= CUSTOMER TOKEN =================

function signCustomerLink(value) {

    const secret = process.env.CUSTOMER_LINK_SECRET;

    if (!secret) {
        throw new Error("Customer link secret is missing");
    }

    return crypto
        .createHmac("sha256", secret)
        .update(value)
        .digest("hex");
}


function createCustomerToken(id) {

    const expiry = Date.now() + 3 * 24 * 60 * 60 * 1000;

    const value = `${id}.${expiry}`;

    return `${value}.${signCustomerLink(value)}`;
}


function getCustomerId(req) {

    // Authorized operator preview

    if (
        isOpsAuthorized(req) &&
        /^[a-f0-9]{24}$/i.test(req.params.id)
    ) {
        return req.params.id;
    }


    const parts = req.params.id.split(".");

    if (parts.length !== 3) {
        return null;
    }

    const [id, expiry, signature] = parts;


    if (

        !id ||

        !/^[a-f0-9]{24}$/i.test(id) ||

        !Number.isFinite(Number(expiry)) ||

        Date.now() >= Number(expiry) ||

        !signature

    ) {
        return null;
    }


    const expected = signCustomerLink(`${id}.${expiry}`);

    return safeEqual(signature, expected)
        ? id
        : null;
}


// ================= HELPER FUNCTIONS =================

function isClosed(conversation) {

    return conversation.optOut || [

        "RESOLVED",
        "RTO",
        "OPTED_OUT",
        "CLOSED",
        "CLOSED_ABUSE"

    ].includes(conversation.status);
}


function formatStatus(status) {

    if (status === "HUMAN_TAKEOVER") {
        return "HUMAN_HANDOFF";
    }

    if (status === "CLOSED_ABUSE") {
        return "CLOSED";
    }

    if (status === "REMINDER_SENT") {
        return "ACTIVE";
    }

    return status;
}


// ================= FRONTEND RESPONSE =================

function formatConversation(conversation, messages, timeline) {

    return {

        id: String(conversation._id),

        awb: conversation.awb,

        brand: conversation.brand,

        customer: "Customer",

        reasonCode: conversation.failureReason,

        language: conversation.language,

        status: formatStatus(conversation.status),

        owner: conversation.humanTakeover
            ? "human"
            : "ai",

        amount: conversation.tmsSnapshot?.cod_amount,

        paymentMode: conversation.tmsSnapshot?.payment_mode,

        attempt: conversation.tmsSnapshot?.attempt_no,

        contacted: Boolean(
            conversation.metrics?.firstContactAt
        ),

        resolvedAt: conversation.metrics?.resolvedAt,

        createdAt: conversation.createdAt,

        updatedAt: conversation.updatedAt,

        messages: messages.map(message => ({

            id: String(message._id),

            role: message.sender === "human_ops"
                ? "operator"
                : message.sender,

            text: message.text,

            ...(message.clientMessageId ? { clientMessageId: message.clientMessageId } : {}),

            createdAt: message.createdAt

        })),

        timeline: timeline.map(event => ({

            id: String(event._id),

            type: event.type,

            text: event.type.replaceAll("_", " "),

            createdAt: event.createdAt

        }))

    };
}


// ================= CUSTOMER ADDRESS CONFIRMATION =================

function showAddressConfirmation(conversation, messages) {

    const pending = conversation.pendingAction;


    if (

        conversation.status !== "AWAITING_CONFIRMATION" ||

        pending?.intent !== "ADDRESS_UPDATE" ||

        conversation.optOut ||

        conversation.humanTakeover

    ) {

        return;

    }


    const address = pending.payload;

    if (
        !address?.line1 ||
        !address.landmark ||
        !address.city ||
        !address.pincode
    ) {

        return;

    }


    // Do not show expired confirmation

    const createdAt = new Date(pending.createdAt).getTime();

    const elapsed = Date.now() - createdAt;


    if (
        !Number.isFinite(createdAt) ||
        elapsed < 0 ||
        elapsed >= 30 * 60 * 1000
    ) {

        return;

    }


    // Find the actual confirmation message,
    // not an unrelated reminder or other agent message.

    const confirmationTexts = [

        "ENGLISH",
        "HINGLISH",
        "HINDI",
        "TAMIL"

    ].map(language => addressConfirmationPrompt(language));


    const confirmationMessage = [...messages]

        .reverse()

        .find(message =>

            message.role === "agent" &&

            confirmationTexts.includes(message.text) &&

            new Date(message.createdAt).getTime() >= createdAt

        );


    if (confirmationMessage) {

        const languageMap = {

            en: "ENGLISH",

            hi: "HINDI",

            hinglish: "HINGLISH",

            ta: "TAMIL"

        };


        const language =

            languageMap[conversation.language] ||

            conversation.language;


        confirmationMessage.text = formatAddressConfirmation(

            address,

            language

        );

    }

}


// ================= CONVERSATION DETAILS =================

async function getDetails(conversation, isOperator = false) {

    const messages = await Message.find({

        conversationId: conversation._id

    }).sort({

        createdAt: 1,

        _id: 1

    });


    const timeline = isOperator

        ? await TimelineEvent.find({

            conversationId: conversation._id

        }).sort({ createdAt: 1 })

        : [];


    const result = formatConversation(

        conversation,

        messages,

        timeline

    );


    if (isOperator) {

        result.customerToken = createCustomerToken(
            conversation._id
        );

    } else {

        delete result.timeline;
        const address = conversation.outcome?.type === "ADDRESS_UPDATE" && conversation.writeBackStatus === "SYNCED"
            ? conversation.outcome
            : conversation.tmsSnapshot?.privateContext?.address;
        if (address) {
            result.deliveryAddress = {
                line1: address.line1,
                landmark: address.landmark,
                city: address.city,
                pincode: address.pincode
            };
        }
        // Only authorized customer responses
        // can display the pending corrected address.

        showAddressConfirmation(

            conversation,

            result.messages

        );

    }


    return result;

}


// ================= ASYNC ERROR HANDLER =================

function asyncRoute(handler) {

    return (req, res, next) => {

        Promise.resolve(handler(req, res, next))
            .catch(next);

    };
}


// ================= OPS: ALL CONVERSATIONS =================

router.get("/ops/conversations", asyncRoute(async (req, res) => {

    const apiKey = getApiKey();


    const conversations = await Conversation.find({

        tenantId: getTenantId(apiKey)

    }).sort({ updatedAt: -1 });


    const ids = conversations.map(c => c._id);


    const [messages, timeline] = await Promise.all([

        Message.find({

            conversationId: { $in: ids }

        }).sort({ createdAt: 1 }),


        TimelineEvent.find({

            conversationId: { $in: ids }

        }).sort({ createdAt: 1 })

    ]);


    const result = conversations.map(conversation => {

        const id = String(conversation._id);


        const data = formatConversation(

            conversation,

            messages.filter(
                m => String(m.conversationId) === id
            ),

            timeline.filter(
                e => String(e.conversationId) === id
            )

        );


        data.customerToken = createCustomerToken(id);

        return data;

    });


    res.json(result);

}));


// ================= OPS: METRICS =================

router.get("/ops/metrics", asyncRoute(async (req, res) => {

    const conversations = await Conversation.find({

        tenantId: getTenantId(getApiKey())

    });


    const contacted = conversations.filter(

        c => c.metrics?.firstContactAt

    ).length;


    const resolved = conversations.filter(

        c => ["RESOLVED", "RTO"].includes(c.status)

    ).length;


    const rescued = conversations.filter(

        c => c.status === "RESOLVED"

    ).length;


    // ================= TOKEN USAGE =================

    const inputTokens = conversations.reduce(

        (total, c) => total + (c.metrics?.tokenInput || 0),

        0

    );


    const outputTokens = conversations.reduce(

        (total, c) => total + (c.metrics?.tokenOutput || 0),

        0

    );


    const totalTokens = inputTokens + outputTokens;


    // ================= COST =================

    const estimatedCostInr = estimateLlmCostInr(

        inputTokens,

        outputTokens

    );


    const costPerRescuedShipmentInr =

        rescued > 0 && estimatedCostInr !== null

            ? Number(
                (estimatedCostInr / rescued).toFixed(4)
            )

            : null;


    // ================= RESOLUTION TIME =================

    const resolutionTimes = conversations

        .filter(c =>

            ["RESOLVED", "RTO"].includes(c.status) &&

            c.metrics?.resolvedAt &&

            c.metrics?.firstContactAt

        )

        .map(c => (

            new Date(c.metrics.resolvedAt) -

            new Date(c.metrics.firstContactAt)

        ) / 60000)

        .filter(time => time >= 0)

        .sort((a, b) => a - b);


    const length = resolutionTimes.length;


    const medianResolutionMinutes = length

        ? (

            resolutionTimes[Math.floor((length - 1) / 2)] +

            resolutionTimes[Math.floor(length / 2)]

        ) / 2

        : null;


    // ================= FINAL RESPONSE =================

    res.json({

        contacted,

        resolved,

        rescued,

        rescuedPercentage: contacted

            ? Number((rescued / contacted * 100).toFixed(2))

            : 0,

        medianResolutionMinutes,

        inputTokens,

        outputTokens,

        totalTokens,

        estimatedCostInr,

        costPerRescuedShipmentInr,

        costBasis: "CONFIGURED_BLENDED_LLM_TOKEN_RATES"

    });

}));

// ================= OPS: SINGLE CONVERSATION =================

router.get("/ops/conversations/:id", asyncRoute(async (req, res) => {

    res.set("Cache-Control", "no-store");

    const conversation = await getConversationById(

        req.params.id,

        getApiKey()

    );


    if (!conversation) {

        return res.status(404).json({

            message: "Conversation not found"

        });

    }


    res.json(await getDetails(conversation, true));

}));


// ================= HUMAN TAKEOVER =================

async function changeOwner(req, res, owner) {

    const apiKey = getApiKey();


    const conversation = await getConversationById(

        req.params.id,

        apiKey

    );


    if (!conversation) {

        return res.status(404).json({

            message: "Conversation not found"

        });

    }


    const key = `${getTenantId(apiKey)}:${conversation.awb}`;


    return withLock(key, async () => {

        const current = await getConversationById(

            req.params.id,

            apiKey

        );


        if (!current) {

            return res.status(404).json({

                message: "Conversation not found"

            });

        }


        if (isClosed(current) || current.status === "EXECUTING") {

            return res.status(409).json({

                message: "Conversation cannot be transferred right now"

            });

        }


        const humanTakeover = owner === "human";

        if (!humanTakeover && /RTO|RETURN/i.test(String(current.tmsSnapshot?.lastKnownShipmentStatus || ""))) {
            return res.status(409).json({
                message: "Shipment was verified in the return process. The human desk can assist, but automated delivery actions cannot resume."
            });
        }
        if (current.status === "HUMAN_HANDOFF" && current.pendingAction?.operationId) {
            const operation = await getOperation(current.pendingAction.operationId, apiKey);
            const needsReconciliation = operation &&
                ["UNKNOWN", "IN_FLIGHT", "COMPLETED"].includes(operation.status);
            if (needsReconciliation) {
                // Keep the desk in control; never discard a possibly executed operation.
                if (humanTakeover) {
                    const kept = current.humanTakeover ? current : await updateConversation(
                        current._id, apiKey, { humanTakeover: true, status: "HUMAN_HANDOFF" }
                    );
                    return res.json(await getDetails(kept, true));
                }
                return res.status(409).json({
                    message: "A previous TMS write may have executed. AI cannot resume new actions until it is reconciled. The human desk can still reply."
                });
            }
            // No record, PENDING (not claimed), or FAILED: a new AI session may safely
            // discard the old approval and require fresh customer confirmation.
        }


        const updated = await updateConversation(

            current._id,

            apiKey,

            {

                humanTakeover,

                status: humanTakeover
                    ? "HUMAN_HANDOFF"
                    : "ACTIVE",

                pendingAction: null,

                activeIntent: null,

                collectedData: {},

                confirmationAttempts: 0,
                reminderSent: false,
                reminderSentAt: null,
                nextReminderAt: null,
                ...(!humanTakeover ? { reminderCycleStartedAt: new Date() } : {})
            }
        );
        await addTimelineEvent({
            conversationId: current._id,
            apiKey,
            type: humanTakeover

                ? "HUMAN_TAKEOVER"

                : "AI_RESUMED"

        });


        res.json(await getDetails(updated, true));

    });

}


router.post("/ops/conversations/:id/takeover", asyncRoute(async (req, res) => {

    const { owner } = req.body;


    if (!["human", "ai"].includes(owner)) {

        return res.status(400).json({

            message: "Invalid owner"

        });

    }


    await changeOwner(req, res, owner);

}));


router.post("/ops/conversations/:id/resume", asyncRoute(async (req, res) => {

    await changeOwner(req, res, "ai");

}));


// ================= OPS: SEND MESSAGE =================

router.post("/ops/conversations/:id/messages", asyncRoute(async (req, res) => {

    const apiKey = getApiKey();

    const { text, clientMessageId } = req.body;


    if (

        typeof text !== "string" ||

        !text.trim() ||

        text.length > 2000

    ) {

        return res.status(400).json({

            message: "Invalid message"

        });

    }


    const conversation = await getConversationById(

        req.params.id,

        apiKey

    );


    if (!conversation) {

        return res.status(404).json({

            message: "Conversation not found"

        });

    }


    const key = `${getTenantId(apiKey)}:${conversation.awb}`;


    await withLock(key, async () => {

        const current = await getConversationById(

            req.params.id,

            apiKey

        );


        if (!current) {

            return res.status(404).json({

                message: "Conversation not found"

            });

        }


        if (

            isClosed(current) ||

            current.status === "EXECUTING" ||

            !current.humanTakeover

        ) {

            return res.status(409).json({

                message: "Human takeover required"

            });

        }


        // Brand communication restrictions

        if (/refund|discount|free delivery|रिफंड|छूट/i.test(text)) {

            return res.status(400).json({

                message: "Message violates brand communication policy"

            });

        }


        await saveMessage({

            conversationId: current._id,

            apiKey,

            sender: "human_ops",

            clientMessageId,

            maskedText: sanitizeMessage(

                text,

                current.tmsSnapshot?.privateContext || {},

                current,

                "operator"

            )

        });


        await addTimelineEvent({

            conversationId: current._id,

            apiKey,

            type: "OPERATOR_REPLY"

        });


        await Conversation.updateOne(

            {

                _id: current._id,

                tenantId: getTenantId(apiKey),

                "metrics.firstContactAt": null

            },

            {

                $set: {

                    "metrics.firstContactAt": new Date()

                }

            }

        );


        const updated = await getConversationById(

            current._id,

            apiKey

        );


        res.json(await getDetails(updated, true));

    });

}));


// ================= CUSTOMER: GET CHAT =================

router.get("/customer/conversations/:id", asyncRoute(async (req, res) => {

    res.set("Cache-Control", "no-store");


    const id = getCustomerId(req);


    if (!id) {

        return res.status(401).json({

            message: "Invalid or expired customer link"

        });

    }


    const conversation = await getConversationById(

        id,

        getApiKey()

    );


    if (!conversation) {

        return res.status(404).json({

            message: "Conversation not found"

        });

    }


    res.json(await getDetails(conversation));

}));


// ================= CUSTOMER: SEND MESSAGE =================

router.post("/customer/conversations/:id/messages", asyncRoute(async (req, res) => {

    res.set("Cache-Control", "no-store");


    const id = getCustomerId(req);


    if (!id) {

        return res.status(401).json({

            message: "Invalid or expired customer link"

        });

    }


    const { text, clientMessageId } = req.body;


    if (

        typeof text !== "string" ||

        !text.trim() ||

        text.length > 2000

    ) {

        return res.status(400).json({

            message: "Invalid message"

        });

    }


    const apiKey = getApiKey();


    await processCustomerMessage({

        conversationId: id,

        text,

        clientMessageId,

        apiKey

    });


    const conversation = await getConversationById(

        id,

        apiKey

    );


    if (!conversation) {

        return res.status(404).json({

            message: "Conversation not found"

        });

    }


    res.json(await getDetails(conversation));

}));


// ================= CUSTOMER SIMULATOR =================

router.get("/simulator/inbox", asyncRoute(async (req, res) => {

    if (process.env.ENABLE_CUSTOMER_SIMULATOR !== "true") {

        return res.status(404).json({

            message: "Customer simulator disabled"

        });

    }


    const token = req.headers.authorization
        ?.replace(/^Bearer\s+/i, "");


    const secret = process.env.SIMULATOR_ACCESS_TOKEN;


    if (!secret || !safeEqual(token, secret)) {

        return res.status(401).json({

            message: "Invalid simulator access token"

        });

    }


    const apiKey = getApiKey();


    const conversations = await Conversation.find({

        tenantId: getTenantId(apiKey),

        "metrics.firstContactAt": {

            $ne: null

        }

    }).sort({

        updatedAt: -1

    }).limit(100);


    const ids = conversations.map(item => item._id);


    const messages = await Message.find({

        conversationId: {

            $in: ids

        },

        sender: {

            $in: ["agent", "human_ops"]

        }

    }).sort({

        createdAt: -1,

        _id: -1

    });


    const latestMessages = new Map();


    for (const message of messages) {

        const id = String(message.conversationId);


        if (!latestMessages.has(id)) {

            latestMessages.set(id, message);

        }

    }


    const inbox = [];


    for (const conversation of conversations) {

        const id = String(conversation._id);

        const message = latestMessages.get(id);


        if (!message) {

            continue;

        }


        inbox.push({

            id,

            awb: conversation.awb,

            brand: conversation.brand,

            language: conversation.language,

            status: formatStatus(conversation.status),

            text: message.text,

            receivedAt: message.createdAt,

            customerToken: createCustomerToken(id)

        });

    }


    res.json({

        conversations: inbox

    });

}));


export default router;