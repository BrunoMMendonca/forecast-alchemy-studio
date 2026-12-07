import express from 'express';
import { authenticateToken } from '../auth.js';
import {
  getCanonicalModelId,
  getMinimumTrainingObservations,
  getModelDefinition,
  getPublicModelMetadata
} from '../models/registry.js';

const router = express.Router();

function parseSeasonalPeriod(value) {
  const seasonalPeriod = Number(value);
  return Number.isInteger(seasonalPeriod) && seasonalPeriod > 0
    ? seasonalPeriod
    : 12;
}

router.get('/data-requirements', authenticateToken, async (req, res) => {
  const seasonalPeriod = parseSeasonalPeriod(req.query.seasonalPeriod);
  const requirements = Object.fromEntries(
    getPublicModelMetadata(seasonalPeriod).map(model => [
      model.id,
      {
        ...model.requirements,
        description: model.isSeasonal
          ? `Requires ${model.requirements.minTrainingObservations} training observations for a seasonal period of ${seasonalPeriod}`
          : `Requires ${model.requirements.minTrainingObservations} training observations`
      }
    ])
  );
  res.json(requirements);
});

router.post('/check-compatibility', authenticateToken, async (req, res) => {
  try {
    const canonicalId = getCanonicalModelId(req.body.modelId);
    if (!canonicalId) {
      return res.status(400).json({ error: 'Unknown model ID' });
    }

    const seasonalPeriod = parseSeasonalPeriod(req.body.seasonalPeriod);
    const validationRatio = Number.isFinite(Number(req.body.validationRatio))
      ? Math.min(0.5, Math.max(0.05, Number(req.body.validationRatio)))
      : 0.2;
    const dataLength = Number(req.body.dataLength);
    const trainingObservations = Math.floor(dataLength * (1 - validationRatio));
    const minObservations = getMinimumTrainingObservations(canonicalId, seasonalPeriod);
    const definition = getModelDefinition(canonicalId);
    const isCompatible = Number.isFinite(dataLength) && trainingObservations >= minObservations;

    res.json({
      modelId: canonicalId,
      isCompatible,
      isSeasonal: Boolean(definition.ModelClass.metadata?.isSeasonal),
      seasonalPeriod,
      validationRatio,
      minObservations,
      currentObservations: dataLength,
      trainingObservations,
      message: isCompatible
        ? 'Model is compatible with your data'
        : `Model requires at least ${minObservations} training observations, but the validation split leaves ${trainingObservations}`
    });
  } catch (error) {
    console.error('Error checking model compatibility:', error);
    res.status(500).json({ error: 'Failed to check model compatibility' });
  }
});

router.get('/', authenticateToken, async (req, res) => {
  const seasonalPeriod = parseSeasonalPeriod(req.query.seasonalPeriod);
  res.json({
    registryVersion: 1,
    models: getPublicModelMetadata(seasonalPeriod)
  });
});

export default router;
