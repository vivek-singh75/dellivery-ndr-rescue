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


        const result = await startConversation({

            ndr,

            apiKey

        });


        started++;


        console.log(

            "[NDR] Opening messages:",

            result.messages.length

        );

    }


    if (started < MAX_NEW_CONVERSATIONS) {

        currentPage = response.next_page ?? 1;

    }


    console.log(

        "[NDR] Conversations created:",

        started

    );


    return started;

}


// ==================== REMINDER MESSAGES ====================

function getReminderMessage(language) {

    const messages = {

        en:
            "Do you still need help with your delivery? Please let us know.",

        hinglish:
            "Kya aapko apni delivery receive karne mein madad chahiye? Kripya reply karein.",

        hi:
            "क्या आपको अपनी डिलीवरी में सहायता चाहिए? कृपया जवाब दें।",

        ta:
            "உங்கள் டெலிவரிக்கு உதவி தேவையா? தயவுசெய்து பதிலளிக்கவும்."

    };


    return messages[language] || messages.hinglish;

}


// ==================== REMINDER POLLER ====================

export async function processRemindersOnce({

    conversationId = null,

    now = new Date()

} = {}) {

    const apiKey = process.env.TMS_API_KEY;

    const tenantId = getTenantId(apiKey);


    const reminderCutoff = new Date(

        now.getTime() - REMINDER_DELAY

    );


    const handoffCutoff = new Date(

        now.getTime() - HANDOFF_DELAY

    );


    // Find only eligible conversations

    const filter = {

        tenantId,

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

                reminderSent: {
                    $ne: true
                }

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


    // Optional: Process only one conversation during testing

    if (conversationId) {

        filter._id = conversationId;

    }


    const conversations = await Conversation.find(filter)

        .sort({

            "metrics.firstContactAt": 1

        })

        .limit(100);


    let reminded = 0;

    let handedOff = 0;


    for (const conversation of conversations) {

        const key = `${tenantId}:${conversation.awb}`;


        const result = await withLock(key, async () => {

            return mongoose.connection.transaction(async session => {

                // Recheck eligibility inside transaction

                const current = await Conversation.findOne({

                    ...filter,

                    _id: conversation._id

                }).session(session);


                if (!current) {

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

    let polling = false;

    let reminding = false;


    async function runPoller() {

        if (polling) {

            return;

        }


        polling = true;


        try {

            await pollNdrOnce();

        } catch (error) {

            console.error(

                "[NDR] Poll failed:",

                error.name

            );

        } finally {

            polling = false;

        }

    }


    async function runReminders() {

        if (reminding) {

            return;

        }


        reminding = true;


        try {

            const result = await processRemindersOnce();


            if (result.reminded || result.handedOff) {

                console.log(

                    "[REMINDER]",

                    result

                );

            }

        } catch (error) {

            console.error(

                "[REMINDER] Failed:",

                error.name

            );

        } finally {

            reminding = false;

        }

    }


    const pollTimer = setInterval(

        runPoller,

        POLL_INTERVAL

    );


    const reminderTimer = setInterval(

        runReminders,

        30000

    );


    console.log("[BACKGROUND] Services started");


    runPoller();

    runReminders();


    return function stopBackgroundServices() {

        clearInterval(pollTimer);

        clearInterval(reminderTimer);


        console.log("[BACKGROUND] Services stopped");

    };

}