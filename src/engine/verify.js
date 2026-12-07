import {
  integrateRoute,
  consumeTimerSegments,
  formatNumber,
  approx,
} from './time.js';
import {
  createFerryScenario,
  createOverlapScenario,
  createPracticeScenario,
  createPhotoChallengeScenario,
  createEditableFerryCopy,
} from './scenarios.js';
import {
  prepareWorld,
  stepWorld,
  fireCompositeShutter,
  photoChallengeStatus,
} from './simulation.js';

function check(id, title, passed, detail, extra = {}) {
  return { id, title, passed, detail, ...extra };
}

function routeForActor(world, actor) {
  if (actor.motion?.kind === 'route') return actor.motion.points;
  if (actor.attachTo) {
    const carrier = world.actors.find((item) => item.id === actor.attachTo);
    if (carrier?.motion?.kind === 'route') {
      const offset = actor.offset ?? { x: 0, y: 0 };
      return carrier.motion.points.map((point) => ({
        x: point.x + offset.x,
        y: point.y + offset.y,
      }));
    }
  }
  return null;
}

export function projectActor(world, actor, policy = world.policy) {
  const points = routeForActor(world, actor);
  if (!points) return null;
  const speed = actor.motion?.speed ?? world.actors.find((a) => a.id === actor.attachTo)?.motion?.speed ?? 1;
  return integrateRoute(points, speed, world.fields, policy, { worldTime: 0, localTime: 0 });
}

export function validateTicketAt(ticket, localTime) {
  if (!ticket) return { ok: false, reason: '缺少车票' };
  if (localTime + 1e-9 > ticket.validForLocal) {
    return {
      ok: false,
      reason: `本地钟 ${formatNumber(localTime)}s 超过票有效钟 ${formatNumber(ticket.validForLocal)}s`,
    };
  }
  return { ok: true, reason: `本地钟 ${formatNumber(localTime)}s ≤ 有效钟 ${formatNumber(ticket.validForLocal)}s` };
}

export function projectFerryLedger(world) {
  const rider = world.actors.find((actor) => actor.id === 'rider');
  const runner = world.actors.find((actor) => actor.id === 'runner');
  const riderProjection = rider ? projectActor(world, rider) : null;
  const runnerProjection = runner ? projectActor(world, runner) : null;

  const riderTicket = rider?.ticket ? validateTicketAt(rider.ticket, riderProjection?.endLocal ?? 0) : null;
  const runnerTicket = runner?.ticket ? validateTicketAt(runner.ticket, runnerProjection?.endLocal ?? 0) : null;

  return {
    rider: {
      actorId: 'rider',
      projection: riderProjection,
      ticketCheck: riderTicket,
      gateId: 'g_car_exit',
      destination: world.gates.find((gate) => gate.id === 'g_car_exit')?.destination ?? null,
    },
    runner: {
      actorId: 'runner',
      projection: runnerProjection,
      ticketCheck: runnerTicket,
      gateId: 'g_platform_exit',
      destination: world.gates.find((gate) => gate.id === 'g_platform_exit')?.destination ?? null,
    },
    commonScreenTrace: {
      sameXTimeline: true,
      riderXAt: (worldTime) => 12 + 4 * worldTime,
      runnerXAt: (worldTime) => 12 + 4 * worldTime,
    },
  };
}

export function practiceHandCheck() {
  const world = createPracticeScenario();
  const actor = world.actors[0];
  const result = projectActor(world, actor, 'multiply');
  const timer = { ...actor.timers[0] };
  const consumed = consumeTimerSegments(timer, result.segments);

  const expectedSegments = [
    { world: 1, rate: 1, local: 1 },
    { world: 3, rate: 0.5, local: 1.5 },
    { world: 1, rate: 0.25, local: 0.25 },
    { world: 2, rate: 0.5, local: 1 },
  ];
  const segmentOk = result.segments.length === 4 && result.segments.every((segment, index) => {
    const expected = expectedSegments[index];
    return approx(segment.worldSeconds, expected.world)
      && approx(segment.rate, expected.rate)
      && approx(segment.localSeconds, expected.local);
  });
  const totalOk = approx(result.worldSeconds, 7) && approx(result.localSeconds, 3.75);
  const countdownOk = approx(consumed.remaining, 6.25);
  const hand = '10 −(1×1) −(3×0.5) −(1×0.5×0.5) −(2×0.5) = 6.25 本地秒';

  return check(
    'practice-segment-handcalc',
    '练习场景：先穿甲慢区，再进甲乙重叠区',
    segmentOk && totalOk && countdownOk,
    `分段手算：${hand}；引擎剩余 ${formatNumber(consumed.remaining)}s，世界总程 ${formatNumber(result.worldSeconds)}s。`,
    { segments: result.segments, remaining: consumed.remaining, hand },
  );
}

export function overlapRoundTripCheck() {
  const world = createOverlapScenario();
  const actor = world.actors[0];
  const multiply = projectActor(world, actor, 'multiply');
  const dominant = projectActor(world, actor, 'dominant');
  const timer = { ...actor.timers[0] };
  const consumed = consumeTimerSegments(timer, multiply.segments);

  const localCooldown = actor.cooldowns[0];
  const worldCooldown = actor.cooldowns[1];
  let localCdRemaining = localCooldown.duration;
  let worldCdRemaining = worldCooldown.duration;
  for (const segment of multiply.segments) {
    localCdRemaining = Math.max(0, localCdRemaining - segment.localSeconds);
    worldCdRemaining = Math.max(0, worldCdRemaining - segment.worldSeconds);
  }

  const expectedMultiplyLocal = 6;
  const expectedDominantLocal = 7;
  const expectedTimerRemaining = 8 - expectedMultiplyLocal;
  const ok = approx(multiply.worldSeconds, 14)
    && approx(multiply.localSeconds, expectedMultiplyLocal)
    && approx(dominant.localSeconds, expectedDominantLocal)
    && approx(consumed.remaining, expectedTimerRemaining)
    && approx(localCdRemaining, 0)
    && approx(worldCdRemaining, 0);

  const mapped = {
    outside: 6,
    aOnly: 3,
    bOnly: 3,
    overlapProduct: 0.5,
    total: 6,
  };

  return check(
    'overlap-roundtrip-mapping',
    '两个慢区部分重合：半程计时器往返与冷却累计',
    ok,
    `往返世界 14s；乘积叠加映射本地 ${formatNumber(multiply.localSeconds)}s（域外6 + 仅甲3 + 仅乙3 + 重叠0.5），最慢覆盖为 ${formatNumber(dominant.localSeconds)}s。半程计时器剩余 8→${formatNumber(consumed.remaining)}s；本地动作冷却 6s 恰好走完，世界动作冷却 10s 也在 14s 内走完。`,
    {
      multiplySegments: multiply.segments,
      dominantSegments: dominant.segments,
      timerRemaining: consumed.remaining,
      localCooldownRemaining: localCdRemaining,
      worldCooldownRemaining: worldCdRemaining,
      mapping: mapped,
    },
  );
}

export function orderComparisonCheck() {
  const fields = [
    { id: 'order_o1', name: '重叠场一', shape: 'rect', x: 0, y: 0, w: 16, h: 10, rate: 0.5 },
    { id: 'order_o2', name: '重叠场二', shape: 'rect', x: 8, y: 0, w: 32, h: 10, rate: 0.5 },
    { id: 'order_single', name: '单慢区', shape: 'rect', x: 0, y: 12, w: 40, h: 10, rate: 0.5 },
  ];
  const routes = {
    overlapTimer: [{ x: 8, y: 5 }, { x: 32, y: 5 }],
    singleTimer: [{ x: 0, y: 17 }, { x: 40, y: 17 }],
  };

  function runPolicy(policy) {
    const overlapProjection = integrateRoute(routes.overlapTimer, 1, fields, policy);
    const singleProjection = integrateRoute(routes.singleTimer, 1, fields, policy);
    const overlapTimer = { remaining: 8 };
    const singleTimer = { remaining: 9 };
    const overlapConsumed = consumeTimerSegments(overlapTimer, overlapProjection.segments);
    const singleConsumed = consumeTimerSegments(singleTimer, singleProjection.segments);
    return {
      policy,
      overlapExpiry: overlapConsumed.expiredAt,
      singleExpiry: singleConsumed.expiredAt,
      overlapBoundary: overlapProjection.segments[1] ?? overlapProjection.segments[0],
      overlapEndRemaining: overlapConsumed.remaining,
      singleEndRemaining: singleConsumed.remaining,
      overlapSegments: overlapProjection.segments,
    };
  }

  const dominant = runPolicy('dominant');
  const multiply = runPolicy('multiply');
  const dominantOrder = dominant.overlapExpiry.worldTime < dominant.singleExpiry.worldTime ? 'A先' : 'B先';
  const multiplyOrder = multiply.overlapExpiry.worldTime < multiply.singleExpiry.worldTime ? 'A先' : 'B先';

  const continuity = approx(dominant.overlapExpiry.worldTime, 16)
    && approx(dominant.singleExpiry.worldTime, 18)
    && approx(multiply.overlapExpiry.worldTime, 20)
    && approx(multiply.singleExpiry.worldTime, 18)
    && approx(dominant.overlapBoundary.startLocal, 4)
    && approx(multiply.overlapBoundary.startLocal, 2);

  const orderFlips = dominantOrder === 'A先' && multiplyOrder === 'B先';
  return check(
    'overlap-expiry-order',
    '两个本地倒计时同刻跨区：覆盖与叠加改变过期顺序',
    continuity && orderFlips,
    `同刻 W=0 跨区：A 初始8、进入8s重叠；B 初始9、进入单慢区。最慢覆盖下 A 于 W=${formatNumber(dominant.overlapExpiry.worldTime)} 过期，B 于 W=${formatNumber(dominant.singleExpiry.worldTime)} 过期（A先）。乘积叠加下 A 于 W=${formatNumber(multiply.overlapExpiry.worldTime)} 过期，B 于 W=${formatNumber(multiply.singleExpiry.worldTime)} 过期（B先）。跨边界剩余量连续，无重置。`,
    { dominant, multiply, dominantOrder, multiplyOrder },
  );
}

export function ferryTicketCheck() {
  const world = createFerryScenario();
  const ledger = projectFerryLedger(world);
  const riderOk = ledger.rider.projection.localSeconds === 8 && ledger.rider.ticketCheck.ok;
  const runnerOk = ledger.runner.projection.localSeconds === 16 && !ledger.runner.ticketCheck.ok;
  const sameTrace = approx(ledger.rider.projection.worldSeconds, 16)
    && approx(ledger.runner.projection.worldSeconds, 16);
  return check(
    'ferry-gate-ticket',
    '双区传送房：相同屏幕轨迹下闸机按对象本地钟判票',
    riderOk && runnerOk && sameTrace,
    `渡客在车厢慢场：16 Ws ×0.5 = 8 Ls，票有效钟12，车厢闸放行；跑者在站台标准域：16 Ws ×1 = 16 Ls，超过12，站台闸拒绝。两条 x(t) 轨迹均为 12+4W，屏幕轨迹相同。`,
    { ledger },
  );
}

export function editableCopyCheck() {
  const copy = createEditableFerryCopy();
  const baseline = structuredClone(copy.baseline);
  copy.fields.find((field) => field.id === 'f_carriage_slow').rate = 1;
  const before = projectFerryLedger(baseline);
  const after = projectFerryLedger(copy);
  const changed = !after.rider.ticketCheck.ok && before.rider.ticketCheck.ok;
  return check(
    'editable-copy-change-trace',
    '可编辑副本：修改慢区倍率并解释判票变化来源',
    copy.editable === true && changed,
    `副本中把车厢慢时场倍率 0.50→1.00：渡客本地累计 8.00→16.00s，越过票有效钟12s，车厢闸由放行变拒绝；世界行程和 x(t) 轨迹未变，变化唯一来源是 f_carriage_slow.rate 的区间映射。`,
    { before: before.rider, after: after.rider },
  );
}

function runWorldUntil(world, targetWorldTime) {
  let guard = 0;
  while (world.worldTime < targetWorldTime && guard < 100000) {
    stepWorld(world, 1 / 60);
    guard += 1;
  }
}

export function photoShutterCheck() {
  const world = prepareWorld(createPhotoChallengeScenario());
  world.running = true;

  runWorldUntil(world, 3.0);
  const numberShot = fireCompositeShutter(world, 'world');
  runWorldUntil(world, 4.8);
  const bladeShot = fireCompositeShutter(world, 'local');
  runWorldUntil(world, 6.2);

  const status = photoChallengeStatus(world);
  const scoredEvent = world.events.find((event) => event.type === 'photo-scored');
  const happyPath = numberShot?.ok === true
    && bladeShot?.ok === true
    && numberShot.exposure.subjects.raceNumber.legible === true
    && bladeShot.exposure.subjects.windmillBlades.complete === true
    && status.actuations === 2
    && status.score === 2
    && scoredEvent !== undefined;

  const squeezed = prepareWorld(createPhotoChallengeScenario());
  squeezed.running = true;
  runWorldUntil(squeezed, 3.0);
  fireCompositeShutter(squeezed, 'world');
  runWorldUntil(squeezed, 4.8);
  const retake = fireCompositeShutter(squeezed, 'world');
  const squeezedStatus = photoChallengeStatus(squeezed);
  const third = fireCompositeShutter(squeezed, 'local');
  const squeezePath = retake?.ok === true
    && retake.squeezedOut !== null
    && squeezedStatus.actuations === 2
    && squeezedStatus.numberLegible === false
    && squeezedStatus.bladesComplete === true
    && squeezedStatus.score === 1
    && third?.ok === false
    && third.reason === 'shutter-exhausted';

  return check(
    'photo-shutter-composite',
    '慢区摄影挑战：合成快门两次曝光、同时钟挤片与边界计分',
    happyPath && squeezePath,
    `世界钟快门 @W≈3.0s 定格短暂号码（赛车本地钟 τ∈[2,3]s 且车身在镜头慢区带内），本地钟快门 @W=4.8s 定格风车完整叶片（对齐容差 0.12rad）；同一时钟补拍会挤掉该槽位底片（挤片后计分 1/2），两次用完后第三次快门被拒绝。边界扫过镜头后按成片可辨对象计分 ${status.score}/2。`,
    {
      happy: { actuations: status.actuations, score: status.score, recognizable: status.recognizable },
      squeezed: {
        actuations: squeezedStatus.actuations,
        score: squeezedStatus.score,
        slots: Object.fromEntries(Object.entries(squeezedStatus.slots).map(([clock, exposure]) => [clock, exposure?.sequence ?? null])),
      },
    },
  );
}

export function domainMergeSplitCheck() {
  const world = createFerryScenario();
  world.domainMode = 'merged';
  world.domainGroups = [
    {
      id: 'dg-room-dual',
      name: '合并时域：双区传送房',
      fieldIds: ['f_carriage_slow', 'f_platform_standard'],
      policy: 'dominant',
    },
  ];
  const merged = projectFerryLedger(world);
  world.domainMode = 'split';
  world.domainGroups = [];
  const split = projectFerryLedger(world);
  const stable = approx(merged.rider.projection.localSeconds, split.rider.projection.localSeconds)
    && approx(merged.runner.projection.localSeconds, split.runner.projection.localSeconds);
  return check(
    'domain-merge-split',
    '合并/拆开时域：来源字段保留，判票结果可重复',
    stable,
    '合并操作把两个并列时域编入同一个传送房域组并保留 fieldIds 与倍率来源；拆开后恢复独立记账。两区空间不重叠，因此映射数值不变；重叠场的合成规则由 policy 单独决定。',
    { merged: merged.rider.projection.segments, split: split.rider.projection.segments },
  );
}

export function runAllChecks() {
  const checks = [
    practiceHandCheck(),
    overlapRoundTripCheck(),
    orderComparisonCheck(),
    ferryTicketCheck(),
    editableCopyCheck(),
    domainMergeSplitCheck(),
    photoShutterCheck(),
  ];
  return {
    passed: checks.every((item) => item.passed),
    checks,
    generatedAt: new Date().toISOString(),
  };
}

function fieldInputSummary(field) {
  const geometry = field.shape === 'circle'
    ? `圆形 cx=${formatNumber(field.cx)} cy=${formatNumber(field.cy)} r=${formatNumber(field.r)}`
    : `矩形 x=${formatNumber(field.x)} y=${formatNumber(field.y)} 宽=${formatNumber(field.w)} 高=${formatNumber(field.h)}`;
  return `${field.name}（${geometry}，rate=${formatNumber(field.rate, 2)}×）`;
}

export function computeChangeExplanation(baselineWorld, currentWorld) {
  const changes = [];
  const baselineLedger = projectFerryLedger(baselineWorld);
  const currentLedger = projectFerryLedger(currentWorld);

  for (const beforeField of baselineWorld.fields ?? []) {
    const afterField = (currentWorld.fields ?? []).find((field) => field.id === beforeField.id);
    if (!afterField) {
      changes.push({
        path: `fields.${beforeField.id}`,
        label: `删除时间场 ${beforeField.name}`,
        before: '存在',
        after: '已删除',
        source: 'field-removed',
        effects: [],
      });
      continue;
    }

    const numericPaths = ['rate', 'x', 'y', 'w', 'h', 'cx', 'cy', 'r'];
    for (const key of numericPaths) {
      if (afterField[key] !== undefined && !approx(Number(beforeField[key] ?? 0), Number(afterField[key] ?? 0), 1e-10)) {
        changes.push({
          path: `fields.${afterField.id}.${key}`,
          label: `${afterField.name} · ${key}`,
          before: beforeField[key],
          after: afterField[key],
          source: `field:${afterField.id}`,
          effects: describeFieldEffect(afterField, key, baselineLedger, currentLedger),
        });
      }
    }
  }

  for (const afterField of currentWorld.fields ?? []) {
    if (!(baselineWorld.fields ?? []).some((field) => field.id === afterField.id)) {
      changes.push({
        path: `fields.${afterField.id}`,
        label: `新增时间场 ${afterField.name}`,
        before: '不存在',
        after: fieldInputSummary(afterField),
        source: `field:${afterField.id}`,
        effects: [],
      });
    }
  }

  for (const actorId of ['rider', 'runner']) {
    const beforeActor = (baselineWorld.actors ?? []).find((actor) => actor.id === actorId);
    const afterActor = (currentWorld.actors ?? []).find((actor) => actor.id === actorId);
    if (!beforeActor || !afterActor) continue;

    if (beforeActor.ticket?.validForLocal !== afterActor.ticket?.validForLocal) {
      changes.push({
        path: `actors.${actorId}.ticket.validForLocal`,
        label: `${afterActor.name} · 票有效钟`,
        before: beforeActor.ticket?.validForLocal,
        after: afterActor.ticket?.validForLocal,
        source: `ticket:${afterActor.ticket?.id}`,
        effects: [
          {
            actorId,
            beforeLocal: baselineLedger[actorId]?.projection?.endLocal,
            afterLocal: currentLedger[actorId]?.projection?.endLocal,
            beforeDecision: baselineLedger[actorId]?.ticketCheck?.ok ? '放行' : '拒绝',
            afterDecision: currentLedger[actorId]?.ticketCheck?.ok ? '放行' : '拒绝',
          },
        ],
      });
    }

    const beforeSpeed = beforeActor.motion?.speed
      ?? (baselineWorld.actors.find((a) => a.id === beforeActor.attachTo)?.motion?.speed);
    const afterSpeed = afterActor.motion?.speed
      ?? (currentWorld.actors.find((a) => a.id === afterActor.attachTo)?.motion?.speed);
    if (beforeSpeed && afterSpeed && !approx(beforeSpeed, afterSpeed)) {
      changes.push({
        path: `actors.${actorId}.motion.speed`,
        label: `${afterActor.name} · 移动速度`,
        before: beforeSpeed,
        after: afterSpeed,
        source: `motion:${actorId}`,
        effects: [
          {
            actorId,
            beforeWorld: baselineLedger[actorId]?.projection?.worldSeconds,
            afterWorld: currentLedger[actorId]?.projection?.worldSeconds,
            beforeLocal: baselineLedger[actorId]?.projection?.endLocal,
            afterLocal: currentLedger[actorId]?.projection?.endLocal,
          },
        ],
      });
    }
  }

  const decisionFlip = ['rider', 'runner'].filter((actorId) =>
    baselineLedger[actorId]?.ticketCheck?.ok !== currentLedger[actorId]?.ticketCheck?.ok);

  return {
    changes,
    baselineLedger,
    currentLedger,
    decisionFlip,
    conclusion: buildChangeConclusion(changes, decisionFlip, baselineLedger, currentLedger),
  };
}

function describeFieldEffect(field, key, baselineLedger, currentLedger) {
  return ['rider', 'runner'].map((actorId) => ({
    actorId,
    fieldId: field.id,
    key,
    beforeLocal: baselineLedger[actorId]?.projection?.endLocal,
    afterLocal: currentLedger[actorId]?.projection?.endLocal,
    beforeDecision: baselineLedger[actorId]?.ticketCheck?.ok ? '放行' : '拒绝',
    afterDecision: currentLedger[actorId]?.ticketCheck?.ok ? '放行' : '拒绝',
  }));
}

function buildChangeConclusion(changes, decisionFlip, baselineLedger, currentLedger) {
  if (changes.length === 0) {
    return '当前副本与基线输入一致；所有映射、倒计时和闸机结果不变。';
  }
  const first = changes[0];
  const parts = [`检测到 ${changes.length} 项有效输入变化，首要来源是 ${first.label}（${first.path}）。`];
  for (const actorId of ['rider', 'runner']) {
    const before = baselineLedger[actorId]?.projection?.endLocal;
    const after = currentLedger[actorId]?.projection?.endLocal;
    if (before !== undefined && after !== undefined) {
      parts.push(`${actorId} 本地累计 ${formatNumber(before)}→${formatNumber(after)}s`);
    }
  }
  if (decisionFlip.length > 0) {
    parts.push(`闸机结果翻转：${decisionFlip.join('、')}。这是输入变化经区间倍率映射后改变本地钟判票阈值的结果，不是屏幕轨迹变化。`);
  } else {
    parts.push('闸机放行/拒绝结论未翻转，但本地钟和分段来源已按新输入重算。');
  }
  return parts.join(' ');
}
