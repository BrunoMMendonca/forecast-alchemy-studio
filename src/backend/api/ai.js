import express from 'express';
import { callCsvImportAI } from '../csvImportAIService.js';
import {
  applyTransformations,
  detectColumnRoles,
  parseCsvWithHeaders
} from '../utils.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Papa from 'papaparse';

const router = express.Router();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const csvConfigDir = path.join(__dirname, '../config/CSVImport');
const largeCsvInstructions = fs.readFileSync(path.join(csvConfigDir, 'ai_csv_instructions_large.txt'), 'utf-8');
const smallCsvInstructions = fs.readFileSync(path.join(csvConfigDir, 'ai_csv_instructions_small.txt'), 'utf-8');

const parseJsonResponse = (content) => {
  try {
    return JSON.parse(content);
  } catch {
    const jsonMatch = content.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (!jsonMatch) {
      throw new Error('AI CSV import provider did not return valid JSON.');
    }
    return JSON.parse(jsonMatch[0]);
  }
};

const detectRolesForRows = (rows, explicitColumns = []) => {
  const columns = explicitColumns.length > 0
    ? explicitColumns
    : Object.keys(rows[0] || {});
  return {
    columns,
    columnRoles: detectColumnRoles(columns).map(roleInfo => roleInfo.role)
  };
};

const transformCsv = async (req, res) => {
  try {
    const { csvData, reasoningEnabled = false } = req.body;
    if (!csvData) {
      return res.status(400).json({ error: 'Missing csvData' });
    }

    const { data, headers } = parseCsvWithHeaders(csvData);
    if (data.length === 0) {
      return res.status(400).json({ error: 'CSV contains no data rows.' });
    }

    const prompt = `Transform this CSV into a clean JSON array suitable for sales forecasting.\n\nInstructions:\n${smallCsvInstructions}\n\nHeaders:\n${JSON.stringify(headers)}\n\nSample rows:\n${JSON.stringify(data.slice(0, 20), null, 2)}\n\nReturn JSON only with this shape:\n{\n  "transformedData": [{ "Material Code": "SKU-1", "Description": "Product", "2024-01-01": 123 }],\n  "columns": ["Material Code", "Description", "2024-01-01"],\n  "reasoning": "optional short explanation"\n}`;

    const response = await callCsvImportAI(prompt, 4000, reasoningEnabled);
    const parsed = parseJsonResponse(response);
    const transformedData = Array.isArray(parsed)
      ? parsed
      : parsed.transformedData || parsed.data || parsed.csv || [];

    if (!Array.isArray(transformedData)) {
      return res.status(500).json({ error: 'AI CSV import provider returned an invalid transformedData payload.' });
    }

    const { columns, columnRoles } = detectRolesForRows(transformedData, parsed.columns || []);
    res.json({
      transformedData,
      columns,
      columnRoles: parsed.columnRoles || columnRoles,
      reasoning: parsed.reasoning || 'No reasoning provided'
    });
  } catch (error) {
    console.error('Error in AI CSV transform:', error);
    res.status(500).json({ error: error.message });
  }
};

const generateConfig = async (req, res) => {
  try {
    const { csvChunk, fileSize, reasoningEnabled = false } = req.body;
    if (!csvChunk) {
      return res.status(400).json({ error: 'Missing csvChunk' });
    }

    const outputFormat = reasoningEnabled
      ? `{"reasoning":"why this config was selected","config":{"operations":[{"operation":"rename","old_name":"Old Name","new_name":"New Name"},{"operation":"pivot_longer","cols":["Jan","Feb"],"names_to":"Date","values_to":"Sales"}]}}`
      : `{"config":{"operations":[{"operation":"rename","old_name":"Old Name","new_name":"New Name"},{"operation":"pivot_longer","cols":["Jan","Feb"],"names_to":"Date","values_to":"Sales"}]}}`;

    const prompt = `Analyze this CSV sample and generate a transformation config.\n\nFile size: ${fileSize || 'unknown'} bytes\n\nCSV sample:\n${JSON.stringify(csvChunk.slice(0, 15), null, 2)}\n\nInstructions:\n${largeCsvInstructions}\n\nOutput format:\n${outputFormat}`;
    const response = await callCsvImportAI(prompt, 4000, reasoningEnabled);
    const parsed = parseJsonResponse(response);
    const config = parsed.config || parsed;

    res.json({
      config,
      reasoning: parsed.reasoning || 'No reasoning provided',
      originalResponse: response
    });
  } catch (error) {
    console.error('Error in AI CSV config generation:', error);
    res.status(500).json({ error: error.message });
  }
};

const applyConfig = async (req, res) => {
  try {
    const { csvData, data, config } = req.body;
    if (!config) {
      return res.status(400).json({ error: 'Missing config' });
    }

    const sourceCsv = csvData || (Array.isArray(data) ? Papa.unparse(data) : null);
    if (!sourceCsv) {
      return res.status(400).json({ error: 'Missing csvData' });
    }

    const result = await applyTransformations(sourceCsv, config);
    const previewData = result.previewData || [];
    const columns = result.columns || Object.keys(previewData[0] || {});
    const columnRoles = detectColumnRoles(columns).map(roleInfo => roleInfo.role);

    res.json({
      success: true,
      ...result,
      columns,
      columnRoles
    });
  } catch (error) {
    console.error('Error in AI CSV config application:', error);
    res.status(500).json({ error: error.message });
  }
};

router.post('/ai-csv/transform', transformCsv);
router.post('/ai-csv/generate-config', generateConfig);
router.post('/ai-csv/apply-config', applyConfig);

export default router; 
