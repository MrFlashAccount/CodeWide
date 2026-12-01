export type JsonRpcId = number | string;

export type JsonRpcRequest = {
  id: JsonRpcId;
  method: string;
  params?: unknown;
};

export type JsonRpcNotification = {
  method: string;
  params?: unknown;
};

export type JsonRpcError = {
  code: number;
  data?: unknown;
  message: string;
};

export type JsonRpcResponse =
  | { id: JsonRpcId; result: unknown }
  | { error: JsonRpcError; id: JsonRpcId };

export type AppServerMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse;

export class AppServerRpcError extends Error {
  readonly code: number;
  readonly data: unknown;

  constructor(error: JsonRpcError) {
    super(error.message);
    this.name = "AppServerRpcError";
    this.code = error.code;
    this.data = error.data;
  }
}
