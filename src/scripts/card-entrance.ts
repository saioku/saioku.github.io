const revealDuration = 2400;

function easeInOut(progress: number) {
	const x1 = 0.42;
	const x2 = 0.58;
	let t = progress;
	for (let i = 0; i < 8; i++) {
		const x = 3 * (1 - t) * (1 - t) * t * x1 + 3 * (1 - t) * t * t * x2 + t * t * t - progress;
		const slope = 3 * (1 - t) * (1 - t) * x1 + 6 * (1 - t) * t * (x2 - x1) + 3 * t * t * (1 - x2);
		if (Math.abs(x) < 1e-5 || slope === 0) break;
		t -= x / slope;
	}
	t = Math.min(1, Math.max(0, t));
	return 3 * (1 - t) * t * t + t * t * t;
}

function readCardColor() {
	const probe = document.createElement('div');
	probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;background-color:var(--card-bg)';
	document.body.append(probe);
	const value = getComputedStyle(probe).backgroundColor;
	probe.remove();
	const match = value.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?/);
	if (!match) return undefined;
	return {
		red: Math.round(Number(match[1])),
		green: Math.round(Number(match[2])),
		blue: Math.round(Number(match[3])),
		alpha: match[4] === undefined ? 1 : Number(match[4]),
	};
}

// A dark translucent surface only has a handful of displayable brightness levels, so a plain
// opacity fade brightens the whole card in visible steps. Per-pixel thresholds make each pixel
// cross a level at a different moment, which reads as one continuous fade.
export function initDitheredCardEntrance(prefix: string, cardSelector: string) {
	const root = document.documentElement;
	if (
		root.dataset.theme !== 'dark' ||
		!root.classList.contains(`${prefix}--entrance`) ||
		window.matchMedia('(prefers-reduced-motion: reduce)').matches
	) {
		return;
	}

	const color = readCardColor();
	if (!color) return;

	const peakAlpha = color.alpha * 255;
	// The brightness the finished card produces on each channel; the fade dithers towards it so the
	// last frame matches the real CSS surface exactly.
	const finalLevels = [color.red, color.green, color.blue].map((channel) => Math.round(channel * color.alpha));
	const cleanups: Array<() => void> = [];
	let started = false;
	let finished = false;
	let frame = 0;

	function finish() {
		if (finished) return;
		finished = true;
		observer.disconnect();
		window.cancelAnimationFrame(frame);
		cleanups.forEach((cleanup) => cleanup());
	}

	function start() {
		if (started || finished) return;
		started = true;

		const surfaces = Array.from(document.querySelectorAll<HTMLElement>(cardSelector)).map((card) => {
			const width = Math.max(1, card.offsetWidth + 2);
			const height = Math.max(1, card.offsetHeight + 2);
			const canvas = document.createElement('canvas');
			canvas.className = 'card-fade-surface';
			canvas.width = width;
			canvas.height = height;
			canvas.setAttribute('aria-hidden', 'true');
			if (card instanceof HTMLDetailsElement) {
				const summary = card.querySelector(':scope > summary');
				if (!summary) {
					throw new Error('The disclosure card is missing its summary.');
				}
				summary.prepend(canvas);
			} else {
				card.prepend(canvas);
			}

			const context = canvas.getContext('2d');
			if (!context) {
				canvas.remove();
				return undefined;
			}

			const image = context.createImageData(width, height);
			const pixels = new Uint32Array(image.data.buffer);
			const noise = new Float32Array(width * height);
			for (let y = 0; y < height; y++) {
				for (let x = 0; x < width; x++) {
					const g = 0.06711056 * x + 0.00583715 * y;
					const f = 52.9829189 * (g - Math.floor(g));
					noise[y * width + x] = f - Math.floor(f);
				}
			}

			cleanups.push(() => {
				card.removeAttribute('data-card-fade');
				canvas.remove();
			});
			return { card, canvas, context, image, pixels, noise };
		}).filter((surface) => surface !== undefined);

		const startedAt = performance.now();

		function draw(now: number) {
			const progress = Math.min(1, (now - startedAt) / revealDuration);
			const opacity = easeInOut(progress);
			const alpha = opacity <= 0 ? 0 : Math.max(1, Math.round(peakAlpha * opacity));
			const scale = 255 / Math.max(alpha, 1);
			const [finalRed, finalGreen, finalBlue] = finalLevels;

			// Browsers differ in how they round premultiplied canvas colour, so each pixel's colour is
			// chosen to land a quarter of the way into its target brightness level, which both modes
			// resolve to the same level.
			function channel(finalLevel: number, threshold: number) {
				const level = Math.floor(finalLevel * opacity + threshold);
				return level === 0 ? 0 : Math.min(255, Math.round((level + 0.25) * scale));
			}

			for (const { context, image, pixels, noise } of surfaces) {
				for (let i = 0; i < noise.length; i++) {
					const threshold = noise[i];
					pixels[i] =
						((alpha << 24) |
							(channel(finalBlue, threshold) << 16) |
							(channel(finalGreen, threshold) << 8) |
							channel(finalRed, threshold)) >>>
						0;
				}
				context.putImageData(image, 0, 0);
			}

			if (progress < 1) {
				frame = window.requestAnimationFrame(draw);
				return;
			}

			surfaces.forEach(({ card, canvas }) => {
				card.dataset.cardFade = 'done';
				canvas.remove();
			});
		}

		frame = window.requestAnimationFrame(draw);
	}

	const observer = new MutationObserver(() => {
		if (!root.classList.contains(`${prefix}--entrance`)) {
			finish();
		} else if (root.classList.contains(`${prefix}--revealing`)) {
			start();
		}
	});
	observer.observe(root, { attributes: true, attributeFilter: ['class'] });

	if (root.classList.contains(`${prefix}--revealing`)) {
		start();
	}

	window.addEventListener('pageshow', (event) => {
		if (event.persisted) finish();
	});
}
