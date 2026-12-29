import type { Server } from "node:http";

export function listen(server: Pick<Server, "listen" | "address" | "close">): Promise<string>;
