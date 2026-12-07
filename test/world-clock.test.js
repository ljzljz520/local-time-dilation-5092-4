import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  integrateRoute,
  consumeTimerSegments,
  rateAt,
  combineRates,
  approx,
} from '../src/engine/time.js';
import {
  createFerryScenario,
  createPracticeScenario,
  createOverlapScenario,
  createPhotoChallengeScenario,
  createEditableFerryCopy,
} from '../src/engine/scenarios.js';
import { runAllChecks, projectFerryLedger, computeChangeExplanation } from '../src/engine/verify.js';
import {
  prepareWorld,
  stepWorld,
  requestGate,
  mergeTimeDomains,
  splitTimeDomains,
  eventsOrderedByReference,
  fireCompositeShutter,
  photoChallengeStatus,
  raceNumberVisibility,
  bladeAlignment,
} from '../src/engine/simulation.js';
import { createShutterRig, fireShutter, scoreComposite } from '../src/engine/shutter.js';

test('all bundled verification checks pass', () => {
  const report = runAllChecks();
  assert.equal(report.passed, true, report.checks.filter((c) => !c.passed).map((c) => `${c.id}: ${c.detail}`).join('\n'));
  assert.equal(report.checks.length, 7);
});

test('practice segment countdown is calculated by local segment time', () => {
  const world = createPracticeScenario();
  const actor = world.actors[0];
  const result = integrateRoute(actor.motion.points, actor.motion.speed, world.fields, 'multiply');
  const consumed = consumeTimerSegments({ remaining: 10 }, result.segments);

  assert.ok(approx(result.worldSeconds, 7));
  assert.ok(approx(result.localSeconds, 3.75));
  assert.ok(approx(consumed.remaining, 6.25));
  const expectedSegments = [
    [1, 1, 1],
    [3, 0.5, 1.5],
    [1, 0.25, 0.25],
    [2, 0.5, 1],
  ];
  assert.equal(result.segments.length, expectedSegments.length);
  result.segments.forEach((segment, index) => {
    assert.ok(approx(segment.worldSeconds, expectedSegments[index][0], 1e-9));
    assert.ok(approx(segment.rate, expectedSegments[index][1], 1e-9));
    assert.ok(approx(segment.localSeconds, expectedSegments[index][2], 1e-9));
  });

  const dominant = integrateRoute(actor.motion.points, actor.motion.speed, world.fields, 'dominant');
  assert.ok(approx(dominant.segments[2].rate, 0.5));
  assert.ok(approx(dominant.localSeconds, 4));
});

test('two partial slow zones give traceable round-trip mapping and cooldown totals', () => {
  const world = createOverlapScenario();
  const actor = world.actors[0];
  const stacked = integrateRoute(actor.motion.points, actor.motion.speed, world.fields, 'multiply');
  const covered = integrateRoute(actor.motion.points, actor.motion.speed, world.fields, 'dominant');

  assert.ok(approx(stacked.worldSeconds, 14));
  assert.ok(approx(stacked.localSeconds, 6));
  assert.ok(approx(covered.localSeconds, 7));

  const overlapPieces = stacked.segments.filter((segment) => segment.fieldIds.includes('zone_a') && segment.fieldIds.includes('zone_b'));
  assert.equal(overlapPieces.length, 2);
  for (const piece of overlapPieces) {
    assert.ok(approx(piece.rate, 0.25));
    assert.ok(approx(piece.localSeconds, 0.5));
    assert.deepEqual(piece.factors.map((factor) => factor.rate), [0.5, 0.5]);
  }

  const timer = consumeTimerSegments({ remaining: 8 }, stacked.segments);
  assert.ok(approx(timer.remaining, 2));
});

test('stacking and strongest coverage reverse two countdown expiry orders', () => {
  const fields = [
    { id: 'o1', shape: 'rect', x: 0, y: 0, w: 16, h: 10, rate: 0.5 },
    { id: 'o2', shape: 'rect', x: 8, y: 0, w: 32, h: 10, rate: 0.5 },
    { id: 'single', shape: 'rect', x: 0, y: 12, w: 40, h: 10, rate: 0.5 },
  ];
  const overlapRoute = [{ x: 8, y: 5 }, { x: 32, y: 5 }];
  const singleRoute = [{ x: 0, y: 17 }, { x: 40, y: 17 }];

  const dominantOverlap = consumeTimerSegments({ remaining: 8 }, integrateRoute(overlapRoute, 1, fields, 'dominant').segments);
  const dominantSingle = consumeTimerSegments({ remaining: 9 }, integrateRoute(singleRoute, 1, fields, 'dominant').segments);
  const stackOverlap = consumeTimerSegments({ remaining: 8 }, integrateRoute(overlapRoute, 1, fields, 'multiply').segments);
  const stackSingle = consumeTimerSegments({ remaining: 9 }, integrateRoute(singleRoute, 1, fields, 'multiply').segments);

  assert.ok(approx(dominantOverlap.expiredAt.worldTime, 16));
  assert.ok(approx(dominantSingle.expiredAt.worldTime, 18));
  assert.ok(approx(stackOverlap.expiredAt.worldTime, 20));
  assert.ok(approx(stackSingle.expiredAt.worldTime, 18));
  assert.ok(dominantOverlap.expiredAt.worldTime < dominantSingle.expiredAt.worldTime);
  assert.ok(stackOverlap.expiredAt.worldTime > stackSingle.expiredAt.worldTime);

  const stackBoundary = integrateRoute(overlapRoute, 1, fields, 'multiply').segments[1];
  assert.ok(approx(stackBoundary.startLocal, 2));
  assert.ok(approx(stackBoundary.startWorld, 8));
});

test('ferry screen traces match while ticket clocks produce opposite gate decisions', () => {
  const world = createFerryScenario();
  const ledger = projectFerryLedger(world);

  assert.equal(ledger.rider.projection.worldSeconds, 16);
  assert.equal(ledger.runner.projection.worldSeconds, 16);
  assert.equal(ledger.rider.projection.localSeconds, 8);
  assert.equal(ledger.runner.projection.localSeconds, 16);
  assert.equal(ledger.rider.ticketCheck.ok, true);
  assert.equal(ledger.runner.ticketCheck.ok, false);

  const riderX = (t) => 12 + 4 * t;
  const runnerX = (t) => 12 + 4 * t;
  for (const t of [0, 4, 8, 12, 16]) assert.equal(riderX(t), runnerX(t));
});

test('live ferry enforces one boarding and gates at destination', () => {
  const world = prepareWorld(createFerryScenario());
  world.timeScale = 1;
  world.running = true;

  for (let i = 0; i < 1000; i += 1) {
    stepWorld(world, 1 / 60);
    const riderDone = world.events.some((event) => event.type === 'gate-pass' && event.actorId === 'rider');
    const runnerDone = world.events.some((event) => event.type === 'gate-deny' && event.actorId === 'runner');
    if (riderDone && runnerDone) break;
  }

  const boardingPass = world.events.find((event) => event.type === 'boarding-pass');
  assert.ok(boardingPass);
  assert.equal(world.actors.find((a) => a.id === 'ferry').boardingUsed, true);

  const duplicate = requestGate(world, 'g_board', 'rider');
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.reason, 'ferry-already-boarded');
  assert.ok(world.events.some((event) => event.type === 'boarding-denied'));

  const riderPass = world.events.some((event) => event.type === 'gate-pass' && event.actorId === 'rider');
  const runnerDeny = world.events.some((event) => event.type === 'gate-deny' && event.actorId === 'runner');
  assert.ok(riderPass);
  assert.ok(runnerDeny);

  const rider = world.actors.find((a) => a.id === 'rider');
  const runner = world.actors.find((a) => a.id === 'runner');
  assert.ok(Math.abs(rider.localTime - 8) < 0.03);
  assert.ok(Math.abs(runner.localTime - 16) < 0.03);

  const byRider = eventsOrderedByReference(world, 'rider');
  assert.equal(byRider[0].type, 'boarding-pass');
  const lastRiderChange = byRider.at(-1);
  assert.equal(lastRiderChange.actorId, 'rider');
});

test('editable copy change explanation traces a rate input to gate flip', () => {
  const copy = createEditableFerryCopy();
  const baseline = structuredClone(copy.baseline);
  copy.fields.find((field) => field.id === 'f_carriage_slow').rate = 1;

  const explanation = computeChangeExplanation(baseline, copy);
  assert.equal(explanation.changes[0].path, 'fields.f_carriage_slow.rate');
  assert.deepEqual(explanation.decisionFlip, ['rider']);
  assert.match(explanation.conclusion, /f_carriage_slow\.rate/);

  copy.fields.push({
    id: 'field_new_zone',
    name: '新减速区 9',
    shape: 'rect',
    x: 79.8,
    y: 2,
    w: 8.2,
    h: 8.7,
    rate: 0.5,
    color: '#f97316',
  });
  const withAddedZone = computeChangeExplanation(baseline, copy);
  const added = withAddedZone.changes.find((change) => change.path === 'fields.field_new_zone');
  assert.ok(added);
  assert.equal(added.before, '不存在');
  assert.equal(typeof added.after, 'string');
  assert.match(added.after, /新减速区 9/);
  assert.match(added.after, /rate=0\.50×/);
  assert.doesNotMatch(added.after, /\[object Object\]/);
});

test('merge and split domains preserve source trace and mapping', () => {
  const world = prepareWorld(createFerryScenario());
  mergeTimeDomains(world, ['f_carriage_slow', 'f_platform_standard'], 'dominant');
  assert.equal(world.domainMode, 'merged');
  assert.equal(world.domainGroups[0].fieldIds.length, 2);

  const merged = projectFerryLedger(world);
  splitTimeDomains(world);
  assert.equal(world.domainMode, 'split');
  const split = projectFerryLedger(world);
  assert.equal(merged.rider.projection.localSeconds, split.rider.projection.localSeconds);
  assert.ok(world.events.some((event) => event.type === 'domain-merge'));
  assert.ok(world.events.some((event) => event.type === 'domain-split'));
});

test('rate composition policies are explicit and outside fields default to world rate', () => {
  assert.equal(rateAt({ x: 100, y: 100 }, [{ id: 'a', shape: 'rect', x: 0, y: 0, w: 1, h: 1, rate: 0.5 }]), 1);
  const fields = [
    { id: 'a', shape: 'rect', x: 0, y: 0, w: 10, h: 10, rate: 0.5 },
    { id: 'b', shape: 'rect', x: 5, y: 0, w: 10, h: 10, rate: 0.5 },
  ];
  assert.equal(combineRates(fields, 'dominant').rate, 0.5);
  assert.equal(combineRates(fields, 'multiply').rate, 0.25);
  assert.equal(combineRates([], 'multiply').rate, 1);
});

test('shutter rig keeps one slot per clock and squeezes same-clock retakes', () => {
  const rig = createShutterRig();
  const frame = (tag) => ({ worldTime: tag, subjects: { raceNumber: { legible: false }, windmillBlades: { complete: false } } });

  const first = fireShutter(rig, 'world', frame(1));
  assert.equal(first.ok, true);
  assert.equal(first.squeezedOut, null);

  const retake = fireShutter(rig, 'world', frame(2));
  assert.equal(retake.ok, true);
  assert.equal(retake.squeezedOut.sequence, 1);
  assert.equal(rig.slots.world.worldTime, 2);
  assert.equal(rig.actuations, 2);

  const third = fireShutter(rig, 'local', frame(3));
  assert.equal(third.ok, false);
  assert.equal(third.reason, 'shutter-exhausted');
  assert.equal(scoreComposite(rig).exposures.length, 1);
});

test('photo challenge scores recognizable subjects after the boundary sweeps the lens', () => {
  const world = prepareWorld(createPhotoChallengeScenario());
  world.running = true;
  const runUntil = (target) => { while (world.worldTime < target) stepWorld(world, 1 / 60); };

  runUntil(3.0);
  const number = raceNumberVisibility(world);
  assert.equal(number.lit, true);
  assert.equal(number.inLens, true);
  const firstShot = fireCompositeShutter(world, 'world');
  assert.equal(firstShot.ok, true);
  assert.equal(firstShot.exposure.subjects.raceNumber.legible, true);
  assert.equal(bladeAlignment(world).complete, false);

  runUntil(4.8);
  const secondShot = fireCompositeShutter(world, 'local');
  assert.equal(secondShot.ok, true);
  assert.equal(secondShot.exposure.subjects.windmillBlades.complete, true);
  assert.equal(secondShot.exposure.subjects.raceNumber.legible, false);

  runUntil(6.2);
  const status = photoChallengeStatus(world);
  assert.equal(status.actuations, 2);
  assert.equal(status.score, 2);
  assert.deepEqual(status.recognizable, ['赛车编号', '风车完整叶片']);
  assert.equal(status.scored, true);
  const scored = world.events.find((event) => event.type === 'photo-scored');
  assert.ok(scored);
  assert.match(scored.message, /2\/2/);
});

test('number light is obscured outside its brief local-time window', () => {
  const world = prepareWorld(createPhotoChallengeScenario());
  world.running = true;
  while (world.worldTime < 5.5) stepWorld(world, 1 / 60);
  const visibility = raceNumberVisibility(world);
  assert.equal(visibility.lit, false);
  const shot = fireCompositeShutter(world, 'world');
  assert.equal(shot.exposure.subjects.raceNumber.legible, false);
  assert.equal(photoChallengeStatus(world).numberLegible, false);
});

test('same-clock retake squeezes the number exposure out of the composite', () => {
  const world = prepareWorld(createPhotoChallengeScenario());
  world.running = true;
  const runUntil = (target) => { while (world.worldTime < target) stepWorld(world, 1 / 60); };

  runUntil(3.0);
  fireCompositeShutter(world, 'world');
  runUntil(4.8);
  const retake = fireCompositeShutter(world, 'world');
  assert.equal(retake.ok, true);
  assert.ok(retake.squeezedOut);

  const status = photoChallengeStatus(world);
  assert.equal(status.actuations, 2);
  assert.equal(status.numberLegible, false);
  assert.equal(status.bladesComplete, true);
  assert.equal(status.score, 1);

  const third = fireCompositeShutter(world, 'local');
  assert.equal(third.ok, false);
  assert.equal(third.reason, 'shutter-exhausted');
  assert.ok(world.events.some((event) => event.type === 'shutter-denied'));
});
