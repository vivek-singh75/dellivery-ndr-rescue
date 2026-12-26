

import {
    getBrandConfig
} from "../models/BrandConfig.js";

import {
    isBrandActionAllowed
} from "./agentPrompt.js";

import {
    getOperation
} from "../services/idempotencyService.js";
import { getShipment } from "../services/tmsClient.js";
import { isAllowedAddressCity, validateReattempt } from "../services/validationService.js";
import { randomUUID } from "node:crypto";


import {



    safeScheduleReattempt,
    safeUpdateAddress,
    safeSwitchToPrepaid,
    safeConfirmRto,
    safeOptOut

} from "../services/tmsWriteService.js";


import {

    getConversationById,
    updateConversation,
    addTimelineEvent

} from "../services/conversationService.js";


// ==================== ACTION EXECUTOR ====================

export async function executeApprovedAction({

    conversationId,
    approvedAction,
    apiKey

}) {

    // STEP 1: Find conversation

    const conversation = await getConversationById(

        conversationId,
        apiKey

    );


    if (!conversation) {

        throw new Error("Conversation not found");

    }


    // STEP 2: Verify approved action

    const pendingAction = conversation.pendingAction;

    if (

        !pendingAction ||
        !approvedAction ||
        pendingAction.operationId !== approvedAction.operationId ||
        conversation.status !== "EXECUTING"

    ) {

        throw new Error("No valid approved action");

    }


    // Use stored action instead of trusting incoming payload

    const { operationId, intent, payload = {} } = pendingAction;

    const awb = conversation.awb;


    if (

        (conversation.humanTakeover || conversation.optOut) &&
        intent !== "OPT_OUT"

    ) {

        throw new Error("AI action is not allowed");

    }


    

// ==================== BRAND ACTION VALIDATION ====================

const previousOperation = await getOperation(
    operationId,
    apiKey
);


// A completed operation only needs local reconciliation.
// Do not block an already successful TMS write.

if (

    intent !== "OPT_OUT" &&

    previousOperation?.status !== "COMPLETED"

) {

    let blockedReason = null;


    try {

        const brandConfig = await getBrandConfig(

            conversation.brand

        );


        if (!isBrandActionAllowed(intent, brandConfig)) {

            blockedReason = "BRAND_ACTION_NOT_ALLOWED";

        }

    } catch {

        blockedReason = "BRAND_POLICY_UNAVAILABLE";

    }


    if (blockedReason) {


        // Previous TMS write might have succeeded

        const uncertain = [

            "UNKNOWN",
            "IN_FLIGHT"

        ].includes(previousOperation?.status);


        await updateConversation(

            conversationId,

            apiKey,

            {

                status: "HUMAN_HANDOFF",

                humanTakeover: true,

                writeBackStatus: uncertain
                    ? "PENDING"
                    : "SKIPPED",

                pendingAction: uncertain
                    ? pendingAction
                    : null,

                activeIntent: null,

                collectedData: {},

                confirmationAttempts: 0,

                nextReminderAt: null

            }

        );


        await addTimelineEvent({

            conversationId,

            apiKey,

            type: "HUMAN_HANDOFF",

            safePayload: {

                reason: blockedReason,

                intent,

                operationId,

                writeUncertain: uncertain

            }

        });


        return {

            success: false,

            status: "BLOCKED",

            reason: blockedReason,

            intent

        };

    }

}

    // Guard new writes; preserve same-key recovery of uncertain earlier writes.
    if (intent !== "OPT_OUT" &&
        (!previousOperation || previousOperation.status === "PENDING")) {
        let currentShipment;
        try { currentShipment = await getShipment(awb, apiKey); }
        catch { /* Fail closed if current status cannot be verified. */ }
        if (!currentShipment || currentShipment.status !== "NDR" || currentShipment.opted_out ||
            (intent === "ADDRESS_UPDATE" && !isAllowedAddressCity(payload.city, currentShipment.address?.city))) {
            await updateConversation(conversationId, apiKey, {
                status: currentShipment?.opted_out ? "OPTED_OUT" : "HUMAN_HANDOFF",
                optOut: Boolean(currentShipment?.opted_out),
                humanTakeover: !currentShipment?.opted_out,
                writeBackStatus: "SKIPPED", pendingAction: null,
                activeIntent: null, collectedData: {}, nextReminderAt: null
            });
            await addTimelineEvent({
                conversationId, apiKey, type: "HUMAN_HANDOFF",
                safePayload: { reason: currentShipment ? "SHIPMENT_NOT_ELIGIBLE_FOR_WRITE" : "TMS_STATUS_UNAVAILABLE", operationId, intent }
            });
            return { success: false, status: "BLOCKED", intent, reason: currentShipment ? "SHIPMENT_NOT_ELIGIBLE_FOR_WRITE" : "TMS_STATUS_UNAVAILABLE" };
        }
    }
    // Suppress further outreach immediately for STOP



    if (intent === "OPT_OUT") {

        await updateConversation(

            conversationId,
            apiKey,

            { optOut: true }

        );

    }


    // STEP 3: Record attempt

    await addTimelineEvent({

        conversationId,
        apiKey,

        type: "TMS_WRITEBACK_ATTEMPT",

        safePayload: {
            operationId,
            intent
        }

    });


    let result;

    let outcome;

    let finalStatus = "RESOLVED";


    // STEP 4: Execute correct TMS function

    switch (intent) {


        // ==================== REATTEMPT ====================

        case "REATTEMPT":

            result = await safeScheduleReattempt({

                operationId,
                awb,
                apiKey,

                date: payload.date,

                slot: payload.slot,

                note: payload.note || "Customer requested reattempt"

            });


            outcome = {

                type: "RESCHEDULE_SLOT",

                date: payload.date,

                slot: payload.slot,

                dayOffset: payload.dayOffset,

                confirmedByCustomer: true

            };

            break;


        // ==================== ADDRESS UPDATE ====================

        case "ADDRESS_UPDATE":

            result = await safeUpdateAddress({

                operationId,
                awb,
                apiKey,

                line1: payload.line1,

                landmark: payload.landmark,

                city: payload.city,

                pincode: payload.pincode

            });


            outcome = {

                type: "ADDRESS_UPDATE",

                line1: payload.line1,

                landmark: payload.landmark,

                city: payload.city,

                pincode: payload.pincode,

                pincodeServiceable: true,

                confirmedByCustomer: true

            };

            break;


        // ==================== PREPAID ====================

        case "PREPAID":

            result = await safeSwitchToPrepaid({

                operationId,
                awb,
                apiKey

            });


            outcome = {

                type: "SWITCH_PREPAID",

                confirmedByCustomer: true

            };

            break;


        // ==================== RTO ====================

        case "RTO":

            result = await safeConfirmRto({

                operationId,
                awb,
                apiKey,

                reason: payload.reason || "Customer refused delivery"

            });


            outcome = {

                type: "RTO_CONFIRMED",

                confirmedByCustomer: true

            };

            finalStatus = "RTO";

            break;


        // ==================== OPT OUT ====================

        case "OPT_OUT":

            result = await safeOptOut({

                operationId,
                awb,
                apiKey

            });


            outcome = {

                type: "OPT_OUT",

                confirmedByCustomer: true

            };

            finalStatus = "OPTED_OUT";

            break;


        default:

            throw new Error(`Unsupported action: ${intent}`);

    }


    // STEP 5: Handle unsuccessful or uncertain operation

    if (

        !result.success ||
        result.status !== "COMPLETED"

    ) {

        const failed = result.status === "FAILED";


        await updateConversation(

            conversationId,
            apiKey,

            {

                status: failed
                    ? "HUMAN_HANDOFF"
                    : "EXECUTING",

                humanTakeover: failed,
                writeBackStatus: failed ? "FAILED" : "PENDING"

            }

        );


        await addTimelineEvent({

            conversationId,
            apiKey,

            type: "TMS_ERROR",

            safePayload: {

                operationId,

                intent,

                status: result.status,

                statusCode: result.statusCode,
                errorCode: result.errorCode

            }

        });


        return {

            success: false,

            status: result.status,

            intent: intent

        };

    }


    // STEP 6: Successful write-back.
    // A mixed prepaid+delivery request is not resolved after only its first write.
    const followUpDelivery = intent === "PREPAID" &&
        conversation.collectedData?.followUpIntent === "REATTEMPT";
    let nextAction = null;
    if (followUpDelivery) {
        finalStatus = "COLLECTING_DETAILS";
        const draft = conversation.collectedData?.followUpDeliveryDraft;
        try {
            if (draft?.date && draft?.slot) {
                validateReattempt(draft.date, draft.slot);
                // Fresh id and explicit second confirmation. Never execute this here.
                nextAction = {
                    operationId: randomUUID(), intent: "REATTEMPT",
                    payload: { date: draft.date, slot: draft.slot, note: "Customer requested reattempt" },
                    createdAt: new Date()
                };
                finalStatus = "AWAITING_CONFIRMATION";
            }
        } catch { /* Date/slot expired or invalid; ask again instead. */ }
    }

    const metrics = conversation.metrics?.toObject
        ? conversation.metrics.toObject()
        : conversation.metrics || {};


    await updateConversation(

        conversationId,
        apiKey,

        {

            status: finalStatus,

            outcome: outcome,

            writeBackStatus: "SYNCED",

            optOut: intent === "OPT_OUT",

            pendingAction: nextAction,
            activeIntent: followUpDelivery ? "REATTEMPT" : null,
            collectedData: followUpDelivery ? {
                date: nextAction?.payload.date || null,
                slot: nextAction?.payload.slot || null,
                prepaidRequestAccepted: true
            } : {},
            confirmationAttempts: 0,

            nextReminderAt: null,

            metrics: {

                ...metrics,

                resolvedAt: followUpDelivery ? null : new Date()

            }

        }

    );


    // STEP 7: Save success event

    await addTimelineEvent({

        conversationId,
        apiKey,

        type: "TMS_WRITEBACK_SUCCESS",

        safePayload: {

            operationId,

            intent,

            duplicate: result.duplicate || false

        }

    });


    if (!followUpDelivery) {
        await addTimelineEvent({
            conversationId, apiKey, type: "CONVERSATION_RESOLVED",
            safePayload: { status: finalStatus, outcome: outcome.type }
        });
    } else if (nextAction) {
        await addTimelineEvent({
            conversationId, apiKey, type: "ACTION_PROPOSED",
            safePayload: { intent: "REATTEMPT", operationId: nextAction.operationId }
        });
    }


    // STEP 8: Return final result

    return {

        success: true,

        status: finalStatus,

        intent: intent,

        duplicate: result.duplicate || false,

        outcome: outcome,
        followUpDelivery,
        nextAction,

        data: result.data

    };

}