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
        "ABUSE_CLOSED",
      ],
      default: "NONE",
    },
    date: String, // YYYY-MM-DD (IST, non-Sunday, today to +3 days)
    dayOffset: Number, // 0..3 for eval comparison
    slot: { type: String, enum: ["morning", "afternoon", "evening", null], default: null },
    line1: String,
    landmark: String,
    city: String,
    pincode: String,
    pincodeServiceable: Boolean,
    confirmedByCustomer: { type: Boolean, default: false },
  },
  { _id: false }
);

const ConversationSchema = new mongoose.Schema(
  {
    awb: { type: String, required: true, unique: true, index: true },
    brand: { type: String, default: "default", index: true },
    failureReason: { type: String, required: true },
    language: {
      type: String,
      enum: ["en", "hi", "hinglish", "ta"],
      default: "hinglish",
    },
    status: {
      type: String,
      enum: [
        "ACTIVE",
        "AWAITING_CONFIRMATION",
        "REMINDER_SENT",
        "RESOLVED",
        "RTO",
        "OPTED_OUT",
        "HUMAN_TAKEOVER",
        "CLOSED_ABUSE",
      ],
      default: "ACTIVE",
      index: true,
    },
    humanTakeover: { type: Boolean, default: false },
    optOut: { type: Boolean, default: false },
    reminderSent: { type: Boolean, default: false },
    tmsSnapshot: { type: mongoose.Schema.Types.Mixed },
    outcome: { type: OutcomeSchema, default: () => ({}) },
    writeBackStatus: {
      type: String,
      enum: ["PENDING", "SYNCED", "FAILED", "SKIPPED"],
      default: "PENDING",
    },
    metrics: {
      tokenInput: { type: Number, default: 0 },
      tokenOutput: { type: Number, default: 0 },
      estimatedCostInr: { type: Number, default: 0 },
      firstContactAt: Date,
      resolvedAt: Date,
      lastInboundAt: Date,
    },
  },
  { timestamps: true }
);

export default mongoose.model("Conversation", ConversationSchema);
  