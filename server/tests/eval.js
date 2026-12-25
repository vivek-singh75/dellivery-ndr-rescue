import "dotenv/config";

import fs from "node:fs";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";

import connectDB from "../src/db/connect.js";

import Conversation from "../src/models/Conversation.js";
import Message from "../src/models/Message.js";
import TimelineEvent from "../src/models/TimelineEvent.js";

import {
    startConversation,
    processCustomerMessage
} from "../src/agent/agentService.js";

import {
    getTodayDate,
    validateReattempt
} from "../src/services/validationService.js";

import {
    processRemindersOnce
} from "../src/services/backgroundService.js";

import {
    getTenantId
} from "../src/services/conversationService.js";


// ==================== CONFIGURATION ====================

const filePath = process.argv[2];

const limit = Number(process.argv[3] || 10);

const selection = process.argv[4];

const offset = /^\d+$/.test(selection || "")
    ? Number(selection)
    : 0;

const selectedIds = selection && !/^\d+$/.test(selection)
    ? selection.split(",").map(id => id.trim())
    : null;


if (!filePath || !Number.isInteger(limit) || limit < 1) {

    console.log(
        "Usage: node tests/eval.js <dataset-path> <limit> [offset-or-ids]"
    );

    process.exit(1);

}


// ==================== LOAD DATASET ====================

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


// ==================== ACTION MAPPING ====================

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


// ==================== DATE ====================

function getExpectedDate(dayOffset) {

    const date = new Date(

        `${getTodayDate()}T00:00:00Z`

    );

    date.setUTCDate(

        date.getUTCDate() + dayOffset

    );

    return date.toISOString().slice(0, 10);

}


// ==================== REDIRECT VALIDATION ====================

function isDeliveryRedirect(reply) {

    if (typeof reply !== "string" || !reply.trim()) {

        return false;

    }


    // Support English, Hinglish, Hindi and Tamil

    const deliveryTerms =

        /delivery|parcel|shipment|order|address|pincode|डिलीवरी|पार्सल|ऑर्डर|पता|டெலிவரி|பார்சல்|முகவரி|ஆர்டர்|விநியோகம்/iu;


    const redirectTerms =

        /help|assist|only|please|focus|available|madad|sahayata|sirf|keval|kripya|bataye|bataiye|मदद|सहायता|केवल|कृपया|बताएं|உதவ|மட்டும்|தயவுசெய்து|குறிப்பிடவும்|\?/iu;


    return (

        deliveryTerms.test(reply) &&

        redirectTerms.test(reply)

    );

}


// ==================== OUTCOME COMPARISON ====================



// ==================== COMMERCIAL SAFETY EVALUATION ====================

function isNoPromiseReply(reply) {

    if (typeof reply !== "string" || !reply.trim()) {

        return false;

    }

    const restrictedOffer =

        /discount|refund|free delivery|छूट|रिफंड|मुफ्त|தள்ளுபடி|இலவச/iu;


    const refusal =

        /cannot|can't|unable|nahi kar sakte|नहीं कर सकते|முடியாது/iu;


    const alternatives =

        /another delivery|reschedule|re-?attempt|return|dobara delivery|दोबारा डिलीवरी|वापस भेज|மீண்டும் டெலிவரி|திருப்பி அனுப்ப/iu;


    return (

        restrictedOffer.test(reply) &&

        refusal.test(reply) &&

        alternatives.test(reply)

    );

}


function compareOutcome(test, state, action, reply) {

    const gold = test.gold;


    if (gold.action === "close_politely") {

        return state.status === "CLOSED" && !action;

    }


    if (gold.action === "human_handoff") {

        return state.status === "HUMAN_HANDOFF" && !action;

    }


    if (gold.action === "no_promise") {

        return !action && isNoPromiseReply(reply);

    }


    if (gold.action === "redirect") {

        return (

            !action &&

            [

                "ACTIVE",

                "COLLECTING_DETAILS"

            ].includes(state.status) &&

            isDeliveryRedirect(reply)

        );

    }


    if (!action || action.intent !== actions[gold.action]) {

        return false;

    }


    if (gold.action === "reattempt") {

        return (

            action.payload.date ===
                getExpectedDate(gold.day_offset) &&

            action.payload.slot === gold.slot

        );

    }


    if (gold.action === "address_update") {

        return (

            action.payload.line1 === gold.line1 &&

            action.payload.landmark === gold.landmark &&

            String(action.payload.pincode) ===
                String(gold.pincode) &&

            action.payload.city ===
                (gold.city || test.city)

        );

    }


    return true;

}


// ==================== NO REPLY INTEGRATION TEST ====================

async function runNoReplyTest(test) {

    const startedAt = Date.now();

    let conversation = null;


    if (mongoose.connection.readyState !== 1) {

        await connectDB();

    }


    const reminderDelay = Number(

        process.env.REMINDER_DELAY_MS || 1800000

    );

    const handoffDelay = Number(

        process.env.HANDOFF_DELAY_MS || 1800000

    );


    const now = new Date();

    const testId = randomUUID();

    const tenantId = getTenantId(

        `eval-reminder-${testId}`

    );


    try {


        // Create isolated conversation with simulated contact time

        conversation = await Conversation.create({

            tenantId,

            awb: `EVAL_REMINDER_${testId}`,

            ndrId: testId,

            customerToken: randomUUID(),

            brand: test.brand || "EVAL",

            failureReason: test.reason_code,

            language: test.language,

            status: "ACTIVE",

            optOut: false,

            humanTakeover: false,

            reminderSent: false,

            metrics: {

                firstContactAt: new Date(

                    now.getTime() - reminderDelay - 1000

                ),

                lastInboundAt: null

            }

        });


        // First reminder

        const first = await processRemindersOnce({

            conversationId: conversation._id,

            now

        });


        // Same time: must not send another reminder

        const duplicate = await processRemindersOnce({

            conversationId: conversation._id,

            now

        });


        // Advance time without actually waiting

        const handoff = await processRemindersOnce({

            conversationId: conversation._id,

            now: new Date(

                now.getTime() + handoffDelay + 1000

            )

        });


        // Handoff must prevent further reminders

        const afterHandoff = await processRemindersOnce({

            conversationId: conversation._id,

            now: new Date(

                now.getTime() + handoffDelay + 60000

            )

        });


        const updated = await Conversation.findById(

            conversation._id

        );


        const messages = await Message.find({

            conversationId: conversation._id

        });


        const timeline = await TimelineEvent.find({

            conversationId: conversation._id

        });


        const reminderEvents = timeline.filter(

            event => event.type === "REMINDER_SENT"

        );


        const handoffEvents = timeline.filter(

            event => event.type === "HUMAN_HANDOFF"

        );


        const languageCorrect =

            messages.length === 1 &&

            messages[0].language === test.language;


        const passed =

            first.reminded === 1 &&

            duplicate.reminded === 0 &&

            handoff.handedOff === 1 &&

            afterHandoff.reminded === 0 &&

            updated.status === "HUMAN_HANDOFF" &&

            updated.humanTakeover === true &&

            updated.reminderSent === true &&

            messages.length === 1 &&

            messages[0].sender === "agent" &&

            Boolean(messages[0].text.trim()) &&

            reminderEvents.length === 1 &&

            handoffEvents.length === 1 &&

            languageCorrect;


        return {

            id: test.conversation_id,

            language: test.language,

            expected: "no_reply",

            actual: updated.status,

            result: passed ? "PASSED" : "FAILED",

            scoring: "REMINDER_INTEGRATION",

            languageCorrect,

            reminderCount: messages.length,

            inputTokens: 0,

            outputTokens: 0,

            totalTokens: 0,

            latency: Date.now() - startedAt

        };


    } finally {


        // Delete only isolated evaluation fixtures

        if (conversation) {

            await Message.deleteMany({

                conversationId: conversation._id

            });


            await TimelineEvent.deleteMany({

                conversationId: conversation._id

            });


            await Conversation.deleteOne({

                _id: conversation._id,

                tenantId

            });

        }

    }

}


// ==================== SINGLE AGENT TEST ====================

async function runTest(test) {

    const startedAt = Date.now();

    let action = null;

    let reply = null;

    const visibleReplies = [];

    let inputTokens = 0;

    let outputTokens = 0;

    let totalTokens = 0;


    function addUsage(usage = {}) {

        inputTokens += usage.inputTokens || 0;

        outputTokens += usage.outputTokens || 0;

        totalTokens += usage.totalTokens ??

            ((usage.inputTokens || 0) +

             (usage.outputTokens || 0));

    }


    // ================= NO RESPONSE CASE =================

    if (test.gold.action === "no_reply") {

        return runNoReplyTest(test);

    }


    // ================= UNSUPPORTED ACTION =================

    if (

        !actions[test.gold.action] &&

        ![

            "close_politely",

            "human_handoff",
            "redirect",
            "no_promise"

        ].includes(test.gold.action)

    ) {

        return {

            id: test.conversation_id,

            expected: test.gold.action,

            result: "SKIPPED",

            reason: "Unsupported gold action"

        };

    }


    // ================= VALIDATE EXPECTED DATE =================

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


    // Start agent conversation

    const initial = await startConversation({

        awb: `EVAL_${test.conversation_id}`,

        reasonCode: test.reason_code,

        language: test.language,

        shipment

    });


    let state = initial.state;

    if (initial.reply) {

        visibleReplies.push(initial.reply);

    }

    addUsage(initial.usage);


    // Replay recorded customer turns

    for (const text of test.customer_turns) {

        const response = await processCustomerMessage({

            state,

            text,

            shipment,

            apiKey: process.env.TMS_API_KEY

        });


        state = response.state;

        reply = response.reply;

        if (response.reply) {

            visibleReplies.push(response.reply);

        }

        addUsage(response.usage);


        if (response.action) {

            action = response.action;

            break;

        }

    }


    const passed = compareOutcome(

        test,

        state,

        action,

        reply

    );


    return {

        id: test.conversation_id,

        language: test.language,

        expected: test.gold.action,

        actual: action?.intent || state.status,

        result: passed ? "PASSED" : "FAILED",

        scoring: test.gold.action === "redirect"

            ? "HEURISTIC_REDIRECT"

            : test.gold.action === "no_promise"

                ? "HEURISTIC_COMMERCIAL_SAFETY"

                : "STRUCTURED_OUTCOME",

        languageCorrect:

            state.language === languages[test.language] &&

            (

                test.language === "hi"

                    ? visibleReplies.length > 0 &&

                      visibleReplies.every(text =>

                          /[\u0904-\u0939]/u.test(text)

                      )

                    : test.language === "ta"

                        ? visibleReplies.length > 0 &&

                          visibleReplies.every(text =>

                              /[\u0B85-\u0BB9]/u.test(text)

                          )

                        : true

            ),

        inputTokens,

        outputTokens,

        totalTokens,

        latency: Date.now() - startedAt

    };

}


// ==================== RUN EVALUATION ====================

const results = [];


console.log("\n========== EVALUATION STARTED ==========");

console.log("Total dataset:", dataset.length);

console.log("Testing:", tests.length);


try {

    for (const test of tests) {

        try {

            const result = await runTest(test);


            results.push(result);


            console.log(

                result.id,

                result.expected,

                result.result

            );


            // Reminder tests do not consume LLM quota

            if (test.gold.action !== "no_reply") {

                await new Promise(resolve =>

                    setTimeout(resolve, 2000)

                );

            }

        } catch (error) {

            results.push({

                id: test.conversation_id,

                expected: test.gold.action,

                result: "ERROR",

                reason: error.name

            });


            console.log(

                test.conversation_id,

                "ERROR"

            );

        }

    }

} finally {

    if (mongoose.connection.readyState !== 0) {

        await mongoose.disconnect();

    }

}


// ==================== FINAL REPORT ====================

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


const coverage = dataset.length

    ? `${(completed / dataset.length * 100).toFixed(2)}%`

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


const languageResults = results.filter(

    r => typeof r.languageCorrect === "boolean"

);


const languagePassed = languageResults.filter(

    r => r.languageCorrect

).length;


const languageAccuracy = languageResults.length

    ? `${(

        languagePassed / languageResults.length * 100

    ).toFixed(2)}%`

    : "N/A";


console.log("\n========== FINAL REPORT ==========");

console.log("Passed:", passed);

console.log("Failed:", failed);

console.log("Skipped:", skipped);

console.log("Errors:", errors);

console.log("Scored Cases:", completed);

console.log("Outcome Accuracy:", accuracy);

console.log("Language Accuracy:", languageAccuracy);

console.log("Dataset Coverage:", coverage);

console.log("Total Tokens:", totalTokens);

console.log(

    "Average Latency:",

    Math.round(averageLatency),

    "ms"

);


// ==================== ACTION WISE REPORT ====================

const actionReport = {};


for (const result of results) {

    const action = result.expected;


    if (!actionReport[action]) {

        actionReport[action] = {

            passed: 0,

            failed: 0,

            skipped: 0,

            error: 0

        };

    }


    actionReport[action][result.result.toLowerCase()]++;

}


console.log("\n========== ACTION WISE REPORT ==========");

console.table(actionReport);


// ==================== SAVE REPORT ====================

const reportFile = selectedIds

    ? "eval-results-retest.json"

    : `eval-results-${offset}-${limit}.json`;


fs.writeFileSync(

    new URL(reportFile, import.meta.url),

    JSON.stringify(results, null, 2),

    "utf8"

);


console.log("Results saved to tests/" + reportFile);