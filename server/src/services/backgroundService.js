import mongoose from "mongoose";

import Conversation from "../models/Conversation.js";
import Message from "../models/Message.js";
import TimelineEvent from "../models/TimelineEvent.js";

import {
    getNdrEvents,
    getShipment
} from "./tmsClient.js";



import {
    getConversationByAwb
} from "./conversationService.js";

import {
    startConversation,
    withLock,
    recoverPendingWritesOnce

} from "./conversationOrchestrator.js";


// ==================== CONFIGURATION ====================

const POLL_INTERVAL = Number(
    process.env.NDR_POLL_INTERVAL_MS || 60000
);

const REMINDER_DELAY = Number(
    process.env.REMINDER_DELAY_MS || 1800000
);

const HANDOFF_DELAY = Number(
    process.env.HANDOFF_DELAY_MS || 1800000
);

const MAX_NEW_CONVERSATIONS = Number(
    process.env.MAX_NEW_CONVERSATIONS || 3
);

let currentPage = 1;


// ==================== NDR POLLER ====================

export async function pollNdrOnce() {

    const apiKey = process.env.TMS_API_KEY;

    const response = await getNdrEvents(
        currentPage,
        50,
        apiKey
    );

    let started = 0;

    for (const ndr of response.data) {

        if (started >= MAX_NEW_CONVERSATIONS) {
            break;
        }

        const existing = await getConversationByAwb(
            ndr.awb,
            apiKey
        );

        if (existing) {
            continue;
        }

        const shipment = await getShipment(
            ndr.awb,
            apiKey
        );

        if (
            shipment.status !== "NDR" ||
            shipment.opted_out ||
            shipment.next_attempt
        ) {
            continue;
        }

        await startConversation({
            ndr,
            apiKey
        });

        started++;
    }

    if (started < MAX_NEW_CONVERSATIONS) {

        currentPage = response.next_page ?? 1;

    }

    console.log("[NDR] Conversations created:", started);

    return started;
}


// ==================== REMINDER MESSAGES ====================

function getReminderMessage(language) {

    const messages = {

        en: "Do you still need help with your delivery? Please let us know.",

        hinglish: "Kya aapko apni delivery receive karne mein madad chahiye? Kripya reply karein.",

        hi: "क्या आपको अपनी डिलीवरी में सहायता चाहिए? कृपया जवाब दें।",

        ta: "உங்கள் டெலிவரிக்கு உதவி தேவையா? தயவுசெய்து பதிலளிக்கவும்."

    };

    return messages[language] || messages.hinglish;
}


// ==================== REMINDER POLLER ====================

export async function processRemindersOnce({

    conversationId = null,
    now = new Date()

} = {}) {

    const reminderCutoff = new Date(
        now.getTime() - REMINDER_DELAY
    );

    const handoffCutoff = new Date(
        now.getTime() - HANDOFF_DELAY
    );


    // Find eligible conversations from all tenants

    const filter = {

        status: "ACTIVE",

        optOut: false,

        humanTakeover: false,

        "metrics.lastInboundAt": null,

        "metrics.firstContactAt": {
            $type: "date",
            $lte: reminderCutoff
        },

        $or: [

            {
                reminderSent: { $ne: true }
            },

            {
                reminderSent: true,

                reminderSentAt: {
                    $type: "date",
                    $lte: handoffCutoff
                }
            }

        ]

    };


    // Process only a specific conversation during testing

    if (conversationId) {
        filter._id = conversationId;
    }


    const conversations = await Conversation.find(filter)
        .sort({ reminderCycleStartedAt: 1, "metrics.firstContactAt": 1 })
        .limit(100);


    let reminded = 0;
    let handedOff = 0;


    for (const conversation of conversations) {


        // Use the conversation's own tenant

        const tenantId = conversation.tenantId;

        const key = `${tenantId}:${conversation.awb}`;


        const result = await withLock(key, async () => {

            return mongoose.connection.transaction(async session => {


                // Check eligibility again before making changes

                const current = await Conversation.findOne({

                    ...filter,

                    _id: conversation._id,

                    tenantId

                }).session(session);


                if (!current) {
                    return null;
                }

                // A resumed AI conversation must receive a fresh waiting period.
                if (current.reminderCycleStartedAt &&
                    new Date(current.reminderCycleStartedAt).getTime() >
                    reminderCutoff.getTime()) {
                    return null;
                }


                // ================= FIRST REMINDER =================

                if (!current.reminderSent) {

                    await Message.create(

                        [{

                            tenantId,

                            conversationId: current._id,

                            awb: current.awb,

                            sender: "agent",

                            text: getReminderMessage(current.language),

                            language: current.language,

                            channel: "customer_web"

                        }],

                        { session }

                    );


                    current.reminderSent = true;

                    current.reminderSentAt = now;

                    current.nextReminderAt = new Date(
                        now.getTime() + HANDOFF_DELAY
                    );


                    await current.save({ session });


                    await TimelineEvent.create(

                        [{

                            tenantId,

                            conversationId: current._id,

                            awb: current.awb,

                            type: "REMINDER_SENT"

                        }],

                        { session }

                    );


                    return "REMINDER_SENT";

                }


                // ================= HUMAN HANDOFF =================

                if (

                    current.reminderSentAt &&

                    now.getTime() -
                    new Date(current.reminderSentAt).getTime()
                    >= HANDOFF_DELAY

                ) {

                    current.status = "HUMAN_HANDOFF";

                    current.humanTakeover = true;

                    current.nextReminderAt = null;

                    current.pendingAction = null;


                    await current.save({ session });


                    await TimelineEvent.create(

                        [{

                            tenantId,

                            conversationId: current._id,

                            awb: current.awb,

                            type: "HUMAN_HANDOFF",

                            payload: {
                                reason: "NO_REPLY_AFTER_REMINDER"
                            }

                        }],

                        { session }

                    );


                    return "HUMAN_HANDOFF";

                }

                return null;

            });

        });


        if (result === "REMINDER_SENT") {
            reminded++;
        }

        if (result === "HUMAN_HANDOFF") {
            handedOff++;
        }

    }


    return {
        reminded,
        handedOff
    };

}


// ==================== START BACKGROUND SERVICES ====================


export function startBackgroundServices() {

    const pollingEnabled =

        process.env.ENABLE_BACKGROUND === "true";


    const remindersEnabled =

        process.env.ENABLE_REMINDERS === undefined

            ? pollingEnabled

            : process.env.ENABLE_REMINDERS === "true";


    const recoveryEnabled =

        process.env.ENABLE_WRITE_RECOVERY === "true";


    const timers = [];

    let stopped = false;


    // Common background worker

    function startWorker(enabled, name, interval, task) {

        if (!enabled) {

            return;

        }


        let running = false;


        async function run() {

            if (stopped || running) {

                return;

            }


            running = true;


            try {

                await task();

            } catch (error) {

                console.error(

                    `[${name}] Failed:`,

                    error.name

                );

            } finally {

                running = false;

            }

        }


        timers.push(

            setInterval(run, interval)

        );


        console.log(`[BACKGROUND] ${name} enabled`);

        run();

    }


    // ================= NDR POLLING =================

    startWorker(

        pollingEnabled,

        "NDR polling",

        POLL_INTERVAL,

        pollNdrOnce

    );


    // ================= REMINDERS =================

    startWorker(

        remindersEnabled,

        "Reminder service",

        30000,

        async () => {

            const result = await processRemindersOnce();

            if (result.reminded || result.handedOff) {

                console.log("[REMINDER]", result);

            }

        }

    );


    // ================= WRITE RECOVERY =================

    startWorker(

        recoveryEnabled,

        "Write recovery",

        60000,

        async () => {

            const result = await recoverPendingWritesOnce();


            if (

                result.recovered ||

                result.pending ||

                result.handedOff ||

                result.errors

            ) {

                console.log("[WRITE RECOVERY]", result);

            }

        }

    );


    return function stopBackgroundServices() {

        stopped = true;


        for (const timer of timers) {

            clearInterval(timer);

        }


        console.log("[BACKGROUND] Services stopped");

    };

}