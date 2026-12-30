const longest = 100;
const pause = 400;

export class History {
	#past: string[] = [];
	#future: string[] = [];
	#present = "";
	#timer = 0;
	#isHeld = false;
	readonly #read: () => string;

	constructor(read: () => string) {
		this.#read = read;
		window.addEventListener(
			"pointerdown",
			() => {
				this.#commit();
				this.#isHeld = true;
			},
			true,
		);
		for (const type of ["pointerup", "pointercancel"])
			window.addEventListener(
				type,
				() => {
					this.#isHeld = false;
					this.record();
				},
				true,
			);
	}

	start(): void {
		clearTimeout(this.#timer);
		this.#past = [];
		this.#future = [];
		this.#present = this.#read();
	}

	record(): void {
		clearTimeout(this.#timer);
		if (!this.#isHeld) this.#timer = setTimeout(() => this.#commit(), pause);
	}

	step(direction: "undo" | "redo"): string | undefined {
		if (this.#isHeld) return;
		this.#commit();
		const [from, to] =
			direction === "undo"
				? [this.#past, this.#future]
				: [this.#future, this.#past];
		const state = from.pop();
		if (state === undefined) return;
		to.push(this.#present);
		this.#present = state;
		return state;
	}

	#commit(): void {
		clearTimeout(this.#timer);
		const state = this.#read();
		if (state === this.#present) return;
		this.#past.push(this.#present);
		if (this.#past.length > longest) this.#past.shift();
		this.#future = [];
		this.#present = state;
	}
}
