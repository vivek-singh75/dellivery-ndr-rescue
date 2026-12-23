import { randomUUID } from "node:crypto";

import {
    createAddressState
} from "./addressCollector.js";


export const STATUS = Object.freeze({

    ACTIVE: "ACTIVE",

    COLLECTING_DETAILS: "COLLECTING_DETAILS",

    AWAITING_CONFIRMATION: "AWAITING_CONFIRMATION",

    EXECUTING: "EXECUTING",

    RESOLVED: "RESOLVED",

    HUMAN_HANDOFF: "HUMAN_HANDOFF",

    OPTED_OUT: "OPTED_OUT",

    CLOSED: "CLOSED"

});


export function normalizeLanguage(language) {

    const languages = {

        en: "ENGLISH",

        hi: "HINGLISH",

        ta: "TAMIL",

        english: "ENGLISH",

        hindi: "HINDI",

        hinglish: "HINGLISH",

        tamil: "TAMIL"

    };

    return languages[
        String(language ?? "").toLowerCase()
    ] ?? "HINGLISH";

}


function createCollectedData() {

    return {

        date: null,

        slot: null,

        address: createAddressState()

    };

}


export function createConversationState({

    awb,

    reasonCode,

    language

}) {

    return {

        conversationId: randomUUID(),

        awb,

        reasonCode,

        language: normalizeLanguage(language),

        status: STATUS.ACTIVE,

        activeIntent: null,

        pendingAction: null,

        confirmationAttempts: 0,

        collectedData: createCollectedData(),

        history: [],

        reminderCount: 0,

        createdAt: new Date(),

        updatedAt: new Date()

    };

}


export function updateLanguage(state, language) {

    return {

        ...state,

        language: normalizeLanguage(language),

        updatedAt: new Date()

    };

}


export function addHistory(state, role, text) {

    if (!text) {
        return state;
    }

    return {

        ...state,

        history: [

            ...(state.history ?? []),

            {
                role,
                text,
                createdAt: new Date()
            }

        ].slice(-12),

        updatedAt: new Date()

    };

}


export function updateActiveIntent(state, intent) {

    if (state.activeIntent === intent) {
        return state;
    }

    return {

        ...state,

        activeIntent: intent,

        pendingAction: null,

        confirmationAttempts: 0,

        collectedData: createCollectedData(),

        status: STATUS.COLLECTING_DETAILS,

        updatedAt: new Date()

    };

}


export function mergeCollectedData(state, data) {

    const collectedData = {

        ...state.collectedData

    };

    for (const key of ["date", "slot"]) {

        if (data[key] != null) {

            collectedData[key] = data[key];

        }

    }

    return {

        ...state,

        collectedData,

        updatedAt: new Date()

    };

}


export function setPendingAction(state, action) {

    return {

        ...state,

        pendingAction: {

            operationId: randomUUID(),

            intent: action.intent,

            payload: structuredClone(action.payload),

            createdAt: new Date()

        },

        confirmationAttempts: 0,

        status: STATUS.AWAITING_CONFIRMATION,

        updatedAt: new Date()

    };

}


export function clearPendingAction(state) {

    return {

        ...state,

        activeIntent: null,

        pendingAction: null,

        confirmationAttempts: 0,

        collectedData: createCollectedData(),

        status: STATUS.ACTIVE,

        updatedAt: new Date()

    };

}


export function isTerminalState(state) {

    return [

        STATUS.RESOLVED,

        STATUS.OPTED_OUT,

        STATUS.CLOSED,

        STATUS.HUMAN_HANDOFF

    ].includes(state.status);

}