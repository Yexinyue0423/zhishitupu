const state = {
  graph: null,
  visibleNodes: [],
  visibleLinks: [],
  selectedNode: null,
  selectedLink: null,
  zoom: null,
  simulation: null,
  transform: d3.zoomIdentity,
  renderToken: 0,
  filters: {
    query: "",
    core: "all",
    edgeLayer: "all",
    minWeight: 1,
    showIsolated: false,
    iemp: new Set()
  }
};

const colors = {
  "核心": "#b64242",
  "强半边缘": "#d48220",
  "弱半边缘": "#4d7f53",
  "边缘": "#6d7786",
  "未分层": "#326fb3",
  "默认": "#7656a3"
};

const coreOrder = ["核心", "强半边缘", "弱半边缘", "边缘", "未分层"];

const svg = d3.select("#graph");
const root = svg.append("g").attr("class", "viewport");
const linkLayer = root.append("g").attr("class", "links");
const linkHitLayer = root.append("g").attr("class", "link-hits");
const labelLayer = root.append("g").attr("class", "edge-labels");
const nodeLayer = root.append("g").attr("class", "nodes");
const nodeLabelLayer = root.append("g").attr("class", "node-labels");

svg.append("defs")
  .append("marker")
  .attr("id", "arrow")
  .attr("viewBox", "0 -5 10 10")
  .attr("refX", 14)
  .attr("refY", 0)
  .attr("markerWidth", 7)
  .attr("markerHeight", 7)
  .attr("orient", "auto")
  .append("path")
  .attr("d", "M0,-5L10,0L0,5")
  .attr("fill", "#8b96a5")
  .attr("opacity", 0.72);

const controls = {
  nodeCount: document.querySelector("#nodeCount"),
  edgeCount: document.querySelector("#edgeCount"),
  visibleCount: document.querySelector("#visibleCount"),
  statusText: document.querySelector("#statusText"),
  searchInput: document.querySelector("#searchInput"),
  coreSelect: document.querySelector("#coreSelect"),
  edgeLayerSelect: document.querySelector("#edgeLayerSelect"),
  weightRange: document.querySelector("#weightRange"),
  weightOutput: document.querySelector("#weightOutput"),
  isolatedToggle: document.querySelector("#isolatedToggle"),
  iempChecks: document.querySelector("#iempChecks"),
  legend: document.querySelector("#legend"),
  details: document.querySelector("#details"),
  detailTag: document.querySelector("#detailTag")
};

init();

async function init() {
  try {
    if (window.GRAPH_DATA) {
      state.graph = window.GRAPH_DATA;
    } else {
      const response = await fetch("./data/graph.json");
      if (!response.ok) throw new Error(`数据加载失败：${response.status}`);
      state.graph = await response.json();
    }
    normalizeGraph(state.graph);
    setupControls();
    setupZoom();
    applyFilters();
    window.addEventListener("resize", debounce(() => {
      updateSize();
      fitToView(false);
    }, 160));
    if (window.lucide) window.lucide.createIcons();
  } catch (error) {
    controls.statusText.textContent = error.message;
    controls.details.className = "details-empty";
    controls.details.textContent = "无法加载图谱数据。请通过本地服务器打开页面，而不是直接双击 HTML 文件。";
  }
}

function normalizeGraph(graph) {
  graph.nodes.forEach((node) => {
    node.radius = Math.max(7, Math.min(22, 7 + Number(node.importance || 1) * 2 + Math.sqrt(Number(node.degree || node.edgeDegree || 0))));
    node.searchText = [
      node.id,
      node.label,
      node.nodeType,
      node.corePeriphery,
      node.iemp,
      node.description,
      node.sourceRef,
      node.notes
    ].join(" ").toLowerCase();
  });

  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  graph.links.forEach((link) => {
    link.sourceId = link.source;
    link.targetId = link.target;
    link.sourceNode = nodeById.get(link.sourceId);
    link.targetNode = nodeById.get(link.targetId);
    link.searchText = [
      link.label,
      link.edgeLayer,
      link.iemp,
      link.economicSubtype,
      link.flowType,
      link.evidenceRef,
      link.evidenceSnippet,
      link.sourceId,
      link.targetId
    ].join(" ").toLowerCase();
  });
}

function setupControls() {
  controls.nodeCount.textContent = state.graph.summary.nodeCount;
  controls.edgeCount.textContent = state.graph.summary.edgeCount;

  const coreValues = unique(state.graph.nodes.map((node) => node.corePeriphery))
    .sort((a, b) => coreRank(a) - coreRank(b));
  coreValues.forEach((value) => controls.coreSelect.append(option(value, value)));

  const layerValues = unique(state.graph.links.map((link) => link.edgeLayer)).sort();
  layerValues.forEach((value) => controls.edgeLayerSelect.append(option(value, value)));

  const iempValues = unique(Object.keys(state.graph.summary.iempCounts)).sort();
  state.filters.iemp = new Set(iempValues);
  controls.iempChecks.innerHTML = iempValues.map((value) => `
    <label class="check-row">
      <input type="checkbox" value="${escapeAttr(value)}" checked />
      <span>${escapeHtml(value)}</span>
    </label>
  `).join("");

  controls.legend.innerHTML = coreOrder.map((key) => `
    <div class="legend-item">
      <span><i class="swatch" style="background:${colors[key]}"></i>${key}</span>
      <strong>${state.graph.summary.coreCounts[key] || 0}</strong>
    </div>
  `).join("");

  controls.searchInput.addEventListener("input", () => {
    state.filters.query = controls.searchInput.value.trim().toLowerCase();
    applyFilters();
  });
  controls.coreSelect.addEventListener("change", () => {
    state.filters.core = controls.coreSelect.value;
    applyFilters();
  });
  controls.edgeLayerSelect.addEventListener("change", () => {
    state.filters.edgeLayer = controls.edgeLayerSelect.value;
    applyFilters();
  });
  controls.weightRange.addEventListener("input", () => {
    state.filters.minWeight = Number(controls.weightRange.value);
    controls.weightOutput.textContent = controls.weightRange.value;
    applyFilters();
  });
  controls.isolatedToggle.addEventListener("change", () => {
    state.filters.showIsolated = controls.isolatedToggle.checked;
    applyFilters();
  });
  controls.iempChecks.addEventListener("change", () => {
    state.filters.iemp = new Set(Array.from(controls.iempChecks.querySelectorAll("input:checked")).map((input) => input.value));
    applyFilters();
  });

  document.querySelector("#resetButton").addEventListener("click", resetFilters);
  document.querySelector("#fitButton").addEventListener("click", () => fitToView(true));
  document.querySelector("#zoomIn").addEventListener("click", () => svg.transition().duration(220).call(state.zoom.scaleBy, 1.25));
  document.querySelector("#zoomOut").addEventListener("click", () => svg.transition().duration(220).call(state.zoom.scaleBy, 0.8));
  document.querySelector("#exportButton").addEventListener("click", exportPng);
}

function setupZoom() {
  state.zoom = d3.zoom()
    .scaleExtent([0.18, 4])
    .on("zoom", (event) => {
      state.transform = event.transform;
      root.attr("transform", event.transform);
    });
  svg.call(state.zoom);
}

function applyFilters() {
  const query = state.filters.query;
  const core = state.filters.core;
  const edgeLayer = state.filters.edgeLayer;
  const minWeight = state.filters.minWeight;
  const iempFilters = state.filters.iemp;

  const nodeBase = new Set(
    state.graph.nodes
      .filter((node) => core === "all" || node.corePeriphery === core)
      .filter((node) => nodeMatchesIemp(node, iempFilters))
      .filter((node) => !query || node.searchText.includes(query))
      .map((node) => node.id)
  );

  const queryLinkMatches = !query
    ? new Set()
    : new Set(state.graph.links.filter((link) => link.searchText.includes(query)).flatMap((link) => [link.sourceId, link.targetId]));

  const expandedNodeSet = new Set([...nodeBase, ...queryLinkMatches]);

  const links = state.graph.links
    .filter((link) => link.weight >= minWeight)
    .filter((link) => edgeLayer === "all" || link.edgeLayer === edgeLayer)
    .filter((link) => expandedNodeSet.has(link.sourceId) && expandedNodeSet.has(link.targetId))
    .filter((link) => !query || link.searchText.includes(query) || nodeBase.has(link.sourceId) || nodeBase.has(link.targetId));

  const connectedIds = new Set(links.flatMap((link) => [link.sourceId, link.targetId]));
  const visibleIds = state.filters.showIsolated ? expandedNodeSet : connectedIds;
  const nodes = state.graph.nodes.filter((node) => visibleIds.has(node.id));

  state.visibleNodes = nodes.map((node) => ({ ...node }));
  const visibleById = new Map(state.visibleNodes.map((node) => [node.id, node]));
  state.visibleLinks = links
    .filter((link) => visibleById.has(link.sourceId) && visibleById.has(link.targetId))
    .map((link) => ({
      ...link,
      source: visibleById.get(link.sourceId),
      target: visibleById.get(link.targetId)
    }));

  state.selectedNode = null;
  state.selectedLink = null;
  renderGraph();
  renderDetails(null);
}

function renderGraph() {
  const renderToken = ++state.renderToken;
  updateSize();
  controls.visibleCount.textContent = `${state.visibleNodes.length} / ${state.visibleLinks.length}`;
  controls.statusText.textContent = state.visibleNodes.length
    ? `当前显示 ${state.visibleNodes.length} 个节点、${state.visibleLinks.length} 条关系。拖拽节点调整局部结构，滚轮缩放。`
    : "当前筛选没有匹配结果。";

  const { width, height } = getSvgSize();
  if (state.simulation) state.simulation.stop();

  const link = linkLayer.selectAll("line")
    .data(state.visibleLinks, (d) => d.id)
    .join("line")
    .attr("class", "link")
    .attr("stroke-width", (d) => 0.8 + Number(d.weight || 1) * 0.45)
    .attr("marker-end", (d) => d.directed ? "url(#arrow)" : null);

  const linkHit = linkHitLayer.selectAll("line")
    .data(state.visibleLinks, (d) => d.id)
    .join("line")
    .attr("class", "link-hit")
    .on("click", (event, d) => {
      event.stopPropagation();
      state.selectedNode = null;
      state.selectedLink = d;
      renderDetails({ type: "link", data: d });
      updateSelection();
    });

  const edgeLabels = labelLayer.selectAll("text")
    .data(state.visibleLinks.filter((d) => d.weight >= 5), (d) => d.id)
    .join("text")
    .attr("class", "edge-label")
    .text((d) => d.label);

  const node = nodeLayer.selectAll("g")
    .data(state.visibleNodes, (d) => d.id)
    .join((enter) => {
      const g = enter.append("g").attr("class", "node");
      g.append("circle")
        .attr("r", (d) => d.radius)
        .attr("fill", (d) => colors[d.corePeriphery] || colors["默认"]);
      g.on("click", (event, d) => {
        event.stopPropagation();
        state.selectedNode = d;
        state.selectedLink = null;
        renderDetails({ type: "node", data: d });
        updateSelection();
      });
      g.call(dragBehavior());
      return g;
    }, (update) => update, (exit) => exit.remove());

  node.select("circle")
    .attr("r", (d) => d.radius)
    .attr("fill", (d) => colors[d.corePeriphery] || colors["默认"]);

  const nodeLabels = nodeLabelLayer.selectAll("text")
    .data(state.visibleNodes.filter((d) => d.importance >= 4 || d.coreLevel <= 2 || d.edgeDegree >= 4), (d) => d.id)
    .join("text")
    .attr("class", "node-label")
    .text((d) => d.label);

  state.simulation = d3.forceSimulation(state.visibleNodes)
    .force("link", d3.forceLink(state.visibleLinks).id((d) => d.id).distance((d) => 72 + (6 - Number(d.weight || 1)) * 11).strength(0.64))
    .force("charge", d3.forceManyBody().strength((d) => -110 - Number(d.importance || 1) * 24))
    .force("center", d3.forceCenter(width / 2, height / 2))
    .force("x", d3.forceX(width / 2).strength(0.035))
    .force("y", d3.forceY(height / 2).strength(0.035))
    .force("collide", d3.forceCollide().radius((d) => d.radius + 8))
    .on("tick", () => {
      link
        .attr("x1", (d) => d.source.x)
        .attr("y1", (d) => d.source.y)
        .attr("x2", (d) => d.target.x)
        .attr("y2", (d) => d.target.y);
      linkHit
        .attr("x1", (d) => d.source.x)
        .attr("y1", (d) => d.source.y)
        .attr("x2", (d) => d.target.x)
        .attr("y2", (d) => d.target.y);
      edgeLabels
        .attr("x", (d) => (d.source.x + d.target.x) / 2)
        .attr("y", (d) => (d.source.y + d.target.y) / 2);
      node.attr("transform", (d) => `translate(${d.x},${d.y})`);
      nodeLabels
        .attr("x", (d) => d.x + d.radius + 4)
        .attr("y", (d) => d.y + 4);
    })
    .on("end", () => {
      if (renderToken === state.renderToken) fitToView(false);
    });

  svg.on("click", () => {
    state.selectedNode = null;
    state.selectedLink = null;
    renderDetails(null);
    updateSelection();
  });

  [600, 1500, 3200].forEach((delay) => {
    window.setTimeout(() => {
      if (renderToken === state.renderToken) fitToView(false);
    }, delay);
  });
}

function dragBehavior() {
  return d3.drag()
    .on("start", (event, d) => {
      if (!event.active) state.simulation.alphaTarget(0.3).restart();
      d.fx = d.x;
      d.fy = d.y;
    })
    .on("drag", (event, d) => {
      d.fx = event.x;
      d.fy = event.y;
    })
    .on("end", (event, d) => {
      if (!event.active) state.simulation.alphaTarget(0);
      d.fx = null;
      d.fy = null;
    });
}

function updateSelection() {
  nodeLayer.selectAll(".node").classed("selected", (d) => state.selectedNode && d.id === state.selectedNode.id);
  linkLayer.selectAll(".link")
    .attr("stroke", (d) => state.selectedLink && d.id === state.selectedLink.id ? "#17202a" : "#8b96a5")
    .attr("stroke-opacity", (d) => state.selectedLink && d.id === state.selectedLink.id ? 0.9 : 0.42);
}

function renderDetails(selection) {
  if (!selection) {
    controls.detailTag.textContent = "未选择";
    controls.details.className = "details-empty";
    controls.details.textContent = "点击节点或关系查看描述、权力类型与证据来源。";
    return;
  }

  controls.details.className = "";
  if (selection.type === "node") {
    const node = selection.data;
    controls.detailTag.textContent = node.corePeriphery;
    controls.details.innerHTML = `
      <div class="detail-title">
        <h3>${escapeHtml(node.label)}</h3>
        <p>${escapeHtml(node.description || "暂无描述")}</p>
      </div>
      <div class="badges">
        ${badge(node.nodeType)}
        ${badge(node.corePeriphery)}
        ${splitTags(node.iemp).map(badge).join("")}
      </div>
      <div class="kv-grid">
        ${kv("重要度", node.importance)}
        ${kv("关系度", node.degree)}
        ${kv("PageRank", formatNumber(node.pagerank))}
        ${kv("社群", node.modularityClass >= 0 ? node.modularityClass : "未标注")}
      </div>
      ${detailBlock("来源", node.sourceRef)}
      ${detailBlock("说明", node.notes)}
      ${detailBlock("分层依据", node.coreBasis)}
    `;
  } else {
    const link = selection.data;
    controls.detailTag.textContent = "关系";
    controls.details.innerHTML = `
      <div class="detail-title">
        <h3>${escapeHtml(link.sourceId)} → ${escapeHtml(link.targetId)}</h3>
        <p>${escapeHtml(link.label || "未命名关系")}</p>
      </div>
      <div class="badges">
        ${badge(link.edgeLayer)}
        ${badge(`权重 ${link.weight}`)}
        ${splitTags(link.iemp).map(badge).join("")}
      </div>
      <div class="kv-grid">
        ${kv("金融流类型", link.flowType || "未标注")}
        ${kv("方向", link.directed ? "有向" : "无向")}
      </div>
      ${detailBlock("经济机制", link.economicSubtype)}
      ${detailBlock("天津范围判定", link.tianjinScope)}
      ${detailBlock("证据来源", link.evidenceRef)}
      ${detailBlock("证据摘录", truncate(link.evidenceSnippet, 900))}
    `;
  }
}

function resetFilters() {
  controls.searchInput.value = "";
  controls.coreSelect.value = "all";
  controls.edgeLayerSelect.value = "all";
  controls.weightRange.value = "1";
  controls.weightOutput.textContent = "1";
  controls.isolatedToggle.checked = false;
  controls.iempChecks.querySelectorAll("input").forEach((input) => {
    input.checked = true;
  });
  state.filters.query = "";
  state.filters.core = "all";
  state.filters.edgeLayer = "all";
  state.filters.minWeight = 1;
  state.filters.showIsolated = false;
  state.filters.iemp = new Set(Array.from(controls.iempChecks.querySelectorAll("input")).map((input) => input.value));
  applyFilters();
}

function fitToView(animate = true) {
  if (!state.visibleNodes.length) return;
  const { width, height } = getSvgSize();
  const bounds = root.node().getBBox();
  if (!bounds.width || !bounds.height) return;
  const scale = Math.max(0.18, Math.min(1.5, 0.86 / Math.max(bounds.width / width, bounds.height / height)));
  const tx = width / 2 - scale * (bounds.x + bounds.width / 2);
  const ty = height / 2 - scale * (bounds.y + bounds.height / 2);
  const target = d3.zoomIdentity.translate(tx, ty).scale(scale);
  const selection = animate ? svg.transition().duration(420) : svg;
  selection.call(state.zoom.transform, target);
}

function updateSize() {
  const box = svg.node().getBoundingClientRect();
  svg.attr("viewBox", `0 0 ${Math.max(320, box.width)} ${Math.max(420, box.height)}`);
}

function getSvgSize() {
  const box = svg.node().getBoundingClientRect();
  return {
    width: Math.max(320, box.width),
    height: Math.max(420, box.height)
  };
}

async function exportPng() {
  const { width, height } = getSvgSize();
  const clone = svg.node().cloneNode(true);
  clone.setAttribute("width", width);
  clone.setAttribute("height", height);
  clone.insertAdjacentHTML("afterbegin", `<style>${collectCss()}</style>`);
  const serialized = new XMLSerializer().serializeToString(clone);
  const blob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const image = new Image();
  image.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(width * 2);
    canvas.height = Math.ceil(height * 2);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fdfdfb";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(2, 2);
    ctx.drawImage(image, 0, 0, width, height);
    URL.revokeObjectURL(url);
    const pngUrl = canvas.toDataURL("image/png");
    const a = document.createElement("a");
    a.href = pngUrl;
    a.download = "天津金融IEMP知识图谱.png";
    a.click();
  };
  image.src = url;
}

function collectCss() {
  return `
    .link{stroke:#8b96a5;stroke-opacity:.42}
    .node circle{stroke:rgba(18,28,42,.68);stroke-width:1.4px}
    .node-label{font:740 11px Arial,"Microsoft YaHei",sans-serif;paint-order:stroke;stroke:rgba(255,255,255,.9);stroke-width:3px;stroke-linejoin:round;fill:#1d2835}
    .edge-label{font:10px Arial,"Microsoft YaHei",sans-serif;paint-order:stroke;stroke:rgba(255,255,255,.88);stroke-width:3px;fill:#667283}
  `;
}

function nodeMatchesIemp(node, selected) {
  if (!selected.size) return true;
  const tags = splitTags(node.iemp);
  if (!tags.length) return true;
  return tags.some((tag) => selected.has(tag));
}

function splitTags(value) {
  return String(value || "")
    .replaceAll("；", ";")
    .split(";")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function detailBlock(title, value) {
  if (!value) return "";
  return `
    <section class="detail-block">
      <h4>${escapeHtml(title)}</h4>
      <p>${escapeHtml(value)}</p>
    </section>
  `;
}

function kv(label, value) {
  return `<div><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`;
}

function badge(value) {
  if (!value) return "";
  return `<span class="badge">${escapeHtml(value)}</span>`;
}

function option(value, label) {
  const element = document.createElement("option");
  element.value = value;
  element.textContent = label;
  return element;
}

function unique(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

function coreRank(value) {
  const index = coreOrder.indexOf(value);
  return index === -1 ? 99 : index;
}

function formatNumber(value) {
  const number = Number(value || 0);
  return number ? number.toFixed(4) : "0";
}

function truncate(value, max) {
  const text = String(value || "");
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttr(value) {
  return escapeHtml(value);
}

function debounce(fn, delay) {
  let timer = null;
  return (...args) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), delay);
  };
}
