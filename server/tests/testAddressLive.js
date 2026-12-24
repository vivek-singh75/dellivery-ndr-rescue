import "dotenv/config";
import assert from "node:assert/strict";
import readline from "node:readline/promises";

import {
    getShipment
} from "../src/services/tmsClient.js";


const rl = readline.createInterface({

    input: process.stdin,

    output: process.stdout

});


const BASE_URL =
    process.env.EVAL_BASE_URL ||
    `http://localhost:${process.env.PORT || 5000}`;

console.log("Testing backend:", BASE_URL);

const apiKey = process.env.TMS_API_KEY;


async function request(path, body) {

    const response = await fetch(`${BASE_URL}${path}`, {

        method: "POST",

        headers: {
            "Content-Type": "application/json"
        },

        body: JSON.stringify(body)

    });


    const data = await response.json().catch(() => ({}));


    if (!response.ok) {

        console.log("Endpoint:", path);

        console.log("HTTP Status:", response.status);

        throw new Error(

            data.message ||

            data.error?.message ||

            (
                typeof data.error === "string"
                    ? data.error
                    : "Request failed"
            )

        );

    }


    return data;

}


try {

    const awb = (
        await rl.question("Enter fresh sandbox ADDRESS_ISSUE AWB: ")
    ).trim();


    const before = await getShipment(awb, apiKey);


    assert.equal(before.status, "NDR");

    assert.equal(Boolean(before.opted_out), false);


    const city = before.address.city;


    const pincode = (

        await rl.question(`Enter serviceable pincode for ${city}: `)

    ).trim();


    // Use synthetic address for testing

    const line1 = "Flat 302, Shanti Apartments, Sector 21";

    const landmark = "SBI ATM";


    assert.notEqual(

        before.address.line1,

        line1,

        "Select a shipment with a different existing address"

    );


    // ================= START CONVERSATION =================

    const conversation = await request(

        "/api/eval/conversations",

        {

            awb,

            tms_api_key: apiKey

        }

    );


    const id = conversation.conversation_id;

    assert.ok(id);

    console.log("Conversation Created: PASSED");


    // ================= ADDRESS COLLECTION =================

    const result = await request(

        `/api/eval/conversations/${id}/messages`,

        {

            text: `Address galat hai. ${line1}, near ${landmark}, city: ${city}, pincode ${pincode}`

        }

    );


    const confirmation = result.messages.map(

        message => message.text

    ).join(" ");


    assert.ok(confirmation.includes(line1));

    assert.ok(confirmation.includes(pincode));


    console.log("Address Confirmation: PASSED");


    // ================= NO PREMATURE WRITE =================

    const middle = await getShipment(awb, apiKey);


    assert.deepEqual(

        middle.address,

        before.address

    );


    console.log("Write Before Confirmation: BLOCKED");


    // ================= CONFIRM =================

    await request(

        `/api/eval/conversations/${id}/messages`,

        {

            text: "Haan sahi hai"

        }

    );


    // ================= VERIFY TMS =================

    const after = await getShipment(awb, apiKey);


    assert.equal(after.address.line1, line1);

    assert.equal(after.address.landmark, landmark);

    assert.equal(String(after.address.pincode), pincode);

    assert.equal(after.address.city, city);


    console.log("TMS Address Updated: PASSED");

    console.log("\nAll Live Address Tests Passed: true");


} catch (error) {

    console.log("Test Failed:", error.message);

    process.exitCode = 1;


} finally {

    rl.close();

}