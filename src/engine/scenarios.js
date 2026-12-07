export const POLICIES = [
  {
    id: 'dominant',
    label: '最慢时域主导',
    short: '强者覆盖',
    description: '对象所在的全部时间场中，取最慢倍率；最慢场覆盖较快场。',
  },
  {
    id: 'multiply',
    label: '可叠加倍率按进入区间组合',
    short: '区间乘积叠加',
    description: '沿移动路线按场边界切分世界区间，每个区间内把有效倍率相乘。',
  },
];

function ferryScenario() {
  return {
    id: 'ferry-room',
    title: '双时间区传送房 · 一次登车渡车',
    subtitle: '同一条屏幕 x(t) 轨迹，两种本地钟',
    editable: false,
    room: { x: 0, y: 0, w: 88, h: 44 },
    policy: 'dominant',
    timeScale: 2,
    autoPause: true,
    domainMode: 'split',
    domainGroups: [],
    fields: [
      {
        id: 'f_carriage_slow',
        name: '车厢慢时场',
        shape: 'rect',
        x: 12,
        y: 16,
        w: 64,
        h: 12,
        rate: 0.5,
        color: '#8b5cf6',
        role: 'slow-carriage-corridor',
      },
      {
        id: 'f_platform_standard',
        name: '站台标准时域',
        shape: 'rect',
        x: 12,
        y: 30,
        w: 64,
        h: 10,
        rate: 1,
        color: '#38bdf8',
        role: 'standard-platform',
      },
    ],
    gates: [
      {
        id: 'g_board',
        name: '慢区边缘登车闸',
        kind: 'boarding',
        x: 12,
        y: 20.8,
        radius: 2.4,
        labelPlacement: 'left',
        destination: 'ferry-carriage',
      },
      {
        id: 'g_car_exit',
        name: '车厢传送闸',
        kind: 'exit',
        x: 78,
        y: 20.8,
        radius: 2.5,
        labelPlacement: 'right',
        destination: '双区传送房·出口',
      },
      {
        id: 'g_platform_exit',
        name: '站台传送闸',
        kind: 'exit',
        x: 78,
        y: 35,
        radius: 2.5,
        labelPlacement: 'right',
        destination: '双区传送房·出口',
      },
    ],
    actors: [
      {
        id: 'ferry',
        type: 'vehicle',
        name: '单程渡车',
        x: 12,
        y: 22,
        radius: 2.6,
        color: '#f59e0b',
        motion: {
          kind: 'route',
          points: [
            { x: 12, y: 22 },
            { x: 76, y: 22 },
          ],
          speed: 4,
        },
        routeState: { pointIndex: 0, distance: 0 },
        boardingUsed: false,
        capacity: 1,
        localTime: 0,
        timers: [],
        cooldowns: [],
      },
      {
        id: 'rider',
        type: 'person',
        name: '渡客 · 林时',
        x: 12,
        y: 20.8,
        radius: 1.5,
        color: '#34d399',
        attachTo: 'ferry',
        offset: { x: 0, y: -1.2 },
        ticket: { id: 'T-CAR-12', validForLocal: 12, status: 'issued' },
        boardedFerryId: null,
        localTime: 0,
        timers: [],
        cooldowns: [],
        checkpoints: [{ distance: 32, label: '慢区中段 · x=44' }],
        checkpointState: {},
      },
      {
        id: 'runner',
        type: 'person',
        name: '跑者 · 周同',
        x: 12,
        y: 35,
        radius: 1.5,
        color: '#f472b6',
        motion: {
          kind: 'route',
          points: [
            { x: 12, y: 35 },
            { x: 76, y: 35 },
          ],
          speed: 4,
        },
        routeState: { pointIndex: 0, distance: 0 },
        ticket: { id: 'T-PLAT-12', validForLocal: 12, status: 'issued' },
        localTime: 0,
        timers: [],
        cooldowns: [],
        checkpoints: [{ distance: 32, label: '站台中段 · x=44' }],
        checkpointState: {},
      },
    ],
    events: [],
    ledger: [],
  };
}

function overlapScenario() {
  return {
    id: 'overlap-roundtrip',
    title: '重叠慢区 · 半程计时器往返',
    subtitle: '两个 0.5 慢区部分重合；叠加与覆盖分别记账',
    editable: true,
    room: { x: -4, y: -2, w: 18, h: 14 },
    policy: 'multiply',
    timeScale: 1,
    autoPause: true,
    domainMode: 'split',
    domainGroups: [],
    fields: [
      {
        id: 'zone_a',
        name: '慢区甲',
        shape: 'rect',
        x: 0,
        y: 0,
        w: 6,
        h: 8,
        rate: 0.5,
        color: '#8b5cf6',
      },
      {
        id: 'zone_b',
        name: '慢区乙',
        shape: 'rect',
        x: 4,
        y: 0,
        w: 6,
        h: 8,
        rate: 0.5,
        color: '#06b6d4',
      },
    ],
    gates: [],
    actors: [
      {
        id: 'probe',
        type: 'probe',
        name: '半程计时探针',
        x: 1,
        y: 4,
        radius: 1.1,
        color: '#a3e635',
        motion: {
          kind: 'route',
          points: [
            { x: 1, y: 4 },
            { x: 8, y: 4 },
            { x: 1, y: 4 },
          ],
          speed: 1,
        },
        routeState: { pointIndex: 0, distance: 0 },
        localTime: 0,
        timers: [
          {
            id: 'half-timer',
            label: '已走半程计时器',
            initial: 16,
            elapsedBefore: 8,
            remaining: 8,
            unit: 'local-second',
          },
        ],
        cooldowns: [
          { id: 'cd-local', label: '动作冷却·本地钟', duration: 6, remaining: 6, clock: 'local' },
          { id: 'cd-world', label: '动作冷却·世界钟', duration: 10, remaining: 10, clock: 'world' },
        ],
        checkpoints: [],
        checkpointState: {},
      },
    ],
    events: [],
    ledger: [],
  };
}

function practiceScenario() {
  return {
    id: 'practice-segment',
    title: '练习场景 · 先穿慢区再进重叠',
    subtitle: '按进入区间逐段手算本地倒计时',
    editable: true,
    room: { x: -3, y: -1, w: 12, h: 10 },
    policy: 'multiply',
    timeScale: 1,
    autoPause: true,
    domainMode: 'split',
    domainGroups: [],
    fields: [
      {
        id: 'practice_a',
        name: '练习慢区甲',
        shape: 'rect',
        x: 0,
        y: 0,
        w: 4,
        h: 6,
        rate: 0.5,
        color: '#8b5cf6',
      },
      {
        id: 'practice_b',
        name: '练习慢区乙',
        shape: 'rect',
        x: 3,
        y: 0,
        w: 4,
        h: 6,
        rate: 0.5,
        color: '#06b6d4',
      },
    ],
    gates: [],
    actors: [
      {
        id: 'practice_runner',
        type: 'person',
        name: '练习对象',
        x: -1,
        y: 3,
        radius: 0.9,
        color: '#facc15',
        motion: {
          kind: 'route',
          points: [
            { x: -1, y: 3 },
            { x: 6, y: 3 },
          ],
          speed: 1,
        },
        routeState: { pointIndex: 0, distance: 0 },
        localTime: 0,
        timers: [
          {
            id: 'practice-countdown',
            label: '十秒本地倒计时',
            initial: 10,
            elapsedBefore: 0,
            remaining: 10,
            unit: 'local-second',
          },
        ],
        cooldowns: [],
        checkpoints: [],
        checkpointState: {},
      },
    ],
    events: [],
    ledger: [],
  };
}

function photoChallengeScenario() {
  return {
    id: 'photo-challenge',
    title: '慢区摄影挑战 · 合成快门',
    subtitle: '两次快门定格短暂号码与风车完整叶片；同一时钟会挤掉一张底片',
    editable: false,
    room: { x: -2, y: 0, w: 40, h: 14 },
    policy: 'dominant',
    timeScale: 1,
    autoPause: true,
    domainMode: 'split',
    domainGroups: [],
    fields: [
      {
        id: 'f_lens_slow',
        name: '镜头慢区带',
        shape: 'rect',
        x: 8,
        y: 2,
        w: 10,
        h: 8,
        rate: 0.5,
        color: '#8b5cf6',
        role: 'slow-lens-band',
      },
    ],
    gates: [],
    challenge: {
      kind: 'composite-shutter',
      lensFieldId: 'f_lens_slow',
      racerId: 'racer',
      windmillId: 'windmill',
      numberLight: { onLocal: 2, offLocal: 3 },
      blade: { omega: Math.PI / 2.4, alignEvery: Math.PI / 2, tolerance: 0.12 },
    },
    actors: [
      {
        id: 'racer',
        type: 'vehicle',
        name: '赛车 · 07 号',
        x: 0,
        y: 6,
        radius: 2.2,
        color: '#f97316',
        raceNumber: '07',
        motion: {
          kind: 'route',
          points: [
            { x: 0, y: 6 },
            { x: 36, y: 6 },
          ],
          speed: 3,
        },
        routeState: { pointIndex: 0, distance: 0 },
        localTime: 0,
        timers: [],
        cooldowns: [],
        checkpoints: [{ distance: 18, label: '镜头远边界 · x=18' }],
        checkpointState: {},
      },
      {
        id: 'windmill',
        type: 'windmill',
        name: '慢区风车',
        x: 13,
        y: 6,
        radius: 1.2,
        color: '#38bdf8',
        localTime: 0,
        timers: [],
        cooldowns: [],
        checkpoints: [],
        checkpointState: {},
      },
    ],
    events: [],
    ledger: [],
  };
}

export function createFerryScenario() {
  return ferryScenario();
}

export function createOverlapScenario() {
  return overlapScenario();
}

export function createPracticeScenario() {
  return practiceScenario();
}

export function createPhotoChallengeScenario() {
  return photoChallengeScenario();
}

export function createEditableFerryCopy() {
  const copy = ferryScenario();
  copy.id = 'ferry-room-editable-copy';
  copy.title = '双时间区传送房 · 可编辑副本';
  copy.subtitle = '可拖域、拖角色、改倍率；改动会生成溯源结果';
  copy.editable = true;
  copy.baseScenarioId = 'ferry-room';
  copy.baseline = structuredClone(copy);
  return copy;
}

export function createScenarioById(id) {
  if (id === 'ferry-room') return createFerryScenario();
  if (id === 'overlap-roundtrip') return createOverlapScenario();
  if (id === 'practice-segment') return createPracticeScenario();
  if (id === 'photo-challenge') return createPhotoChallengeScenario();
  if (id === 'ferry-room-editable-copy') return createEditableFerryCopy();
  return createFerryScenario();
}

export const SCENARIO_OPTIONS = [
  { id: 'ferry-room', label: '01 双区传送房 / 渡车判票' },
  { id: 'practice-segment', label: '02 练习：分段手算倒计时' },
  { id: 'overlap-roundtrip', label: '03 重叠场：半程往返与冷却' },
  { id: 'photo-challenge', label: '04 慢区摄影挑战 · 合成快门' },
  { id: 'ferry-room-editable-copy', label: '05 双区传送房 · 可编辑副本' },
];
