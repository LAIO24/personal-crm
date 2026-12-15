(function (global) {
  'use strict';

  const AVATAR_PALETTE = [
    '#1d4ed8',
    '#0f766e',
    '#b45309',
    '#6d28d9',
    '#be185d',
    '#0369a1',
    '#4338ca',
    '#047857'
  ];

  const CLUSTER_PALETTE = [
    '#2563eb',
    '#059669',
    '#d97706',
    '#7c3aed',
    '#db2777',
    '#0891b2',
    '#4f46e5',
    '#ea580c'
  ];

  const MIN_ZOOM = 0.45;
  const MAX_ZOOM = 2.5;
  const AUTO_FIT_MAX_ZOOM = 1.35;
  const FIT_PADDING = 55;

  let cyInstance = null;
  let lastCallbacks = {};
  let lastRenderSignature = '';
  let currentClusterMode = 'none';
  let currentRenderData = null;
  let resizeObserver = null;
  let lastContainerSize = { width: 0, height: 0 };

  function hashString(str) {
    let h = 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h = (h * 31 + s.charCodeAt(i)) | 0;
    }
    return Math.abs(h);
  }

  function getInitials(name) {
    const clean = String(name || '').trim();
    if (!clean) return '?';
    if (/[\u4e00-\u9fff]/.test(clean)) {
      return clean.length >= 2 ? clean.slice(-2) : clean;
    }
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return clean.slice(0, 2).toUpperCase();
  }

  function getAvatarColor(seed) {
    return AVATAR_PALETTE[hashString(seed) % AVATAR_PALETTE.length];
  }

  function createInitialsAvatarDataUri(name, seed) {
    const initials = getInitials(name)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const bg = getAvatarColor(seed || name);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect width="128" height="128" rx="64" fill="${bg}"/><text x="64" y="66" text-anchor="middle" dominant-baseline="central" fill="#ffffff" font-family="Noto Sans TC, Microsoft JhengHei, sans-serif" font-size="48" font-weight="700">${initials}</text></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  }

  function matchesClusterRule(person, recordsForPerson, rule) {
    const val = String(rule.value || '').trim().toLowerCase();
    if (!val) return false;
    const op = rule.operator === 'equals' ? 'equals' : 'contains';

    if (rule.field === '_any') {
      const personText = Object.keys(person)
        .filter((k) => k !== 'avatarBase64')
        .map((k) => String(person[k] || ''))
        .join(' ')
        .toLowerCase();
      const recText = (recordsForPerson || [])
        .map((r) => String(r.content || ''))
        .join(' ')
        .toLowerCase();
      return `${personText} ${recText}`.includes(val);
    }

    const fieldVal = String(person[rule.field] || '').trim().toLowerCase();
    if (op === 'equals') {
      return fieldVal === val;
    }
    return fieldVal.includes(val);
  }

  function buildClusterAssignments(persons, records, clusterMode, customClusters) {
    const parentNodes = [];
    const personParentMap = {};

    if (!clusterMode || clusterMode === 'none') {
      return { parentNodes, personParentMap };
    }

    const groupMap = {};

    if (clusterMode === 'company' || clusterMode === 'region' || clusterMode === 'closeness') {
      persons.forEach((p) => {
        const rawKey = String(p[clusterMode] || '').trim();
        if (!rawKey && clusterMode !== 'closeness') {
          return;
        }
        const label = rawKey || '一般朋友';
        const cid = `cluster_${clusterMode}_${hashString(label)}`;
        if (!groupMap[cid]) {
          const color = CLUSTER_PALETTE[hashString(label) % CLUSTER_PALETTE.length];
          groupMap[cid] = {
            id: cid,
            label:
              clusterMode === 'company'
                ? `公司：${label}`
                : clusterMode === 'region'
                ? `地區：${label}`
                : `親近度：${label}`,
            color
          };
        }
        personParentMap[p.personId] = cid;
      });
    } else if (clusterMode.startsWith('custom:')) {
      const targetId = clusterMode.slice('custom:'.length);
      const rules =
        targetId === 'all'
          ? customClusters || []
          : (customClusters || []).filter((c) => c.id === targetId);

      const recordsByPerson = {};
      (records || []).forEach((r) => {
        if (!recordsByPerson[r.personId]) recordsByPerson[r.personId] = [];
        recordsByPerson[r.personId].push(r);
      });

      persons.forEach((p) => {
        for (let i = 0; i < rules.length; i++) {
          const rule = rules[i];
          if (matchesClusterRule(p, recordsByPerson[p.personId], rule)) {
            const cid = `cluster_custom_${rule.id}`;
            if (!groupMap[cid]) {
              groupMap[cid] = {
                id: cid,
                label: rule.name || rule.value,
                color: rule.color || '#2563eb'
              };
            }
            personParentMap[p.personId] = cid;
            break;
          }
        }
      });
    }

    Object.keys(groupMap).forEach((cid) => {
      const g = groupMap[cid];
      parentNodes.push({
        data: {
          id: g.id,
          label: g.label,
          clusterColor: g.color
        },
        classes: 'cluster-parent'
      });
    });

    return { parentNodes, personParentMap };
  }

  function orderGroupMembersByConnectivity(members, adjMap) {
    const memberSet = new Set(members.map((m) => m.personId));
    const memberById = {};
    members.forEach((m) => {
      memberById[m.personId] = m;
    });

    const sortedSeeds = [...members].sort((a, b) => {
      const degA = adjMap[a.personId] ? adjMap[a.personId].size : 0;
      const degB = adjMap[b.personId] ? adjMap[b.personId].size : 0;
      if (degB !== degA) return degB - degA;
      return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant');
    });

    const visited = new Set();
    const ordered = [];

    sortedSeeds.forEach((seed) => {
      if (visited.has(seed.personId)) return;
      const queue = [seed.personId];
      visited.add(seed.personId);
      while (queue.length > 0) {
        const cur = queue.shift();
        ordered.push(memberById[cur]);
        const neighbors = adjMap[cur] ? Array.from(adjMap[cur]) : [];
        neighbors.forEach((nb) => {
          if (memberSet.has(nb) && !visited.has(nb)) {
            visited.add(nb);
            queue.push(nb);
          }
        });
      }
    });

    return ordered;
  }

  function layoutCompactGrid(members, cellW, cellH) {
    const count = members.length;
    if (count === 0) {
      return { localPositions: [], innerW: 0, innerH: 0 };
    }
    if (count === 1) {
      return {
        localPositions: [{ personId: members[0].personId, lx: 0, ly: 0 }],
        innerW: 0,
        innerH: 0
      };
    }
    if (count === 2) {
      return {
        localPositions: [
          { personId: members[0].personId, lx: -cellW * 0.52, ly: 0 },
          { personId: members[1].personId, lx: cellW * 0.52, ly: 0 }
        ],
        innerW: cellW * 1.04,
        innerH: 0
      };
    }

    const cols = Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / cols);
    const localPositions = [];

    for (let idx = 0; idx < count; idx++) {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const itemsInRow = r === rows - 1 ? count - r * cols : cols;
      const lx = (c - (itemsInRow - 1) / 2) * cellW;
      const ly = (r - (rows - 1) / 2) * cellH;
      localPositions.push({
        personId: members[idx].personId,
        lx,
        ly
      });
    }

    return {
      localPositions,
      innerW: (cols - 1) * cellW,
      innerH: (rows - 1) * cellH
    };
  }

  function computeClusteredPositions(visiblePersons, validEdges, personParentMap) {
    const positions = {};
    if (!visiblePersons || visiblePersons.length === 0) return positions;

    const adjMap = {};
    validEdges.forEach((e) => {
      if (!adjMap[e.sourcePersonId]) adjMap[e.sourcePersonId] = new Set();
      if (!adjMap[e.targetPersonId]) adjMap[e.targetPersonId] = new Set();
      adjMap[e.sourcePersonId].add(e.targetPersonId);
      adjMap[e.targetPersonId].add(e.sourcePersonId);
    });

    const groups = {};
    const ungrouped = [];

    visiblePersons.forEach((p) => {
      const cid = personParentMap[p.personId];
      if (cid) {
        if (!groups[cid]) groups[cid] = [];
        groups[cid].push(p);
      } else {
        ungrouped.push(p);
      }
    });

    const cellW = 132;
    const cellH = 104;
    const gutterX = 84;
    const gutterY = 92;

    const boxes = Object.keys(groups)
      .sort((a, b) => groups[b].length - groups[a].length)
      .map((cid) => {
        const ordered = orderGroupMembersByConnectivity(groups[cid], adjMap);
        const grid = layoutCompactGrid(ordered, cellW, cellH);
        const boxW = Math.max(168, grid.innerW + 120);
        const boxH = Math.max(156, grid.innerH + 124);
        return {
          cid,
          localPositions: grid.localPositions,
          boxW,
          boxH
        };
      });

    const totalArea = boxes.reduce((sum, b) => sum + (b.boxW + gutterX) * (b.boxH + gutterY), 0);
    const targetRowW = Math.max(680, Math.sqrt(totalArea) * 1.35);

    const rows = [];
    let currentRow = [];
    let currentRowW = 0;

    boxes.forEach((box) => {
      const neededW = currentRow.length === 0 ? box.boxW : currentRowW + gutterX + box.boxW;
      if (currentRow.length > 0 && neededW > targetRowW) {
        rows.push(currentRow);
        currentRow = [box];
        currentRowW = box.boxW;
      } else {
        currentRow.push(box);
        currentRowW = neededW;
      }
    });
    if (currentRow.length > 0) rows.push(currentRow);

    let cursorY = 0;
    const boxBounds = [];

    rows.forEach((rowBoxes) => {
      const rowTotalW =
        rowBoxes.reduce((acc, b) => acc + b.boxW, 0) + Math.max(0, rowBoxes.length - 1) * gutterX;
      const rowMaxH = rowBoxes.reduce((max, b) => Math.max(max, b.boxH), 0);
      let cursorX = -rowTotalW / 2;

      rowBoxes.forEach((box) => {
        const cx = cursorX + box.boxW / 2;
        const cy = cursorY + rowMaxH / 2;
        box.localPositions.forEach((lp) => {
          positions[lp.personId] = {
            x: Math.round(cx + lp.lx),
            y: Math.round(cy + lp.ly)
          };
        });
        boxBounds.push({
          cid: box.cid,
          x1: cx - box.boxW / 2,
          x2: cx + box.boxW / 2,
          y1: cy - box.boxH / 2,
          y2: cy + box.boxH / 2
        });
        cursorX += box.boxW + gutterX;
      });

      cursorY += rowMaxH + gutterY;
    });

    if (ungrouped.length > 0) {
      const orderedUngrouped = orderGroupMembersByConnectivity(ungrouped, adjMap);
      const uGrid = layoutCompactGrid(orderedUngrouped, cellW, cellH);
      const startY = boxes.length > 0 ? cursorY + uGrid.innerH / 2 + 24 : 0;
      uGrid.localPositions.forEach((lp) => {
        positions[lp.personId] = {
          x: Math.round(lp.lx),
          y: Math.round(startY + lp.ly)
        };
      });
    }

    const allIds = Object.keys(positions);
    if (allIds.length > 0) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      allIds.forEach((id) => {
        const p = positions[id];
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      });
      const shiftX = (minX + maxX) / 2;
      const shiftY = (minY + maxY) / 2;
      allIds.forEach((id) => {
        positions[id] = {
          x: Math.round(positions[id].x - shiftX),
          y: Math.round(positions[id].y - shiftY)
        };
      });
    }

    return { positions, boxBounds };
  }

  function areSavedPositionsReasonable(persons, savedPositions) {
    if (!persons || persons.length === 0 || !savedPositions) return false;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < persons.length; i++) {
      const pos = savedPositions[persons[i].personId];
      if (!pos) return false;
      const x = Number(pos.x);
      const y = Number(pos.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    const maxSpan = Math.max(1500, Math.sqrt(persons.length) * 320);
    return maxX - minX <= maxSpan && maxY - minY <= maxSpan;
  }

  function getFilteredGraphData(persons, edges, hideIsolated) {
    const validIds = new Set((persons || []).map((p) => p.personId));
    const validEdges = (edges || []).filter(
      (e) =>
        e &&
        validIds.has(e.sourcePersonId) &&
        validIds.has(e.targetPersonId) &&
        e.sourcePersonId !== e.targetPersonId
    );

    if (!hideIsolated) {
      return {
        visiblePersons: persons || [],
        validEdges
      };
    }

    const connectedIds = new Set();
    validEdges.forEach((e) => {
      connectedIds.add(e.sourcePersonId);
      connectedIds.add(e.targetPersonId);
    });

    return {
      visiblePersons: (persons || []).filter((p) => connectedIds.has(p.personId)),
      validEdges
    };
  }

  function buildElements(
    visiblePersons,
    validEdges,
    records,
    clusterMode,
    customClusters,
    positionOverrideMap
  ) {
    const { parentNodes, personParentMap } = buildClusterAssignments(
      visiblePersons,
      records,
      clusterMode,
      customClusters
    );

    const elements = [];

    parentNodes.forEach((pn) => {
      elements.push(pn);
    });

    visiblePersons.forEach((p) => {
      const isCore = Boolean(p.isCoreNetwork);
      const closeness = p.closeness || '一般朋友';
      const avatarImg =
        p.avatarBase64 && p.avatarBase64.startsWith('data:image/')
          ? p.avatarBase64
          : createInitialsAvatarDataUri(p.name, p.personId);

      const nodeData = {
        id: p.personId,
        label: p.nickname ? `${p.name} (${p.nickname})` : p.name || '未命名',
        avatar: avatarImg,
        closeness,
        isCoreNetwork: isCore ? 'yes' : 'no'
      };

      if (personParentMap[p.personId]) {
        nodeData.parent = personParentMap[p.personId];
      }

      const clsList = ['person-node'];
      if (closeness === '摯友') clsList.push('is-bestfriend');
      if (isCore) clsList.push('is-core-network');

      const nodeEntry = {
        data: nodeData,
        classes: clsList.join(' ')
      };

      if (positionOverrideMap && positionOverrideMap[p.personId]) {
        nodeEntry.position = {
          x: Number(positionOverrideMap[p.personId].x) || 0,
          y: Number(positionOverrideMap[p.personId].y) || 0
        };
      }

      elements.push(nodeEntry);
    });

    validEdges.forEach((e) => {
      elements.push({
        data: {
          id: e.edgeId,
          source: e.sourcePersonId,
          target: e.targetPersonId,
          label: e.relationLabel || '關係'
        },
        classes: 'relation-edge'
      });
    });

    return { elements, personParentMap };
  }

  function getCyStylesheet() {
    return [
      {
        selector: 'node.cluster-parent',
        style: {
          shape: 'round-rectangle',
          label: 'data(label)',
          'text-valign': 'top',
          'text-halign': 'center',
          'text-margin-y': -10,
          'font-family': 'Noto Sans TC, sans-serif',
          'font-size': 13,
          'font-weight': 'bold',
          color: '#0f172a',
          'text-background-color': '#ffffff',
          'text-background-opacity': 0.96,
          'text-background-shape': 'roundrectangle',
          'text-background-padding': '4px',
          'text-border-width': 1.5,
          'text-border-color': 'data(clusterColor)',
          'text-border-opacity': 1,
          'background-color': 'data(clusterColor)',
          'background-opacity': 0.1,
          'border-color': 'data(clusterColor)',
          'border-width': 2,
          'border-style': 'dashed',
          padding: '28px',
          'z-index': 1
        }
      },
      {
        selector: 'node.person-node',
        style: {
          width: 38,
          height: 38,
          shape: 'ellipse',
          'background-image': 'data(avatar)',
          'background-fit': 'cover',
          'background-clip': 'node',
          'background-color': '#e2e8f0',
          'border-width': 2.5,
          'border-color': '#ffffff',
          'border-style': 'solid',
          label: 'data(label)',
          'text-valign': 'bottom',
          'text-halign': 'center',
          'text-margin-y': 6,
          'font-family': 'Noto Sans TC, sans-serif',
          'font-size': 14,
          'font-weight': 'bold',
          color: '#0f172a',
          'text-outline-color': '#ffffff',
          'text-outline-width': 2,
          'text-outline-opacity': 0.85,
          'text-background-color': '#ffffff',
          'text-background-opacity': 0.94,
          'text-background-shape': 'roundrectangle',
          'text-background-padding': '4px',
          'text-border-width': 1.2,
          'text-border-color': '#cbd5e1',
          'text-border-opacity': 1,
          'z-index': 20
        }
      },
      {
        selector: 'node.person-node[closeness="摯友"]',
        style: {
          'border-color': '#7c3aed',
          'border-width': 3,
          'border-style': 'solid'
        }
      },
      {
        selector: 'node.person-node[isCoreNetwork="yes"]',
        style: {
          'border-color': '#dc2626',
          'border-width': 3.5,
          'border-style': 'solid'
        }
      },
      {
        selector: 'node.person-node:selected',
        style: {
          'border-color': '#2563eb',
          'border-width': 4,
          'overlay-color': '#2563eb',
          'overlay-opacity': 0.12
        }
      },
      {
        selector: 'edge.relation-edge',
        style: {
          width: 2.2,
          'line-color': '#94a3b8',
          'curve-style': 'bezier',
          'control-point-step-size': 68,
          'target-arrow-shape': 'none',
          label: 'data(label)',
          'font-family': 'Noto Sans TC, sans-serif',
          'font-size': 12,
          'font-weight': 'bold',
          color: '#0f172a',
          'text-rotation': 'none',
          'text-background-color': '#ffffff',
          'text-background-opacity': 1,
          'text-background-shape': 'roundrectangle',
          'text-background-padding': '5px',
          'text-border-width': 1.5,
          'text-border-color': '#cbd5e1',
          'text-border-opacity': 1,
          'text-events': 'yes',
          'z-index': 10
        }
      },
      {
        selector: 'edge.relation-edge:selected',
        style: {
          width: 3.2,
          'line-color': '#2563eb',
          'text-border-color': '#2563eb',
          color: '#1e3a8a'
        }
      },
      {
        selector: 'node.cluster-parent.is-dimmed',
        style: {
          opacity: 0.15,
          'text-opacity': 0.15
        }
      },
      {
        selector: 'node.person-node.is-dimmed',
        style: {
          opacity: 0.15,
          'text-opacity': 0.15
        }
      },
      {
        selector: 'edge.relation-edge.is-dimmed',
        style: {
          opacity: 0.15,
          'text-opacity': 0.15
        }
      },
      {
        selector: 'node.person-node.is-neighbor',
        style: {
          opacity: 1,
          'text-opacity': 1,
          'z-index': 30
        }
      },
      {
        selector: 'node.person-node.is-focused',
        style: {
          opacity: 1,
          'text-opacity': 1,
          'border-color': '#2563eb',
          'border-width': 4.5,
          'overlay-color': '#2563eb',
          'overlay-opacity': 0.16,
          'z-index': 40
        }
      },
      {
        selector: 'edge.relation-edge.is-focused-edge',
        style: {
          opacity: 1,
          'text-opacity': 1,
          width: 3,
          'line-color': '#2563eb',
          'text-border-color': '#2563eb',
          color: '#1e3a8a',
          'z-index': 25
        }
      },
      {
        selector: 'node.person-node.is-connect-source',
        style: {
          'border-color': '#059669',
          'border-width': 4.5,
          'overlay-color': '#10b981',
          'overlay-opacity': 0.22,
          'z-index': 45
        }
      }
    ];
  }

  function getConvergentCoseOptions(animate) {
    return {
      name: 'cose',
      animate: Boolean(animate),
      animationDuration: 380,
      fit: false,
      padding: FIT_PADDING,
      nodeRepulsion: function (node) {
        return node.degree(false) === 0 ? 1200 : 4800;
      },
      idealEdgeLength: 135,
      edgeElasticity: 100,
      nodeOverlap: 24,
      componentSpacing: 44,
      nestingFactor: 1.2,
      gravity: 1.8,
      gravityRange: 3.8,
      gravityCompound: 1.5,
      gravityRangeCompound: 1.5,
      numIter: 900,
      initialTemp: 250,
      coolingFactor: 0.95
    };
  }

  function compactOutliers(cy) {
    if (!cy) return;
    const nodes = cy.nodes('.person-node:visible');
    const n = nodes.length;
    if (n <= 2) return;

    let sumX = 0;
    let sumY = 0;
    nodes.forEach((node) => {
      const p = node.position();
      sumX += p.x;
      sumY += p.y;
    });
    const cx = sumX / n;
    const cyCoord = sumY / n;
    const maxRadius = Math.max(420, Math.sqrt(n) * 140);

    const outliers = [];
    nodes.forEach((node) => {
      const p = node.position();
      const dx = p.x - cx;
      const dy = p.y - cyCoord;
      const dist = Math.hypot(dx, dy);
      if (dist > maxRadius) {
        outliers.push({ node, angle: Math.atan2(dy, dx), dist });
      }
    });

    if (outliers.length === 0) return;

    const ringRadius = maxRadius * 0.9;
    outliers.sort((a, b) => a.angle - b.angle);
    const minAngleStep = outliers.length > 1 ? Math.min(0.42, (Math.PI * 2) / outliers.length) : 0;

    cy.batch(() => {
      outliers.forEach((item, idx) => {
        let angle = item.angle;
        if (idx > 0 && minAngleStep > 0) {
          const prevAngle = outliers[idx - 1]._placedAngle;
          if (angle - prevAngle < minAngleStep) {
            angle = prevAngle + minAngleStep;
          }
        }
        item._placedAngle = angle;
        item.position({
          x: Math.round(cx + Math.cos(angle) * ringRadius),
          y: Math.round(cyCoord + Math.sin(angle) * ringRadius)
        });
      });
    });
  }

  function fitVisible(cy, animate) {
    if (!cy) return;
    const cw = cy.width();
    const ch = cy.height();
    if (!cw || !ch || cw <= 0 || ch <= 0) return;

    const visible = cy.elements(':visible');
    if (visible.length === 0) return;

    const bb = visible.boundingBox({
      includeNodes: true,
      includeEdges: true,
      includeLabels: true
    });
    const boxW = Math.max(40, bb.w || 40);
    const boxH = Math.max(40, bb.h || 40);
    const availW = Math.max(80, cw - FIT_PADDING * 2);
    const availH = Math.max(80, ch - FIT_PADDING * 2);
    const rawZoom = Math.min(availW / boxW, availH / boxH);
    const targetZoom = Math.max(MIN_ZOOM, Math.min(AUTO_FIT_MAX_ZOOM, rawZoom));
    const centerModelX = (bb.x1 + bb.x2) / 2;
    const centerModelY = (bb.y1 + bb.y2) / 2;
    const targetPan = {
      x: cw / 2 - centerModelX * targetZoom,
      y: ch / 2 - centerModelY * targetZoom
    };

    if (animate) {
      cy.stop(true, false);
      cy.animate(
        {
          zoom: targetZoom,
          pan: targetPan
        },
        {
          duration: 260,
          easing: 'ease-out'
        }
      );
    } else {
      cy.viewport({
        zoom: targetZoom,
        pan: targetPan
      });
    }
  }

  function extractNodePositions(cy) {
    const positions = {};
    if (!cy) return positions;
    cy.nodes('.person-node').forEach((n) => {
      const pos = n.position();
      positions[n.id()] = {
        x: Math.round(pos.x),
        y: Math.round(pos.y)
      };
    });
    return positions;
  }

  function cleanupResizeObserver() {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
  }

  function attachContainerResizeObserver(container) {
    cleanupResizeObserver();
    if (typeof global.ResizeObserver !== 'function' || !container) return;

    lastContainerSize = {
      width: container.clientWidth,
      height: container.clientHeight
    };

    resizeObserver = new global.ResizeObserver(() => {
      if (!cyInstance) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      const wasHidden = lastContainerSize.width <= 0 || lastContainerSize.height <= 0;
      const sizeChanged =
        Math.abs(w - lastContainerSize.width) > 4 || Math.abs(h - lastContainerSize.height) > 4;
      lastContainerSize = { width: w, height: h };
      if (wasHidden || sizeChanged) {
        cyInstance.resize();
        fitVisible(cyInstance, false);
      }
    });
    resizeObserver.observe(container);
  }

  function render(options) {
    const container = document.getElementById('cy-container');
    if (!container) return;

    lastCallbacks = options.callbacks || lastCallbacks;
    const persons = options.persons || [];
    const edges = options.edges || [];
    const records = options.records || [];
    const clusterMode = options.clusterMode || 'none';
    const customClusters = options.customClusters || [];
    const savedPositions = options.savedPositions || {};
    const forceLayout = Boolean(options.forceLayout);
    const hideIsolated = Boolean(options.hideIsolated);

    currentClusterMode = clusterMode;

    const { visiblePersons, validEdges } = getFilteredGraphData(persons, edges, hideIsolated);
    currentRenderData = {
      persons,
      visiblePersons,
      validEdges,
      records,
      clusterMode,
      customClusters
    };

    const emptyEl = document.getElementById('graph-empty-state');
    if (emptyEl) {
      if (persons.length === 0) {
        emptyEl.innerHTML = '<p>尚無人物節點可顯示，請先於「人物清單」新增人物。</p>';
        emptyEl.classList.remove('hidden');
      } else if (hideIsolated && visiblePersons.length === 0) {
        emptyEl.innerHTML =
          '<p>目前尚無任何關係連線。請關閉右上角「👁️ 隱藏無連線人物」，或點擊「＋ 新增連線」建立關係。</p>';
        emptyEl.classList.remove('hidden');
      } else {
        emptyEl.classList.add('hidden');
      }
    }

    if (typeof global.cytoscape !== 'function') {
      if (emptyEl) {
        emptyEl.textContent = '圖譜引擎載入中或離線無法載入 Cytoscape.js，請確認網路連線。';
        emptyEl.classList.remove('hidden');
      }
      return;
    }

    let positionOverride = null;
    let layoutConfig;
    let shouldEmitNewPositions = false;

    const signature = `${visiblePersons.map((p) => p.personId).join(',')}|${validEdges
      .map((e) => e.edgeId)
      .join(',')}|${clusterMode}|${hideIsolated ? '1' : '0'}`;

    const isClustered = clusterMode !== 'none';

    if (isClustered) {
      const { personParentMap } = buildClusterAssignments(
        visiblePersons,
        records,
        clusterMode,
        customClusters
      );
      positionOverride = computeClusteredPositions(visiblePersons, validEdges, personParentMap).positions;
      layoutConfig = {
        name: 'preset',
        fit: false,
        animate: signature !== lastRenderSignature || forceLayout,
        animationDuration: 340
      };
    } else {
      const usePreset = !forceLayout && areSavedPositionsReasonable(visiblePersons, savedPositions);
      if (usePreset) {
        positionOverride = savedPositions;
        layoutConfig = { name: 'preset', fit: false };
      } else {
        layoutConfig = getConvergentCoseOptions(signature !== lastRenderSignature || forceLayout);
        shouldEmitNewPositions = true;
      }
    }

    const { elements } = buildElements(
      visiblePersons,
      validEdges,
      records,
      clusterMode,
      customClusters,
      positionOverride
    );

    cleanupResizeObserver();
    if (cyInstance) {
      cyInstance.destroy();
      cyInstance = null;
    }

    cyInstance = global.cytoscape({
      container,
      elements,
      style: getCyStylesheet(),
      layout: { name: 'preset', fit: false },
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
      wheelSensitivity: 0.25
    });

    lastRenderSignature = signature;

    const layout = cyInstance.layout(layoutConfig);
    cyInstance.one('layoutstop', () => {
      if (!cyInstance) return;
      if (!isClustered && shouldEmitNewPositions) {
        compactOutliers(cyInstance);
        if (lastCallbacks && typeof lastCallbacks.onPositionsChange === 'function') {
          lastCallbacks.onPositionsChange(extractNodePositions(cyInstance));
        }
      }
      fitVisible(cyInstance, false);
    });
    layout.run();

    attachContainerResizeObserver(container);

    cyInstance.on('tap', 'node.person-node', (evt) => {
      const personId = evt.target.id();
      if (lastCallbacks && typeof lastCallbacks.onNodeTap === 'function') {
        lastCallbacks.onNodeTap(personId);
      }
    });

    cyInstance.on('tap', 'edge.relation-edge', (evt) => {
      const edgeId = evt.target.id();
      if (lastCallbacks && typeof lastCallbacks.onEdgeTap === 'function') {
        lastCallbacks.onEdgeTap(edgeId);
      }
    });

    cyInstance.on('tap', (evt) => {
      if (evt.target === cyInstance) {
        if (lastCallbacks && typeof lastCallbacks.onBackgroundTap === 'function') {
          lastCallbacks.onBackgroundTap();
        }
      }
    });

    cyInstance.on('dragfree', 'node.person-node', () => {
      if (!cyInstance || currentClusterMode !== 'none') return;
      if (lastCallbacks && typeof lastCallbacks.onPositionsChange === 'function') {
        lastCallbacks.onPositionsChange(extractNodePositions(cyInstance));
      }
    });
  }

  function relayout() {
    if (!cyInstance) return;
    if (currentClusterMode !== 'none' && currentRenderData) {
      const { personParentMap } = buildClusterAssignments(
        currentRenderData.visiblePersons,
        currentRenderData.records,
        currentClusterMode,
        currentRenderData.customClusters
      );
      const { positions } = computeClusteredPositions(
        currentRenderData.visiblePersons,
        currentRenderData.validEdges,
        personParentMap
      );
      const layout = cyInstance.layout({
        name: 'preset',
        positions: function (node) {
          return positions[node.id()] || node.position();
        },
        fit: false,
        animate: true,
        animationDuration: 360
      });
      cyInstance.one('layoutstop', () => fitVisible(cyInstance, false));
      layout.run();
      return;
    }

    const layout = cyInstance.layout(getConvergentCoseOptions(true));
    cyInstance.one('layoutstop', () => {
      if (!cyInstance) return;
      compactOutliers(cyInstance);
      fitVisible(cyInstance, false);
      if (lastCallbacks && typeof lastCallbacks.onPositionsChange === 'function') {
        lastCallbacks.onPositionsChange(extractNodePositions(cyInstance));
      }
    });
    layout.run();
  }

  function fit(animate) {
    if (cyInstance) {
      fitVisible(cyInstance, Boolean(animate));
    }
  }

  function zoomBy(factor) {
    if (!cyInstance) return;
    const current = cyInstance.zoom();
    const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, current * factor));
    cyInstance.zoom({
      level: next,
      renderedPosition: {
        x: cyInstance.width() / 2,
        y: cyInstance.height() / 2
      }
    });
  }

  function resize() {
    if (cyInstance) {
      cyInstance.resize();
      fitVisible(cyInstance, false);
    }
  }

  function focusPerson(personId) {
    if (!cyInstance) return false;
    const target = cyInstance.getElementById(personId);
    if (!target || target.empty() || !target.hasClass('person-node')) {
      return false;
    }

    cyInstance.batch(() => {
      cyInstance.elements().removeClass('is-dimmed is-focused is-neighbor is-focused-edge');
      const connectedEdges = target.connectedEdges(':visible');
      const neighbors = connectedEdges.connectedNodes('.person-node:visible');
      const activeNodes = target.union(neighbors);
      const activeParents = activeNodes.parents();
      const activeSet = activeNodes.union(connectedEdges).union(activeParents);

      cyInstance.elements().difference(activeSet).addClass('is-dimmed');
      target.addClass('is-focused');
      neighbors.addClass('is-neighbor');
      connectedEdges.addClass('is-focused-edge');
    });

    return true;
  }

  function clearFocus() {
    if (!cyInstance) return;
    cyInstance.batch(() => {
      cyInstance.elements().removeClass('is-dimmed is-focused is-neighbor is-focused-edge');
    });
  }

  function setConnectSource(personId) {
    if (!cyInstance) return;
    cyInstance.batch(() => {
      cyInstance.nodes('.person-node').removeClass('is-connect-source');
      if (personId) {
        const target = cyInstance.getElementById(personId);
        if (target && !target.empty()) {
          target.addClass('is-connect-source');
        }
      }
    });
  }

  function hasVisibleNode(personId) {
    if (!cyInstance || !personId) return false;
    const node = cyInstance.getElementById(personId);
    return Boolean(node && !node.empty() && node.visible());
  }

  global.CRM_GRAPH = {
    render,
    relayout,
    fit,
    zoomBy,
    resize,
    focusPerson,
    clearFocus,
    setConnectSource,
    hasVisibleNode,
    createInitialsAvatarDataUri,
    getInitials,
    getAvatarColor,
    _testHelpers: {
      buildClusterAssignments,
      computeClusteredPositions,
      areSavedPositionsReasonable,
      getFilteredGraphData,
      getCyStylesheet,
      getConvergentCoseOptions
    }
  };
})(window);
