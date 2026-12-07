const SVG_NS = 'http://www.w3.org/2000/svg';

export function svgElement(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of [].concat(children)) {
    if (child == null) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

export function getViewTransform(world) {
  const room = world.room ?? { x: -1, y: -1, w: 90, h: 44 };
  const padX = 70;
  const padY = 70;
  const scale = Math.min((1000 - padX * 2) / room.w, (600 - padY * 2) / room.h);
  const ox = (1000 - room.w * scale) / 2 - room.x * scale;
  const oy = (600 - room.h * scale) / 2 - room.y * scale;
  return { scale, ox, oy };
}

export function worldToSvg(point, transform) {
  return { x: point.x * transform.scale + transform.ox, y: point.y * transform.scale + transform.oy };
}

export function svgToWorld(svgPoint, transform) {
  return {
    x: (svgPoint.x - transform.ox) / transform.scale,
    y: (svgPoint.y - transform.oy) / transform.scale,
  };
}

export function clientToSvgPoint(svg, event) {
  const point = svg.createSVGPoint();
  point.x = event.clientX;
  point.y = event.clientY;
  const ctm = svg.getScreenCTM();
  if (!ctm) return { x: 0, y: 0 };
  const transformed = point.matrixTransform(ctm.inverse());
  return { x: transformed.x, y: transformed.y };
}

function fieldGeometry(field, transform) {
  if (field.shape === 'circle') {
    const center = worldToSvg({ x: field.cx, y: field.cy }, transform);
    return { cx: center.x, cy: center.y, r: field.r * transform.scale };
  }
  const topLeft = worldToSvg({ x: field.x, y: field.y }, transform);
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: field.w * transform.scale,
    height: field.h * transform.scale,
  };
}

function routePointsFor(world, actor) {
  if (actor.motion?.kind === 'route') return actor.motion.points;
  if (actor.attachTo) {
    const carrier = world.actors.find((item) => item.id === actor.attachTo);
    const offset = actor.offset ?? { x: 0, y: 0 };
    return carrier?.motion?.points?.map((point) => ({ x: point.x + offset.x, y: point.y + offset.y })) ?? [];
  }
  return [];
}

function renderField(svg, world, field, transform, selection) {
  const selected = selection?.type === 'field' && selection.id === field.id;
  const group = svgElement('g', { class: 'field-group', 'data-field-id': field.id });
  const opacity = field.rate < 1 ? 0.24 : 0.13;

  if (field.shape === 'circle') {
    const g = fieldGeometry(field, transform);
    group.appendChild(svgElement('circle', {
      class: 'field-rect', cx: g.cx, cy: g.cy, r: g.r, fill: field.color, opacity,
    }));
    group.appendChild(svgElement('circle', {
      class: 'field-border', cx: g.cx, cy: g.cy, r: g.r, stroke: field.color,
      'stroke-width': selected ? 4 : 2,
    }));
    group.appendChild(svgElement('circle', {
      class: 'field-hit', cx: g.cx, cy: g.cy, r: g.r, 'data-field-id': field.id,
    }));
    group.appendChild(svgElement('text', { class: 'field-label', x: g.cx, y: g.cy - g.r + 26, 'text-anchor': 'middle' }, [field.name]));
    group.appendChild(svgElement('text', { class: 'field-rate-label', x: g.cx, y: g.cy - g.r + 48, 'text-anchor': 'middle' }, [`r=${field.rate.toFixed(2)}×`]));
    if (selected) group.appendChild(svgElement('circle', { class: 'selection-ring', cx: g.cx, cy: g.cy, r: g.r + 7 }));
  } else {
    const g = fieldGeometry(field, transform);
    group.appendChild(svgElement('rect', {
      class: 'field-rect', x: g.x, y: g.y, width: g.width, height: g.height, rx: 14,
      fill: field.color, opacity,
    }));
    group.appendChild(svgElement('rect', {
      class: 'field-border', x: g.x, y: g.y, width: g.width, height: g.height, rx: 14,
      stroke: field.color, 'stroke-width': selected ? 4 : 2,
    }));
    group.appendChild(svgElement('rect', {
      class: 'field-hit', x: g.x, y: g.y, width: g.width, height: g.height, rx: 14, 'data-field-id': field.id,
    }));
    group.appendChild(svgElement('text', { class: 'field-label', x: g.x + g.width / 2, y: g.y + 29, 'text-anchor': 'middle' }, [field.name]));
    group.appendChild(svgElement('text', { class: 'field-rate-label', x: g.x + g.width / 2, y: g.y + 51, 'text-anchor': 'middle' }, [`本地倍率 ${field.rate.toFixed(2)}×`]));
    if (selected) group.appendChild(svgElement('rect', { class: 'selection-ring', x: g.x - 6, y: g.y - 6, width: g.width + 12, height: g.height + 12, rx: 18 }));
  }
  svg.appendChild(group);
}

function renderGate(svg, gate, transform) {
  const p = worldToSvg(gate, transform);
  const radius = Math.max(13, gate.radius * transform.scale);
  const color = gate.kind === 'boarding' ? '#fbbf24' : '#22d3ee';
  const group = svgElement('g', { class: 'gate-marker', 'data-gate-id': gate.id });
  group.appendChild(svgElement('circle', { class: 'gate-ring', cx: p.x, cy: p.y, r: radius, stroke: color }));
  group.appendChild(svgElement('circle', { cx: p.x, cy: p.y, r: radius * 0.38, fill: color, opacity: 0.9 }));
  const placement = gate.labelPlacement ?? 'top';
  let labelX = p.x;
  let labelY = p.y - radius - 8;
  let anchor = 'middle';
  if (placement === 'left') {
    labelX = p.x - radius - 12;
    labelY = p.y + 4;
    anchor = 'end';
  } else if (placement === 'right') {
    labelX = p.x + radius + 12;
    labelY = p.y + 4;
    anchor = 'start';
  } else if (placement === 'bottom') {
    labelY = p.y + radius + 20;
  }
  group.appendChild(svgElement('text', {
    class: 'gate-label', x: labelX, y: labelY, 'text-anchor': anchor,
  }, [gate.name]));
  svg.appendChild(group);
}

function renderActor(svg, world, actor, transform, selection) {
  const p = worldToSvg(actor, transform);
  const selected = selection?.type === 'actor' && selection.id === actor.id;
  const group = svgElement('g', { class: 'actor-group', 'data-actor-id': actor.id });

  if (actor.type === 'vehicle') {
    const w = 5.8 * transform.scale;
    const h = 3.5 * transform.scale;
    group.appendChild(svgElement('rect', {
      class: 'actor-body', x: p.x - w / 2, y: p.y - h / 2, width: w, height: h, rx: 10, fill: actor.color,
    }));
    group.appendChild(svgElement('rect', {
      x: p.x - w * 0.34, y: p.y - h * 0.34, width: w * 0.28, height: h * 0.28, rx: 4, fill: '#0f172a', opacity: 0.72,
    }));
    group.appendChild(svgElement('rect', {
      x: p.x + w * 0.04, y: p.y - h * 0.34, width: w * 0.28, height: h * 0.28, rx: 4, fill: '#0f172a', opacity: 0.72,
    }));
    for (const wheelX of [-0.28, 0.28]) {
      group.appendChild(svgElement('circle', { cx: p.x + w * wheelX, cy: p.y + h * 0.52, r: Math.max(4, transform.scale * 0.42), fill: '#020617' }));
    }
    group.appendChild(svgElement('rect', {
      class: 'actor-hit', x: p.x - w / 2 - 6, y: p.y - h / 2 - 6, width: w + 12, height: h + 12, rx: 12, fill: 'transparent', 'data-actor-id': actor.id,
    }));
  } else if (actor.type === 'probe') {
    const r = Math.max(12, actor.radius * transform.scale);
    group.appendChild(svgElement('polygon', {
      class: 'actor-body',
      points: `${p.x},${p.y - r} ${p.x + r},${p.y} ${p.x},${p.y + r} ${p.x - r},${p.y}`,
      fill: actor.color,
    }));
    group.appendChild(svgElement('circle', { class: 'actor-hit', cx: p.x, cy: p.y, r: r + 8, fill: 'transparent', 'data-actor-id': actor.id }));
  } else if (actor.type === 'windmill') {
    const blade = world.challenge?.blade ?? { omega: 0 };
    const angle = world.worldTime * blade.omega;
    const bladeLength = Math.max(30, transform.scale * 2.1);
    const hubRadius = Math.max(7, transform.scale * 0.32);
    group.appendChild(svgElement('line', {
      x1: p.x, y1: p.y + bladeLength * 1.15, x2: p.x, y2: p.y,
      stroke: actor.color, 'stroke-width': 4, opacity: 0.75,
    }));
    for (let index = 0; index < 4; index += 1) {
      const bladeAngle = angle + (index * Math.PI) / 2;
      group.appendChild(svgElement('line', {
        class: 'actor-body',
        x1: p.x,
        y1: p.y,
        x2: p.x + Math.cos(bladeAngle) * bladeLength,
        y2: p.y + Math.sin(bladeAngle) * bladeLength,
        stroke: actor.color,
        'stroke-width': 6,
        'stroke-linecap': 'round',
      }));
    }
    group.appendChild(svgElement('circle', { class: 'actor-body', cx: p.x, cy: p.y, r: hubRadius, fill: actor.color }));
    group.appendChild(svgElement('circle', { class: 'actor-hit', cx: p.x, cy: p.y, r: bladeLength + 6, fill: 'transparent', 'data-actor-id': actor.id }));
  } else {
    const r = Math.max(13, actor.radius * transform.scale);
    group.appendChild(svgElement('circle', { class: 'actor-body', cx: p.x, cy: p.y, r, fill: actor.color }));
    group.appendChild(svgElement('circle', { cx: p.x - r * 0.28, cy: p.y - r * 0.25, r: r * 0.18, fill: '#062018', opacity: 0.7 }));
    group.appendChild(svgElement('circle', { cx: p.x + r * 0.28, cy: p.y - r * 0.25, r: r * 0.18, fill: '#062018', opacity: 0.7 }));
    group.appendChild(svgElement('rect', { class: 'actor-hit', x: p.x - r - 8, y: p.y - r - 8, width: (r + 8) * 2, height: (r + 8) * 2, rx: r, fill: 'transparent', 'data-actor-id': actor.id }));
  }

  if (selected) group.appendChild(svgElement('circle', { class: 'selection-ring', cx: p.x, cy: p.y, r: Math.max(20, actor.radius * transform.scale + 10) }));
  if (actor.raceNumber && world.challenge?.numberLight) {
    const { onLocal, offLocal } = world.challenge.numberLight;
    const lit = actor.localTime >= onLocal - 1e-9 && actor.localTime <= offLocal + 1e-9;
    if (lit) {
      group.appendChild(svgElement('text', {
        class: 'race-number-label', x: p.x, y: p.y + 5, 'text-anchor': 'middle',
      }, [`№ ${actor.raceNumber}`]));
    }
  }
  group.appendChild(svgElement('text', { class: 'actor-label', x: p.x, y: p.y - Math.max(24, actor.radius * transform.scale + 14) }, [actor.name]));
  group.appendChild(svgElement('text', { class: 'actor-clock-label', x: p.x, y: p.y + Math.max(27, actor.radius * transform.scale + 18) }, [`τ ${actor.localTime.toFixed(2)}s`]));
  svg.appendChild(group);
}

export function renderScene(svg, world, ui = {}) {
  const transform = getViewTransform(world);
  svg.setAttribute('viewBox', '0 0 1000 600');
  svg.replaceChildren();

  const defs = svgElement('defs');
  const gradient = svgElement('linearGradient', { id: 'roomGradient', x1: '0', y1: '0', x2: '1', y2: '1' });
  gradient.appendChild(svgElement('stop', { offset: '0%', 'stop-color': '#13213f' }));
  gradient.appendChild(svgElement('stop', { offset: '100%', 'stop-color': '#080d1c' }));
  defs.appendChild(gradient);
  svg.appendChild(defs);

  const room = world.room ?? { x: 0, y: 0, w: 88, h: 44 };
  const roomTopLeft = worldToSvg({ x: room.x, y: room.y }, transform);
  svg.appendChild(svgElement('rect', {
    class: 'room-border',
    x: roomTopLeft.x,
    y: roomTopLeft.y,
    width: room.w * transform.scale,
    height: room.h * transform.scale,
    rx: 22,
    fill: 'url(#roomGradient)',
  }));
  svg.appendChild(svgElement('rect', { x: 0, y: 0, width: 1000, height: 600, fill: 'transparent', 'data-background': 'true' }));

  for (const actor of world.actors ?? []) {
    const points = routePointsFor(world, actor);
    if (points.length > 1) {
      const mapped = points.map((point) => worldToSvg(point, transform));
      svg.appendChild(svgElement('polyline', {
        class: 'route-line',
        points: mapped.map((point) => `${point.x},${point.y}`).join(' '),
        stroke: actor.color,
      }));
      for (const checkpoint of actor.checkpoints ?? []) {
        const cpPoint = points[0];
        const total = points.reduce((sum, point, index, arr) => index ? sum + Math.hypot(point.x - arr[index - 1].x, point.y - arr[index - 1].y) : 0, 0);
        const ratio = total ? checkpoint.distance / total : 0;
        const targetDistance = checkpoint.distance;
        let walked = 0;
        let cp = points[0];
        for (let i = 1; i < points.length; i += 1) {
          const length = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
          if (walked + length >= targetDistance) {
            const t = (targetDistance - walked) / length;
            cp = { x: points[i - 1].x + (points[i].x - points[i - 1].x) * t, y: points[i - 1].y + (points[i].y - points[i - 1].y) * t };
            break;
          }
          walked += length;
        }
        const p = worldToSvg(cp, transform);
        svg.appendChild(svgElement('polygon', {
          points: `${p.x},${p.y - 7} ${p.x + 7},${p.y} ${p.x},${p.y + 7} ${p.x - 7},${p.y}`,
          fill: '#fde68a',
          stroke: '#020617',
          'stroke-width': 1.5,
          opacity: ratio ? 0.9 : 0.9,
        }));
      }
    }
  }

  for (const field of world.fields ?? []) renderField(svg, world, field, transform, ui.selection);
  if (world.challenge?.kind === 'composite-shutter') {
    const lens = world.fields.find((field) => field.id === world.challenge.lensFieldId);
    if (lens) {
      const g = fieldGeometry(lens, transform);
      svg.appendChild(svgElement('rect', {
        class: 'lens-viewfinder',
        x: g.x - 10,
        y: g.y - 10,
        width: g.width + 20,
        height: g.height + 20,
        rx: 18,
      }));
      svg.appendChild(svgElement('text', {
        class: 'lens-label', x: g.x + g.width / 2, y: g.y + g.height + 34, 'text-anchor': 'middle',
      }, ['镜头 · 边界扫过后按成片可辨对象计分']));
    }
  }
  for (const gate of world.gates ?? []) renderGate(svg, gate, transform);
  for (const actor of world.actors ?? []) renderActor(svg, world, actor, transform, ui.selection);

  if (ui.draft) {
    const a = worldToSvg(ui.draft.start, transform);
    const b = worldToSvg(ui.draft.current, transform);
    svg.appendChild(svgElement('rect', {
      class: 'drag-preview',
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.abs(b.x - a.x),
      height: Math.abs(b.y - a.y),
    }));
  }
}

export function bindSceneInteractions(svg, getContext) {
  let drag = null;

  svg.addEventListener('pointerdown', (event) => {
    const context = getContext();
    const { world, ui, actions } = context;
    const transform = getViewTransform(world);
    const svgPoint = clientToSvgPoint(svg, event);
    const point = svgToWorld(svgPoint, transform);
    const actorTarget = event.target.closest?.('[data-actor-id]');
    const fieldTarget = event.target.closest?.('[data-field-id]');

    if (actorTarget) {
      const actorId = actorTarget.getAttribute('data-actor-id');
      const actor = world.actors.find((item) => item.id === actorId);
      actions.select('actor', actorId);
      if (actor) {
        drag = { type: 'actor', id: actorId, pointerId: event.pointerId, offsetX: actor.x - point.x, offsetY: actor.y - point.y };
        actor.manualControl = true;
        if (actor.motion) actor.motion.enabled = false;
        svg.setPointerCapture?.(event.pointerId);
      }
      event.preventDefault();
      return;
    }

    if (fieldTarget) {
      const fieldId = fieldTarget.getAttribute('data-field-id');
      const field = world.fields.find((item) => item.id === fieldId);
      actions.select('field', fieldId);
      if (field) {
        drag = {
          type: 'field',
          id: fieldId,
          pointerId: event.pointerId,
          startPointer: point,
          startGeometry: JSON.parse(JSON.stringify(field)),
        };
        svg.setPointerCapture?.(event.pointerId);
      }
      event.preventDefault();
      return;
    }

    actions.select(null, null);
    drag = { type: 'draw', pointerId: event.pointerId, start: point, current: point };
    ui.draft = { start: point, current: point };
    svg.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  });

  window.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const context = getContext();
    const { world, ui, actions } = context;
    const transform = getViewTransform(world);
    const svgPoint = clientToSvgPoint(svg, event);
    const point = svgToWorld(svgPoint, transform);

    if (drag.type === 'actor') {
      const actor = world.actors.find((item) => item.id === drag.id);
      if (actor) {
        actor.x = point.x + drag.offsetX;
        actor.y = point.y + drag.offsetY;
        actions.onEdit?.(`actor:${actor.id}`);
      }
    } else if (drag.type === 'field') {
      const field = world.fields.find((item) => item.id === drag.id);
      const start = drag.startGeometry;
      const dx = point.x - drag.startPointer.x;
      const dy = point.y - drag.startPointer.y;
      if (field.shape === 'circle') {
        field.cx = start.cx + dx;
        field.cy = start.cy + dy;
      } else {
        field.x = start.x + dx;
        field.y = start.y + dy;
      }
      actions.onEdit?.(`field:${field.id}`);
    } else if (drag.type === 'draw') {
      drag.current = point;
      ui.draft = { start: drag.start, current: point };
    }
  });

  window.addEventListener('pointerup', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const context = getContext();
    const { ui, actions } = context;
    if (drag.type === 'draw') {
      const dx = Math.abs(drag.current.x - drag.start.x);
      const dy = Math.abs(drag.current.y - drag.start.y);
      ui.draft = null;
      if (dx > 0.4 && dy > 0.4) {
        actions.createFieldFromRect?.({
          x: Math.min(drag.start.x, drag.current.x),
          y: Math.min(drag.start.y, drag.current.y),
          w: dx,
          h: dy,
        });
      }
    } else {
      actions.onEdit?.('drag-end');
    }
    drag = null;
  });
}
