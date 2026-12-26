import mongoose from "mongoose";

const MessageSchema = new mongoose.Schema(
  {
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      required: true,
      index: true,
    },
    awb: { type: String, required: true, index: true },
    sender: {
      type: String,
      enum: ["agent", "customer", "human_ops", "system"],
      required: true,
    },
    text: { type: String, required: true }, // store PII-masked text only
    clientMessageId: String, // optional random UI receipt ID, never customer text
    language: String,
    channel: { type: String, default: "eval_whatsapp" },
  },
  { timestamps: true }
);

export default mongoose.model("Message", MessageSchema);
