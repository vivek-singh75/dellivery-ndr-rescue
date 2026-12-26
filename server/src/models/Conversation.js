import mongoose from "mongoose";

const OutcomeSchema = new mongoose.Schema(
    {
        type: {
            type: String,
            enum: [
                "NONE",
                "RESCHEDULE_SLOT",
                "ADDRESS_UPDATE",
                "SWITCH_PREPAID",
                "RTO_CONFIRMED",
                "OPT_OUT",
                "ABUSE_CLOSED"
            ],
            default: "NONE"
        },

        date: String,
        dayOffset: Number,

        slot: {
            type: String,
            enum: ["morning", "afternoon", "evening", null],
            default: null
        },

        line1: String,
        landmark: String,
        city: String,
        pincode: String,
        pincodeServiceable: Boolean,

        confirmedByCustomer: {
            type: Boolean,
            default: false
        }
    },
    { _id: false }
);


const ConversationSchema = new mongoose.Schema(
    {
        tenantId: {
            type: String,
            required: true
        },

        ndrId: {
            type: String
        },

        awb: {
            type: String,
            required: true,
            index: true
        },

        brand: {
            type: String,
            default: "default",
            index: true
        },

        failureReason: {
            type: String,
            required: true
        },

        language: {
            type: String,
            enum: ["en", "hi", "hinglish", "ta"],
            default: "hinglish"
        },

        status: {
            type: String,
            enum: [
                "ACTIVE",
                "COLLECTING_DETAILS",
                "AWAITING_CONFIRMATION",
                "EXECUTING",
                "REMINDER_SENT",
                "RESOLVED",
                "RTO",
                "OPTED_OUT",
                "HUMAN_HANDOFF",
                "HUMAN_TAKEOVER",
                "CLOSED",
                "CLOSED_ABUSE"
            ],
            default: "ACTIVE",
            index: true
        },


        // ================= AI STATE =================

        activeIntent: {
            type: String,
            default: null
        },

        collectedData: {
            type: mongoose.Schema.Types.Mixed,
            default: () => ({})
        },

        pendingAction: {
            type: mongoose.Schema.Types.Mixed,
            default: null
        },

        confirmationAttempts: {
            type: Number,
            default: 0
        },


        // ================= SAFETY =================

        humanTakeover: {
            type: Boolean,
            default: false
        },

        optOut: {
            type: Boolean,
            default: false
        },


        // ================= REMINDER =================

        reminderSent: {
            type: Boolean,
            default: false
        },

        reminderSentAt: Date,
        reminderCycleStartedAt: Date,

        nextReminderAt: Date,


        // ================= TMS =================

        tmsSnapshot: {
            type: mongoose.Schema.Types.Mixed
        },

        outcome: {
            type: OutcomeSchema,
            default: () => ({})
        },

        writeBackStatus: {
            type: String,
            enum: [
                "PENDING",
                "SYNCED",
                "FAILED",
                "SKIPPED"
            ],
            default: "PENDING"
        },


        // ================= METRICS =================

        metrics: {

            tokenInput: {
                type: Number,
                default: 0
            },

            tokenOutput: {
                type: Number,
                default: 0
            },

            estimatedCostInr: {
                type: Number,
                default: 0
            },

            firstContactAt: Date,

            resolvedAt: Date,

            lastInboundAt: Date
        }
    },

    { timestamps: true }
);


// Same shipment can exist in different TMS tenants

ConversationSchema.index(
    { tenantId: 1, awb: 1 },
    { unique: true }
);


export default mongoose.model(
    "Conversation",
    ConversationSchema
);