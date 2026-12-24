import express from "express";
import { randomUUID } from "node:crypto";

import {

    tmsRequest

} from "../services/tmsClient.js";


import {

    startConversation,
    processCustomerMessage

} from "../services/conversationOrchestrator.js";


const router = express.Router();


// Stores evaluator sessions and their separate TMS API keys.

const sessions = new Map();


// ==================== EVAL MODE CHECK ====================

router.use((req, res, next) => {

    if (process.env.ENABLE_EVAL_HOOKS !== "true") {

        return res.status(404).json({

            message: "Evaluation mode is disabled"

        });

    }

    next();

});


// ==================== FIND NDR BY AWB ====================

async function findNdrByAwb(awb, apiKey) {

    let page = 1;

    while (page !== null) {

        const response = await tmsRequest({

            method: "GET",

            path: "/v1/ndr",

            params: {

                awb: awb,

                page: page,

                per_page: 50

            },

            apiKey: apiKey

        });


        const ndr = response.data.find(

            event => event.awb === awb

        );


        if (ndr) {

            return ndr;

        }


        page = response.next_page ?? null;

    }

    return null;

}


// ==================== START CONVERSATION ====================

router.post("/conversations", async (req, res) => {

    try {

        const { awb, tms_api_key } = req.body;


        if (

            typeof awb !== "string" ||
            !awb.trim() ||
            typeof tms_api_key !== "string" ||
            !tms_api_key.trim()

        ) {

            return res.status(400).json({

                message: "AWB and TMS API key are required"

            });

        }


        const ndr = await findNdrByAwb(

            awb,
            tms_api_key

        );


        if (!ndr) {

            return res.status(404).json({

                message: "NDR event not found"

            });

        }


        const result = await startConversation({

            ndr,

            apiKey: tms_api_key

        });


        // Opaque evaluation session ID

        const sessionId = randomUUID();


        sessions.set(sessionId, {

            conversationId: result.conversation_id,

            apiKey: tms_api_key

        });


        return res.status(200).json({

            conversation_id: sessionId,

            messages: result.messages

        });


    } catch (error) {

        console.error("[Eval] Start conversation failed");

        const status = error.response?.status;

        return res.status(
            [401, 403, 429].includes(status) ? status : 500
        ).json({

            message: "Unable to start conversation"

        });

    }

});


// ==================== CUSTOMER MESSAGE ====================

router.post("/conversations/:id/messages", async (req, res) => {

    try {

        const { id } = req.params;

        const { text } = req.body;


        const session = sessions.get(id);


        if (!session) {

            return res.status(404).json({

                message: "Conversation not found"

            });

        }


        if (

            typeof text !== "string" ||
            !text.trim() ||
            text.length > 2000

        ) {

            return res.status(400).json({

                message: "Invalid message"

            });

        }


        const result = await processCustomerMessage({

            conversationId: session.conversationId,

            text: text,

            apiKey: session.apiKey

        });


        return res.status(200).json({

            messages: result.messages

        });


    } catch (error) {

        console.error("[Eval] Message processing failed");

        return res.status(500).json({

            message: "Unable to process message"

        });

    }

});


export default router;