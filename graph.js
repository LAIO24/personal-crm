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

  let cyInstance = null;
  let lastCallbacks = {};
  let lastRenderSignature = '';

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
      const combined = `${personText} ${recText}`;
      return combined.includes(val);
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

  function buildElements(persons, edges, records, clusterMode, customClusters, savedPositions) {
    const validIds = new Set(persons.map((p) => p.personId));
    const { parentNodes, personParentMap } = buildClusterAssignments(
      persons,
      records,
      clusterMode,
      customClusters
    );

    const elements = [];

    parentNodes.forEach((pn) => {
      elements.push(pn);
    });

    persons.forEach((p) => {
      const isUnfamiliar = p.closeness === '不熟' || Boolean(p.isUnfamiliar);
      const isCore = Boolean(p.isCoreNetwork);
      const avatarImg =
        p.avatarBase64 && p.avatarBase64.startsWith('data:image/')
          ? p.avatarBase64
          : createInitialsAvatarDataUri(p.name, p.personId);

      const nodeData = {
        id: p.personId,
        label: p.nickname ? `${p.name} (${p.nickname})` : p.name || '未命名',
        avatar: avatarImg,
        closeness: p.closeness || '一般朋友',
        isUnfamiliar: isUnfamiliar ? 'yes' : 'no',
        isCoreNetwork: isCore ? 'yes' : 'no'
      };

      if (personParentMap[p.personId]) {
        nodeData.parent = personParentMap[p.personId];
      }

      const clsList = ['person-node'];
      if (isUnfamiliar) clsList.push('is-unfamiliar');
      if (isCore) clsList.push('is-core-network');

      const nodeEntry = {
        data: nodeData,
        classes: clsList.join(' ')
      };

      if (savedPositions && savedPositions[p.personId]) {
        nodeEntry.position = {
          x: Number(savedPositions[p.personId].x) || 0,
          y: Number(savedPositions[p.personId].y) || 0
        };
      }

      elements.push(nodeEntry);
    });

    edges.forEach((e) => {
      if (!validIds.has(e.sourcePersonId) || !validIds.has(e.targetPersonId)) return;
      if (e.sourcePersonId === e.targetPersonId) return;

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

    return elements;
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
          padding: '32px',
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
          'font-size': 15,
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
        selector: 'node.person-node[isUnfamiliar="yes"]',
        style: {
          'border-color': '#94a3b8',
          'border-width': 2.5,
          'border-style': 'dashed'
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
          'control-point-step-size': 76,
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
      }
    ];
  }

  function runCoseLayout(cy, animate) {
    if (!cy) return;
    cy.layout({
      name: 'cose',
      animate: animate !== false,
      animationDuration: 450,
      fit: true,
      padding: 60,
      nodeRepulsion: 26000,
      idealEdgeLength: 185,
      edgeElasticity: 90,
      nodeOverlap: 52,
      componentSpacing: 140,
      nestingFactor: 1.35,
      gravity: 0.25,
      numIter: 800
    }).run();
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

    const emptyEl = document.getElementById('graph-empty-state');
    if (emptyEl) {
      emptyEl.classList.toggle('hidden', persons.length > 0);
    }

    if (typeof global.cytoscape !== 'function') {
      if (emptyEl) {
        emptyEl.textContent = '圖譜引擎載入中或離線無法載入 Cytoscape.js，請確認網路連線。';
        emptyEl.classList.remove('hidden');
      }
      return;
    }

    const elements = buildElements(
      persons,
      edges,
      records,
      clusterMode,
      customClusters,
      savedPositions
    );

    const hasAllPositions =
      persons.length > 0 &&
      persons.every((p) => savedPositions && savedPositions[p.personId]);

    const usePreset = hasAllPositions && !forceLayout && clusterMode === 'none';

    const signature = `${persons.map((p) => p.personId).join(',')}|${edges.map((e) => e.edgeId).join(',')}|${clusterMode}`;

    if (cyInstance) {
      cyInstance.destroy();
      cyInstance = null;
    }

    cyInstance = global.cytoscape({
      container,
      elements,
      style: getCyStylesheet(),
      layout: usePreset
        ? { name: 'preset', fit: true, padding: 60 }
        : {
            name: 'cose',
            animate: signature !== lastRenderSignature,
            animationDuration: 420,
            fit: true,
            padding: 60,
            nodeRepulsion: 26000,
            idealEdgeLength: 185,
            edgeElasticity: 90,
            nodeOverlap: 52,
            componentSpacing: 140,
            nestingFactor: 1.35,
            gravity: 0.25,
            numIter: 800
          },
      minZoom: 0.25,
      maxZoom: 3,
      wheelSensitivity: 0.25
    });

    lastRenderSignature = signature;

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
      if (!cyInstance) return;
      const positions = {};
      cyInstance.nodes('.person-node').forEach((n) => {
        const pos = n.position();
        positions[n.id()] = {
          x: Math.round(pos.x),
          y: Math.round(pos.y)
        };
      });
      if (lastCallbacks && typeof lastCallbacks.onPositionsChange === 'function') {
        lastCallbacks.onPositionsChange(positions);
      }
    });
  }

  function relayout() {
    if (cyInstance) {
      runCoseLayout(cyInstance, true);
    }
  }

  function fit() {
    if (cyInstance) {
      cyInstance.fit(undefined, 55);
    }
  }

  function zoomBy(factor) {
    if (!cyInstance) return;
    const current = cyInstance.zoom();
    const next = Math.max(0.25, Math.min(3, current * factor));
    const extent = cyInstance.extent();
    cyInstance.zoom({
      level: next,
      renderedPosition: {
        x: cyInstance.width() / 2,
        y: cyInstance.height() / 2
      }
    });
    void extent;
  }

  function resize() {
    if (cyInstance) {
      cyInstance.resize();
      cyInstance.fit(undefined, 55);
    }
  }

  global.CRM_GRAPH = {
    render,
    relayout,
    fit,
    zoomBy,
    resize,
    createInitialsAvatarDataUri,
    getInitials,
    getAvatarColor
  };
})(window);
