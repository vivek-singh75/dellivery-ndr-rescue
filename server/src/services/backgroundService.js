import mongoose from "mongoose";

import Conversation from "../models/Conversation.js";
import Message from "../models/Message.js";
import TimelineEvent from "../models/TimelineEvent.js";

import {
    getNdrEvents,
    getShipment
} from "./tmsClient.js";

import {
    getTenantId,
    getConversationByAwb
} from "./conversationService.js";

import {
    startConversation,
    withLock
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


        // Check existing conversation

        const existing = await getConversationByAwb(

            ndr.awb,
            apiKey

        );


        if (existing) {

            continue;

        }


        // Check current shipment status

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


        // Automatically start AI conversation

        const result = await startConversation({

            ndr,

            apiKey

        });


        started++;


        console.log(

            "[NDR] AWB:", ndr.awb,

            "| Opening messages:", result.messages.length

        );

    }


    // Fetch next page when current page is processed.

    if (started < MAX_NEW_CONVERSATIONS) {

        currentPage = response.next_page ?? 1;

    }


    console.log(

        "[NDR] Conversations created:", started

    );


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

export async function processRemindersOnce() {

    const apiKey = process.env.TMS_API_KEY;

    const tenantId = getTenantId(apiKey);


    const conversations = await Conversation.find({

        tenantId,

        status: "ACTIVE",

        optOut: false,

        humanTakeover: false,

        "metrics.lastInboundAt": null,

        "metrics.firstContactAt": {

            $lte: new Date(Date.now() - REMINDER_DELAY)

        }

    }).limit(100);


    for (const conversation of conversations) {

        const key = `${tenantId}:${conversation.awb}`;


        await withLock(key, async () => {

            // Transaction prevents partial database updates.

            await mongoose.connection.transaction(async session => {

                const current = await Conversation.findOne({

                    _id: conversation._id,

                    tenantId,

                    status: "ACTIVE",

                    optOut: false,

                    humanTakeover: false,

                    "metrics.lastInboundAt": null

                }).session(session);


                if (!current) {

                    return;

                }


                // CASE 1: First reminder

                if (!current.reminderSent) {

                    await Message.create(

                        [{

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

                    current.reminderSentAt = new Date();

                    current.nextReminderAt = new Date(

                        Date.now() + HANDOFF_DELAY

                    );


                    await current.save({ session });


                    await TimelineEvent.create(

                        [{

                            conversationId: current._id,

                            awb: current.awb,

                            type: "REMINDER_SENT"

                        }],

                        { session }

                    );


                    return;

                }


                // CASE 2: No reply even after reminder

                const elapsed = Date.now() -

                    new Date(current.reminderSentAt).getTime();


                if (elapsed >= HANDOFF_DELAY) {

                    current.status = "HUMAN_HANDOFF";

                    current.nextReminderAt = null;


                    await current.save({ session });


                    await TimelineEvent.create(

                        [{

                            conversationId: current._id,

                            awb: current.awb,

                            type: "HUMAN_HANDOFF",

                            payload: {

                                reason: "NO_REPLY_AFTER_REMINDER"

                            }

                        }],

                        { session }

                    );

                }

            });

        });

    }

}


// ==================== START BACKGROUND SERVICES ====================

export function startBackgroundServices() {

    let polling = false;

    let reminding = false;


    // Run NDR polling

    async function runPoller() {

        if (polling) {

            return;

        }

        polling = true;


        try {

            await pollNdrOnce();

        } catch (error) {

            console.error("[NDR] Poll failed:", error.name);

        } finally {

            polling = false;

        }

    }


    // Run reminder polling

    async function runReminders() {

        if (reminding) {

            return;

        }

        reminding = true;


        try {

            await processRemindersOnce();

        } catch (error) {

            console.error("[REMINDER] Failed:", error.name);

        } finally {

            reminding = false;

        }

    }


    // Schedule recurring tasks

    const pollTimer = setInterval(

        runPoller,
        POLL_INTERVAL

    );


    const reminderTimer = setInterval(

        runReminders,
        30000

    );


    console.log("[BACKGROUND] Services started");


    // Run immediately when server starts

    runPoller();

    runReminders();


    // Stop timers during server shutdown

    return function stopBackgroundServices() {

        clearInterval(pollTimer);

        clearInterval(reminderTimer);

        console.log("[BACKGROUND] Services stopped");

    };

}