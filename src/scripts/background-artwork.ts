interface BackgroundArtworkOptions {
	image: HTMLImageElement;
	canvas: HTMLCanvasElement;
	entrancePrefix: string;
	animateEntrance?: boolean;
	manageEntrance?: boolean;
	brightnessRange?: { min: number; max: number };
	backgroundCutoff?: number;
	cellSize?: number;
	glyphSize?: number;
	emphasizeInk?: boolean;
	inkColorProperty?: string;
	lightEdgeBlur?: number;
	onReady?: () => void;
	onResize?: (mobileHeightOnly?: boolean) => void;
}

export function initBackgroundArtwork({
	image, canvas, entrancePrefix, brightnessRange = { min: 5, max: 145 },
	backgroundCutoff, cellSize = 5, glyphSize = cellSize, emphasizeInk = false,
	animateEntrance = true, manageEntrance = true, inkColorProperty, lightEdgeBlur = 0, onReady, onResize,
}: BackgroundArtworkOptions) {
	const artwork = canvas.parentElement;
	if (!artwork) {
		throw new Error('The background artwork container is missing.');
	}

	const context = canvas.getContext('2d');
	if (!context) {
		throw new Error('The background artwork canvas is unavailable.');
	}

	const sourceCanvas = document.createElement('canvas');
	const sourceContext = sourceCanvas.getContext('2d');
	if (!sourceContext) {
		throw new Error('The background artwork sampling canvas is unavailable.');
	}

	let sourcePixels: Uint8ClampedArray | undefined;
	let detailPixels: Uint8ClampedArray | undefined;
	let detailWidth = 0;
	const detailScale = inkColorProperty ? 4 : 1;
	let binaryCache: HTMLCanvasElement | undefined;
	let inkCache: HTMLCanvasElement | undefined;
	let softEdgeCache: HTMLCanvasElement | undefined;
	let softEdgeMask: HTMLCanvasElement | undefined;
	let softEdgeMaskPixels: Uint8ClampedArray | undefined;
	let cachedTheme: string | undefined;
	let artworkWidth = 0;
	let artworkHeight = 0;
	let binaryWarmupPending = false;
	let viewportWidth = window.innerWidth;
	let viewportHeight = window.innerHeight;
	let mobileResizeTimer: number | undefined;
	const coarsePointer = window.matchMedia('(hover: none) and (pointer: coarse)');
	let binaryProgress = 0;
	let targetBinaryProgress = 0;
	let targetNeedsUpdate = false;
	let scrollFrame = 0;
	let previousRenderTime: number | undefined;
	const fullTransformationScrollRatio = 0.6;
	const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
	const shouldAnimateEntrance =
		animateEntrance &&
		!reducedMotion.matches &&
		document.documentElement.classList.contains(`${entrancePrefix}--entrance`);
	let entranceTimer: number | undefined;
	let entranceObserver: MutationObserver | undefined;
	let entranceFinished = false;
	let entranceSequenceActive = shouldAnimateEntrance;
	let artworkDissolveActive = false;
	let artworkDissolveStartedAt: number | undefined;
	let artworkDissolveFrom = 0;
	const artworkDissolveDuration = 2400;

	function finishEntrance(immediate = false) {
		entranceFinished = true;
		if (entranceTimer !== undefined) {
			window.clearTimeout(entranceTimer);
			entranceTimer = undefined;
		}
		if (immediate && animateEntrance && manageEntrance) {
			document.documentElement.classList.add(`${entrancePrefix}--entrance-complete`);
		}
		if (animateEntrance && manageEntrance) {
			document.documentElement.classList.remove(
				`${entrancePrefix}--entrance`,
				`${entrancePrefix}--art-visible`,
				`${entrancePrefix}--revealing`,
			);
		}

		if (immediate) {
			entranceObserver?.disconnect();
			entranceObserver = undefined;
			entranceSequenceActive = false;
			artworkDissolveActive = false;
			artworkDissolveStartedAt = undefined;
			targetBinaryProgress = getScrollTargetBinaryProgress();
			binaryProgress = targetBinaryProgress;
			previousRenderTime = undefined;
			if (sourcePixels) {
				renderArtwork(artworkWidth, artworkHeight);
			}
		}
	}

	function startEntranceReveal() {
		if (!shouldAnimateEntrance || !manageEntrance || entranceFinished) {
			return;
		}

		window.requestAnimationFrame(() => {
			window.requestAnimationFrame(() => {
				if (entranceFinished) {
					return;
				}

				document.documentElement.classList.add(`${entrancePrefix}--art-visible`);
				entranceTimer = window.setTimeout(() => {
					if (entranceFinished) {
						return;
					}

					document.documentElement.classList.add(`${entrancePrefix}--revealing`);
					entranceSequenceActive = false;
					artworkDissolveActive = Boolean(sourcePixels);
					artworkDissolveStartedAt = undefined;
					artworkDissolveFrom = binaryProgress;
					scheduleScrollRender();
					entranceTimer = window.setTimeout(finishEntrance, 2500);
				}, 420);
			});
		});
	}

	function syncEntranceParticipant() {
		if (!shouldAnimateEntrance || manageEntrance || entranceFinished) {
			return;
		}

		const root = document.documentElement;
		if (root.classList.contains(`${entrancePrefix}--revealing`)) {
			if (!sourcePixels || !entranceSequenceActive) {
				return;
			}

			entranceSequenceActive = false;
			artworkDissolveActive = true;
			artworkDissolveStartedAt = undefined;
			artworkDissolveFrom = binaryProgress;
			scheduleScrollRender();
		} else if (!root.classList.contains(`${entrancePrefix}--entrance`)) {
			finishEntrance(true);
		}
	}

	if (shouldAnimateEntrance && !manageEntrance) {
		entranceObserver = new MutationObserver(syncEntranceParticipant);
		entranceObserver.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ['class'],
		});
	}

	window.addEventListener('pageshow', (event) => {
		if (event.persisted) {
			finishEntrance(true);
		}
	});

	reducedMotion.addEventListener('change', (event) => {
		if (event.matches) {
			finishEntrance(true);
		}
	});

	function resizeCanvas() {
		const { width, height } = artwork.getBoundingClientRect();
		if (!width || !height) {
			return;
		}

		const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
		const pixelWidth = Math.round(width * pixelRatio);
		const pixelHeight = Math.round(height * pixelRatio);
		if (width === artworkWidth && height === artworkHeight && canvas.width === pixelWidth && canvas.height === pixelHeight) {
			return;
		}
		artworkWidth = width;
		artworkHeight = height;
		canvas.width = pixelWidth;
		canvas.height = pixelHeight;
		context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
		binaryCache = undefined;
		inkCache = undefined;
		softEdgeCache = undefined;
		softEdgeMask = undefined;
		softEdgeMaskPixels = undefined;
		if (emphasizeInk && sourcePixels) {
			const sampleCanvas = document.createElement('canvas');
			sampleCanvas.width = Math.ceil(width / cellSize) * detailScale;
			sampleCanvas.height = Math.ceil(height / cellSize) * detailScale;
			const sampleContext = sampleCanvas.getContext('2d');
			if (!sampleContext) {
				throw new Error('The background artwork detail canvas is unavailable.');
			}
			sampleContext.imageSmoothingQuality = 'high';
			sampleContext.drawImage(sourceCanvas, 0, 0, sampleCanvas.width, sampleCanvas.height);
			detailWidth = sampleCanvas.width;
			detailPixels = sampleContext.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height).data;
		}
		renderArtwork(width, height);
	}

	function initializeArtwork() {
		if (!image.naturalWidth || !image.naturalHeight) {
			finishEntrance(true);
			throw new Error('The background artwork image could not be loaded.');
		}

		sourceCanvas.width = image.naturalWidth;
		sourceCanvas.height = image.naturalHeight;
		sourceContext.drawImage(image, 0, 0);
		sourcePixels = sourceContext.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height).data;
		viewportWidth = window.innerWidth;
		viewportHeight = window.innerHeight;

		if (entranceSequenceActive) {
			binaryProgress = 1;
			targetBinaryProgress = 1;
		}
		resizeCanvas();
		artwork.classList.add('binary-ready');
		onReady?.();
		startEntranceReveal();
		syncEntranceParticipant();
		new ResizeObserver(() => {
			if (!deferMobileHeightResize()) {
				resizeCanvas();
				scheduleScrollRender();
			}
		}).observe(artwork);
		new MutationObserver(() => {
			renderArtwork(artworkWidth, artworkHeight);
		}).observe(document.documentElement, {
			attributes: true,
			attributeFilter: ['data-theme'],
		});
		window.addEventListener('scroll', scheduleScrollRender, { passive: true });
		window.addEventListener(
			'resize',
			() => {
				if (!deferMobileHeightResize()) {
					const hadMobileResize = mobileResizeTimer !== undefined;
					window.clearTimeout(mobileResizeTimer);
					mobileResizeTimer = undefined;
					viewportWidth = window.innerWidth;
					viewportHeight = window.innerHeight;
					if (hadMobileResize) {
						resizeCanvas();
						scheduleBinaryWarmup();
					}
					onResize?.();
				}
				scheduleScrollRender();
			},
			{ passive: true },
		);
		scheduleScrollRender();
	}

	function deferMobileHeightResize() {
		if (!coarsePointer.matches || window.innerWidth !== viewportWidth || window.innerHeight === viewportHeight) {
			return false;
		}

		// Browser chrome can resize the mobile viewport repeatedly during a scroll.
		window.clearTimeout(mobileResizeTimer);
		mobileResizeTimer = window.setTimeout(() => {
			mobileResizeTimer = undefined;
			viewportWidth = window.innerWidth;
			viewportHeight = window.innerHeight;
			resizeCanvas();
			onResize?.(true);
			scheduleBinaryWarmup();
			scheduleScrollRender();
		}, 180);
		return true;
	}

	function scheduleScrollRender() {
		if (coarsePointer.matches) {
			targetNeedsUpdate = true;
			if (!scrollFrame) {
				scrollFrame = window.requestAnimationFrame(animateArtwork);
			}
			return;
		}

		targetBinaryProgress = entranceSequenceActive ? 1 : getScrollTargetBinaryProgress();

		if (!scrollFrame && (artworkDissolveActive || binaryProgress !== targetBinaryProgress)) {
			scrollFrame = window.requestAnimationFrame(animateArtwork);
		}
	}

	function getScrollTargetBinaryProgress() {
		const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
		const scrollProgress = maxScroll > 0 ? window.scrollY / maxScroll : 0;
		return Math.min(
			1,
			Math.max(0, scrollProgress / fullTransformationScrollRatio),
		);
	}

	function animateArtwork(time: number) {
		scrollFrame = 0;
		if (!sourcePixels) {
			return;
		}

		if (targetNeedsUpdate) {
			targetNeedsUpdate = false;
			targetBinaryProgress = entranceSequenceActive ? 1 : getScrollTargetBinaryProgress();
			if (!artworkDissolveActive && binaryProgress === targetBinaryProgress) {
				previousRenderTime = undefined;
				return;
			}
		}

		if (artworkDissolveActive) {
			artworkDissolveStartedAt ??= time;
			const progress = Math.min(1, (time - artworkDissolveStartedAt) / artworkDissolveDuration);
			const easedProgress = progress * progress * (3 - 2 * progress);
			binaryProgress =
				artworkDissolveFrom + (targetBinaryProgress - artworkDissolveFrom) * easedProgress;

			if (progress === 1) {
				binaryProgress = targetBinaryProgress;
				artworkDissolveActive = false;
				artworkDissolveStartedAt = undefined;
				previousRenderTime = undefined;
			}
		} else {
			const elapsed =
				previousRenderTime === undefined ? 16 : Math.min(time - previousRenderTime, 50);
			const easing = reducedMotion.matches ? 1 : 1 - Math.exp(-elapsed / 120);
			binaryProgress += (targetBinaryProgress - binaryProgress) * easing;

			if (Math.abs(targetBinaryProgress - binaryProgress) < 0.001) {
				binaryProgress = targetBinaryProgress;
				previousRenderTime = undefined;
			} else {
				previousRenderTime = time;
			}
		}

		renderArtwork(artworkWidth, artworkHeight);

		if (artworkDissolveActive || binaryProgress !== targetBinaryProgress) {
			scrollFrame = window.requestAnimationFrame(animateArtwork);
		}
	}

	function samplePixel(sourceX: number, sourceY: number) {
		if (!sourcePixels) {
			throw new Error('The background artwork image has not been initialized.');
		}

		const clampedX = Math.min(Math.max(sourceX, 0), image.naturalWidth - 1);
		const clampedY = Math.min(Math.max(sourceY, 0), image.naturalHeight - 1);
		const pixelIndex = (clampedY * image.naturalWidth + clampedX) * 4;

		return {
			brightness:
				sourcePixels[pixelIndex] * 0.299 +
				sourcePixels[pixelIndex + 1] * 0.587 +
				sourcePixels[pixelIndex + 2] * 0.114,
			alpha: sourcePixels[pixelIndex + 3] / 255,
		};
	}

	function getSoftEdgeMask(width: number) {
		if (!softEdgeMask) {
			softEdgeMask = document.createElement('canvas');
			softEdgeMask.width = canvas.width;
			softEdgeMask.height = canvas.height;
			const maskContext = softEdgeMask.getContext('2d');
			if (!maskContext) {
				throw new Error('The background artwork edge mask canvas is unavailable.');
			}
			maskContext.filter = `blur(${lightEdgeBlur * canvas.width / width}px)`;
			maskContext.drawImage(sourceCanvas, 0, 0, softEdgeMask.width, softEdgeMask.height);
		}
		return softEdgeMask;
	}

	function getBinaryCache(width: number, height: number) {
		if (!binaryCache) {
			binaryCache = document.createElement('canvas');
			binaryCache.width = canvas.width;
			binaryCache.height = canvas.height;
			const cacheContext = binaryCache.getContext('2d');
			if (!cacheContext) {
				throw new Error('The background artwork binary canvas is unavailable.');
			}
			cacheContext.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
			drawBinary(cacheContext, width, height, 1);
		}
		return binaryCache;
	}

	function scheduleBinaryWarmup() {
		if (binaryCache || binaryWarmupPending || mobileResizeTimer !== undefined || !artworkWidth || !artworkHeight) {
			return;
		}
		binaryWarmupPending = true;
		const warmup = () => {
			binaryWarmupPending = false;
			if (mobileResizeTimer === undefined && cachedTheme === document.documentElement.dataset.theme) {
				getBinaryCache(artworkWidth, artworkHeight);
			}
		};
		if (typeof window.requestIdleCallback === 'function') {
			window.requestIdleCallback(warmup);
		} else {
			window.setTimeout(warmup, 0);
		}
	}

	function renderArtwork(width: number, height: number) {
		if (!sourcePixels || !width || !height) {
			return;
		}

		context.clearRect(0, 0, width, height);

		const theme = document.documentElement.dataset.theme;
		if (cachedTheme !== theme) {
			binaryCache = undefined;
			inkCache = undefined;
			cachedTheme = theme;
		}

		if (binaryProgress < 1) {
			context.globalAlpha = 1 - binaryProgress;
			if (inkColorProperty) {
				if (!inkCache) {
					inkCache = document.createElement('canvas');
					inkCache.width = canvas.width;
					inkCache.height = canvas.height;
					const inkContext = inkCache.getContext('2d');
					if (!inkContext) {
						throw new Error('The background artwork ink canvas is unavailable.');
					}
					inkContext.drawImage(sourceCanvas, 0, 0, inkCache.width, inkCache.height);
					inkContext.globalCompositeOperation = 'source-in';
					inkContext.fillStyle = getComputedStyle(artwork).getPropertyValue(inkColorProperty).trim();
					inkContext.fillRect(0, 0, inkCache.width, inkCache.height);
				}
				context.drawImage(inkCache, 0, 0, width, height);
			} else if (lightEdgeBlur && theme !== 'dark') {
				if (!softEdgeCache) {
					softEdgeCache = document.createElement('canvas');
					softEdgeCache.width = canvas.width;
					softEdgeCache.height = canvas.height;
					const softEdgeContext = softEdgeCache.getContext('2d');
					if (!softEdgeContext) {
						throw new Error('The background artwork edge mask canvas is unavailable.');
					}
					const maskCanvas = getSoftEdgeMask(width);
					softEdgeContext.drawImage(sourceCanvas, 0, 0, softEdgeCache.width, softEdgeCache.height);
					softEdgeContext.globalCompositeOperation = 'destination-in';
					softEdgeContext.drawImage(maskCanvas, 0, 0);
					softEdgeContext.drawImage(maskCanvas, 0, 0);
				}
				context.drawImage(softEdgeCache, 0, 0, width, height);
			} else {
				context.drawImage(sourceCanvas, 0, 0, width, height);
			}
		}

		if (binaryProgress > 0) {
			context.globalAlpha = binaryProgress;
			context.drawImage(getBinaryCache(width, height), 0, 0, width, height);
		}

		context.globalAlpha = 1;
		scheduleBinaryWarmup();
	}

	function drawBinary(target: CanvasRenderingContext2D, width: number, height: number, opacity: number) {
		const isDarkTheme = document.documentElement.dataset.theme === 'dark';
		const edgeMask = lightEdgeBlur && !isDarkTheme ? getSoftEdgeMask(width) : undefined;
		if (edgeMask && !softEdgeMaskPixels) {
			const maskContext = edgeMask.getContext('2d');
			if (!maskContext) {
				throw new Error('The background artwork edge mask canvas is unavailable.');
			}
			softEdgeMaskPixels = maskContext.getImageData(0, 0, edgeMask.width, edgeMask.height).data;
		}
		target.font = `${emphasizeInk && !inkColorProperty ? '700 ' : ''}${glyphSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
		target.textAlign = 'center';
		target.textBaseline = 'middle';
		const binaryInk = getComputedStyle(artwork)
			.getPropertyValue('--binary-ink')
			.trim();
		const lightBinaryGlyph = '#555555';

		for (let y = cellSize / 2; y < height; y += cellSize) {
			for (let x = cellSize / 2; x < width; x += cellSize) {
				const sourceX = Math.floor((x / width) * image.naturalWidth);
				const sourceY = Math.floor((y / height) * image.naturalHeight);
				let { brightness, alpha } = samplePixel(sourceX, sourceY);
				if (detailPixels) {
					const sampleX = Math.floor(x / cellSize) * detailScale;
					const sampleY = Math.floor(y / cellSize) * detailScale;
					const index = (sampleY * detailWidth + sampleX) * 4;
					brightness = detailPixels[index] * 0.299 + detailPixels[index + 1] * 0.587 + detailPixels[index + 2] * 0.114;
					alpha = detailPixels[index + 3] / 255;
					if (inkColorProperty) {
						let totalAlpha = 0;
						let maxAlpha = 0;
						for (let dy = 0; dy < detailScale; dy++) {
							for (let dx = 0; dx < detailScale; dx++) {
								const sampleIndex = ((sampleY + dy) * detailWidth + sampleX + dx) * 4;
								const sampleAlpha = detailPixels[sampleIndex + 3] / 255;
								totalAlpha += sampleAlpha;
								maxAlpha = Math.max(maxAlpha, sampleAlpha);
							}
						}
						const averageAlpha = totalAlpha / (detailScale * detailScale);
						alpha = Math.pow(Math.max(0, (0.15 * maxAlpha + 0.85 * averageAlpha - 0.01) / 0.99), 0.9);
					}
				}
				if (edgeMask && softEdgeMaskPixels) {
					const maskX = Math.min(edgeMask.width - 1, Math.floor(x / width * edgeMask.width));
					const maskY = Math.min(edgeMask.height - 1, Math.floor(y / height * edgeMask.height));
					const maskAlpha = softEdgeMaskPixels[(maskY * edgeMask.width + maskX) * 4 + 3] / 255;
					alpha *= maskAlpha * maskAlpha;
				}
				if (alpha < 0.02) continue;
				if (backgroundCutoff !== undefined && brightness >= backgroundCutoff) continue;

				let normalizedBrightness = Math.min(
					1,
					Math.max(0, (brightness - brightnessRange.min) / (brightnessRange.max - brightnessRange.min)),
				);
				if (emphasizeInk) {
					// Preserve tonal variation in dark ink instead of clipping it to a solid patch.
					normalizedBrightness = brightness < brightnessRange.min
						? 0.2 * Math.max(0, brightness / brightnessRange.min * 2 - 1)
						: 0.2 + 0.8 * normalizedBrightness;
				}
				const visibleTone = isDarkTheme ? normalizedBrightness : 1 - normalizedBrightness;
				const contrastTone = emphasizeInk
					? 1 - normalizedBrightness
					: isDarkTheme
						? Math.min(1, Math.max(0, (visibleTone - 0.04) / 0.92))
						: Math.min(1, Math.abs(normalizedBrightness - 0.5) * 2);
				const isBrightArea = normalizedBrightness > 0.5;
				let glyph = isBrightArea ? '1' : '0';
				if (emphasizeInk && !isBrightArea) {
					glyph = (Math.floor(x / cellSize) + Math.floor(y / cellSize)) % 2 === 0 ? '0' : '1';
				}
				target.fillStyle = emphasizeInk || isDarkTheme || isBrightArea ? binaryInk : lightBinaryGlyph;
				target.globalAlpha =
					opacity * alpha * (inkColorProperty ? 1 : emphasizeInk ? 0.32 + 0.68 * contrastTone : 0.2 + 0.8 * contrastTone);
				if (!isDarkTheme || emphasizeInk) {
					target.lineWidth = inkColorProperty ? 0.15 : emphasizeInk ? 0.4 : 0.5;
					target.strokeStyle = emphasizeInk ? binaryInk : isBrightArea ? lightBinaryGlyph : binaryInk;
					target.strokeText(glyph, x, y);
				}
				target.fillText(glyph, x, y);
			}
		}
	}

	if (image.complete) {
		initializeArtwork();
	} else {
		image.addEventListener('load', initializeArtwork, { once: true });
		image.addEventListener(
			'error',
			() => {
				finishEntrance(true);
				throw new Error('The background artwork image could not be loaded.');
			},
			{ once: true },
		);
	}
}
