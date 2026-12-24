import "dotenv/config";
import mongoose from "mongoose";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import connectDB from "../src/db/connect.js";

import Conversation from "../src/models/Conversation.js";
import Message from "../src/models/Message.js";
import TimelineEvent from "../src/models/TimelineEvent.js";

import {
    getTenantId
} from "../src/services/conversationService.js";

import {
    processRemindersOnce
} from "../src/services/backgroundService.js";


const tenantId = getTenantId(process.env.TMS_API_KEY);

const REMINDER_DELAY = Number(
    process.env.REMINDER_DELAY_MS || 1800000
);

const HANDOFF_DELAY = Number(
    process.env.HANDOFF_DELAY_MS || 1800000
);

const now = new Date();

const testIds = [];


// ================= CREATE TEST CONVERSATION =================

async function createTestConversation(extra = {}) {

    const conversation = await Conversation.create({

        tenantId,

        awb: `TEST_${randomUUID()}`,

        brand: "Test Brand",

        failureReason: "CUSTOMER_NOT_REACHABLE",

        language: "hinglish",

        status: "ACTIVE",

        humanTakeover: false,

        optOut: false,

        reminderSent: false,

        metrics: {

            firstContactAt: new Date(

                now.getTime() - REMINDER_DELAY - 1000

            ),

            lastInboundAt: null

        },

        ...extra

    });


    testIds.push(conversation._id);


    return conversation;

}


async function messageCount(id) {

    return Message.countDocuments({

        conversationId: id

    });

}


try {

    await connectDB();


    // ================= FIRST REMINDER =================

    const customer = await createTestConversation();


    await processRemindersOnce({

        conversationId: customer._id,

        now

    });


    let updated = await Conversation.findById(customer._id);


    assert.equal(updated.reminderSent, true);

    assert.ok(updated.reminderSentAt);

    assert.equal(await messageCount(customer._id), 1);


    console.log("First Reminder: PASSED");


    // ================= DUPLICATE PROTECTION =================

    await processRemindersOnce({

        conversationId: customer._id,

        now

    });


    assert.equal(await messageCount(customer._id), 1);


    updated = await Conversation.findById(customer._id);

    assert.equal(updated.status, "ACTIVE");

    console.log("Duplicate Reminder Protection: PASSED");


    // ================= HUMAN HANDOFF =================

    const future = new Date(

        now.getTime() + HANDOFF_DELAY + 1000

    );


    await processRemindersOnce({

        conversationId: customer._id,

        now: future

    });


    updated = await Conversation.findById(customer._id);


    assert.equal(updated.status, "HUMAN_HANDOFF");

    assert.equal(updated.humanTakeover, true);

    assert.equal(await messageCount(customer._id), 1);


    console.log("Human Handoff: PASSED");


    // ================= OPT-OUT PROTECTION =================

    const optedOut = await createTestConversation({

        optOut: true,

        status: "OPTED_OUT"

    });


    await processRemindersOnce({

        conversationId: optedOut._id,

        now

    });


    assert.equal(await messageCount(optedOut._id), 0);

    console.log("Opt-out Protection: PASSED");


    // ================= CUSTOMER REPLIED =================

    const replied = await createTestConversation();


    await Conversation.updateOne(

        { _id: replied._id },

        {
            $set: {
                "metrics.lastInboundAt": now
            }
        }

    );


    await processRemindersOnce({

        conversationId: replied._id,

        now

    });


    assert.equal(await messageCount(replied._id), 0);

    console.log("Customer Reply Protection: PASSED");


    // ================= TIMELINE =================

    const events = await TimelineEvent.find({

        conversationId: customer._id

    });


    assert.equal(

        events.filter(e => e.type === "REMINDER_SENT").length,

        1

    );


    assert.equal(

        events.filter(e => e.type === "HUMAN_HANDOFF").length,

        1

    );


    console.log("Timeline Verification: PASSED");

    console.log("\nAll Reminder Tests Passed: true");


} catch (error) {

    console.log("Test Failed:", error.message);

    process.exitCode = 1;


} finally {

    if (testIds.length > 0) {

        await Message.deleteMany({

            conversationId: { $in: testIds }

        });


        await TimelineEvent.deleteMany({

            conversationId: { $in: testIds }

        });


        await Conversation.deleteMany({

            _id: { $in: testIds }

        });

    }


    await mongoose.connection.close();

}