const textLayer = document.querySelector("#text-layer");
const typingCopy = document.querySelector("#typing-copy");
const typingArea = document.querySelector("#typing-area");
const input = document.querySelector("#typing-input");
const cursor = document.querySelector("#cursor");
const timer = document.querySelector("#timer");
const result = document.querySelector("#result");
const focusOverlay = document.querySelector("#focus-overlay");
const durationButtons = [...document.querySelectorAll(".duration-option")];
const trendChart = document.querySelector("#trend-chart");
const svgNamespace = "http://www.w3.org/2000/svg";
const ONLINE_WORD_SOURCE = "https://cdn.jsdelivr.net/npm/random-words@2.0.1/+esm";
const INITIAL_WORD_COUNT = 60;
const APPENDED_WORD_COUNT = 60;
const REFILL_THRESHOLD = 180;
const bundledWordBank = normalizeWordList(window.TYPE_OFFLINE_WORDS);

let duration = 15;
let characters = [];
let typed = [];
let keystrokes = [];
let samples = [];
let onlineWordBank = null;
let onlineLoadPromise = null;
let wordDeck = [];
let wordDeckIndex = 0;
let previousPromptWord = "";
let lastSampledSecond = 0;
let startedAt = null;
let timerFrame = 0;
let focusReturnTimer = 0;
let finished = false;
let chartGeometry;
let chartHoverElements;

function normalizeWordList(words) {
  if (!Array.isArray(words)) {
    throw new TypeError("The word source must provide a list of words.");
  }
  const normalized = [...new Set(
    words
      .filter((word) => typeof word === "string")
      .map((word) => word.trim().toLowerCase())
      .filter((word) => /^[a-z]{2,10}$/.test(word)),
  )];
  if (normalized.length < 500) {
    throw new Error(`The word source contained too few common words (${normalized.length}).`);
  }
  return normalized;
}

function shuffleWords(words) {
  const shuffled = [...words];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

function loadOnlineWordBank() {
  if (!navigator.onLine || onlineWordBank || onlineLoadPromise) return;

  onlineLoadPromise = import(ONLINE_WORD_SOURCE)
    .then(({ wordList }) => {
      onlineWordBank = normalizeWordList(wordList);
      if (startedAt === null && !finished) {
        renderPrompt();
      } else {
        prepareWordDeck();
      }
    })
    .catch((error) => {
      console.warn("Online word list unavailable; using the bundled word list.", error);
    })
    .finally(() => {
      onlineLoadPromise = null;
    });
}

function prepareWordDeck() {
  wordDeck = shuffleWords(onlineWordBank ?? bundledWordBank);
  wordDeckIndex = 0;
}

function nextPromptWord() {
  if (wordDeckIndex >= wordDeck.length) {
    prepareWordDeck();
  }
  if (wordDeck[wordDeckIndex] === previousPromptWord && wordDeck.length > 1) {
    [wordDeck[wordDeckIndex], wordDeck[wordDeckIndex + 1]] = [
      wordDeck[wordDeckIndex + 1],
      wordDeck[wordDeckIndex],
    ];
  }
  previousPromptWord = wordDeck[wordDeckIndex];
  return wordDeck[wordDeckIndex++];
}

function appendWords(count) {
  const fragment = document.createDocumentFragment();
  for (let index = 0; index < count; index += 1) {
    const word = nextPromptWord();
    const charactersToAppend = `${characters.length ? " " : ""}${word}`;
    for (const character of charactersToAppend) {
      characters.push(character);
      const span = document.createElement("span");
      span.className = "letter";
      span.textContent = character;
      fragment.append(span);
    }
  }
  textLayer.append(fragment);
}

function replenishPromptIfNeeded() {
  if (characters.length - typed.length <= REFILL_THRESHOLD) {
    appendWords(APPENDED_WORD_COUNT);
  }
}

function renderPrompt() {
  textLayer.replaceChildren();
  characters = [];
  typed = [];
  keystrokes = [];
  previousPromptWord = "";
  prepareWordDeck();
  appendWords(INITIAL_WORD_COUNT);
  updateCursor();
}

function resetTest() {
  cancelAnimationFrame(timerFrame);
  startedAt = null;
  finished = false;
  timer.textContent = String(duration);
  result.hidden = true;
  typingArea.classList.remove("is-running", "is-finished");
  typingArea.classList.add("is-ready");
  typingCopy.classList.remove("is-active");
  typingCopy.scrollTop = 0;
  cursor.style.removeProperty("opacity");
  durationButtons.forEach((button) => {
    button.disabled = false;
    const selected = Number(button.dataset.duration) === duration;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  input.value = "";
  renderPrompt();
  samples = [{ elapsed: 0, wpm: 0, accuracy: 0 }];
  lastSampledSecond = 0;
  hideFocusOverlay();
  input.focus({ preventScroll: true });
}

function showFocusOverlay() {
  if (finished) return;
  window.clearTimeout(focusReturnTimer);
  focusOverlay.hidden = false;
}

function hideFocusOverlay() {
  window.clearTimeout(focusReturnTimer);
  focusOverlay.hidden = true;
}

function handleWindowFocus() {
  if (document.visibilityState === "hidden") return;
  window.clearTimeout(focusReturnTimer);
  focusReturnTimer = window.setTimeout(() => {
    if (document.hasFocus()) {
      hideFocusOverlay();
      if (!finished) input.focus({ preventScroll: true });
    }
  }, 160);
}

function startTest() {
  if (startedAt !== null || finished) return;
  startedAt = performance.now();
  typingArea.classList.add("is-running");
  typingCopy.classList.add("is-active");
  durationButtons.forEach((button) => {
    button.disabled = true;
  });
  timerFrame = requestAnimationFrame(updateTimer);
}

function updateTimer(now) {
  if (startedAt === null || finished) return;
  const elapsed = (now - startedAt) / 1000;
  recordSamplesThrough(Math.min(elapsed, duration));
  const remaining = Math.max(0, duration - elapsed);
  timer.textContent = String(Math.ceil(remaining));
  if (remaining <= 0) {
    finishTest();
    return;
  }
  timerFrame = requestAnimationFrame(updateTimer);
}

function sampleAt(elapsed) {
  const windowSeconds = Math.min(5, elapsed);
  const start = elapsed - windowSeconds;
  const recentTyped = typed.filter((entry) => entry.elapsed >= start && entry.elapsed <= elapsed);
  const correctCount = recentTyped.filter((entry) => entry.correct).length;
  const keystrokesThroughTime = keystrokes.filter((entry) => entry.elapsed <= elapsed);
  const correctKeystrokes = keystrokesThroughTime.filter((entry) => entry.correct).length;
  return {
    elapsed,
    wpm: windowSeconds > 0 ? Math.round((correctCount / 5 / windowSeconds) * 60) : 0,
    accuracy: keystrokesThroughTime.length
      ? Math.round((correctKeystrokes / keystrokesThroughTime.length) * 100)
      : samples[samples.length - 1]?.accuracy ?? 0,
  };
}

function recordSamplesThrough(elapsed) {
  const wholeSeconds = Math.floor(elapsed);
  while (lastSampledSecond < wholeSeconds) {
    lastSampledSecond += 1;
    samples.push(sampleAt(lastSampledSecond));
  }
}

function appendSvgElement(svg, name, attributes, text = "") {
  const element = document.createElementNS(svgNamespace, name);
  for (const [attribute, value] of Object.entries(attributes)) {
    element.setAttribute(attribute, String(value));
  }
  if (text) element.textContent = text;
  svg.append(element);
  return element;
}

function drawTrendChart(elapsed) {
  const plot = { left: 48, right: 706, top: 14, bottom: 148 };
  const speedMaximum = Math.max(10, Math.ceil(Math.max(...samples.map((sample) => sample.wpm)) / 10) * 10);
  const durationSeconds = Math.max(elapsed, 1);
  const speedY = (value) => plot.bottom - (value / speedMaximum) * (plot.bottom - plot.top);
  const accuracyY = (value) => plot.bottom - (value / 100) * (plot.bottom - plot.top);
  const timeX = (time) => plot.left + (time / durationSeconds) * (plot.right - plot.left);
  chartGeometry = { plot, durationSeconds, timeX, speedY, accuracyY };

  trendChart.replaceChildren();
  for (const ratio of [0, 0.5, 1]) {
    const y = plot.bottom - ratio * (plot.bottom - plot.top);
    appendSvgElement(trendChart, "line", {
      x1: plot.left,
      x2: plot.right,
      y1: y,
      y2: y,
      class: "chart-gridline",
    });
    appendSvgElement(trendChart, "text", {
      x: plot.left - 10,
      y: y + 3,
      "text-anchor": "end",
      class: "chart-label",
    }, String(Math.round(speedMaximum * ratio)));
    appendSvgElement(trendChart, "text", {
      x: plot.right + 10,
      y: y + 3,
      "text-anchor": "start",
      class: "chart-label",
    }, `${Math.round(ratio * 100)}%`);
  }

  for (const time of [0, elapsed / 2, elapsed]) {
    appendSvgElement(trendChart, "text", {
      x: timeX(time),
      y: 178,
      "text-anchor": time === 0 ? "start" : time === elapsed ? "end" : "middle",
      class: "chart-label",
    }, `${Math.round(time)}s`);
  }

  const speedPath = samples.map((sample, index) => {
    const command = index === 0 ? "M" : "L";
    return `${command}${timeX(sample.elapsed)},${speedY(sample.wpm)}`;
  }).join(" ");
  const accuracyPath = samples.map((sample, index) => {
    const command = index === 0 ? "M" : "L";
    return `${command}${timeX(sample.elapsed)},${accuracyY(sample.accuracy)}`;
  }).join(" ");
  appendSvgElement(trendChart, "path", { d: speedPath, class: "chart-line chart-line-speed" });
  appendSvgElement(trendChart, "path", { d: accuracyPath, class: "chart-line chart-line-accuracy" });
  const lastSample = samples[samples.length - 1];
  appendSvgElement(trendChart, "circle", {
    cx: timeX(lastSample.elapsed),
    cy: speedY(lastSample.wpm),
    r: 3.5,
    class: "chart-point chart-point-speed",
  });
  appendSvgElement(trendChart, "circle", {
    cx: timeX(lastSample.elapsed),
    cy: accuracyY(lastSample.accuracy),
    r: 2.5,
    class: "chart-point chart-point-accuracy",
  });

  appendSvgElement(trendChart, "rect", {
    x: plot.left,
    y: plot.top,
    width: plot.right - plot.left,
    height: plot.bottom - plot.top,
    class: "chart-interaction-area",
  });
  let correctKeystrokesThrough = 0;
  for (let index = 0; index < keystrokes.length; index += 1) {
    const keystroke = keystrokes[index];
    if (keystroke.correct) {
      correctKeystrokesThrough += 1;
      continue;
    }

    const accuracyAtMistake = Math.round((correctKeystrokesThrough / (index + 1)) * 100);
    appendSvgElement(trendChart, "circle", {
      cx: timeX(keystroke.elapsed),
      cy: accuracyY(accuracyAtMistake),
      r: 3.5,
      class: "chart-mistake-point",
    });
  }
  const hoverLayer = appendSvgElement(trendChart, "g", {
    class: "chart-hover-layer",
    "aria-hidden": "true",
  });
  const guide = appendSvgElement(hoverLayer, "line", {
    y1: plot.top,
    y2: plot.bottom,
    class: "chart-hover-guide",
  });
  const speedMarker = appendSvgElement(hoverLayer, "circle", {
    r: 5,
    class: "chart-hover-marker chart-hover-marker-speed",
  });
  const accuracyMarker = appendSvgElement(hoverLayer, "circle", {
    r: 4,
    class: "chart-hover-marker chart-hover-marker-accuracy",
  });
  const tooltip = appendSvgElement(hoverLayer, "g", { class: "chart-tooltip" });
  appendSvgElement(tooltip, "rect", {
    width: 126,
    height: 44,
    rx: 5,
    class: "chart-tooltip-background",
  });
  const timeText = appendSvgElement(tooltip, "text", {
    x: 8,
    y: 13,
    class: "chart-tooltip-time",
  });
  const speedText = appendSvgElement(tooltip, "text", {
    x: 8,
    y: 27,
    class: "chart-tooltip-speed",
  });
  const accuracyText = appendSvgElement(tooltip, "text", {
    x: 8,
    y: 39,
    class: "chart-tooltip-accuracy",
  });
  chartHoverElements = {
    layer: hoverLayer,
    guide,
    speedMarker,
    accuracyMarker,
    tooltip,
    timeText,
    speedText,
    accuracyText,
  };
}

function hideChartHover() {
  chartHoverElements?.layer.classList.remove("is-visible");
  trendChart.setAttribute(
    "aria-label",
    "Typing speed and accuracy over time. Dots mark incorrect keystrokes. Hover to inspect exact values.",
  );
}

function updateChartHover(event) {
  if (!chartGeometry || !chartHoverElements || !samples.length) return;
  const screenMatrix = trendChart.getScreenCTM();
  if (!screenMatrix) return;

  const point = trendChart.createSVGPoint();
  point.x = event.clientX;
  point.y = event.clientY;
  const chartPoint = point.matrixTransform(screenMatrix.inverse());
  const { plot, durationSeconds, timeX, speedY, accuracyY } = chartGeometry;
  if (
    chartPoint.x < plot.left ||
    chartPoint.x > plot.right ||
    chartPoint.y < plot.top ||
    chartPoint.y > plot.bottom
  ) {
    hideChartHover();
    return;
  }

  const hoveredTime = ((chartPoint.x - plot.left) / (plot.right - plot.left)) * durationSeconds;
  const sample = samples.reduce((nearest, current) =>
    Math.abs(current.elapsed - hoveredTime) < Math.abs(nearest.elapsed - hoveredTime) ? current : nearest,
  );
  const x = timeX(sample.elapsed);
  const tooltipWidth = 126;
  const tooltipX = Math.max(
    plot.left + 4,
    Math.min(x - tooltipWidth / 2, plot.right - tooltipWidth - 4),
  );
  chartHoverElements.guide.setAttribute("x1", String(x));
  chartHoverElements.guide.setAttribute("x2", String(x));
  chartHoverElements.speedMarker.setAttribute("cx", String(x));
  chartHoverElements.speedMarker.setAttribute("cy", String(speedY(sample.wpm)));
  chartHoverElements.accuracyMarker.setAttribute("cx", String(x));
  chartHoverElements.accuracyMarker.setAttribute("cy", String(accuracyY(sample.accuracy)));
  chartHoverElements.tooltip.setAttribute("transform", `translate(${tooltipX} ${plot.top + 5})`);
  chartHoverElements.timeText.textContent = `${Number(sample.elapsed.toFixed(1))}s`;
  chartHoverElements.speedText.textContent = `${sample.wpm} wpm`;
  chartHoverElements.accuracyText.textContent = `${sample.accuracy}% accuracy`;
  chartHoverElements.layer.classList.add("is-visible");
  trendChart.setAttribute(
    "aria-label",
    `At ${Number(sample.elapsed.toFixed(1))} seconds: ${sample.wpm} words per minute, ${sample.accuracy}% accuracy`,
  );
}

function finishTest() {
  if (finished) return;
  finished = true;
  hideFocusOverlay();
  cancelAnimationFrame(timerFrame);
  const elapsedSeconds = Math.max((performance.now() - startedAt) / 1000, 1 / 60);
  const graphDuration = Math.min(elapsedSeconds, duration);
  recordSamplesThrough(graphDuration);
  if (samples[samples.length - 1].elapsed < graphDuration) {
    samples.push(sampleAt(graphDuration));
  }
  typingArea.classList.remove("is-running");
  typingArea.classList.remove("is-ready");
  typingArea.classList.add("is-finished");
  durationButtons.forEach((button) => {
    button.disabled = false;
  });
  const correctCount = typed.filter((entry) => entry.correct).length;
  const correctKeystrokes = keystrokes.filter((entry) => entry.correct).length;
  const accuracy = keystrokes.length
    ? Math.round((correctKeystrokes / keystrokes.length) * 100)
    : 0;
  const elapsedMinutes = elapsedSeconds / 60;
  const wpm = Math.round(correctCount / 5 / elapsedMinutes);
  document.querySelector("#result-wpm").textContent = String(wpm);
  document.querySelector("#result-accuracy").textContent = `${accuracy}%`;
  drawTrendChart(graphDuration);
  result.hidden = false;
}

function moveCursor() {
  const target = textLayer.children[Math.min(typed.length, characters.length - 1)];
  if (!target) return;

  let rect = target.getBoundingClientRect();
  const copyRect = typingCopy.getBoundingClientRect();
  const lineHeight = parseFloat(getComputedStyle(typingCopy).lineHeight);
  if (rect.bottom > copyRect.bottom) {
    typingCopy.scrollTop += rect.bottom - copyRect.bottom + lineHeight;
    rect = target.getBoundingClientRect();
  } else if (rect.top < copyRect.top) {
    typingCopy.scrollTop -= copyRect.top - rect.top + lineHeight;
    rect = target.getBoundingClientRect();
  }

  const endOfText = typed.length >= characters.length;
  const x = endOfText ? rect.right - copyRect.left : rect.left - copyRect.left;
  const y = rect.top - copyRect.top + 2;
  cursor.style.height = `${Math.max(18, rect.height - 4)}px`;
  cursor.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}

function updateCursor() {
  requestAnimationFrame(moveCursor);
}

function addCharacter(character) {
  if (finished || typed.length >= characters.length) return;
  if (startedAt === null) startTest();

  const correct = character === characters[typed.length];
  const keystroke = { character, correct, elapsed: (performance.now() - startedAt) / 1000 };
  typed.push(keystroke);
  keystrokes.push(keystroke);
  const span = textLayer.children[typed.length - 1];
  span.classList.add(correct ? "is-correct" : "is-incorrect");
  replenishPromptIfNeeded();
  updateCursor();
}

function removeCharacter() {
  if (finished || typed.length === 0) return;
  const span = textLayer.children[typed.length - 1];
  span.classList.remove("is-correct", "is-incorrect");
  typed.pop();
  updateCursor();
}

input.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    resetTest();
    return;
  }

  if (event.key === "Backspace") {
    event.preventDefault();
    removeCharacter();
    return;
  }

  if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault();
    addCharacter(event.key);
  }
});

typingArea.addEventListener("click", () => {
  if (!finished) input.focus({ preventScroll: true });
});
document.querySelector("#restart").addEventListener("click", resetTest);
document.querySelector("#again").addEventListener("click", resetTest);

durationButtons.forEach((button) => {
  button.addEventListener("click", () => {
    if (startedAt !== null && !finished) return;
    duration = Number(button.dataset.duration);
    resetTest();
  });
});

window.addEventListener("resize", updateCursor);
window.addEventListener("blur", showFocusOverlay);
window.addEventListener("focus", handleWindowFocus);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    showFocusOverlay();
  } else {
    handleWindowFocus();
  }
});
focusOverlay.addEventListener("click", () => {
  hideFocusOverlay();
  if (!finished) input.focus({ preventScroll: true });
});
trendChart.addEventListener("pointermove", updateChartHover);
trendChart.addEventListener("pointerleave", hideChartHover);
document.addEventListener("keydown", (event) => {
  if (event.key === "Tab" && !event.shiftKey && !finished) {
    event.preventDefault();
    input.focus({ preventScroll: true });
  }
});

resetTest();
loadOnlineWordBank();
window.addEventListener("online", loadOnlineWordBank);
if (document.visibilityState === "hidden" || !document.hasFocus()) {
  showFocusOverlay();
}

window.addEventListener("message", (event) => {
  if (
    event.origin !== window.location.origin ||
    event.source !== window.parent ||
    typeof event.data !== "object" ||
    event.data === null ||
    event.data.type !== "saioku-theme" ||
    (event.data.theme !== "light" && event.data.theme !== "dark")
  ) {
    return;
  }

  document.documentElement.dataset.theme = event.data.theme;
});
