import mongoose from "mongoose";

const TimelineEventSchema = new mongoose.Schema(
    {
        awb: {
            type: String,
            required: true,
            index: true
        },

        conversationId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Conversation",
            index: true
        },

        type: {
            type: String,

            enum: [
                "NDR_INGESTED",
                "CONVERSATION_STARTED",

                "AGENT_REPLY",
                "CUSTOMER_REPLY",
                "OPERATOR_REPLY",

                "LANGUAGE_CHANGED",

                "ACTION_PROPOSED",
                "ACTION_CONFIRMED",
                "ACTION_CANCELLED",

                "PINCODE_CHECK",

                "REMINDER_SENT",

                "OPT_OUT",
                "ABUSE_DETECTED",

                "HUMAN_HANDOFF",
                "HUMAN_TAKEOVER",
                "AI_RESUMED",

                "TMS_WRITEBACK_ATTEMPT",
                "TMS_WRITEBACK_SUCCESS",
                "TMS_WRITEBACK_RETRY",
                "TMS_ERROR",

                "CONVERSATION_RESOLVED",
                "CONVERSATION_CLOSED"
            ],

            required: true
        },

        idempotencyKey: {
            type: String,
            index: true
        },

        payload: {
            type: mongoose.Schema.Types.Mixed
        }
    },

    { timestamps: true }
);


export default mongoose.model(
    "TimelineEvent",
    TimelineEventSchema
);