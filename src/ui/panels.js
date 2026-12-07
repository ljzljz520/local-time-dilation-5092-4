import { formatNumber, rateAt } from '../engine/time.js';
import {
  runAllChecks,
  orderComparisonCheck,
  overlapRoundTripCheck,
  practiceHandCheck,
  ferryTicketCheck,
  projectFerryLedger,
  projectActor,
} from '../engine/verify.js';
import { eventsOrderedByReference, photoChallengeStatus } from '../engine/simulation.js';

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function clockText(value, digits = 2) {
  return Number.isFinite(value) ? formatNumber(value, digits) : '—';
}

function projectionFormula(projection) {
  const segments = projection?.segments ?? [];
  if (!segments.length) {
    return `共 ${clockText(projection?.worldSeconds)} Ws，累计 ${clockText(projection?.localSeconds)} Ls`;
  }
  const terms = segments.map((segment) => `${clockText(segment.worldSeconds)}W × ${formatNumber(segment.rate, 2)}`);
  return `${terms.join(' + ')} = ${clockText(projection.localSeconds)} Ls`;
}

function actualGatePhrase(actor, projection, ticketCheck) {
  if (actor?.ticket?.status === 'accepted') {
    return `实际闸机已放行 @ τ ${clockText(actor.ticket.acceptedLocal ?? actor.localTime)}s，去向「${actor.destination ?? '出口'}」`;
  }
  if (actor?.ticket?.status === 'rejected') {
    return `实际闸机已拒绝 @ τ ${clockText(actor.ticket.rejectedLocal ?? actor.localTime)}s，对象被拦截`;
  }
  const projectedLocal = clockText(projection?.endLocal ?? actor?.localTime);
  return ticketCheck?.ok
    ? `当前投影判票放行（τ=${projectedLocal}s）`
    : `当前投影判票拒绝（τ=${projectedLocal}s）`;
}

function ticketStatus(actor) {
  if (!actor.ticket) return '<span class="pill">无票</span>';
  const ticket = actor.ticket;
  if (ticket.status === 'accepted') {
    return `<span class="pill good">票 ${escapeHtml(ticket.id)} · 闸机已放行 @ τ ${clockText(ticket.acceptedLocal ?? actor.localTime)}s</span>`;
  }
  if (ticket.status === 'rejected') {
    return `<span class="pill bad">票 ${escapeHtml(ticket.id)} · 闸机已拒绝 @ τ ${clockText(ticket.rejectedLocal ?? actor.localTime)}s</span>`;
  }
  const ok = actor.localTime + 1e-9 <= ticket.validForLocal;
  return `<span class="pill ${ok ? 'good' : 'bad'}">票 ${escapeHtml(ticket.id)} · 有效钟 ${clockText(ticket.validForLocal)}s · ${ok ? '未过期' : '已过期'}</span>`;
}

export function objectsPanelHTML(world, selection) {
  const cards = (world.actors ?? []).map((actor) => {
    const selected = selection?.type === 'actor' && selection.id === actor.id;
    const rate = rateAt(actor, world.fields, world.policy);
    const timers = (actor.timers ?? []).map((timer) => `
      <div class="mini-row">
        <span>${escapeHtml(timer.label)}</span>
        <code>${clockText(timer.remaining)} / ${clockText(timer.initial)}s</code>
      </div>`).join('');
    const cooldowns = (actor.cooldowns ?? []).map((cd) => `
      <div class="mini-row">
        <span>${escapeHtml(cd.label)} <small>(${cd.clock === 'world' ? '世界钟' : '本地钟'})</small></span>
        <code>${clockText(cd.remaining)} / ${clockText(cd.duration)}s</code>
      </div>`).join('');
    const actions = [];
    if (actor.id === 'rider' && world.id === 'ferry-room') {
      actions.push(`<button class="btn tiny" type="button" data-action="repeat-board">再次尝试登车</button>`);
    }
    actions.push(`<button class="btn tiny" type="button" data-action="mark-actor" data-actor-id="${actor.id}">标记该对象</button>`);
    return `
      <article class="object-card ${selected ? 'selected' : ''}" data-object-id="${actor.id}">
        <div class="object-head">
          <span class="object-dot" style="background:${actor.color};color:${actor.color}"></span>
          <h4>${escapeHtml(actor.name)}</h4>
          <button class="btn tiny" type="button" data-action="select-actor" data-actor-id="${actor.id}">${selected ? '已选中' : '选择'}</button>
        </div>
        <div class="metric-grid">
          <div class="metric"><span>独立本地钟 τ</span><strong>${clockText(actor.localTime)} s</strong></div>
          <div class="metric"><span>当前合成倍率</span><strong>${rate.toFixed(3)}×</strong></div>
          <div class="metric"><span>世界坐标 x / y</span><strong>${clockText(actor.x, 1)} / ${clockText(actor.y, 1)}</strong></div>
          <div class="metric"><span>状态</span><strong>${actor.blocked ? '闸机拦截' : actor.arrived ? '已到达' : world.running ? '运行中' : '已暂停'}</strong></div>
        </div>
        <div class="mini-list">
          ${ticketStatus(actor)}
          ${timers}
          ${cooldowns}
          ${actor.boardedFerryId ? `<div class="mini-row"><span>登车记录</span><code>${escapeHtml(actor.boardedFerryId)}</code></div>` : ''}
          ${actor.destination ? `<div class="mini-row"><span>去向</span><code>${escapeHtml(actor.destination)}</code></div>` : ''}
        </div>
        <div class="object-actions">${actions.join('')}</div>
      </article>`;
  }).join('');

  return `
    <div class="editor-note" style="margin-top:0;margin-bottom:10px">
      每个对象都有独立本地钟累加器；跨时间场时保留剩余时长，只按当前区间合成倍率继续扣减。
    </div>
    ${cards || '<div class="empty">场景中没有对象。</div>'}
  `;
}

export function eventsPanelHTML(world, referenceActorId) {
  const options = (world.actors ?? []).map((actor) =>
    `<option value="${actor.id}" ${actor.id === referenceActorId ? 'selected' : ''}>${escapeHtml(actor.name)} 的本地钟</option>`).join('');
  const ordered = eventsOrderedByReference(world, referenceActorId);
  const cards = ordered.map((event) => {
    const local = event.clocks?.[referenceActorId];
    const typeClass = event.type.includes('denied') || event.type === 'gate-deny' ? 'deny' : event.type.includes('pass') ? 'pass' : '';
    return `
      <article class="event-card card event-card-inner">
        <div class="event-top">
          <span class="event-type ${typeClass}">${escapeHtml(event.type)}</span>
          <span class="event-times">W ${clockText(event.worldTime)}s · τ参照 ${clockText(local)}s</span>
        </div>
        <div class="event-message">${escapeHtml(event.message)}</div>
      </article>`;
  }).join('');

  return `
    <label class="inline-select reference-select" style="display:block">事件排序参照
      <select id="referenceSelect" data-action="reference-select">${options}</select>
    </label>
    <div class="event-list">
      ${cards || '<div class="empty">还没有事件。<br>点击“开始”运行渡车判票，或用“标记当前时刻”记录世界时刻与所有对象本地时刻。</div>'}
    </div>
  `;
}

function checkCardHTML(check) {
  const icon = check.passed ? '✓' : '×';
  const details = JSON.stringify({
    id: check.id,
    title: check.title,
    detail: check.detail,
    ...Object.fromEntries(Object.entries(check).filter(([key]) => !['id', 'title', 'passed', 'detail'].includes(key))),
  }, null, 2);
  return `
    <article class="check-card ${check.passed ? 'pass' : 'fail'}">
      <div class="check-icon">${icon}</div>
      <div class="check-body">
        <h4>${escapeHtml(check.title)}</h4>
        <p>${escapeHtml(check.detail)}</p>
        <details class="check-details"><summary>查看可查来源 / 数据</summary><pre>${escapeHtml(details)}</pre></details>
      </div>
    </article>`;
}

export function verifyPanelHTML(report) {
  return `
    <div class="check-card ${report.passed ? 'pass' : 'fail'}" style="margin-bottom:12px">
      <div class="check-icon">${report.passed ? '✓' : '×'}</div>
      <div class="check-body">
        <h4>${report.passed ? `${report.checks.length} 组独立断言全部通过` : '存在失败断言'}</h4>
        <p>同一套纯函数同时被浏览器核验台与 <code>npm test</code>（node:test）调用；练习场景的区域慢时计算有独立断言。</p>
      </div>
    </div>
    <button class="btn" type="button" data-action="run-checks" style="width:100%;margin-bottom:12px">重新运行全部断言</button>
    ${report.checks.map(checkCardHTML).join('')}
  `;
}

export function editorPanelHTML(world, selection, explanation) {
  const editable = world.editable === true;
  const fields = (world.fields ?? []).map((field) => {
    const selected = selection?.type === 'field' && selection.id === field.id;
    return `
      <div class="field-edit ${selected ? 'selected' : ''}" data-field-editor="${field.id}">
        <div class="field-edit-head">
          <span class="field-color" style="background:${field.color}"></span>
          <input type="text" value="${escapeHtml(field.name)}" data-field-name="${field.id}" ${editable ? '' : 'disabled'} aria-label="时间场名称" />
          <button class="btn tiny" type="button" data-action="select-field" data-field-id="${field.id}">选择</button>
          <button class="btn tiny danger" type="button" data-action="delete-field" data-field-id="${field.id}" ${editable ? '' : 'disabled'}>删除</button>
        </div>
        <div class="form-row">
          <label>倍率 rate</label>
          <input type="number" min="0" max="3" step="0.05" value="${field.rate}" data-field-rate="${field.id}" ${editable ? '' : 'disabled'} />
        </div>
        <input type="range" min="0" max="2" step="0.01" value="${Math.min(2, field.rate)}" data-field-rate-range="${field.id}" ${editable ? '' : 'disabled'} aria-label="倍率滑块" />
        <p class="editor-note">${field.shape === 'circle' ? `圆心 (${clockText(field.cx, 1)}, ${clockText(field.cy, 1)})，半径 ${clockText(field.r, 1)}m` : `矩形 x=${clockText(field.x, 1)}，y=${clockText(field.y, 1)}，宽=${clockText(field.w, 1)}，高=${clockText(field.h, 1)}m`}；可直接在视图拖动。</p>
      </div>`;
  }).join('');

  const tickets = (world.actors ?? []).filter((actor) => actor.ticket).map((actor) => `
    <div class="form-row">
      <label>${escapeHtml(actor.name)}票钟</label>
      <input type="number" min="0" max="100" step="0.5" value="${actor.ticket.validForLocal}" data-ticket-valid="${actor.id}" ${editable ? '' : 'disabled'} />
    </div>`).join('');

  const speeds = (world.actors ?? []).filter((actor) => actor.motion?.speed).map((actor) => `
    <div class="form-row">
      <label>${escapeHtml(actor.name)}速度</label>
      <input type="number" min="0.1" max="20" step="0.1" value="${actor.motion.speed}" data-actor-speed="${actor.id}" ${editable ? '' : 'disabled'} />
    </div>`).join('');

  return `
    <div class="editor-block">
      <h4>${editable ? '可编辑副本输入' : '原样例为只读'}</h4>
      <p class="editor-note" style="margin-top:0">
        ${editable
          ? '修改倍率、票有效钟或速度后，场景会立即重算区间映射；下方溯源卡解释变化来自哪个输入。拖动空白处可拉出减速区，拖动角色可改变位置。'
          : '这是第一份固定样例。点击顶部“创建/打开可编辑副本”后，可修改一个有效输入并查看判票变化来源。'}
      </p>
      ${editable ? `<div class="editor-actions">
        <button class="btn accent" type="button" data-action="add-zone">＋ 拉出减速区</button>
        <button class="btn danger" type="button" data-action="reset-copy">恢复副本基线</button>
      </div>` : `<div class="editor-actions"><button class="btn accent" type="button" data-action="copy-open">创建可编辑副本</button></div>`}
    </div>
    <div class="editor-block">
      <h4>时间场</h4>
      <div class="field-edit-list">${fields || '<p class="editor-note">暂无时间场。</p>'}</div>
    </div>
    ${tickets ? `<div class="editor-block"><h4>车票有效本地钟</h4>${tickets}</div>` : ''}
    ${speeds ? `<div class="editor-block"><h4>轨迹速度（世界坐标单位 / W秒）</h4>${speeds}</div>` : ''}
    ${explanation ? `<div class="editor-block"><h4>输入变更溯源</h4><p class="editor-note">${escapeHtml(explanation.conclusion)}</p>
      ${explanation.changes.length ? `<ul class="mini-list" style="margin-top:8px">${explanation.changes.map((change) => `<li class="mini-row"><span class="change-path">${escapeHtml(change.path)}</span><code>${escapeHtml(String(change.before))} → ${escapeHtml(String(change.after))}</code></li>`).join('')}</ul>` : '<p class="editor-note">当前与基线一致。</p>'}
    </div>` : ''}
  `;
}

function aggregateSegments(segments) {
  const aggregated = [];
  for (const segment of segments ?? []) {
    const signature = `${segment.rate.toFixed(9)}|${(segment.fieldIds ?? []).join(',')}|${segment.policy ?? ''}`;
    const last = aggregated.at(-1);
    const contiguous = last && last.signature === signature
      && Math.abs(last.endWorld - segment.startWorld) < 1e-4;
    if (contiguous) {
      last.endWorld = segment.endWorld;
      last.worldSeconds += segment.worldSeconds;
      last.localSeconds += segment.localSeconds;
      last.endLocal = segment.endLocal;
      last.to = segment.to;
      continue;
    }
    aggregated.push({ ...segment, signature });
  }
  return aggregated;
}

export function ledgerHTML(world) {
  const rows = [];
  for (const actor of world.actors ?? []) {
    for (const segment of aggregateSegments(actor.segments)) {
      const sources = (segment.factors ?? []).map((factor) =>
        `<span class="source-tag" style="border-color:${factor.rate < 1 ? 'rgba(167,139,250,.45)' : 'rgba(56,189,248,.35)'};color:${factor.rate < 1 ? '#ddd6fe' : '#bae6fd'}">${escapeHtml(factor.name)} ${formatNumber(factor.rate, 2)}×</span>`).join('');
      rows.push(`
        <tr>
          <td>${escapeHtml(actor.name)}</td>
          <td>${clockText(segment.startWorld)}→${clockText(segment.endWorld)}</td>
          <td>${clockText(segment.worldSeconds)}</td>
          <td>${clockText(segment.localSeconds)}</td>
          <td>${segment.rate.toFixed(3)}</td>
          <td><span class="source-tags">${sources || '域外 1.00×'}</span></td>
        </tr>`);
    }
  }

  return `
    <table>
      <thead><tr><th>对象</th><th>世界区间 W(s)</th><th>WΔ</th><th>本地 Δτ</th><th>合成 r</th><th>倍率来源 / 规则</th></tr></thead>
      <tbody>${rows.join('') || `<tr><td colspan="6" class="empty">运行场景后，每个按场边界切出的区间都会在这里记录世界时长、本地时长和倍率来源。</td></tr>`}</tbody>
    </table>
  `;
}

export function photoChallengeHTML(world) {
  const status = photoChallengeStatus(world);
  if (!status) return '';
  const exhausted = status.actuations >= status.maxActuations;
  const slotRow = (clock, label) => {
    const exposure = status.slots[clock];
    if (!exposure) {
      return `<div class="mini-row"><span>${label}底片槽</span><code>空</code></div>`;
    }
    const number = exposure.subjects.raceNumber.legible ? '号码可辨' : '光号被遮';
    const blades = exposure.subjects.windmillBlades.complete ? '叶片完整' : '风车已转位';
    return `<div class="mini-row"><span>${label}底片 · 第${exposure.sequence}次 @ W=${clockText(exposure.worldTime)}s</span><code>${number} · ${blades}</code></div>`;
  };
  const found = status.recognizable.length > 0 ? ` · ${escapeHtml(status.recognizable.join('、'))}` : '';
  return `
    <div class="trace-box photo-challenge">
      <h4>慢区摄影挑战 · 合成快门交接</h4>
      <p class="editor-note" style="margin-top:0">两次快门（已用 ${status.actuations}/${status.maxActuations}）要分别定格短暂出现的赛车编号与风车完整叶片；每个时钟只有一个底片槽位，选同一时钟再拍会挤掉该槽位已有底片。赛车扫过镜头慢区带远边界后，按成片可辨对象计分。</p>
      <div class="editor-actions">
        <button class="btn accent" type="button" data-action="fire-shutter" data-clock="world" ${exhausted ? 'disabled' : ''}>世界钟快门</button>
        <button class="btn accent" type="button" data-action="fire-shutter" data-clock="local" ${exhausted ? 'disabled' : ''}>本地钟快门</button>
      </div>
      <div class="mini-list">
        ${slotRow('world', '世界钟')}
        ${slotRow('local', '本地钟')}
        <div class="mini-row"><span>成片可辨对象</span><code>${status.score}/${status.maxScore}${found}${status.scored ? ' · 已计分' : ''}</code></div>
      </div>
    </div>`;
}

export function traceCompareHTML(world) {
  if (world.id === 'ferry-room' || world.id === 'ferry-room-editable-copy') {
    const ledger = projectFerryLedger(world);
    const rider = ledger.rider;
    const runner = ledger.runner;
    const riderActor = world.actors.find((actor) => actor.id === 'rider');
    const runnerActor = world.actors.find((actor) => actor.id === 'runner');
    const riderFormula = projectionFormula(rider.projection);
    const runnerFormula = projectionFormula(runner.projection);
    const riderThreshold = riderActor?.ticket?.validForLocal ?? 12;
    const runnerThreshold = runnerActor?.ticket?.validForLocal ?? 12;
    return `
      <div class="trace-box">
        <h4>屏幕轨迹相同</h4>
        <div class="trace-value trace-ok">x_rider(t)=x_runner(t)=12+4t</div>
        <p class="editor-note" style="margin-bottom:0">两人世界行程均为 ${clockText(rider.projection.worldSeconds)}s；SVG 中车道平行，x(t) 轨迹完全重合。</p>
      </div>
      <div class="trace-box">
        <h4>渡客（车厢慢场）</h4>
        <div class="trace-value ${rider.ticketCheck.ok ? 'trace-ok' : 'trace-bad'}">τ=${clockText(rider.projection.endLocal)}s · ${rider.ticketCheck.ok ? '闸机放行' : '闸机拒绝'}</div>
        <p class="editor-note" style="margin-bottom:0">${riderFormula}；票有效钟 ${clockText(riderThreshold)}s。</p>
      </div>
      <div class="trace-box">
        <h4>跑者（站台标准域）</h4>
        <div class="trace-value ${runner.ticketCheck.ok ? 'trace-ok' : 'trace-bad'}">τ=${clockText(runner.projection.endLocal)}s · ${runner.ticketCheck.ok ? '闸机放行' : '闸机拒绝'}</div>
        <p class="editor-note" style="margin-bottom:0">${runnerFormula}；票有效钟 ${clockText(runnerThreshold)}s。</p>
      </div>
      <div class="trace-box trace-ownership">
        <h4>从乘员去向反推：这段时间算给了谁</h4>
        <p>两人的屏幕 x(t) 都是 12+4t、世界行程同为 ${clockText(rider.projection.worldSeconds)}W；但林时依附渡车，沿车厢慢时场累计：${riderFormula}；周同沿站台标准域累计：${runnerFormula}。</p>
        <p class="ownership-evidence">闸机与去向证据：林时 — ${escapeHtml(actualGatePhrase(riderActor, rider.projection, rider.ticketCheck))}；周同 — ${escapeHtml(actualGatePhrase(runnerActor, runner.projection, runner.ticketCheck))}。</p>
        <p class="editor-note" style="margin-bottom:0">时间归属不由屏幕位置决定，而由对象所在时域、实际闸机判票和乘员去向反推：同一趟 16W 行程，慢域路径把世界时间折算成较少的对象本地秒，标准域路径则按全额计入。</p>
      </div>`;
  }

  const actor = world.actors?.[0];
  if (!actor) return '<div class="trace-box"><h4>轨迹</h4><p class="editor-note">无对象。</p></div>';
  const challengeBox = world.challenge?.kind === 'composite-shutter' ? photoChallengeHTML(world) : '';
  const projection = projectActor(world, actor);
  return `
    ${challengeBox}
    <div class="trace-box"><h4>世界行程</h4><div class="trace-value">${clockText(projection?.worldSeconds)} Ws</div></div>
    <div class="trace-box"><h4>对象本地累计</h4><div class="trace-value trace-ok">${clockText(projection?.localSeconds)} Ls</div></div>
    <div class="trace-box"><h4>合成规则</h4><div class="trace-value">${world.policy === 'multiply' ? '区间乘积' : '最慢覆盖'}</div></div>`;
}

export function changeReportHTML(explanation) {
  if (!explanation) return '<h3>输入变更溯源</h3><p>打开“双区传送房 · 可编辑副本”后，修改一个有效输入，这里会说明结果来自哪个时间场、车票或速度输入。</p>';
  return `
    <h3>输入变更溯源</h3>
    <p>${escapeHtml(explanation.conclusion)}</p>
    ${explanation.changes.map((change) => `<p style="margin-top:6px"><span class="change-path">${escapeHtml(change.path)}</span>：${escapeHtml(String(change.before))} → ${escapeHtml(String(change.after))}</p>`).join('')}
  `;
}

export function experimentHTML() {
  const practice = practiceHandCheck();
  const roundtrip = overlapRoundTripCheck();
  const order = orderComparisonCheck();
  const ferry = ferryTicketCheck();
  return `
    <div class="experiment-item">
      <h4>① 练习场景独立断言：先穿甲慢区，再进重叠</h4>
      <p>${escapeHtml(practice.detail)}</p>
      <div class="formula">${escapeHtml(practice.hand)}</div>
    </div>
    <div class="experiment-item">
      <h4>② 两个部分重合慢区 + 半程计时器往返</h4>
      <p>${escapeHtml(roundtrip.detail)}</p>
      <div class="formula">甲-only 6W×0.5=3.00L；乙-only 6W×0.5=3.00L；重叠 2W×(0.5×0.5)=0.50L；合计 14W → 6.00L</div>
    </div>
    <div class="experiment-item">
      <h4>③ 同刻跨区的两个本地倒计时：过期顺序翻转</h4>
      <p>${escapeHtml(order.detail)}</p>
      <div class="formula">最慢覆盖：A W=16 先过期，B W=18；乘积叠加：A W=20，B W=18 → B 先过期。边界剩余量连续。</div>
    </div>
    <div class="experiment-item">
      <h4>④ 双区传送房判票与时间归属反推</h4>
      <p>${escapeHtml(ferry.detail)}</p>
      <div class="formula">同一段 16W 屏幕轨迹：渡客归属车厢慢域 = 8τ 并到达出口；跑者归属站台标准域 = 16τ 被拒。去向与闸机结论反推时间算给了谁。</div>
    </div>
  `;
}

export function verificationReport() {
  return runAllChecks();
}
