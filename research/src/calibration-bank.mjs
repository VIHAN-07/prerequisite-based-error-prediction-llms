import { makeProbe,calibrationProbeOptions } from './probes.mjs';
import { normalizedQuestion, validateCalibration } from './integrity.mjs';

/** Candidate questions only. No generated response, measured difficulty or human approval. */
export function makeCalibrationBank(config) {
  const forms = [], used = new Set();
  for (const role of ['selection', 'validation']) for (const skill of config.calibration.skills) for (const level of config.calibration.levels) {
    const n = role === 'selection' ? config.calibration.forms_per_skill_level : config.calibration.validation_forms_per_skill_level;
    for (let i = 0; i < n; i++) {
      let chosen;
      for (let attempt = 0; attempt < 10000; attempt++) {
        const p = makeProbe(skill, level, `calibration-v4:${config.seed}:${role}:${i}:${attempt}`,
          calibrationProbeOptions(config,level));
        const key = normalizedQuestion(p.question);
        if (used.has(key)) continue;
        chosen = { ...p, phase: 'probe_calibration', calibration_role: role };
        used.add(key); break;
      }
      if (!chosen) throw new Error(`Insufficient unique candidate forms: ${skill}:${level}`);
      forms.push(chosen);
    }
  }
  validateCalibration(forms, config);
  return forms;
}
