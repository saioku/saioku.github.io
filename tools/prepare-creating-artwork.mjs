import sharp from 'sharp';
import { mkdir } from 'node:fs/promises';

const outputDirectory = 'public/creating';
await mkdir(outputDirectory, { recursive: true });

const pieces = [
	{
		source: 'public/Da_Vinci_Vitruve_Luc_Viatour.jpg',
		name: 'vitruvian-figure',
		crop: { left: 50, top: 250, width: 2150, height: 2040 },
		width: 1764,
		threshold: 15,
		removePaperGrain: true,
		circle: { x: 1125, y: 1280, radiusX: 970, radiusY: 958 },
		figureMask: [
			[0.12, 0.09], [0.19, 0.09], [0.42, 0.21], [0.43, 0.09], [0.57, 0.09],
			[0.59, 0.21], [0.81, 0.09], [0.88, 0.09], [0.88, 0.32], [0.60, 0.32],
			[0.58, 0.49], [0.66, 0.69], [0.77, 0.88], [0.77, 0.91], [0.61, 0.99],
			[0.38, 0.99], [0.23, 0.91], [0.23, 0.88], [0.34, 0.69], [0.42, 0.49],
			[0.40, 0.32], [0.12, 0.32],
		],
	},
	{
		source: 'public/Da_Vinci_Vitruve_Luc_Viatour.jpg',
		name: 'manuscript-top',
		crop: { left: 300, top: 105, width: 1650, height: 230 },
		width: 1200,
	},
	{
		source: 'public/Da_Vinci_Vitruve_Luc_Viatour.jpg',
		name: 'manuscript-bottom',
		crop: { left: 300, top: 2450, width: 1640, height: 400 },
		width: 1200,
	},
	{
		source: 'public/Air screw.jpg',
		name: 'air-screw',
		crop: { left: 650, top: 960, width: 670, height: 470 },
		width: 800,
	},
];

for (const { source, name, crop, width, threshold = 8, removePaperGrain = false, circle, figureMask } of pieces) {
	const image = sharp(source).extract(crop).resize({ width, withoutEnlargement: true });
	const { data, info } = await image.clone().removeAlpha().raw().toBuffer({ resolveWithObject: true });
	const background = await image.clone().blur(12).removeAlpha().raw().toBuffer();
	const pixels = Buffer.alloc(info.width * info.height * 4);

	for (let y = 0; y < info.height; y++) {
		for (let x = 0; x < info.width; x++) {
			const index = y * info.width + x;
			const sourceIndex = index * 3;
			const luminance = (buffer) =>
				buffer[sourceIndex] * 0.299 + buffer[sourceIndex + 1] * 0.587 + buffer[sourceIndex + 2] * 0.114;
			const ink = Math.max(0, luminance(background) - luminance(data) - threshold);
			const edge = Math.min(1, x / 40, y / 40, (info.width - 1 - x) / 40, (info.height - 1 - y) / 40);
			pixels[index * 4] = 65;
			pixels[index * 4 + 1] = 38;
			pixels[index * 4 + 2] = 20;
			pixels[index * 4 + 3] = Math.min(255, ink * 6) * edge;
		}
	}

	if (removePaperGrain) {
		// Retain connected ink strokes and their antialiased edges, not isolated paper grain.
		const visited = new Uint8Array(info.width * info.height);
		const retained = new Uint8Array(info.width * info.height);
		const queue = new Uint32Array(info.width * info.height);
		const candidates = [];

		for (let start = 0; start < visited.length; start++) {
			if (visited[start] || pixels[start * 4 + 3] < 48) continue;
			let end = 1;
			let minX = info.width;
			let maxX = 0;
			let minY = info.height;
			let maxY = 0;
			queue[0] = start;
			visited[start] = 1;
			for (let head = 0; head < end; head++) {
				const index = queue[head];
				const x = index % info.width;
				const y = Math.floor(index / info.width);
				minX = Math.min(minX, x);
				maxX = Math.max(maxX, x);
				minY = Math.min(minY, y);
				maxY = Math.max(maxY, y);
				for (let dy = -1; dy <= 1; dy++) {
					for (let dx = -1; dx <= 1; dx++) {
						const nx = x + dx;
						const ny = y + dy;
						if (nx < 0 || nx >= info.width || ny < 0 || ny >= info.height) continue;
						const next = ny * info.width + nx;
						if (!visited[next] && pixels[next * 4 + 3] >= 48) {
							visited[next] = 1;
							queue[end++] = next;
						}
					}
				}
			}
			const x = (minX + maxX) / 2 / info.width;
			const y = (minY + maxY) / 2 / info.height;
			const sourceY = crop.top + y * crop.height;
			const figureY = (sourceY - 450) / 1840;
			let inFigure = false;
			for (let i = 0, j = figureMask.length - 1; i < figureMask.length; j = i++) {
				const [xi, yi] = figureMask[i];
				const [xj, yj] = figureMask[j];
				if ((yi > figureY) !== (yj > figureY) && x < (xj - xi) * (figureY - yi) / (yj - yi) + xi) inFigure = !inFigure;
			}
			const isStroke = maxX - minX >= 10 || maxY - minY >= 10;
			const isLongStroke = end >= 80 && (maxX - minX >= 16 || maxY - minY >= 16);
			const sourceX = crop.left + x * crop.width;
			const nearCircle = Math.abs(
				Math.hypot((sourceX - circle.x) / circle.radiusX, (sourceY - circle.y) / circle.radiusY) - 1,
			) <= 0.02;
			const nearSquare = Math.abs(x - 0.13) < 0.02 || Math.abs(x - 0.87) < 0.02
				|| Math.abs(figureY - 0.11) < 0.02 || Math.abs(figureY - 0.97) < 0.02;
			if ((inFigure && end >= 8 && (end >= 28 || isStroke)) || (isLongStroke && nearSquare) || (nearCircle && end >= 8)) {
				for (let i = 0; i < end; i++) retained[queue[i]] = 1;
			} else if (!inFigure && end >= 8) {
				candidates.push(queue.slice(0, end));
			}
		}

		// Preserve broken-off outline segments close to a retained stroke.
		for (const component of candidates) {
			let nearStroke = false;
			for (const index of component) {
				const x = index % info.width;
				const y = Math.floor(index / info.width);
				for (let dy = -6; dy <= 6 && !nearStroke; dy++) {
					for (let dx = -6; dx <= 6; dx++) {
						const nx = x + dx;
						const ny = y + dy;
						if (nx >= 0 && nx < info.width && ny >= 0 && ny < info.height && retained[ny * info.width + nx]) {
							nearStroke = true;
							break;
						}
					}
				}
				if (nearStroke) break;
			}
			if (nearStroke) for (const index of component) retained[index] = 1;
		}

		for (let y = 0; y < info.height; y++) {
			for (let x = 0; x < info.width; x++) {
				const index = y * info.width + x;
				let nearInk = false;
				for (let dy = -1; dy <= 1 && !nearInk; dy++) {
					for (let dx = -1; dx <= 1; dx++) {
						const nx = x + dx;
						const ny = y + dy;
						if (nx >= 0 && nx < info.width && ny >= 0 && ny < info.height && retained[ny * info.width + nx]) {
							nearInk = true;
							break;
						}
					}
				}
				if (!nearInk) pixels[index * 4 + 3] = 0;
				const sourceX = crop.left + x / info.width * crop.width;
				const sourceY = crop.top + y / info.height * crop.height;
				if (sourceY < 450) {
					const circleX = (sourceX - circle.x) / circle.radiusX;
					const upperArcY = Math.abs(circleX) <= 1
						? circle.y - circle.radiusY * Math.sqrt(1 - circleX * circleX) - (sourceX - 490) * 0.0092
						: Infinity;
					if (Math.abs(sourceY - upperArcY) > 8) pixels[index * 4 + 3] = 0;
				}
			}
		}
	}

	await sharp(pixels, { raw: { width: info.width, height: info.height, channels: 4 } })
		.webp({ lossless: true })
		.toFile(`${outputDirectory}/${name}.webp`);
}

const paper = sharp('public/Da_Vinci_Vitruve_Luc_Viatour.jpg')
	.extract({ left: 1450, top: 1150, width: 400, height: 400 });
const [original, horizontal, vertical, both] = await Promise.all([
	paper.clone().png().toBuffer(),
	paper.clone().flop().png().toBuffer(),
	paper.clone().flip().png().toBuffer(),
	paper.clone().flip().flop().png().toBuffer(),
]);
await sharp({
	create: { width: 800, height: 800, channels: 3, background: '#000000' },
})
	.composite([
		{ input: original, left: 0, top: 0 },
		{ input: horizontal, left: 400, top: 0 },
		{ input: vertical, left: 0, top: 400 },
		{ input: both, left: 400, top: 400 },
	])
	.webp({ quality: 85 })
	.toFile(`${outputDirectory}/parchment.webp`);
