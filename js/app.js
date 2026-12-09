(() => {
  "use strict";

  const { PROJECTS, WEDDING_PHOTOS } = window.TIMELINE_DATA;

  const LAYOUT = {
    minCanvasWidth: 1480,
    padLeft: 10,
    padRight: 114,
    minUsableWidth: 800,
    minStem: 16,
    maxHalfRatio: 0.45,
    hoverHalfRatio: 0.47,
    labelPadX: 6,
    labelPadY: 3,
    edgeGap: 18,
  };

  const MOTION = {
    spreadDecay: 20,
    stretchRadius: 165,
    fadeRadius: 155,
    maxFadeOpacity: 0.88,
    maxSpreadAmp: 0.36,
    hysteresisLabel: -8,
    hysteresisStem: -12,
    sidePenalty: 28,
  };

  const DEFAULT_CONFIG = {
    spread: 420,
    stretch: 0.36,
    waveHeight: 245,
    dimOpacity: 0.16,
    imageSize: 145,
    filter: "all",
  };

  const config = { ...DEFAULT_CONFIG };

  const dom = {
    viewport: document.getElementById("timelineViewport"),
    canvas: document.getElementById("timelineCanvas"),
    nodesLayer: document.getElementById("nodesLayer"),
    centerPreview: document.getElementById("centerPreview"),
    settingsToggleBtn: document.getElementById("settingsToggleBtn"),
    settingsPopover: document.getElementById("settingsPopover"),
    resetParamsBtn: document.getElementById("resetParamsBtn"),
  };

  // Tải & giải mã sẵn ảnh cho từng mục để lướt chuột nhanh là đổi ảnh ngay, không bị khựng
  const projectImagePool = PROJECTS.map((_project, idx) => {
    const img = new Image();
    img.className = "timeline-preview__img";
    img.alt = "";
    img.decoding = "sync";
    img.src = WEDDING_PHOTOS[idx % WEDDING_PHOTOS.length];
    if (typeof img.decode === "function") {
      img.decode().catch(() => {});
    }
    return img;
  });

  const state = {
    nodes: [],
    activeIndex: -1,
    rafPending: false,
    lastPointer: null,
    canvasWidth: 0,
    maxHalf: 0,
    scrollLeft: 0,
  };

  // Đọc bề rộng chữ bằng canvas ẩn để tính khung né va chạm chính xác
  const measureCtx = document.createElement("canvas").getContext("2d");
  function measureLabelWidth(text) {
    measureCtx.font = '500 9px "IBM Plex Mono", ui-monospace, monospace';
    return Math.ceil(measureCtx.measureText(text).width + text.length * 0.28) + 12;
  }

  function boxesOverlap(a, b) {
    return !(
      a.right <= b.left ||
      a.left >= b.right ||
      a.bottom <= b.top ||
      a.top >= b.bottom
    );
  }

  function getVisibleProjects() {
    const visible = [];
    for (let i = 0; i < PROJECTS.length; i++) {
      const project = PROJECTS[i];
      if (config.filter === "all" || project.type === config.filter) {
        visible.push({ ...project, origIndex: i });
      }
    }
    return visible;
  }

  // Sắp xếp vị trí các nhánh theo hình gợn sóng và tự dịch chuyển nếu chữ bị đè lên nhau
  function computeWaveLayout(projects, width, height) {
    const centerY = Math.round(height * 0.5);
    const usableWidth = Math.max(
      width - LAYOUT.padLeft - LAYOUT.padRight,
      LAYOUT.minUsableWidth,
    );
    const maxAvailableHalf = Math.max(Math.floor(height * LAYOUT.maxHalfRatio), 180);
    const maxWaveAmp = Math.min(maxAvailableHalf - 30, config.waveHeight);

    const placedUp = [];
    const placedDown = [];

    return projects.map((project) => {
      const x = Math.round(LAYOUT.padLeft + project.xNorm * usableWidth);
      const direction = project.dir;
      const targetDist = Math.round(LAYOUT.minStem + project.hNorm * maxWaveAmp);

      const isCaseStudy = project.type === "case-study";
      const labelW = Math.max(measureLabelWidth(project.title), isCaseStudy ? 84 : 0);
      const labelH = isCaseStudy ? 22 : 12;
      const placedSameSide = direction === "up" ? placedUp : placedDown;

      const makeBox = (dist) => {
        const tipY = direction === "up" ? centerY - dist : centerY + dist;
        const boxTop = tipY - 5;
        return {
          tipY,
          box: {
            left: x - 2,
            right: x + labelW + LAYOUT.labelPadX,
            top: boxTop - LAYOUT.labelPadY / 2,
            bottom: boxTop + labelH + LAYOUT.labelPadY / 2,
          },
        };
      };

      let chosenDist = targetDist;
      let candidate = makeBox(chosenDist);

      if (placedSameSide.some((b) => boxesOverlap(candidate.box, b))) {
        const maxSearch = Math.max(maxAvailableHalf + 60, 340);
        let found = false;

        for (let offset = 6; offset <= maxSearch; offset += 6) {
          const outward = targetDist + offset;
          if (outward <= maxAvailableHalf - 16) {
            const outCand = makeBox(outward);
            if (!placedSameSide.some((b) => boxesOverlap(outCand.box, b))) {
              chosenDist = outward;
              candidate = outCand;
              found = true;
              break;
            }
          }

          const inward = targetDist - offset;
          if (inward >= LAYOUT.minStem) {
            const inCand = makeBox(inward);
            if (!placedSameSide.some((b) => boxesOverlap(inCand.box, b))) {
              chosenDist = inward;
              candidate = inCand;
              found = true;
              break;
            }
          }
        }

        if (!found) {
          let extra = maxAvailableHalf;
          while (
            placedSameSide.some((b) => boxesOverlap(makeBox(extra).box, b)) &&
            extra < 640
          ) {
            extra += 18;
          }
          chosenDist = extra;
          candidate = makeBox(chosenDist);
        }
      }

      placedSameSide.push(candidate.box);

      return {
        ...project,
        x,
        labelW,
        centerY,
        direction,
        stemLength: Math.round(chosenDist),
        tipY: Math.round(candidate.tipY),
      };
    });
  }

  // Đổi chiều cao thân cây bằng GPU (scaleY + translate3d) thay vì sửa height/top để tránh giật layout
  function applyStemLength(entry, targetLen) {
    if (entry.lastStem === targetLen) return;
    entry.lastStem = targetLen;
    const scaleY = (targetLen / entry.renderStem).toFixed(4);
    const deltaY =
      entry.direction === "up"
        ? -(targetLen - entry.renderStem)
        : targetLen - entry.renderStem;
    entry.stemEl.style.transform = `scaleY(${scaleY})`;
    entry.labelEl.style.transform = `translate3d(0, ${deltaY}px, 0)`;
  }

  function setNodeTransform(entry, x, opacity) {
    if (entry.lastX !== x) {
      entry.lastX = x;
      entry.el.style.transform = `translate3d(${x}px, 0, 0)`;
    }
    if (entry.lastOpacity !== opacity) {
      entry.lastOpacity = opacity;
      entry.el.style.opacity = opacity;
    }
  }

  // Giữ khoảng đệm hai đầu lề để cây đang chọn không bị giật lùi sát vào cây đầu/cuối khi lướt tuần tự
  function computeActivePosition(index, activeX, firstX, lastX) {
    if (index <= 0 || index >= state.nodes.length - 1) return activeX;
    const dxFromFirst = activeX - firstX;
    const dxToLast = lastX - activeX;
    const edgeFactor = config.spread / 420;
    const leftCushion =
      135 *
      edgeFactor *
      (1 - Math.exp(-dxFromFirst / 55)) *
      Math.exp(-dxFromFirst / 260);
    const rightCushion =
      95 *
      edgeFactor *
      (1 - Math.exp(-dxToLast / 55)) *
      Math.exp(-dxToLast / 260);

    return Math.max(
      firstX + LAYOUT.edgeGap,
      Math.min(
        lastX - LAYOUT.edgeGap,
        Math.round((activeX + leftCushion - rightCushion) * 10) / 10,
      ),
    );
  }

  // Kích hoạt cây đang hover: hiện ảnh giữa, kéo cao các cây lân cận, dạt hai bên và làm mờ cây ở xa
  function setActiveNode(index) {
    if (index === state.activeIndex) return;
    state.activeIndex = index;

    if (index < 0) {
      dom.canvas.classList.remove("has-active");
      dom.centerPreview.classList.remove("is-visible");
      for (let i = 0; i < state.nodes.length; i++) {
        const entry = state.nodes[i];
        entry.el.classList.remove("is-active");
        setNodeTransform(entry, entry.x, "1");
        applyStemLength(entry, entry.baseStem);
      }
      return;
    }

    const activeEntry = state.nodes[index];
    if (dom.centerPreview.firstChild !== activeEntry.imgEl) {
      dom.centerPreview.replaceChildren(activeEntry.imgEl);
    }
    dom.centerPreview.classList.add("is-visible");
    dom.canvas.classList.add("has-active");

    const activeX = activeEntry.x;
    const firstX = state.nodes[0].x;
    const lastX = state.nodes[state.nodes.length - 1].x;
    const activePosX = computeActivePosition(index, activeX, firstX, lastX);

    const baseSpanL = activeX - firstX;
    const baseSpanR = lastX - activeX;
    const targetSpanL = activePosX - firstX;
    const targetSpanR = lastX - activePosX;
    const ampL =
      targetSpanL > 1
        ? Math.min(MOTION.maxSpreadAmp, (config.spread * 0.9) / targetSpanL)
        : 0;
    const ampR =
      targetSpanR > 1
        ? Math.min(MOTION.maxSpreadAmp, config.spread / targetSpanR)
        : 0;

    for (let i = 0; i < state.nodes.length; i++) {
      const entry = state.nodes[i];
      const dx = entry.x - activeX;
      const absDx = Math.abs(dx);

      const boost =
        1 + config.stretch * Math.exp(-Math.pow(absDx / MOTION.stretchRadius, 2));
      const targetStem = Math.min(state.maxHalf, Math.round(entry.baseStem * boost));
      applyStemLength(entry, targetStem);

      if (i === index) {
        entry.el.classList.add("is-active");
        setNodeTransform(entry, activePosX, "1");
        continue;
      }

      entry.el.classList.remove("is-active");
      let shiftedX = entry.x;

      if (dx < 0 && baseSpanL > 1) {
        const u = (activeX - entry.x) / baseSpanL;
        const uMapped =
          u + ampL * (1 - u) * (1 - Math.exp(-u * MOTION.spreadDecay));
        shiftedX = Math.round((activePosX - uMapped * targetSpanL) * 10) / 10;
      } else if (dx > 0 && baseSpanR > 1) {
        const v = (entry.x - activeX) / baseSpanR;
        const vMapped =
          v + ampR * (1 - v) * (1 - Math.exp(-v * MOTION.spreadDecay));
        shiftedX = Math.round((activePosX + vMapped * targetSpanR) * 10) / 10;
      }

      const fadeOpacity = (
        config.dimOpacity +
        (MOTION.maxFadeOpacity - config.dimOpacity) *
          Math.exp(-Math.pow(absDx / MOTION.fadeRadius, 2))
      ).toFixed(2);
      setNodeTransform(entry, shiftedX, fadeOpacity);
    }
  }

  function getNodeTipY(node, centerY) {
    return node.direction === "up"
      ? centerY - node.lastStem
      : centerY + node.lastStem;
  }

  function findNearestNodeIndex(canvasX, canvasY) {
    if (!state.nodes.length) return -1;
    const centerY = state.nodes[0].centerY;
    const pointerDir = canvasY <= centerY ? "up" : "down";

    // Ưu tiên 1: Chuột nằm trực tiếp trên vùng chữ của cây nào thì bắt ngay cây đó
    let bestLabelIdx = -1;
    let bestLabelScore = Infinity;

    for (let i = 0; i < state.nodes.length; i++) {
      const node = state.nodes[i];
      const curX = node.lastX;
      const curTipY = getNodeTipY(node, centerY);

      if (
        canvasX >= curX - 6 &&
        canvasX <= curX + node.labelW + 6 &&
        canvasY >= curTipY - 8 &&
        canvasY <= curTipY + 18
      ) {
        const sticky = i === state.activeIndex ? MOTION.hysteresisLabel : 0;
        const labelScore =
          Math.abs(canvasY - (curTipY + 4)) * 2 +
          Math.abs(canvasX - curX) * 0.15 +
          sticky;
        if (labelScore < bestLabelScore) {
          bestLabelScore = labelScore;
          bestLabelIdx = i;
        }
      }
    }

    if (bestLabelIdx !== -1) return bestLabelIdx;

    // 2. Fallback to stem proximity using live coordinates + sticky hysteresis
    let bestIdx = -1;
    let bestScore = Infinity;

    for (let i = 0; i < state.nodes.length; i++) {
      const node = state.nodes[i];
      const curX = node.lastX;
      const curTipY = getNodeTipY(node, centerY);
      const minY = Math.min(centerY, curTipY) - 10;
      const maxY = Math.max(centerY, curTipY) + 10;
      const stemDy =
        canvasY < minY ? minY - canvasY : canvasY > maxY ? canvasY - maxY : 0;

      const dx = Math.abs(canvasX - curX);
      const sidePenalty = node.direction === pointerDir ? 0 : MOTION.sidePenalty;
      const hysteresis = i === state.activeIndex ? MOTION.hysteresisStem : 0;
      const score = dx + stemDy * 0.4 + sidePenalty + hysteresis;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    return bestIdx;
  }

  function createNodeElement(item) {
    const node = document.createElement("div");
    node.className = "timeline-node";
    node.style.transform = `translate3d(${item.x}px, 0, 0)`;

    const stem = document.createElement("div");
    stem.className = `timeline-node__stem ${item.direction === "up" ? "is-up" : "is-down"}`;
    stem.style.top = item.direction === "up" ? `${-item.stemLength}px` : "0px";
    stem.style.height = `${item.stemLength}px`;

    const label = document.createElement("div");
    label.className = "timeline-node__label";
    label.style.top =
      item.direction === "up"
        ? `${-item.stemLength}px`
        : `${item.stemLength}px`;

    const dot = document.createElement("span");
    dot.className = "timeline-node__dot";
    dot.setAttribute("aria-hidden", "true");

    const textWrap = document.createElement("span");
    textWrap.className = "timeline-node__text";

    const titleEl = document.createElement("span");
    titleEl.className = "timeline-node__title";
    titleEl.textContent = item.title;
    textWrap.appendChild(titleEl);

    if (item.type === "case-study") {
      const badgeEl = document.createElement("span");
      badgeEl.className = "timeline-node__badge";
      badgeEl.textContent = "[CASE STUDY]";
      textWrap.appendChild(badgeEl);
    }

    label.appendChild(dot);
    label.appendChild(textWrap);
    node.appendChild(stem);
    node.appendChild(label);

    return {
      el: node,
      stemEl: stem,
      labelEl: label,
      x: item.x,
      labelW: item.labelW,
      baseStem: item.stemLength,
      renderStem: item.stemLength,
      centerY: item.centerY,
      direction: item.direction,
      imgEl: projectImagePool[item.origIndex],
      lastX: item.x,
      lastOpacity: "1",
      lastStem: item.stemLength,
    };
  }

  function renderTimeline() {
    const canvasWidth = Math.max(dom.viewport.clientWidth, LAYOUT.minCanvasWidth);
    const canvasHeight = dom.viewport.clientHeight;
    dom.canvas.style.width = `${canvasWidth}px`;

    state.canvasWidth = canvasWidth;
    state.maxHalf = Math.floor(canvasHeight * LAYOUT.hoverHalfRatio);
    state.scrollLeft = dom.viewport.scrollLeft;
    state.activeIndex = -1;
    state.nodes = [];

    dom.nodesLayer.innerHTML = "";
    dom.canvas.classList.remove("has-active");
    dom.centerPreview.classList.remove("is-visible");

    const layoutItems = computeWaveLayout(
      getVisibleProjects(),
      canvasWidth,
      canvasHeight,
    );
    const fragment = document.createDocumentFragment();

    for (let i = 0; i < layoutItems.length; i++) {
      const entry = createNodeElement(layoutItems[i]);
      state.nodes.push(entry);
      fragment.appendChild(entry.el);
    }

    dom.nodesLayer.appendChild(fragment);
  }

  function renderTimelineAnimated() {
    dom.nodesLayer.classList.add("is-entering");
    renderTimeline();
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        dom.nodesLayer.classList.remove("is-entering");
      });
    });
  }

  function updateWaveHeightSmoothly() {
    const layoutItems = computeWaveLayout(
      getVisibleProjects(),
      state.canvasWidth,
      dom.viewport.clientHeight,
    );
    for (let i = 0; i < state.nodes.length && i < layoutItems.length; i++) {
      const entry = state.nodes[i];
      entry.baseStem = layoutItems[i].stemLength;
      applyStemLength(entry, entry.baseStem);
    }
  }

  // Pointer & Scroll Events
  function handlePointerUpdate() {
    state.rafPending = false;
    if (!state.lastPointer) return;
    const nearest = findNearestNodeIndex(
      state.lastPointer.clientX + state.scrollLeft,
      state.lastPointer.clientY,
    );
    setActiveNode(nearest);
  }

  dom.viewport.addEventListener(
    "scroll",
    () => {
      state.scrollLeft = dom.viewport.scrollLeft;
    },
    { passive: true },
  );

  dom.viewport.addEventListener(
    "pointermove",
    (e) => {
      if (e.target.closest(".timeline-controls")) {
        setActiveNode(-1);
        return;
      }
      state.lastPointer = { clientX: e.clientX, clientY: e.clientY };
      if (!state.rafPending) {
        state.rafPending = true;
        requestAnimationFrame(handlePointerUpdate);
      }
    },
    { passive: true },
  );

  dom.viewport.addEventListener("pointerleave", () => {
    state.lastPointer = null;
    setActiveNode(-1);
  });

  // Settings Panel Controls
  const SLIDER_BINDINGS = [
    {
      input: document.getElementById("paramSpread"),
      output: document.getElementById("valSpread"),
      get: () => config.spread,
      set: (v) => { config.spread = v; },
      format: (v) => String(v),
    },
    {
      input: document.getElementById("paramStretch"),
      output: document.getElementById("valStretch"),
      get: () => Math.round(config.stretch * 100),
      set: (v) => { config.stretch = v / 100; },
      format: (v) => `${v}%`,
    },
    {
      input: document.getElementById("paramWaveHeight"),
      output: document.getElementById("valWaveHeight"),
      get: () => config.waveHeight,
      set: (v) => {
        config.waveHeight = v;
        updateWaveHeightSmoothly();
      },
      format: (v) => String(v),
    },
    {
      input: document.getElementById("paramDimOpacity"),
      output: document.getElementById("valDimOpacity"),
      get: () => config.dimOpacity,
      set: (v) => { config.dimOpacity = v; },
      format: (v) => v.toFixed(2),
    },
    {
      input: document.getElementById("paramImageSize"),
      output: document.getElementById("valImageSize"),
      get: () => config.imageSize,
      set: (v) => {
        config.imageSize = v;
        document.documentElement.style.setProperty("--preview-size", `${v}px`);
      },
      format: (v) => String(v),
    },
  ];

  function syncControlsUI() {
    SLIDER_BINDINGS.forEach(({ input, output, get, format }) => {
      const val = get();
      input.value = val;
      output.textContent = format(val);
    });
    document.documentElement.style.setProperty(
      "--preview-size",
      `${config.imageSize}px`,
    );
    dom.settingsPopover.querySelectorAll(".timeline-chips__item").forEach((chip) => {
      chip.classList.toggle("is-active", chip.dataset.filter === config.filter);
    });
  }

  SLIDER_BINDINGS.forEach(({ input, output, set, format }) => {
    input.addEventListener("input", () => {
      const val = Number(input.value);
      set(val);
      output.textContent = format(val);
    });
  });

  function setPopoverOpen(open) {
    dom.settingsPopover.classList.toggle("is-open", open);
    dom.settingsPopover.setAttribute("aria-hidden", String(!open));
    dom.settingsToggleBtn.setAttribute("aria-expanded", String(open));
  }

  dom.settingsToggleBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    setPopoverOpen(!dom.settingsPopover.classList.contains("is-open"));
  });

  document.addEventListener("pointerdown", (e) => {
    if (
      dom.settingsPopover.classList.contains("is-open") &&
      !e.target.closest(".timeline-controls")
    ) {
      setPopoverOpen(false);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && dom.settingsPopover.classList.contains("is-open")) {
      setPopoverOpen(false);
    }
  });

  dom.settingsPopover.querySelectorAll(".timeline-chips__item").forEach((chip) => {
    chip.addEventListener("click", () => {
      config.filter = chip.dataset.filter;
      syncControlsUI();
      renderTimelineAnimated();
    });
  });

  dom.resetParamsBtn.addEventListener("click", () => {
    Object.assign(config, DEFAULT_CONFIG);
    syncControlsUI();
    renderTimelineAnimated();
  });

  let resizeTimer;
  window.addEventListener(
    "resize",
    () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(renderTimeline, 100);
    },
    { passive: true },
  );

  syncControlsUI();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(renderTimeline);
  } else {
    renderTimeline();
  }
})();
