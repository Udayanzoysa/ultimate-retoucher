export type CloudRoute = "upload" | "quote" | "submit" | "job" | "cancel" | "download" | "question" | "find";
export type Refusal = { status: number; body: object; headers: Record<string, string> };
export type CloudRequest = {
  route: CloudRoute; id: string | null; key: string | null; auth: string | undefined; headers: Record<string, string | undefined>;
  body: any;
};
export type JobEnd = { status: string; failureCode?: string; failureMessage?: string };
export type FakeJob = { key: string; imageId: string; body: any; left: number; view: { id: string; status: string; outputId: string | null; failureMessage: string | null } };

export class FakeCloud {
  plan: "free" | "pro";
  unitCredits: number;
  enough: boolean;
  polls: number;
  begins: boolean;
  quoteMs: number;
  down: boolean;
  place: boolean;
  finish: (job: FakeJob) => JobEnd;
  requests: CloudRequest[];
  images: Map<string, { name: string; type?: string; bytes: Buffer }>;
  jobs: Map<string, FakeJob>;
  origin: string;
  start(): Promise<this>;
  stop(): Promise<void>;
  refusal(status: number, code: string, message: string, headers?: Record<string, string>): Refusal;
  invalid(fieldErrors: unknown): Refusal;
  script(route: CloudRoute, ...answers: (Refusal | "drop" | "lose" | "silent" | "slow" | "short")[]): void;
  endQuotes(): void;
  end(jobId: string, change: JobEnd): void;
  routes(): CloudRoute[];
  count(route: CloudRoute): number;
}
