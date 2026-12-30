import type { Design, DesignImage } from "./api.js";
import { find, shadow } from "./element.js";
import { Artwork, canvasWidth, type Sources } from "./render.js";

export type Post = {
	platform: Design["platform"];
	images: DesignImage[];
	heightOf: (image: DesignImage) => number;
	sources: Sources;
};
type Box = { width: number; height: number };

const phoneWidth = 390;
const columnWidth = phoneWidth - 32;
const rowItemWidth = columnWidth - 40;
const seam = 2;
const grids = [[2], [1, 2], [1, 3], [2, 3]];

const authors: Record<Design["platform"], string> = {
	x: "@yourname",
	linkedin: "Your headline",
};

export class PostPreview extends HTMLElement {
	#root = shadow(
		this,
		"post-preview.css",
		`<article><header><i aria-hidden="true"></i><strong>Your name</strong><small></small></header><ul aria-hidden="true"><li></li><li></li></ul><section></section><footer>Approximate layout: LinkedIn may crop these images differently.</footer></article>`,
	);
	#media = find(this.#root, "section");

	show(post: Post): void {
		const { platform, images } = post;
		const several = images.length > 1;
		find(this.#root, "article").dataset.platform = platform;
		find(this.#root, "small").textContent = authors[platform];
		find(this.#root, "footer").hidden = platform !== "linkedin" || !several;
		this.#media.replaceChildren();
		delete this.#media.dataset.layout;
		this.#media.removeAttribute("tabindex");
		this.#media.ariaLabel = "Images in the post";
		if (!several) this.#single(post);
		else if (platform === "x") this.#row(post);
		else this.#grid(post);
		this.#media.scrollLeft = 0;
	}

	#single(post: Post): void {
		const width = post.platform === "x" ? columnWidth : phoneWidth;
		const [image] = post.images;
		if (!image) return;
		const height = (width * post.heightOf(image)) / canvasWidth;
		this.#tile(post, 0, { width, height });
	}

	#row(post: Post): void {
		this.#media.dataset.layout = "row";
		this.#media.tabIndex = 0;
		const height = Math.min(
			...post.images.map(
				(image) => (rowItemWidth * post.heightOf(image)) / canvasWidth,
			),
		);
		post.images.forEach((image, index) => {
			const width = (height * canvasWidth) / post.heightOf(image);
			this.#tile(post, index, { width, height });
		});
	}

	#grid(post: Post): void {
		this.#media.dataset.layout = "grid";
		const rows = grids[Math.min(post.images.length, 5) - 2] ?? [];
		let index = 0;
		for (const columns of rows) {
			const width = (phoneWidth - seam * (columns - 1)) / columns;
			const height = columns === 1 ? (width * 2) / 3 : width;
			for (let column = 0; column < columns; column++)
				this.#tile(post, index++, { width, height });
		}
		const hidden = post.images.length - index;
		const last = this.#media.lastElementChild;
		if (!hidden || !last) return;
		last.ariaLabel = `${last.ariaLabel}, and ${hidden} more`;
		last.appendChild(document.createElement("figcaption")).textContent =
			`+${hidden}`;
	}

	#tile(post: Post, index: number, box: Box): void {
		const image = post.images[index];
		if (!image) return;
		const tile = document.createElement("figure");
		tile.role = "img";
		tile.ariaLabel = `Creative ${index + 1}`;
		Object.assign(tile.style, {
			width: `${box.width}px`,
			height: `${box.height}px`,
		});
		this.#media.append(tile);

		const height = post.heightOf(image);
		const artwork = new Artwork();
		tile.append(artwork.frame);
		artwork.paint(image, height, post.sources);
		const scale = Math.max(box.width / canvasWidth, box.height / height);
		const left = (box.width - canvasWidth * scale) / 2;
		const top = (box.height - height * scale) / 2;
		Object.assign(artwork.frame.style, {
			transformOrigin: "0 0",
			transform: `translate(${left}px, ${top}px) scale(${scale})`,
		});
	}
}

customElements.define("post-preview", PostPreview);
