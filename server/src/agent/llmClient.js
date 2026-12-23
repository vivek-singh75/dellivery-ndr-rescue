import { GoogleGenAI } from "@google/genai";

let ai = null;

function getClient() {

    if (!process.env.GEMINI_API_KEY) {
        throw new Error("GEMINI_API_KEY is missing");
    }

    if (!ai) {
        ai = new GoogleGenAI({
            apiKey: process.env.GEMINI_API_KEY,
            httpOptions: {
                timeout: 15000
            }
        });
    }

    return ai;
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

export async function generateAIResponse({
    systemPrompt,
    messages,
    responseSchema
}) {

    const client = getClient();

    const model = process.env.GEMINI_MODEL;

    if (!model) {
        throw new Error("GEMINI_MODEL is missing");
    }

    const maxAttempts = 2;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {

        try {

            const response = await client.models.generateContent({

                model,

                contents: messages,

                config: {

                    systemInstruction: systemPrompt,

                    temperature: 0.2,

                    responseMimeType: "application/json",

                    responseJsonSchema: responseSchema,

                    maxOutputTokens: 1024

                }

            });

            if (!response.text) {
                throw new Error("Empty Gemini response");
            }

            return {

                data: JSON.parse(response.text),

                usage: {

                    inputTokens:
                        response.usageMetadata?.promptTokenCount ?? 0,

                    outputTokens:
                        response.usageMetadata?.candidatesTokenCount ?? 0,

                    totalTokens:
                        response.usageMetadata?.totalTokenCount ?? 0

                }

            };

        } catch (error) {

            const status = Number(error.status || error.code);

            const retryable =
                status === 429 ||
                (status >= 500 && status <= 599);

            if (retryable && attempt < maxAttempts) {

                const delay =
                    1000 + Math.floor(Math.random() * 250);

                console.log(`[Gemini] Retrying after ${delay}ms`);

                await sleep(delay);

                continue;
            }

            console.error(
                "[Gemini] Request failed:",
                status || "UNKNOWN"
            );

            throw new Error("Gemini processing failed");
        }
    }
}