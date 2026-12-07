export const SHUTTER_CLOCKS = ['world', 'local'];
export const SHUTTER_CLOCK_LABELS = { world: '世界钟', local: '本地钟' };
export const MAX_SHUTTER_ACTUATIONS = 2;

export function createShutterRig(maxActuations = MAX_SHUTTER_ACTUATIONS) {
  return {
    maxActuations,
    actuations: 0,
    slots: { world: null, local: null },
    log: [],
  };
}

export function fireShutter(rig, clock, frame) {
  if (!SHUTTER_CLOCKS.includes(clock)) {
    return { ok: false, reason: 'unknown-clock', clock };
  }
  if (rig.actuations >= rig.maxActuations) {
    return { ok: false, reason: 'shutter-exhausted', actuations: rig.actuations, maxActuations: rig.maxActuations };
  }
  const squeezedOut = rig.slots[clock] ?? null;
  const exposure = {
    ...frame,
    clock,
    sequence: rig.actuations + 1,
    squeezedOutSequence: squeezedOut?.sequence ?? null,
  };
  rig.slots[clock] = exposure;
  rig.actuations += 1;
  rig.log.push({ clock, sequence: exposure.sequence, squeezedOutSequence: squeezedOut?.sequence ?? null });
  return { ok: true, exposure, squeezedOut };
}

export function compositeExposures(rig) {
  return SHUTTER_CLOCKS.map((clock) => rig?.slots?.[clock]).filter(Boolean);
}

export function scoreComposite(rig) {
  const exposures = compositeExposures(rig);
  const numberLegible = exposures.some((exposure) => exposure.subjects?.raceNumber?.legible === true);
  const bladesComplete = exposures.some((exposure) => exposure.subjects?.windmillBlades?.complete === true);
  const recognizable = [];
  if (numberLegible) recognizable.push('赛车编号');
  if (bladesComplete) recognizable.push('风车完整叶片');
  const obscured = [];
  if (!numberLegible) obscured.push('赛车编号');
  if (!bladesComplete) obscured.push('风车完整叶片');
  return {
    score: recognizable.length,
    maxScore: 2,
    numberLegible,
    bladesComplete,
    recognizable,
    obscured,
    exposures,
  };
}
