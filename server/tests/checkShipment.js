import "dotenv/config";
import mongoose from "mongoose";

import connectDB from "../src/db/connect.js";

import {
    getShipment
} from "../src/services/tmsClient.js";

import {
    getConversationByAwb
} from "../src/services/conversationService.js";


try {

    await connectDB();

    const awb = process.argv[2];

    const apiKey = process.env.TMS_API_KEY;


    const shipment = await getShipment(
        awb,
        apiKey
    );


    const conversation = await getConversationByAwb(
        awb,
        apiKey
    );


    console.log("========== TMS ==========");

    console.log("Shipment Status:", shipment.status);

    console.log("Next Attempt:", shipment.next_attempt);


    console.log("\n========== CONVERSATION ==========");

    console.log("Status:", conversation?.status);

    console.log("Write Back:", conversation?.writeBackStatus);

    console.log("Outcome:", conversation?.outcome?.type);

    console.log("Pending Intent:", conversation?.pendingAction?.intent);

    console.log("Collected Date:", conversation?.collectedData?.date);

    console.log("Collected Slot:", conversation?.collectedData?.slot);


} catch (error) {

    console.error("Check failed:", error.name);

} finally {

    await mongoose.disconnect();

}