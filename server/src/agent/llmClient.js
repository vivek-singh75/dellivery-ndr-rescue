import { GoogleGenAI } from "@google/genai";

const clients = new Map();

const cooldowns = new Map();

const disabledKeys = new Set();


// ==================== HELPERS ====================

function sleep(ms) {

    return new Promise(resolve => setTimeout(resolve, ms));

}


function getKeys(...keys) {

    return [...new Set(keys.filter(Boolean))];

}


function getClient(apiKey) {

    if (!clients.has(apiKey)) {

        clients.set(

            apiKey,

            new GoogleGenAI({

                apiKey,

                httpOptions: {

                    timeout: 15000,

                    retryOptions: {
                        attempts: 1
                    }

                }

            })

        );

    }

    return clients.get(apiKey);

}


// ==================== ERROR CLASSIFICATION ====================

function classifyError(error) {

    const status = Number(
        error.status ?? error.response?.status ?? error.code
    );


    // Rate limit

    if (status === 429) {

        return "RATE_LIMIT";

    }


    // Authentication error

    if (

        status === 401 ||

        status === 403 ||

        (
            status === 400 &&
            /API_KEY_INVALID|API_KEY_EXPIRED|API key not valid/i.test(
                error.message || ""
            )
        )

    ) {

        return "AUTH_ERROR";

    }


    // Temporary errors

    if (

        status === 408 ||

        (status >= 500 && status <= 599) ||

        error.name === "AbortError" ||

        error.name === "TimeoutError" ||

        error.code === 20 ||

        [

            "ECONNRESET",
            "ECONNREFUSED",
            "ETIMEDOUT",
            "ENOTFOUND",
            "EAI_AGAIN",
            "UND_ERR_CONNECT_TIMEOUT"

        ].includes(error.cause?.code || error.code) ||

        (

            error instanceof TypeError &&

            /fetch failed|network/i.test(error.message)

        )

    ) {

        return "TEMPORARY_ERROR";

    }


    // Invalid JSON

    if (

        error instanceof SyntaxError ||

        error.code === "INVALID_OUTPUT"

    ) {

        return "INVALID_OUTPUT";

    }


    return "PERMANENT_ERROR";

}


// ==================== RATE LIMIT COOLDOWN ====================

function getCooldownDuration(error) {

    const headers =
        error.response?.headers || error.headers;


    const retryAfter =

        headers?.get?.("retry-after") ??

        headers?.["retry-after"];


    if (retryAfter) {

        const seconds = Number(retryAfter);


        if (
            Number.isFinite(seconds) &&
            seconds >= 0
        ) {

            return Math.max(1000, seconds * 1000);

        }


        const date = Date.parse(retryAfter);


        if (Number.isFinite(date)) {

            return Math.max(
                1000,
                date - Date.now()
            );

        }

    }


    return 60000;

}


// ==================== RESPONSE PARSING ====================

function parseResponse(text) {

    if (!text) {

        const error = new Error("Empty AI response");

        error.code = "INVALID_OUTPUT";

        throw error;

    }


    const data = JSON.parse(text);


    if (

        !data ||

        typeof data !== "object" ||

        Array.isArray(data)

    ) {

        const error = new Error("Invalid AI response");

        error.code = "INVALID_OUTPUT";

        throw error;

    }


    return data;

}


// ==================== GEMINI ====================

async function callGemini(apiKey, {

    systemPrompt,

    messages,

    responseSchema

}) {

    const client = getClient(apiKey);


    const response = await client.models.generateContent({

        model: process.env.GEMINI_MODEL,

        contents: messages,

        config: {

            systemInstruction: systemPrompt,

            temperature: 0.2,

            responseMimeType: "application/json",

            responseJsonSchema: responseSchema,

            maxOutputTokens: 1024

        }

    });


    return {

        provider: "GEMINI",

        data: parseResponse(response.text),

        usage: {

            inputTokens:
                response.usageMetadata?.promptTokenCount ?? 0,

            outputTokens:
                response.usageMetadata?.candidatesTokenCount ?? 0,

            totalTokens:
                response.usageMetadata?.totalTokenCount ?? 0

        }

    };

}


// ==================== GROQ ====================

async function callGroq(apiKey, {

    systemPrompt,

    messages,

    responseSchema

}) {

    const groqMessages = [

        {

            role: "system",

            content: `${systemPrompt}

Return only a valid JSON object.

Follow this JSON schema:

${JSON.stringify(responseSchema)}`

        },


        ...messages.map(message => ({

            role: message.role === "model"
                ? "assistant"
                : message.role,

            content: message.parts

                .map(part => part.text || "")

                .join("\n")

        }))

    ];


    const response = await fetch(

        "https://api.groq.com/openai/v1/chat/completions",

        {

            method: "POST",

            signal: AbortSignal.timeout(12000),

            headers: {

                Authorization: `Bearer ${apiKey}`,

                "Content-Type": "application/json"

            },

            body: JSON.stringify({

                model: process.env.GROQ_MODEL,

                messages: groqMessages,

                temperature: 0.2,

                max_completion_tokens: 1024,

                response_format: {

                    type: "json_object"

                }

            })

        }

    );


    if (!response.ok) {

        const error = new Error("Groq request failed");

        error.status = response.status;

        error.headers = response.headers;

        throw error;

    }


    const result = await response.json();


    return {

        provider: "GROQ",

        data: parseResponse(
            result.choices?.[0]?.message?.content
        ),

        usage: {

            inputTokens:
                result.usage?.prompt_tokens ?? 0,

            outputTokens:
                result.usage?.completion_tokens ?? 0,

            totalTokens:
                result.usage?.total_tokens ?? 0

        }

    };

}


// ==================== COMMON FAILOVER ====================

async function tryProvider({

    provider,

    keys,

    execute,

    input

}) {

    // Check rate limit cooldown

    if ((cooldowns.get(provider) || 0) > Date.now()) {

        console.log(`[${provider}] In cooldown`);

        return null;

    }


    // Remove authentication-failed keys

    const availableKeys = keys.filter(

        key => !disabledKeys.has(key)

    );


    if (availableKeys.length === 0) {

        console.log(`[${provider}] No available valid keys`);

        return null;

    }


    const maxAttempts = 2;


    for (let attempt = 0; attempt < maxAttempts; attempt++) {

        const apiKey =
            availableKeys[attempt % availableKeys.length];


        const keyIndex = keys.indexOf(apiKey);


        // Key might have been disabled by another request

        if (disabledKeys.has(apiKey)) {

            continue;

        }


        try {

            console.log(

                `[${provider}] Using key ${keyIndex + 1}`

            );


            const result = await execute(apiKey, input);


            return result;


        } catch (error) {

            const type = classifyError(error);


            console.log(

                `[${provider}] Key ${keyIndex + 1} failed: ${type}`

            );


            // ================= RATE LIMIT =================

            if (type === "RATE_LIMIT") {

                const cooldown = getCooldownDuration(error);


                cooldowns.set(

                    provider,

                    Date.now() + cooldown

                );


                console.log(

                    `[${provider}] Cooldown: ${cooldown}ms`

                );


                return null;

            }


            // ================= INVALID API KEY =================

            if (type === "AUTH_ERROR") {

                disabledKeys.add(apiKey);


                console.log(

                    `[${provider}] Key ${keyIndex + 1} disabled`

                );


                if (availableKeys.length === 1) {

                    return null;

                }


                // Immediately try backup key

                continue;

            }


            // ================= PERMANENT ERROR =================

            if (type === "PERMANENT_ERROR") {

                throw new Error(

                    `${provider} request or configuration is invalid`

                );

            }


            // ================= TEMPORARY ERROR =================

            if (attempt < maxAttempts - 1) {

                const delay =

                    1000 + Math.floor(Math.random() * 250);


                console.log(

                    `[${provider}] Retrying after ${delay}ms`

                );


                await sleep(delay);

            }

        }

    }


    return null;

}


// ==================== MAIN FUNCTION ====================

export async function generateAIResponse({

    systemPrompt,

    messages,

    responseSchema

}) {

    const input = {

        systemPrompt,

        messages,

        responseSchema

    };


    // Get Gemini keys

    const geminiKeys = getKeys(

        process.env.GEMINI_API_KEY,

        process.env.GEMINI_API_KEY_2

    );


    // Get Groq keys

    const groqKeys = getKeys(

        process.env.GROQ_API_KEY,

        process.env.GROQ_API_KEY_2

    );


    // STEP 1: Try Gemini

    if (process.env.GEMINI_MODEL && geminiKeys.length > 0) {

        const geminiResult = await tryProvider({

            provider: "GEMINI",

            keys: geminiKeys,

            execute: callGemini,

            input

        });


        if (geminiResult) {

            return geminiResult;

        }

    }


    // STEP 2: Try Groq

    if (process.env.GROQ_MODEL && groqKeys.length > 0) {

        console.log("[LLM] Falling back to Groq");


        const groqResult = await tryProvider({

            provider: "GROQ",

            keys: groqKeys,

            execute: callGroq,

            input

        });


        if (groqResult) {

            return groqResult;

        }

    }


    // STEP 3: All providers unavailable

    throw new Error("AI providers unavailable");

}