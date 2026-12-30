export class HttpError extends Error {
	status: number;

	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

type Json<T> = T extends { content: { "application/json": infer Body } }
	? Body
	: never;
type Input<Operation> = Operation extends { requestBody: infer Request }
	? Json<Request>
	: undefined;
type Output<Operation> = Operation extends {
	responses: { 200: infer Response };
}
	? Json<Response>
	: never;

export type HandlersFor<Operations> = {
	[Id in keyof Operations]: (
		body: Input<Operations[Id]>,
	) => Output<Operations[Id]> | Promise<Output<Operations[Id]>>;
};
