import "dotenv/config";
import assert from "node:assert/strict";
import mongoose from "mongoose";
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


// ==================== CONFIGURATION ====================

const testId = randomUUID();

const awb = `TEST-${testId}`;

const tenant1 = getTenantId(`tenant-one-${testId}`);

const tenant2 = getTenantId(`tenant-two-${testId}`);

const reminderDelay = Number(
    process.env.REMINDER_DELAY_MS || 1800000
);

const handoffDelay = Number(
    process.env.HANDOFF_DELAY_MS || 1800000
);

const now = new Date();

const createdIds = [];


// ==================== CREATE TEST CONVERSATION ====================

async function createConversation(tenantId) {

    const conversation = await Conversation.create({

        tenantId,

        awb,

        ndrId: randomUUID(),

        customerToken: randomUUID(),

        brand: "TEST_BRAND",

        failureReason: "CUSTOMER_NOT_REACHABLE",

        language: "en",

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

    createdIds.push(conversation._id);

    return conversation;

}


// ==================== RUN TESTS ====================

try {

    await connectDB();


    // TEST 1: Same AWB with different tenants

    const conversation1 = await createConversation(tenant1);

    const conversation2 = await createConversation(tenant2);

    assert.notEqual(
        conversation1.tenantId,
        conversation2.tenantId
    );

    assert.equal(
        conversation1.awb,
        conversation2.awb
    );

    console.log("Different Tenants: PASSED");


    // TEST 2: First tenant reminder

    const result1 = await processRemindersOnce({

        conversationId: conversation1._id,

        now

    });

    assert.equal(result1.reminded, 1);


    const message = await Message.findOne({

        conversationId: conversation1._id

    });

    assert.ok(message);

    assert.equal(

        String(message.conversationId),

        String(conversation1._id)

    );

    assert.equal(message.sender, "agent");

    console.log("Cross-tenant Reminder: PASSED");


    // TEST 3: Second tenant remains unchanged

    const secondConversation = await Conversation.findById(
        conversation2._id
    );

    assert.equal(
        secondConversation.reminderSent,
        false
    );

    const secondMessageCount = await Message.countDocuments({

        conversationId: conversation2._id

    });

    assert.equal(secondMessageCount, 0);


    const secondTimelineCount = await TimelineEvent.countDocuments({

        conversationId: conversation2._id

    });

    assert.equal(secondTimelineCount, 0);

    console.log("Tenant Isolation: PASSED");


    // TEST 4: Duplicate reminder protection

    const duplicate = await processRemindersOnce({

        conversationId: conversation1._id,

        now

    });

    assert.equal(duplicate.reminded, 0);

    const messageCount = await Message.countDocuments({

        conversationId: conversation1._id

    });

    assert.equal(messageCount, 1);

    console.log("Duplicate Reminder Protection: PASSED");


    // TEST 5: Second tenant reminder

    const result2 = await processRemindersOnce({

        conversationId: conversation2._id,

        now

    });

    assert.equal(result2.reminded, 1);


    const secondMessage = await Message.findOne({

        conversationId: conversation2._id

    });

    assert.ok(secondMessage);

    assert.equal(

        String(secondMessage.conversationId),

        String(conversation2._id)

    );

    console.log("Second Tenant Reminder: PASSED");


    // TEST 6: Human handoff

    const futureTime = new Date(

        now.getTime() + handoffDelay + 1000

    );

    const handoff = await processRemindersOnce({

        conversationId: conversation1._id,

        now: futureTime

    });

    assert.equal(handoff.handedOff, 1);


    const updated = await Conversation.findById(

        conversation1._id

    );

    assert.equal(updated.status, "HUMAN_HANDOFF");

    assert.equal(updated.humanTakeover, true);


    // Second tenant must remain active

    const otherConversation = await Conversation.findById(

        conversation2._id

    );

    assert.equal(otherConversation.status, "ACTIVE");

    assert.equal(otherConversation.humanTakeover, false);

    console.log("Cross-tenant Human Handoff: PASSED");


    // TEST 7: Timeline verification

    const timeline = await TimelineEvent.find({

        conversationId: conversation1._id

    });

    assert.equal(timeline.length, 2);

    assert.ok(

        timeline.every(event =>

            String(event.conversationId) ===
            String(conversation1._id)

        )

    );

    const eventTypes = timeline.map(
        event => event.type
    );

    assert.ok(eventTypes.includes("REMINDER_SENT"));

    assert.ok(eventTypes.includes("HUMAN_HANDOFF"));


    const secondTimeline = await TimelineEvent.find({

        conversationId: conversation2._id

    });

    assert.equal(secondTimeline.length, 1);

    assert.equal(secondTimeline[0].type, "REMINDER_SENT");

    console.log("Timeline Tenant Isolation: PASSED");


    const resumedAt = futureTime;

    await Conversation.updateOne(
        { _id: conversation1._id, tenantId: tenant1 },
        { $set: {
            status: "ACTIVE",
            humanTakeover: false,
            reminderSent: false,
            reminderSentAt: null,
            nextReminderAt: null,
            reminderCycleStartedAt: resumedAt
        } }
    );

    const early = await processRemindersOnce({
        conversationId: conversation1._id,
        now: resumedAt
    });

    assert.equal(early.reminded, 0);
    assert.equal(early.handedOff, 0);
    assert.equal(
        await Message.countDocuments({ conversationId: conversation1._id }),
        1
    );

    const later = await processRemindersOnce({
        conversationId: conversation1._id,
        now: new Date(resumedAt.getTime() + reminderDelay + 1000)
    });

    assert.equal(later.reminded, 1);
    assert.equal(
        await Message.countDocuments({ conversationId: conversation1._id }),
        2
    );
    console.log("AI Resume Fresh Timer: PASSED");

    // ==================== FINAL RESULT ====================

    console.log("\n========== FINAL RESULT ==========");

    console.log("Total Tests: 8");

    console.log("All Cross-tenant Reminder Tests Passed: true");


} catch (error) {

    console.error("Test Failed:", error.stack || error.message);

    process.exitCode = 1;

} finally {


    // ==================== CLEANUP ====================

    if (createdIds.length) {

        await Message.deleteMany({

            conversationId: {
                $in: createdIds
            }

        });

        await TimelineEvent.deleteMany({

            conversationId: {
                $in: createdIds
            }

        });

        await Conversation.deleteMany({

            _id: {
                $in: createdIds
            }

        });

    }

    await mongoose.disconnect();

}