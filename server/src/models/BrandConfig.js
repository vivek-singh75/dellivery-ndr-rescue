import mongoose from "mongoose";

const BrandConfigSchema = new mongoose.Schema(
  {
    brand: { type: String, required: true, unique: true, index: true },
    tone: { type: String, default: "polite_concise" },
    allowedActions: {
      type: [String],
      default: [
        "RESCHEDULE_SLOT",
        "ADDRESS_UPDATE",
        "SWITCH_PREPAID",
        "RTO_CONFIRMED",
      ],
    },
    languages: {
      type: [String],
      default: ["en", "hi", "hinglish", "ta"],
    },
    nativeScriptPreferred: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export default mongoose.model("BrandConfig", BrandConfigSchema);
