import "dotenv/config";

import readline from "node:readline/promises";

import {

    stdin as input,
    stdout as output

} from "node:process";


const rl = readline.createInterface({

    input,
    output

});


const BASE_URL = "http://localhost:5000/api/eval";


async function request(path, body) {

    const response = await fetch(

        `${BASE_URL}${path}`,

        {

            method: "POST",

            headers: {

                "Content-Type": "application/json"

            },

            body: JSON.stringify(body)

        }

    );


    const data = await response.json();


    if (!response.ok) {

        throw new Error(

            data.message || "Request failed"

        );

    }

    return data;

}


try {

    const awb = await rl.question("Enter AWB: ");


    const conversation = await request(

        "/conversations",

        {

            awb: awb.trim(),

            tms_api_key: process.env.TMS_API_KEY

        }

    );


    const conversationId = conversation.conversation_id;


    console.log("\nConversation ID:", conversationId);


    for (const message of conversation.messages) {

        console.log("\nAgent:", message.text);

    }


    while (true) {

        const text = await rl.question("\nCustomer: ");


        if (text === "/exit") {

            break;

        }


        if (!text.trim()) {

            continue;

        }


        const start = Date.now();


        const result = await request(

            `/conversations/${conversationId}/messages`,

            { text }

        );


        for (const message of result.messages) {

            console.log("\nAgent:", message.text);

        }


        if (result.messages.length === 0) {

            console.log("\nAgent: [No reply]");

        }


        console.log(

            "Latency:",

            Date.now() - start,

            "ms"

        );

    }


} catch (error) {

    console.log("Test failed:", error.message);

} finally {

    rl.close();

}