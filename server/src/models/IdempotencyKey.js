import mongoose from "mongoose";

const IdempotencyKeySchema = new mongoose.Schema(
  {
    key: { 
        type: String, 
        required: true, 
        unique: true 
    },
    awb: { 
        type: String, 
        required: true, 
        index: true 
    },
    endpoint: {
        type: String, 
        required: true 
    },
    status: {
      type: String,
      enum: ["IN_FLIGHT", "COMPLETED", "FAILED"],
      default: "IN_FLIGHT",
    },
    responseSnapshot: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: true }
);

export default mongoose.model("IdempotencyKey", IdempotencyKeySchema);
