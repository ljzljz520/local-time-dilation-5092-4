import { rateAt } from '../engine/time.js';
import { SCENARIO_OPTIONS, createScenarioById, createEditableFerryCopy } from '../engine/scenarios.js';
import {
  prepareWorld,
  stepWorld,
  requestGate,
  addMarker,
  mergeTimeDomains,
  splitTimeDomains,
  fireCompositeShutter,
} from '../engine/simulation.js';
import { runAllChecks, computeChangeExplanation } from '../engine/verify.js';
import { renderScene, bindSceneInteractions } from './scene.js';
import {
  objectsPanelHTML,
  eventsPanelHTML,
  verifyPanelHTML,
  editorPanelHTML,
  ledgerHTML,
  traceCompareHTML,
  changeReportHTML,
  experimentHTML,
} from './panels.js';

const COPY_STORAGE_KEY = 'world-clock-lab:ferry-editable-copy:v1';
const $ = (id) => document.getElementById(id);

const svg = $('scene');
const uiState = { selection: null, draft: null };

let world = null;
let selected = { type: 'actor', id: 'rider' };
let referenceActorId = 'rider';
let verificationReport = runAllChecks();
let lastFrameTime = performance.now();
let lastLiveRender = 0;
let lastEventCount = -1;
let simulationAccumulator = 0;
const FIXED_STEP_SECONDS = 1 / 60;
let saveTimer = null;
let toastTimer = null;

function toast(message) {
  let node = document.querySelector('.toast');
  if (!node) {
    node = document.createElement('div');
    node.className = 'toast';
    document.body.appendChild(node);
  }
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), 3200);
}

function applyCopyConfig(target, config) {
  if (!config || typeof config !== 'object') return;
  if (Array.isArray(config.fields) && config.fields.length > 0) target.fields = config.fields;
  if (config.policy === 'dominant' || config.policy === 'multiply') target.policy = config.policy;
  for (const override of config.actors ?? []) {
    const actor = target.actors.find((item) => item.id === override.id);
    if (!actor) continue;
    if (Number.isFinite(override.x)) actor.x = override.x;
    if (Number.isFinite(override.y)) actor.y = override.y;
    if (actor.ticket && Number.isFinite(override.ticketValid)) actor.ticket.validForLocal = override.ticketValid;
    if (actor.motion && Number.isFinite(override.speed)) actor.motion.speed = override.speed;
  }
}

function loadEditableCopyWorld() {
  const copy = createEditableFerryCopy();
  try {
    const raw = localStorage.getItem(COPY_STORAGE_KEY);
    if (raw) applyCopyConfig(copy, JSON.parse(raw));
  } catch (error) {
    console.warn('无法读取副本配置，使用基线副本', error);
  }
  prepareWorld(copy);
  return copy;
}

function saveCopyConfig() {
  if (!world || world.id !== 'ferry-room-editable-copy') return;
  const config = {
    policy: world.policy,
    fields: structuredClone(world.fields),
    actors: world.actors.map((actor) => ({
      id: actor.id,
      x: actor.x,
      y: actor.y,
      ticketValid: actor.ticket?.validForLocal,
      speed: actor.motion?.speed ?? world.actors.find((carrier) => carrier.id === actor.attachTo)?.motion?.speed,
    })),
  };
  try {
    localStorage.setItem(COPY_STORAGE_KEY, JSON.stringify(config));
    $('saveStatus').textContent = `副本输入已保存 · ${new Date().toLocaleTimeString()}`;
  } catch (error) {
    $('saveStatus').textContent = '副本保存失败：浏览器存储不可用';
  }
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveCopyConfig, 220);
}

function getExplanation() {
  if (world?.id === 'ferry-room-editable-copy' && world.baseline) {
    return computeChangeExplanation(world.baseline, world);
  }
  return null;
}

function renderScenarioTabs() {
  $('scenarioTabs').innerHTML = SCENARIO_OPTIONS.map((option) => `
    <button type="button" class="scenario-tab ${world.id === option.id ? 'active' : ''}" data-scenario="${option.id}">
      ${option.label}
    </button>
  `).join('');
}

function renderObjectsPanel() {
  $('objectsPanel').innerHTML = objectsPanelHTML(world, selected);
}

function renderEventsPanel() {
  $('eventsPanel').innerHTML = eventsPanelHTML(world, referenceActorId);
  lastEventCount = world.events.length;
}

function renderEditorPanel() {
  $('editorPanel').innerHTML = editorPanelHTML(world, selected, getExplanation());
}

function renderStaticPanels() {
  renderObjectsPanel();
  renderEventsPanel();
  $('verifyPanel').innerHTML = verifyPanelHTML(verificationReport);
  renderEditorPanel();
  $('ledgerTable').innerHTML = ledgerHTML(world);
  $('experimentPanel').innerHTML = experimentHTML();
  $('traceCompare').innerHTML = traceCompareHTML(world);
  $('changeReport').innerHTML = changeReportHTML(getExplanation());
}

function renderLivePanels() {
  renderObjectsPanel();
  $('ledgerTable').innerHTML = ledgerHTML(world);
  $('traceCompare').innerHTML = traceCompareHTML(world);
  $('changeReport').innerHTML = changeReportHTML(getExplanation());
  if (world.events.length !== lastEventCount) renderEventsPanel();
}

function updateHud() {
  $('worldClock').textContent = `${world.worldTime.toFixed(2)}s`;
  const selectedActor = selected?.type === 'actor'
    ? world.actors.find((actor) => actor.id === selected.id)
    : world.actors.find((actor) => actor.id === referenceActorId);
  if (selectedActor) {
    const rate = rateAt(selectedActor, world.fields, world.policy);
    $('selectedLocalClock').textContent = `${selectedActor.localTime.toFixed(2)}s · r=${rate.toFixed(2)}`;
  } else {
    $('selectedLocalClock').textContent = '—';
  }
  $('playBtn').textContent = world.running ? '⏸ 暂停' : '▶ 开始';
  const speedSelect = $('speedSelect');
  if (speedSelect && String(speedSelect.value) !== String(world.timeScale ?? 1)) {
    speedSelect.value = String(world.timeScale ?? 1);
  }
  document.querySelectorAll('#policySwitch button').forEach((button) => {
    button.classList.toggle('active', button.dataset.policy === world.policy);
  });
  $('scenarioTitle').textContent = world.title;
  $('scenarioSubtitle').textContent = world.subtitle ?? '';
}

function selectSelection(type, id) {
  selected = type ? { type, id } : null;
  uiState.selection = selected;
  renderObjectsPanel();
  renderEditorPanel();
}

function loadScenario(id, options = {}) {
  if (id === 'ferry-room-editable-copy') {
    world = loadEditableCopyWorld();
  } else {
    world = createScenarioById(id);
    prepareWorld(world);
  }
  world.running = options.autoplay === true;
  simulationAccumulator = 0;
  const firstPerson = world.actors.find((actor) => actor.type === 'person') ?? world.actors[0];
  selected = firstPerson ? { type: 'actor', id: firstPerson.id } : null;
  uiState.selection = selected;
  referenceActorId = firstPerson?.id ?? world.actors[0]?.id ?? null;
  lastEventCount = -1;
  renderScenarioTabs();
  renderStaticPanels();
  updateHud();
  if (options.toast) toast(options.toast);
}

function togglePlay() {
  world.running = !world.running;
  lastFrameTime = performance.now();
  updateHud();
}

function singleStep() {
  world.running = false;
  stepWorld(world, 1 / 60);
  renderLivePanels();
  updateHud();
}

function resetCurrentScenario() {
  const id = world.id;
  if (id === 'ferry-room-editable-copy') {
    world = loadEditableCopyWorld();
  } else {
    world = createScenarioById(id);
    prepareWorld(world);
  }
  world.running = false;
  simulationAccumulator = 0;
  const firstPerson = world.actors.find((actor) => actor.type === 'person') ?? world.actors[0];
  selected = firstPerson ? { type: 'actor', id: firstPerson.id } : null;
  uiState.selection = selected;
  referenceActorId = firstPerson?.id ?? world.actors[0]?.id ?? null;
  renderScenarioTabs();
  renderStaticPanels();
  updateHud();
  toast('场景已重置为初始状态');
}

function createFieldFromRect(rect) {
  const palette = ['#8b5cf6', '#06b6d4', '#f97316', '#22c55e', '#ec4899'];
  const id = `field_${Date.now().toString(36)}`;
  const field = {
    id,
    name: `新减速区 ${world.fields.length + 1}`,
    shape: 'rect',
    x: rect.x,
    y: rect.y,
    w: rect.w,
    h: rect.h,
    rate: 0.5,
    color: palette[world.fields.length % palette.length],
  };
  world.fields.push(field);
  selectSelection('field', id);
  renderEditorPanel();
  scheduleSave();
  toast(`已拉出减速区：${field.name}，默认 0.50×；可在右侧改倍率`);
}

function bindStaticControls() {
  $('playBtn').addEventListener('click', togglePlay);
  $('stepBtn').addEventListener('click', singleStep);
  $('resetBtn').addEventListener('click', resetCurrentScenario);
  $('speedSelect').addEventListener('change', (event) => {
    world.timeScale = Number(event.target.value);
    toast(`模拟速度 ${world.timeScale}×`);
  });

  document.querySelectorAll('#policySwitch button').forEach((button) => {
    button.addEventListener('click', () => {
      world.policy = button.dataset.policy;
      addMarker(world, `切换重叠合成规则为「${button.textContent}」`, selected?.type === 'actor' ? selected.id : referenceActorId);
      renderEventsPanel();
      renderLivePanels();
      updateHud();
      toast(world.policy === 'multiply' ? '已切换：重叠倍率按区间相乘' : '已切换：最慢时域主导覆盖');
    });
  });

  $('panelTabs').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-panel]');
    if (!button) return;
    document.querySelectorAll('#panelTabs button').forEach((item) => item.classList.toggle('active', item === button));
    document.querySelectorAll('.panel').forEach((panel) => {
      panel.classList.toggle('active', panel.dataset.panel === button.dataset.panel);
    });
  });

  $('scenarioTabs').addEventListener('click', (event) => {
    const button = event.target.closest('[data-scenario]');
    if (!button) return;
    loadScenario(button.dataset.scenario, {
      autoplay: button.dataset.scenario !== 'ferry-room-editable-copy',
      toast: `已切换到 ${button.textContent.trim()}`,
    });
  });

  $('mergeDomainsBtn').addEventListener('click', () => {
    const ids = world.fields.map((field) => field.id);
    if (ids.length === 0) return toast('当前场景没有可合并的时间场');
    mergeTimeDomains(world, ids, world.policy);
    renderEventsPanel();
    toast(`已合并 ${ids.length} 个时域，来源字段仍保留`);
  });

  $('splitDomainsBtn').addEventListener('click', () => {
    splitTimeDomains(world);
    renderEventsPanel();
    toast('时域组已拆开，恢复独立来源记账');
  });

  $('markerBtn').addEventListener('click', () => {
    const actorId = selected?.type === 'actor' ? selected.id : referenceActorId;
    addMarker(world, '手动事件标记：记录当前世界时刻与对象本地钟', actorId);
    renderEventsPanel();
    toast('已标记事件，可在“事件判票”按对象本地钟排序');
  });

  $('addZoneBtn').addEventListener('click', () => {
    toast('在场景空白处按住鼠标或手指并拖动，拉出一个矩形减速区');
  });

  $('copyBtn').addEventListener('click', () => {
    loadScenario('ferry-room-editable-copy', { autoplay: true, toast: '已打开双区传送房可编辑副本，修改会自动保存' });
  });

  $('clearLedgerBtn').addEventListener('click', () => {
    world.ledger = [];
    for (const actor of world.actors) actor.segments = [];
    $('ledgerTable').innerHTML = ledgerHTML(world);
  });

  $('eventsPanel').addEventListener('change', (event) => {
    if (event.target.id === 'referenceSelect') {
      referenceActorId = event.target.value;
      renderEventsPanel();
    }
  });

  $('editorPanel').addEventListener('input', handleEditorInput);
  $('editorPanel').addEventListener('change', handleEditorChange);

  document.addEventListener('click', handleDocumentAction);

  window.addEventListener('keydown', (event) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (event.code === 'Space') {
      event.preventDefault();
      togglePlay();
    }
  });
}

function handleEditorInput(event) {
  const target = event.target;
  const value = Number(target.value);

  if (target.dataset.fieldRate && Number.isFinite(value)) {
    const field = world.fields.find((item) => item.id === target.dataset.fieldRate);
    if (field) {
      field.rate = value;
      const range = document.querySelector(`[data-field-rate-range="${field.id}"]`);
      if (range && Number(range.value) !== value) range.value = Math.min(2, value);
      scheduleSave();
    }
  }

  if (target.dataset.fieldRateRange && Number.isFinite(value)) {
    const field = world.fields.find((item) => item.id === target.dataset.fieldRateRange);
    if (field) {
      field.rate = value;
      const number = document.querySelector(`[data-field-rate="${field.id}"]`);
      if (number) number.value = value;
      scheduleSave();
    }
  }

  if (target.dataset.ticketValid && Number.isFinite(value)) {
    const actor = world.actors.find((item) => item.id === target.dataset.ticketValid);
    if (actor?.ticket) {
      actor.ticket.validForLocal = value;
      scheduleSave();
    }
  }

  if (target.dataset.actorSpeed && Number.isFinite(value)) {
    const actor = world.actors.find((item) => item.id === target.dataset.actorSpeed);
    if (actor?.motion) {
      actor.motion.speed = value;
      scheduleSave();
    }
  }
}

function handleEditorChange(event) {
  const target = event.target;
  if (target.dataset.fieldName) {
    const field = world.fields.find((item) => item.id === target.dataset.fieldName);
    if (field) field.name = target.value.trim() || field.name;
    scheduleSave();
    renderEditorPanel();
  }
  if (target.dataset.fieldRate || target.dataset.ticketValid || target.dataset.actorSpeed) {
    scheduleSave();
    renderEditorPanel();
    renderLivePanels();
  }
}

function handleDocumentAction(event) {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;

  if (action === 'select-actor') {
    selectSelection('actor', button.dataset.actorId);
  } else if (action === 'select-field') {
    selectSelection('field', button.dataset.fieldId);
  } else if (action === 'repeat-board') {
    const result = requestGate(world, 'g_board', 'rider');
    if (result?.ok) toast('登车闸再次判票：放行（若尚未占用）');
    else toast(result?.event?.message ?? '登车判票失败');
    renderEventsPanel();
    renderObjectsPanel();
  } else if (action === 'mark-actor') {
    const actorId = button.dataset.actorId;
    addMarker(world, `手动标记 ${world.actors.find((a) => a.id === actorId)?.name ?? '对象'} 的当前变化`, actorId);
    renderEventsPanel();
  } else if (action === 'fire-shutter') {
    const result = fireCompositeShutter(world, button.dataset.clock);
    if (!result) return;
    if (!result.ok) {
      toast('两次快门已用完，无法再次曝光；可重置场景重拍');
    } else if (result.squeezedOut) {
      toast(`同一时钟槽位：新底片挤掉了第 ${result.squeezedOut.sequence} 次曝光`);
    } else {
      toast('快门已曝光，底片进入合成槽位');
    }
    renderEventsPanel();
    renderLivePanels();
    updateHud();
  } else if (action === 'run-checks') {
    verificationReport = runAllChecks();
    $('verifyPanel').innerHTML = verifyPanelHTML(verificationReport);
    $('experimentPanel').innerHTML = experimentHTML();
    toast(verificationReport.passed ? '全部独立断言通过' : '有断言未通过，请查看核验台');
  } else if (action === 'delete-field') {
    const id = button.dataset.fieldId;
    world.fields = world.fields.filter((field) => field.id !== id);
    if (selected?.type === 'field' && selected.id === id) selected = null;
    uiState.selection = selected;
    renderEditorPanel();
    renderLivePanels();
    scheduleSave();
    toast('时间场已删除，区间映射将按剩余场重算');
  } else if (action === 'add-zone') {
    toast('在场景空白处按住并拖动，即可拉出减速区');
  } else if (action === 'copy-open') {
    loadScenario('ferry-room-editable-copy', { autoplay: true, toast: '已创建或打开可编辑副本' });
  } else if (action === 'reset-copy') {
    localStorage.removeItem(COPY_STORAGE_KEY);
    loadScenario('ferry-room-editable-copy', { autoplay: false, toast: '副本已恢复为双区传送房基线' });
  }
}

function isScriptedRunComplete() {
  const scripted = (world.actors ?? []).filter((actor) =>
    (actor.motion?.kind === 'route' || actor.attachTo) && !actor.manualControl);
  if (scripted.length === 0) return false;
  return scripted.every((actor) => actor.routeCompleted === true || actor.blocked === true || actor.arrived === true);
}

function startRenderLoop() {
  function frame(now) {
    const frameDt = Math.min(0.1, Math.max(0, (now - lastFrameTime) / 1000));
    lastFrameTime = now;
    if (world.running) {
      simulationAccumulator += frameDt;
      let fixedSteps = 0;
      while (simulationAccumulator >= FIXED_STEP_SECONDS && fixedSteps < 6) {
        stepWorld(world, FIXED_STEP_SECONDS);
        simulationAccumulator -= FIXED_STEP_SECONDS;
        fixedSteps += 1;
        if (world.autoPause && isScriptedRunComplete()) {
          world.running = false;
          simulationAccumulator = 0;
          toast('脚本行程结束并自动暂停；可用重置重播，或切换合成规则后重新运行');
          break;
        }
      }
      if (fixedSteps === 6) simulationAccumulator = 0;
    } else {
      simulationAccumulator = 0;
    }
    renderScene(svg, world, uiState);
    updateHud();
    if (now - lastLiveRender > 180) {
      renderLivePanels();
      lastLiveRender = now;
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

bindStaticControls();
bindSceneInteractions(svg, () => ({
  world,
  ui: uiState,
  actions: {
    select: selectSelection,
    createFieldFromRect,
    onEdit: (path) => {
      if (path === 'drag-end') renderEditorPanel();
      else scheduleSave();
    },
  },
}));
loadScenario('ferry-room', { autoplay: true });
startRenderLoop();
