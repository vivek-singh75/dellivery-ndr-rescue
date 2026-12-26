import "dotenv/config";
import mongoose from "mongoose";
import connectDB from "../src/db/connect.js";
import Conversation from "../src/models/Conversation.js";
import TimelineEvent from "../src/models/TimelineEvent.js";
import { getTenantId } from "../src/services/conversationService.js";
 
try {
    const awb = process.argv[2];
    if (!awb) throw new Error("AWB required");
    await connectDB();
    const c = await Conversation.findOne({ tenantId: getTenantId(process.env.TMS_API_KEY), awb }).lean();
    if (!c) throw new Error("Conversation not found");
    console.log("Status:", c.status, "Write:", c.writeBackStatus, "Recovery attempts:", c.pendingAction?.recoveryAttempts);
    const events = await TimelineEvent.find({
        conversationId: c._id,
        type: { $in: ["TMS_ERROR", "TMS_WRITEBACK_ATTEMPT", "TMS_WRITEBACK_RETRY", "HUMAN_HANDOFF"] }
    }).sort({ createdAt: 1 }).lean();
    console.table(events.map(e => ({
        event: e.type, intent: e.payload?.intent, status: e.payload?.status, http: e.payload?.statusCode,
        error: e.payload?.errorCode, reason: e.payload?.reason, time: e.createdAt
    })));
} catch (error) {
    console.error("Check failed:", error.name);
    process.exitCode = 1;
} finally {
    await mongoose.disconnect();
}
