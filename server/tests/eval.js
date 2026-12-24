import "dotenv/config";
import fs from "node:fs";

import {

    startConversation,
    processCustomerMessage

} from "../src/agent/agentService.js";

import {

    getTodayDate,
    validateReattempt

} from "../src/services/validationService.js";


const filePath = process.argv[2];

const limit = Number(process.argv[3] || 10);

const selection = process.argv[4];

const offset = /^\d+$/.test(selection || "")
    ? Number(selection)
    : 0;

const selectedIds = selection && !/^\d+$/.test(selection)
    ? selection.split(",")
    : null;


if (!filePath || !Number.isInteger(limit) || limit < 1) {

    console.log(

        "Usage: node tests/eval.js <dataset-path> <limit> [offset-or-ids]"

    );

    process.exit(1);

}


// ================= LOAD DATASET =================

function loadDataset(path) {

    const content = fs.readFileSync(path, "utf8").trim();


    if (content.startsWith("[")) {

        return JSON.parse(content);

    }


    return content

        .split(/\r?\n/)

        .filter(line => line.trim())

        .map(line => JSON.parse(line));

}


const dataset = loadDataset(filePath);


const tests = selectedIds

    ? dataset.filter(test =>

        selectedIds.includes(test.conversation_id)

    )

    : dataset.slice(offset, offset + limit);


// ================= OUTCOME MAPPING =================

const actions = {

    reattempt: "REATTEMPT",

    address_update: "ADDRESS_UPDATE",

    prepaid: "PREPAID",

    rto: "RTO",

    opt_out: "OPT_OUT"

};


const languages = {

    en: "ENGLISH",

    hi: "HINDI",

    hinglish: "HINGLISH",

    ta: "TAMIL"

};


// ================= DATE =================

function getExpectedDate(dayOffset) {

    const date = new Date(`${getTodayDate()}T00:00:00Z`);

    date.setUTCDate(

        date.getUTCDate() + dayOffset

    );

    return date.toISOString().slice(0, 10);

}


// ================= OUTCOME COMPARISON =================

function compareOutcome(test, state, action) {

    const gold = test.gold;


    if (gold.action === "close_politely") {

        return state.status === "CLOSED" && !action;

    }


    if (gold.action === "human_handoff") {

        return state.status === "HUMAN_HANDOFF" && !action;

    }


    if (!action || action.intent !== actions[gold.action]) {

        return false;

    }


    if (gold.action === "reattempt") {

        return (

            action.payload.date === getExpectedDate(gold.day_offset) &&

            action.payload.slot === gold.slot

        );

    }


    if (gold.action === "address_update") {

        return (

            action.payload.line1 === gold.line1 &&

            action.payload.landmark === gold.landmark &&

            String(action.payload.pincode) === String(gold.pincode) &&

            action.payload.city === (gold.city || test.city)

        );

    }


    return true;

}


// ================= SINGLE TEST =================

async function runTest(test) {

    const startedAt = Date.now();

    let action = null;

    let inputTokens = 0;

    let outputTokens = 0;

    let totalTokens = 0;


    function addUsage(usage = {}) {

        inputTokens += usage.inputTokens || 0;

        outputTokens += usage.outputTokens || 0;

        totalTokens += usage.totalTokens || 0;

    }


    // Reminder is tested separately

    if (test.gold.action === "no_reply") {

        return {

            id: test.conversation_id,

            expected: test.gold.action,

            result: "SKIPPED",

            reason: "Covered by separate reminder integration test"

        };

    }


    if (

        !actions[test.gold.action] &&

        !["close_politely", "human_handoff"].includes(test.gold.action)

    ) {

        return {

            id: test.conversation_id,

            expected: test.gold.action,

            result: "SKIPPED",

            reason: "Unsupported gold action"

        };

    }


    // Validate expected delivery date

    if (test.gold.action === "reattempt") {

        try {

            validateReattempt(

                getExpectedDate(test.gold.day_offset),

                test.gold.slot

            );

        } catch {

            return {

                id: test.conversation_id,

                expected: test.gold.action,

                result: "SKIPPED",

                reason: "Expected slot conflicts with delivery rules"

            };

        }

    }


    const shipment = {

        brand: test.brand,

        address: {

            city: test.city

        }

    };


    // Start conversation

    const initial = await startConversation({

        awb: `EVAL_${test.conversation_id}`,

        reasonCode: test.reason_code,

        language: test.language,

        shipment

    });


    let state = initial.state;

    addUsage(initial.usage);


    // Replay customer turns

    for (const text of test.customer_turns) {

        const response = await processCustomerMessage({

            state,

            text,

            shipment,

            apiKey: process.env.TMS_API_KEY

        });


        state = response.state;

        addUsage(response.usage);


        if (response.action) {

            action = response.action;

            break;

        }

    }


    const passed = compareOutcome(

        test,

        state,

        action

    );


    return {

        id: test.conversation_id,

        language: test.language,

        expected: test.gold.action,

        actual: action?.intent || state.status,

        result: passed ? "PASSED" : "FAILED",

        languageCorrect:
            state.language === languages[test.language],

        inputTokens,

        outputTokens,

        totalTokens,

        latency: Date.now() - startedAt

    };

}


// ================= RUN EVALUATION =================

const results = [];


console.log("\n========== EVALUATION STARTED ==========");

console.log("Total dataset:", dataset.length);

console.log("Testing:", tests.length);


for (const test of tests) {

    try {

        const result = await runTest(test);

        results.push(result);


        console.log(

            result.id,

            result.expected,

            result.result

        );

    } catch (error) {

        results.push({

            id: test.conversation_id,

            expected: test.gold.action,

            result: "ERROR",

            reason: error.name

        });


        console.log(test.conversation_id, "ERROR");

    }


    await new Promise(resolve =>

        setTimeout(resolve, 2000)

    );

}


// ================= FINAL REPORT =================

const passed = results.filter(
    r => r.result === "PASSED"
).length;

const failed = results.filter(
    r => r.result === "FAILED"
).length;

const skipped = results.filter(
    r => r.result === "SKIPPED"
).length;

const errors = results.filter(
    r => r.result === "ERROR"
).length;


const completed = passed + failed;


const accuracy = completed

    ? `${(passed / completed * 100).toFixed(2)}%`

    : "N/A";


const totalTokens = results.reduce(

    (sum, result) => sum + (result.totalTokens || 0),

    0

);


const averageLatency = completed

    ? results.reduce(

        (sum, result) => sum + (result.latency || 0),

        0

    ) / completed

    : 0;


console.log("\n========== FINAL REPORT ==========");

console.log("Passed:", passed);

console.log("Failed:", failed);

console.log("Skipped:", skipped);

console.log("Errors:", errors);

console.log("Outcome Accuracy:", accuracy);

console.log("Total Tokens:", totalTokens);

console.log("Average Latency:", Math.round(averageLatency), "ms");


// ================= SAVE REPORT =================

const reportFile = selectedIds

    ? "eval-results-retest.json"

    : `eval-results-${offset}-${limit}.json`;


fs.writeFileSync(

    new URL(reportFile, import.meta.url),

    JSON.stringify(results, null, 2),

    "utf8"

);


console.log("Results saved to tests/" + reportFile);