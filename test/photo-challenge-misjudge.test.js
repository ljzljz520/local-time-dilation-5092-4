import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPhotoChallengeScenario } from '../src/engine/scenarios.js';
import {
  prepareWorld,
  stepWorld,
  fireCompositeShutter,
  photoChallengeStatus,
  bladeAlignment,
} from '../src/engine/simulation.js';

// 容易误判的操作：号码到手后，在风车已转位的时刻用同一时钟补拍。
// 结果：新底片挤掉世界钟槽位里的号码底片，而叶片因转位不完整，成片 0/2。
test('风车已转位：同一时钟补拍挤掉号码底片且叶片不完整', () => {
  const world = prepareWorld(createPhotoChallengeScenario());
  world.running = true;
  const runUntil = (target) => { while (world.worldTime < target) stepWorld(world, 1 / 60); };

  runUntil(3.0);
  const first = fireCompositeShutter(world, 'world');
  assert.equal(first.ok, true);
  assert.equal(first.exposure.subjects.raceNumber.legible, true);

  runUntil(4.55);
  assert.equal(bladeAlignment(world).complete, false);
  const retake = fireCompositeShutter(world, 'world');
  assert.equal(retake.ok, true);
  assert.ok(retake.squeezedOut);
  assert.equal(retake.squeezedOut.sequence, 1);
  assert.equal(retake.exposure.subjects.windmillBlades.complete, false);
  assert.equal(retake.exposure.subjects.raceNumber.legible, false);

  const status = photoChallengeStatus(world);
  assert.equal(status.actuations, 2);
  assert.equal(status.numberLegible, false);
  assert.equal(status.bladesComplete, false);
  assert.equal(status.score, 0);
  assert.deepEqual(status.obscured, ['赛车编号', '风车完整叶片']);

  const third = fireCompositeShutter(world, 'local');
  assert.equal(third.ok, false);
  assert.equal(third.reason, 'shutter-exhausted');

  const messages = world.events.map((event) => event.message).join('\n');
  assert.match(messages, /挤掉第 1 张底片/);
  assert.match(messages, /风车已转位/);
});
