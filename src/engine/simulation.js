import {
  integrateLine,
  rateAt,
  combineRates,
  activeFields,
  distance,
  pointAtLine,
  EPS,
} from './time.js';
import { advanceCountdown, advanceCooldown } from './clock.js';
import { validateTicketAt } from './verify.js';

let eventSequence = 0;

export function prepareWorld(world) {
  world.worldTime = 0;
  world.running = false;
  world.events = [];
  world.ledger = [];
  world.domainMode = world.domainMode ?? 'split';
  world.domainGroups = world.domainGroups ?? [];
  world.gateRuntime = {};
  eventSequence = 0;

  for (const field of world.fields ?? []) {
    field.enabled = field.enabled !== false;
  }

  for (const actor of world.actors ?? []) {
    actor.startPosition = { x: actor.x, y: actor.y };
    actor.localTime = 0;
    actor.distanceTraveled = 0;
    actor.routeState = actor.routeState ?? { pointIndex: 0, distance: 0 };
    actor.checkpointState = actor.checkpointState ?? {};
    actor.blocked = false;
    actor.arrived = false;
    actor.routeCompleted = false;
    actor.manualControl = false;
    actor.boardedFerryId = null;
    actor.segments = [];
    if (actor.motion) actor.motion.enabled = true;
    if (actor.ticket) {
      actor.ticket.status = 'issued';
      delete actor.ticket.acceptedLocal;
      delete actor.ticket.rejectedLocal;
    }
    for (const timer of actor.timers ?? []) {
      timer.remaining = timer.remaining ?? (timer.initial ?? 0) - (timer.elapsedBefore ?? 0);
    }
    for (const cooldown of actor.cooldowns ?? []) {
      cooldown.remaining = cooldown.duration ?? cooldown.remaining;
    }
  }

  for (const gate of world.gates ?? []) {
    world.gateRuntime[gate.id] = { fired: {} };
  }

  return world;
}

export function clockSnapshot(world) {
  return Object.fromEntries((world.actors ?? []).map((actor) => [actor.id, actor.localTime]));
}

export function addEvent(world, type, message, actorId = null, data = {}) {
  const event = {
    id: `evt_${Date.now().toString(36)}_${(eventSequence += 1)}`,
    seq: eventSequence,
    worldTime: world.worldTime,
    type,
    message,
    actorId,
    localTime: actorId ? world.actors.find((actor) => actor.id === actorId)?.localTime ?? null : null,
    clocks: clockSnapshot(world),
    ...data,
  };
  world.events.push(event);
  return event;
}

function attachedRouteMotion(world, actor) {
  const carrier = world.actors.find((item) => item.id === actor.attachTo);
  if (!carrier?.motion?.points) return null;
  const offset = actor.offset ?? { x: 0, y: 0 };
  return {
    kind: 'route',
    points: carrier.motion.points.map((point) => ({ x: point.x + offset.x, y: point.y + offset.y })),
    speed: carrier.motion.speed,
    attachedTo: carrier.id,
  };
}

function recordSegment(world, actor, segment) {
  const enriched = { ...segment, actorId: actor.id, actorName: actor.name };
  actor.segments.push(enriched);
  world.ledger.push(enriched);

  const timerEvents = [];
  for (const timer of actor.timers ?? []) {
    const result = advanceCountdown(timer, segment.localSeconds);
    if (result.expired) {
      timerEvents.push(addEvent(
        world,
        'timer-expired',
        `${actor.name} 的「${timer.label}」在对象本地钟 ${segment.endLocal.toFixed(2)}s 到期`,
        actor.id,
        { timerId: timer.id, remaining: 0, segmentId: segment.id },
      ));
    }
  }

  for (const cooldown of actor.cooldowns ?? []) {
    const result = advanceCooldown(cooldown, segment.worldSeconds, segment.localSeconds);
    if (result.expired) {
      timerEvents.push(addEvent(
        world,
        'cooldown-ready',
        `${actor.name} 的「${cooldown.label}」冷却完成（${cooldown.clock === 'world' ? '世界钟' : '对象本地钟'}）`,
        actor.id,
        { cooldownId: cooldown.id, clock: cooldown.clock },
      ));
    }
  }

  return timerEvents;
}

function stationarySegment(world, actor, dtWorld) {
  const active = activeFields(world.fields, actor);
  const synthesis = combineRates(active, world.policy);
  const segment = {
    id: `seg_static_${Math.random().toString(36).slice(2, 10)}`,
    startWorld: world.worldTime - dtWorld,
    endWorld: world.worldTime,
    worldSeconds: dtWorld,
    startLocal: actor.localTime,
    endLocal: actor.localTime + dtWorld * synthesis.rate,
    localSeconds: dtWorld * synthesis.rate,
    rate: synthesis.rate,
    policy: world.policy,
    rule: synthesis.rule,
    fieldIds: active.map((field) => field.id),
    fieldNames: active.map((field) => field.name),
    factors: synthesis.factors,
    from: { x: actor.x, y: actor.y },
    to: { x: actor.x, y: actor.y },
    length: 0,
  };
  actor.localTime = segment.endLocal;
  recordSegment(world, actor, segment);
}

function advanceRouteActor(world, actor, dtWorld, motionOverride = null) {
  const motion = motionOverride ?? actor.motion;
  if (!motion?.points || motion.points.length < 2 || !(motion.speed > 0)) {
    stationarySegment(world, actor, dtWorld);
    return;
  }

  actor.routeState = actor.routeState ?? { pointIndex: 0, distance: 0 };
  const state = actor.routeState;
  let budget = dtWorld;
  const stepStartWorld = world.worldTime - dtWorld;
  let movedWorld = 0;

  while (budget > EPS && state.pointIndex < motion.points.length - 1) {
    const segmentIndex = state.pointIndex;
    const p0 = motion.points[segmentIndex];
    const p1 = motion.points[segmentIndex + 1];
    const segmentLength = distance(p0, p1);
    if (segmentLength < EPS) {
      state.pointIndex += 1;
      state.distance = 0;
      continue;
    }

    const along = state.distance;
    const available = segmentLength - along;
    const travelDistance = Math.min(motion.speed * budget, available);
    const travelWorld = travelDistance / motion.speed;
    const a = pointAtLine(p0, p1, along / segmentLength);
    const b = pointAtLine(p0, p1, (along + travelDistance) / segmentLength);
    const result = integrateLine(a, b, travelWorld, world.fields, world.policy, {
      worldTime: stepStartWorld + movedWorld,
      localTime: actor.localTime,
    });

    for (const segment of result.segments) recordSegment(world, actor, segment);
    actor.localTime = result.endLocal;
    actor.x = b.x;
    actor.y = b.y;
    actor.distanceTraveled = (actor.distanceTraveled ?? 0) + travelDistance;
    state.distance += travelDistance;
    budget -= travelWorld;
    movedWorld += travelWorld;

    if (state.distance >= segmentLength - EPS) {
      state.pointIndex += 1;
      state.distance = 0;
    }
    if (travelDistance <= EPS) break;
  }

  if (budget > EPS) stationarySegment(world, actor, budget);

  if (state.pointIndex >= motion.points.length - 1) {
    actor.routeCompleted = true;
    actor.x = motion.points[motion.points.length - 1].x;
    actor.y = motion.points[motion.points.length - 1].y;
  }

  for (const checkpoint of actor.checkpoints ?? []) {
    const key = checkpoint.label;
    if ((actor.distanceTraveled ?? 0) + EPS >= checkpoint.distance && !actor.checkpointState[key]) {
      actor.checkpointState[key] = true;
      addEvent(world, 'checkpoint', `${actor.name} 到达标记：${checkpoint.label}`, actor.id, {
        distance: actor.distanceTraveled,
      });
    }
  }

  detectGates(world, actor);
}

function advanceManualActor(world, actor, dtWorld) {
  stationarySegment(world, actor, dtWorld);
  detectGates(world, actor);
}

export function stepWorld(world, frameDtSeconds) {
  if (!world.running) return [];
  const dt = Math.min(Math.max(frameDtSeconds, 0), 0.1) * (world.timeScale ?? 1);
  if (dt <= EPS) return [];
  world.worldTime += dt;

  const eventsBefore = world.events.length;
  for (const actor of world.actors ?? []) {
    if (actor.blocked) continue;
    if (actor.manualControl) {
      advanceManualActor(world, actor, dt);
    } else if (actor.motion?.kind === 'route' && actor.motion.enabled !== false) {
      advanceRouteActor(world, actor, dt);
    } else if (actor.attachTo) {
      advanceRouteActor(world, actor, dt, attachedRouteMotion(world, actor));
    } else {
      advanceManualActor(world, actor, dt);
    }
  }
  return world.events.slice(eventsBefore);
}

export function evaluateGate(world, gate, actor, options = {}) {
  const runtime = world.gateRuntime[gate.id] ??= { fired: {} };
  const ticketCheck = actor.ticket ? validateTicketAt(actor.ticket, actor.localTime) : { ok: false, reason: '对象没有车票' };

  if (gate.kind === 'boarding') {
    const ferry = world.actors.find((item) => item.id === actor.attachTo);
    if (ferry) {
      if (ferry.boardingUsed) {
        const event = addEvent(
          world,
          'boarding-denied',
          `登车闸拒绝 ${actor.name}：${ferry.name} 只准登车一次，本次渡车名额已占用`,
          actor.id,
          { gateId: gate.id, ferryId: ferry.id, boardingUsed: true, manual: options.manual === true },
        );
        return { ok: false, event, reason: 'ferry-already-boarded' };
      }
      if (!ticketCheck.ok) {
        const event = addEvent(world, 'gate-deny', `登车闸拒绝 ${actor.name}：${ticketCheck.reason}`, actor.id, {
          gateId: gate.id,
          ticketCheck,
        });
        return { ok: false, event, reason: ticketCheck.reason };
      }
      ferry.boardingUsed = true;
      actor.boardedFerryId = ferry.id;
      actor.ticket.status = 'boarded';
      const event = addEvent(
        world,
        'boarding-pass',
        `登车闸放行 ${actor.name}：已登上 ${ferry.name}；W=${world.worldTime.toFixed(2)}s，τ=${actor.localTime.toFixed(2)}s`,
        actor.id,
        { gateId: gate.id, ferryId: ferry.id, ticketCheck },
      );
      return { ok: true, event, reason: 'boarding-ok' };
    }
  }

  if (gate.kind === 'exit') {
    if (!ticketCheck.ok) {
      actor.blocked = true;
      if (actor.motion) actor.motion.enabled = false;
      if (actor.ticket) {
        actor.ticket.status = 'rejected';
        actor.ticket.rejectedLocal = actor.localTime;
      }
      const event = addEvent(
        world,
        'gate-deny',
        `${gate.name} 拒绝 ${actor.name}：${ticketCheck.reason}；W=${world.worldTime.toFixed(2)}s，τ=${actor.localTime.toFixed(2)}s`,
        actor.id,
        { gateId: gate.id, ticketCheck },
      );
      return { ok: false, event, reason: ticketCheck.reason };
    }

    actor.arrived = true;
    actor.destination = gate.destination;
    if (actor.ticket) {
      actor.ticket.status = 'accepted';
      actor.ticket.acceptedLocal = actor.localTime;
    }
    const event = addEvent(
      world,
      'gate-pass',
      `${gate.name} 放行 ${actor.name}，去向「${gate.destination}」；W=${world.worldTime.toFixed(2)}s，τ=${actor.localTime.toFixed(2)}s`,
      actor.id,
      { gateId: gate.id, destination: gate.destination, ticketCheck },
    );
    return { ok: true, event, reason: 'exit-ok' };
  }

  const event = addEvent(world, 'gate-unknown', `闸机 ${gate.name} 未处理`, actor.id, { gateId: gate.id });
  return { ok: false, event, reason: 'unknown-gate' };
}

function detectGates(world, actor) {
  if (actor.type !== 'person') return;
  for (const gate of world.gates ?? []) {
    const runtime = world.gateRuntime[gate.id] ??= { fired: {} };
    if (runtime.fired[actor.id]) continue;
    const followsScriptedRoute = actor.motion?.kind === 'route' || Boolean(actor.attachTo);
    if (gate.kind === 'exit' && followsScriptedRoute && actor.routeCompleted !== true) continue;
    if (distance(actor, gate) <= gate.radius) {
      runtime.fired[actor.id] = true;
      evaluateGate(world, gate, actor);
    }
  }
}

export function requestGate(world, gateId, actorId) {
  const gate = world.gates.find((item) => item.id === gateId);
  const actor = world.actors.find((item) => item.id === actorId);
  if (!gate || !actor) return null;
  return evaluateGate(world, gate, actor, { manual: true });
}

export function mergeTimeDomains(world, fieldIds, policy = world.policy) {
  const group = {
    id: `dg_${Date.now().toString(36)}`,
    name: `合并时域 · ${fieldIds.length} 个场`,
    fieldIds: [...fieldIds],
    policy,
    mergedAt: world.worldTime,
  };
  world.domainGroups.push(group);
  world.domainMode = 'merged';
  addEvent(world, 'domain-merge', `已合并时域：${fieldIds.join('、')}，合成规则 ${policy}`, null, { groupId: group.id });
  return group;
}

export function splitTimeDomains(world, groupId = null) {
  const removed = groupId ? world.domainGroups.filter((group) => group.id === groupId) : [...world.domainGroups];
  world.domainGroups = groupId ? world.domainGroups.filter((group) => group.id !== groupId) : [];
  world.domainMode = world.domainGroups.length > 0 ? 'merged' : 'split';
  addEvent(world, 'domain-split', `已拆开 ${removed.length} 个时域组，字段恢复独立来源记账`, null, { removed });
  return removed;
}

export function addMarker(world, message, actorId = null) {
  return addEvent(world, 'manual-marker', message || '手动事件标记', actorId, { manual: true });
}

export function eventsOrderedByReference(world, actorId) {
  return [...world.events].sort((a, b) => {
    const aClock = a.clocks?.[actorId] ?? a.worldTime;
    const bClock = b.clocks?.[actorId] ?? b.worldTime;
    if (approxNumber(aClock, bClock)) return a.seq - b.seq;
    return aClock - bClock;
  });
}

function approxNumber(a, b) {
  return Math.abs(a - b) < 1e-9;
}
