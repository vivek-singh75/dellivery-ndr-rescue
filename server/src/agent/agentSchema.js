import { z } from "zod";

export const AgentResponseSchema = z.object({

    language: z.enum([
        "ENGLISH",
        "HINDI",
        "HINGLISH",
        "TAMIL"
    ]),

    intent: z.enum([
        "REATTEMPT",
        "ADDRESS_UPDATE",
        "PREPAID",
        "RTO",
        "OPT_OUT",
        "GENERAL"
    ]),

    decision: z.enum([
        "REPLY",
        "COLLECT_DETAILS",
        "REQUEST_CONFIRMATION",
        "CONFIRM",
        "CANCEL",
        "OPT_OUT",
        "HUMAN_HANDOFF",
        "CLOSE"
    ]),

    reply: z.string().nullable(),

    data: z.object({

        dayOffset: z.number().int().nullable(),

        slot: z.enum([
            "morning",
            "afternoon",
            "evening"
        ]).nullable()

    }),

    explicitApproval: z.boolean(),

    hasChanges: z.boolean()

});

export const AgentJsonSchema =
    z.toJSONSchema(AgentResponseSchema);

export function validateAgentResponse(data) {

    return AgentResponseSchema.parse(data);

}