import crypto from "node:crypto";

import Conversation from "../models/Conversation.js";
import Message from "../models/Message.js";
import TimelineEvent from "../models/TimelineEvent.js";


// ==================== TENANT ID ====================

export function getTenantId(apiKey) {

    if (!apiKey) {
        throw new Error("TMS API key is required");
    }

    return crypto
        .createHash("sha256")
        .update(apiKey)
        .digest("hex");

}


// ==================== CREATE CONVERSATION ====================

export async function createConversation(ndr, apiKey) {

    const tenantId = getTenantId(apiKey);

    const existingConversation = await Conversation.findOne({
        tenantId: tenantId,
        awb: ndr.awb
    });

    if (existingConversation) {
        return existingConversation;
    }

    const conversation = await Conversation.findOneAndUpdate(

        {
            tenantId: tenantId,
            awb: ndr.awb
        },

        {
            $setOnInsert: {

                tenantId: tenantId,

                ndrId: ndr.ndr_id,

                awb: ndr.awb,

                brand: ndr.brand,

                failureReason: ndr.reason_code,

                language:
                    ndr.customer?.preferred_language || "hinglish",

                status: "ACTIVE",

                tmsSnapshot: {
                    payment_mode: ndr.payment_mode,
                    cod_amount: ndr.cod_amount,
                    attempt_no: ndr.attempt_no,
                    city: ndr.address?.city
                }

            }
        },

        {
            upsert: true,
            returnDocument: "after",
            runValidators: true,
            setDefaultsOnInsert: true
        }

    );

    return conversation;

}


// ==================== GET CONVERSATION BY ID ====================

export async function getConversationById(conversationId, apiKey) {

    const tenantId = getTenantId(apiKey);

    return Conversation.findOne({
        _id: conversationId,
        tenantId: tenantId
    });

}


// ==================== GET CONVERSATION BY AWB ====================

export async function getConversationByAwb(awb, apiKey) {

    const tenantId = getTenantId(apiKey);

    return Conversation.findOne({
        tenantId: tenantId,
        awb: awb
    });

}


// ==================== SAVE MESSAGE ====================

export async function saveMessage({

    conversationId,
    apiKey,
    sender,
    maskedText,
    language,
    clientMessageId,
    channel = "eval_whatsapp"

}) {

    const conversation = await getConversationById(
        conversationId,
        apiKey
    );

    if (!conversation) {
        throw new Error("Conversation not found");
    }

    const message = await Message.create({

        conversationId: conversation._id,

        awb: conversation.awb,

        sender: sender,

        text: maskedText,

        // Accept only a random UUID, not arbitrary text or personal information.
        ...(typeof clientMessageId === "string" &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientMessageId)
            ? { clientMessageId: clientMessageId.toLowerCase() } : {}),

        language: language || conversation.language,

        channel: channel

    });

    return message;

}


// ==================== GET MESSAGES ====================

export async function getMessages(conversationId, apiKey) {

    const conversation = await getConversationById(
        conversationId,
        apiKey
    );

    if (!conversation) {
        throw new Error("Conversation not found");
    }

    return Message.find({

        conversationId: conversation._id

    }).sort({

        createdAt: 1,
        _id: 1

    });

}


// ==================== UPDATE CONVERSATION ====================

export async function updateConversation(
    conversationId,
    apiKey,
    updates
) {

    const tenantId = getTenantId(apiKey);

    const allowedFields = [

        "language",
        "status",
        "activeIntent",
        "collectedData",
        "pendingAction",
        "confirmationAttempts",
        "humanTakeover",
        "optOut",
        "reminderSent",
        "reminderSentAt",
        "reminderCycleStartedAt",
        "nextReminderAt",
        "outcome",
        "writeBackStatus",
        "metrics"

    ];

    const safeUpdates = {};

    for (const field of allowedFields) {

        if (Object.hasOwn(updates, field)) {

            safeUpdates[field] = updates[field];

        }

    }

    return Conversation.findOneAndUpdate(

        {
            _id: conversationId,
            tenantId: tenantId
        },

        {
            $set: safeUpdates
        },

        {
            returnDocument: "after",
            runValidators: true
        }

    );

}


// ==================== TIMELINE ====================

export async function addTimelineEvent({

    conversationId,
    apiKey,
    type,
    safePayload = {},
    idempotencyKey

}) {

    const conversation = await getConversationById(
        conversationId,
        apiKey
    );

    if (!conversation) {
        throw new Error("Conversation not found");
    }

    return TimelineEvent.create({

        conversationId: conversation._id,

        awb: conversation.awb,

        type: type,

        payload: safePayload,

        idempotencyKey: idempotencyKey

    });

}