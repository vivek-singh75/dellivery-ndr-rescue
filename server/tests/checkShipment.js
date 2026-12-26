import "dotenv/config";

import { getShipment } from "../src/services/tmsClient.js";

const awb = process.argv[2]?.trim();

async function main() {

    if (!awb) {

        console.log("Usage: node tests/checkShipment.js <AWB>");
        return;

    }

    if (!process.env.TMS_API_KEY) {

        throw new Error("TMS_API_KEY is missing");

    }

    const shipment = await getShipment(
        awb,
        process.env.TMS_API_KEY
    );

    console.log("\n========== TMS SHIPMENT ==========");

    console.log("AWB:", awb);

    console.log("Shipment Status:", shipment.status);

    console.log("Next Attempt:", shipment.next_attempt);

    console.log("Payment Mode:", shipment.payment_mode);

    console.log("Opted Out:", shipment.opted_out);

}

main().catch(error => {

    console.error("Error:", error.message);

    console.error("HTTP Status:", error.response?.status);

    console.error("Error Code:", error.code);

    process.exitCode = 1;

});