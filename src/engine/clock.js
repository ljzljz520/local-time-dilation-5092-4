import { EPS } from './time.js';

export class ReferenceClock {
  constructor(id, name, initial = 0) {
    this.id = id;
    this.name = name;
    this.value = initial;
    this.history = [{ worldTime: 0, localValue: initial, note: 'independent reference initialized' }];
  }

  advance(deltaLocal, worldTime = this.history.at(-1)?.worldTime ?? 0, note = 'segment mapped') {
    if (!Number.isFinite(deltaLocal) || deltaLocal < 0) throw new Error('Clock delta must be a non-negative finite number');
    this.value += deltaLocal;
    this.history.push({ worldTime, localValue: this.value, note });
    return this.value;
  }

  read() {
    return this.value;
  }

  reset(initial = 0) {
    this.value = initial;
    this.history = [{ worldTime: 0, localValue: initial, note: 'reset' }];
    return this;
  }
}

export function advanceCountdown(timer, deltaLocal) {
  const before = timer.remaining;
  timer.remaining = Math.max(0, before - deltaLocal);
  return {
    before,
    after: timer.remaining,
    consumed: Math.min(before, deltaLocal),
    expired: before > EPS && timer.remaining <= EPS,
  };
}

export function advanceCooldown(cooldown, worldDelta, localDelta) {
  const delta = cooldown.clock === 'world' ? worldDelta : localDelta;
  const before = cooldown.remaining;
  cooldown.remaining = Math.max(0, before - delta);
  return {
    before,
    after: cooldown.remaining,
    consumed: Math.min(before, delta),
    expired: before > EPS && cooldown.remaining <= EPS,
    clock: cooldown.clock,
  };
}
