import "dotenv/config";

import readline from "node:readline/promises";

import {

    stdin as input,

    stdout as output

} from "node:process";

import {

    startConversation,

    processCustomerMessage

} from "./src/agent/agentService.js";

import {

    STATUS,

    isTerminalState

} from "./src/agent/conversationState.js";

import ValidationError from "./src/errors/ValidationError.js";


// ==================== ENVIRONMENT ====================

if (!process.env.GEMINI_API_KEY) {

    throw new Error("GEMINI_API_KEY is missing");

}

if (!process.env.GEMINI_MODEL) {

    throw new Error("GEMINI_MODEL is missing");

}


// ==================== TERMINAL ====================

const rl = readline.createInterface({

    input,

    output

});


// ==================== TEST SHIPMENT ====================

const shipment = {

    awb: "TEST123",

    customer: {

        name: "Test Customer",

        phone: "9876543210",

        preferred_language: "hi"

    },

    address: {

        line1: "House 123 ABC Colony",

        city: "Lucknow",

        pincode: "226010"

    },

    payment_mode: "COD",

    cod_amount: 799

};


// ==================== REASON CODES ====================

const reasonCodes = [

    "CUSTOMER_NOT_REACHABLE",

    "ADDRESS_ISSUE",

    "CUSTOMER_REFUSED",

    "COD_NOT_READY",

    "FUTURE_DELIVERY_REQUESTED"

];


let reasonCode = reasonCodes[0];

let language = "hi";

let state = null;

let sessionEnded = false;


// ==================== STATISTICS ====================

function createStats() {

    return {

        messages: 0,

        inputTokens: 0,

        outputTokens: 0,

        totalTokens: 0,

        latency: 0

    };

}


let stats = createStats();


function addStats(result, latency) {

    stats.inputTokens +=
        result.usage?.inputTokens ?? 0;

    stats.outputTokens +=
        result.usage?.outputTokens ?? 0;

    stats.totalTokens +=
        result.usage?.totalTokens ?? 0;

    stats.latency += latency;

}


// ==================== REPORT ====================

function printReport() {

    console.log("\n========== SESSION REPORT ==========");

    console.log("Reason Code:", reasonCode);

    console.log("Customer Messages:", stats.messages);

    console.log("Input Tokens:", stats.inputTokens);

    console.log("Output Tokens:", stats.outputTokens);

    console.log("Total Tokens:", stats.totalTokens);

    console.log("Total Latency:", stats.latency, "ms");

    console.log("Final Status:", state?.status);

    console.log("====================================");

}


// ==================== DEBUG ====================

function printDebug(result, latency) {

    console.log("\n---------- DEBUG ----------");

    console.log("Status:", state.status);

    console.log("Language:", state.language);

    console.log("Reason Code:", state.reasonCode);

    console.log("Active Intent:", state.activeIntent);

    console.log(

        "Confirmation Attempts:",

        state.confirmationAttempts,

        "/ 3"

    );

    console.log(

        "History Messages:",

        state.history.length

    );

    console.log(

        "Tokens:",

        result.usage?.totalTokens ?? 0

    );

    console.log("Latency:", latency, "ms");

    if (state.pendingAction) {

        console.log(

            "Pending Action:",

            state.pendingAction.intent

        );

    }

    if (state.handoffReason) {

        console.log(

            "Handoff Reason:",

            state.handoffReason

        );

    }

    console.log("---------------------------");

}


// ==================== START SESSION ====================

async function newSession() {

    stats = createStats();

    sessionEnded = false;

    const startTime = Date.now();


    const result = await startConversation({

        awb: shipment.awb,

        reasonCode,

        language,

        shipment

    });


    state = result.state;

    addStats(result, Date.now() - startTime);


    console.log("\n========== NEW CONVERSATION ==========");

    console.log("Reason:", reasonCode);

    console.log("Agent:", result.reply ?? "[No reply]");


    if (isTerminalState(state)) {

        sessionEnded = true;

    }

}


// ==================== APPROVED ACTION ====================

function printAction(action) {

    console.log("\n========== APPROVED ACTION ==========");

    console.log("Intent:", action.intent);

    console.log("Operation ID:", action.operationId);


    if (action.intent === "REATTEMPT") {

        console.log("Date:", action.payload.date);

        console.log("Slot:", action.payload.slot);

    }


    if (action.intent === "ADDRESS_UPDATE") {

        console.log("Address: [PRIVATE]");

    }


    console.log("TMS write operation not executed.");

    console.log("=====================================");

}


// ==================== HEADER ====================

console.log("\n========================================");

console.log(" DELLIVERY NDR RESCUE - GEMINI AGENT");

console.log("========================================");

console.log("Model:", process.env.GEMINI_MODEL);

console.log("/restart     - Restart conversation");

console.log("/reason 1-5  - Change reason code");

console.log("/lang hi     - Hinglish");

console.log("/lang hindi  - Hindi");

console.log("/lang en     - English");

console.log("/lang ta     - Tamil");

console.log("/report      - Session statistics");

console.log("/exit        - Exit");

console.log("----------------------------------------");


reasonCodes.forEach((reason, index) => {

    console.log(`${index + 1}. ${reason}`);

});


try {

    await newSession();


    while (true) {

        const text = await rl.question("\nCustomer: ");

        const command = text.trim().toLowerCase();


        if (command === "/exit") {

            break;

        }


        if (command === "/report") {

            printReport();

            continue;

        }


        if (command === "/restart") {

            printReport();

            await newSession();

            continue;

        }


        if (command.startsWith("/reason ")) {

            const index = Number(command.split(" ")[1]) - 1;


            if (!reasonCodes[index]) {

                console.log("Invalid reason code selection");

                continue;

            }


            reasonCode = reasonCodes[index];

            await newSession();

            continue;

        }


        if (command.startsWith("/lang ")) {

            const selected = command.split(" ")[1];


            if (!["hi", "hindi", "en", "ta"].includes(selected)) {

                console.log("Invalid language");

                continue;

            }


            language = selected;

            await newSession();

            continue;

        }


        if (sessionEnded) {

            console.log("Type /restart to start again.");

            continue;

        }


        const startTime = Date.now();


        const result = await processCustomerMessage({

            state,

            text,

            shipment,

            apiKey: process.env.TMS_API_KEY,

            checkServiceability: async pincode => {

                if (pincode !== "226010") {

                    throw new ValidationError(

                        "Pincode is not serviceable"

                    );

                }

            }

        });


        const latency = Date.now() - startTime;

        state = result.state;

        stats.messages++;

        addStats(result, latency);


        console.log("\nAgent:", result.reply ?? "[No reply]");

        printDebug(result, latency);


        if (result.action) {

            printAction(result.action);

            sessionEnded = true;

        }


        if (

            isTerminalState(state) ||

            state.status === STATUS.EXECUTING

        ) {

            sessionEnded = true;

        }


        if (sessionEnded) {

            console.log("\nType /restart to test again.");

        }

    }

} catch {

    console.error("Chat testing failed");

} finally {

    rl.close();

    printReport();

}