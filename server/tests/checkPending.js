import "dotenv/config";
import mongoose from "mongoose";

import connectDB from "../src/db/connect.js";
import Conversation from "../src/models/Conversation.js";
import IdempotencyKey from "../src/models/IdempotencyKey.js";

import {
    getShipment
} from "../src/services/tmsClient.js";

import {
    getTenantId
} from "../src/services/conversationService.js";

async function main() {

    await connectDB();

    const apiKey = process.env.TMS_API_KEY;
    const tenantId = getTenantId(apiKey);

    const awb = process.argv[2];

    const filter = awb
        ? { tenantId, awb }
        : {
            tenantId,
            $or: [
                { status: "EXECUTING" },
                { status: "RTO" },
                {
                    "pendingAction.intent": {
                        $in: ["PREPAID", "RTO"]
                    }
                },
                {
                    "outcome.type": {
                        $in: [
                            "SWITCH_PREPAID",
                            "RTO_CONFIRMED"
                        ]
                    }
                }
            ]
        };

    const conversations = await Conversation.find(filter)
        .sort({ updatedAt: -1 })
        .limit(5)
        .lean();

    console.log("\nTotal found:", conversations.length);

    for (const c of conversations) {

        console.log("\n========== CONVERSATION ==========");

        console.log("AWB:", c.awb);
        console.log("Status:", c.status);
        console.log("Write Back:", c.writeBackStatus);
        console.log("Outcome:", c.outcome?.type);
        console.log("Pending Intent:", c.pendingAction?.intent);
        console.log("Human Takeover:", c.humanTakeover);
        console.log("Reminder Sent:", c.reminderSent);

        console.log("\n========== IDEMPOTENCY ==========");

        const operations = await IdempotencyKey.find({
            tenantId,
            awb: c.awb
        })
            .sort({ updatedAt: -1 })
            .limit(5)
            .lean();

        console.table(operations.map(op => ({

            endpoint: op.endpoint,

            status: op.status,

            statusCode: op.responseSnapshot?.statusCode,

            updatedAt: op.updatedAt

        })));

        console.log("\n========== LIVE TMS ==========");

        try {

            const shipment = await getShipment(c.awb, apiKey);

            console.log("Shipment Status:", shipment.status);
            console.log("Payment Mode:", shipment.payment_mode);
            console.log("Next Attempt:", shipment.next_attempt);
            console.log("Opted Out:", shipment.opted_out);

        } catch (error) {

            console.log(
                "TMS Error:",
                error.response?.status || error.name
            );

        }

    } 

}

main()
    .catch(error => {

        console.error("Failed:", error.name);

        process.exitCode = 1;

    })
    .finally(async () => {

        await mongoose.disconnect();

    });