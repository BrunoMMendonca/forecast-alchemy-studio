import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import OpenAI from 'openai';

const AI_CSV_IMPORT_API_KEY = process.env.AI_CSV_IMPORT_API_KEY;
const AI_CSV_IMPORT_BASE_URL = process.env.AI_CSV_IMPORT_BASE_URL;
const AI_CSV_IMPORT_MODEL = process.env.AI_CSV_IMPORT_MODEL || 'gpt-4o-mini';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load system messages from config files
const systemMessageWithReasoning = fs.readFileSync(path.join(__dirname, 'config/CSVImport/ai_csv_system_message_with_reasoning.txt'), 'utf-8');
const systemMessageWithoutReasoning = fs.readFileSync(path.join(__dirname, 'config/CSVImport/ai_csv_system_message_without_reasoning.txt'), 'utf-8');

// Initialize an OpenAI-compatible client only if CSV import AI is configured.
let client = null;
if (AI_CSV_IMPORT_API_KEY) {
  client = new OpenAI({
    apiKey: AI_CSV_IMPORT_API_KEY,
    ...(AI_CSV_IMPORT_BASE_URL ? { baseURL: AI_CSV_IMPORT_BASE_URL } : {}),
  });
} else {
  console.log('AI CSV import provider is not configured. AI CSV import features will be disabled.');
}

// Helper function to call an OpenAI-compatible API with reasoning capture.
async function callCsvImportAI(prompt, maxTokens = 4000, includeReasoning = false) {
  if (!client) {
    throw new Error('AI CSV import client not initialized. Please set AI_CSV_IMPORT_API_KEY.');
  }

  try {
    const systemMessage = includeReasoning 
      ? systemMessageWithReasoning
      : systemMessageWithoutReasoning;

    const completion = await client.chat.completions.create({
      model: AI_CSV_IMPORT_MODEL,
      messages: [
        {
          role: "system",
          content: systemMessage
        },
        {
          role: "user",
          content: prompt
        }
      ],
      response_format: { type: 'json_object' },
      max_tokens: maxTokens,
      temperature: 0.1
    });

    return completion.choices[0].message.content;
  } catch (error) {
    console.error('Error calling AI CSV import provider:', error);
    throw error;
  }
}

export { callCsvImportAI };
