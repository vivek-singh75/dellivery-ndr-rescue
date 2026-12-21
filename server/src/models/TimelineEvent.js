import mongoose from "mongoose";

const TimelineEventSchema = new mongoose.Schema(
  {
    awb: { type: String, required: true, index: true },
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      index: true,
    },
    type: {
      type: String,
      enum: [
        "NDR_INGESTED",
        "AGENT_REPLY",
        "CUSTOMER_REPLY",
        "REMINDER_SENT",
        "OPT_OUT",
        "ABUSE_DETECTED",
        "HUMAN_TAKEOVER",
        "PINCODE_CHECK",
        "TMS_WRITEBACK_ATTEMPT",
        "TMS_WRITEBACK_SUCCESS",
        "TMS_WRITEBACK_RETRY",
        "TMS_ERROR",
      ],
      required: true,
    },
    idempotencyKey: { type: String, index: true },
    payload: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: true }
);

export default mongoose.model("TimelineEvent", TimelineEventSchema);
