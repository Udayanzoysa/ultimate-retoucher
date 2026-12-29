export type SessionUser = {
  id: string;
  fullName: string;
  email: string;
  role: "customer" | "owner" | "finance" | "support";
  emailVerified: boolean;
  status: "active" | "suspended";
};

export type Session = { user: SessionUser | null };
export type Page<T> = { count: number; next: string | null; previous: string | null; results: T[] };
export type Stats = {
  salesToday: { amount: string; currency: string };
  creditsUsedToday: number;
  activeComputers7d: number;
  bankSlipsWaiting: number;
  customers: number;
  pendingTopUps: number;
  queuedJobs: number;
  processingJobs: number;
  reviewJobs: number;
  /** True while customers’ credits are not real money yet; an older server leaves it out. */
  billingSimulated?: boolean;
};

export type Customer = {
  id: string;
  fullName: string;
  email: string;
  whatsappNumber: string;
  isActive: boolean;
  credits: CreditSummary;
};

export type CreditSummary = {
  available: number;
  reserved: number;
  lifetimePurchased: number;
  lifetimeUsed: number;
  currentAllocation: number;
  cycleUsed: number;
  activePlan: { code: string; name: string } | null;
};

export type Person = { id: string; email: string; fullName: string; role: string };

export type Licence = {
  id: string;
  kind: "trial" | "full";
  status: "active" | "ended" | "revoked";
  places: { place: number; computer: { id: string; name: string; os: string; lastSeenAt: string | null } | null; startedAt: string | null }[];
  cooldownUntil: string | null;
};

/** A licence as `admin/licences/` lists it. */
export type LicenceItem = Licence & { customer: Person | null; createdAt: string; givenReason: string; givenBy: Person | null };

export type Computer = {
  id: string;
  name: string;
  os: string;
  firstSeenAt: string;
  lastSeenAt: string | null;
  lastAppVersion: string | null;
  blocked: boolean;
  blockedAt: string | null;
  blockReason: string;
  unpaidOfflineExports?: number;
};

/** One licence issued to a computer, as `admin/computers/<id>/issuances/` lists it (`spent` is null while the reserve is held). */
export type Issuance = { id: string; status: string; issuedAt: string | null; expiresAt: string; budget: number; spent: number | null };

export type ComputerIssuances = { deviceKeySetAt: string | null; issuances: Issuance[] };

export type AppSession = { id: string; computerId: string; computerName: string; appVersion: string; createdAt: string; lastUsedAt: string | null };

/** One customer as `admin/customers/<id>/` returns it. */
export type CustomerProfile = Customer & {
  emailVerified: boolean;
  status: "active" | "suspended";
  licences?: Licence[];
  computers?: Computer[];
  appSessions?: AppSession[];
};

export type ErrorReport = {
  id: string;
  appVersion: string;
  code: string;
  message: string;
  status: "new" | "seen" | "closed";
  createdAt: string;
};

export type LedgerEntry = {
  id: string;
  kind: string;
  amount: number;
  balanceDelta: number;
  reservedDelta: number;
  availableAfter: number;
  reservedAfter: number;
  createdAt: string;
};

type StaffAccount = { id: string; displayName: string; email: string };

export type TopUp = {
  id: string;
  /** The order this bank slip pays; null for an old top-up. */
  orderId: string | null;
  customer: StaffAccount;
  reviewer: StaffAccount | null;
  packageName: string;
  amountLkr: string;
  currency: string;
  credits: number;
  reference: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  decidedAt: string | null;
  decisionNote: string;
  proofUrl: string;
};

export type OrderLine = {
  id: string;
  code: string;
  kind: "licence" | "credit_pack";
  name: string;
  quantity: number;
  unitAmount: string;
  lineTotal: string;
  taxRate: string;
  taxAmount: string;
  credits: number;
  fulfilledAt: string | null;
  refunded?: boolean;
};

export type OrderRefund = {
  id: string;
  lineId: string | null;
  amount: string;
  creditsTakenBack: number;
  licenceEnded: boolean;
  reason: string;
  providerReference: string;
  createdBy: StaffAccount | null;
  createdAt: string;
};

/** An order as `admin/orders/` and `admin/orders/<id>/` return it (the list may leave `refunds` out). */
export type Order = {
  id: string;
  number: string | null;
  status: "awaiting_payment" | "paid" | "cancelled" | "refunded" | "part_refunded";
  method: "bank_slip" | "card";
  currency: string;
  subtotal: string;
  taxRate: string;
  taxAmount: string;
  total: string;
  createdAt: string;
  paidAt: string | null;
  lines: OrderLine[];
  bankSlip: { id: string; reference: string; status: "pending" | "approved" | "rejected"; createdAt: string; decidedAt: string | null; decisionNote: string; proofUrl: string } | null;
  cardPayment: { status: "started" | "paid" | "failed" | "refunded"; startedAt: string } | null;
  customer: StaffAccount;
  refunds: OrderRefund[];
};

export type CardPayment = {
  id: string;
  orderId: string;
  orderNumber: string | null;
  orderStatus: string;
  customer: StaffAccount;
  provider: string;
  reference: string;
  amount: string;
  currency: string;
  status: "started" | "paid" | "failed" | "refunded";
  startedAt: string;
  finishedAt: string | null;
};

/** What `POST admin/orders/<id>/refunds/` answers. */
export type RefundResult = { id: string; orderId: string; lineId: string | null; amount: string; creditsTakenBack: number; licenceEnded: boolean; orderStatus: string };

export type Plan = "free" | "pro";
export type Engine = "local" | "retouch4me";

export type PlanGrant = { id: string; startsAt: string; endsAt: string | null; source: string; reason: string; revokedAt: string | null };
/** `GET admin/customers/<id>/plan/`. */
export type CustomerPlan = { plan: Plan; grants: PlanGrant[] };

/** `GET admin/usage/vendor/`; the simulated vendor’s numbers are counted apart. */
export type VendorUsage = {
  accepted: number;
  completed: number;
  failed: number;
  overdue: number;
  resent: number;
  vendorCredits: number;
  customerCreditsCaptured: number;
  simulated: { accepted: number; vendorCredits: number };
  gate: { pausedUntil: string | null; reason: string | null };
  billingSimulated?: boolean;
  /** Jobs released from review whose submission the vendor never confirmed. */
  uncertainReleased?: number;
};

export type ComputeRow = {
  plan: Plan;
  engine: Engine;
  /** Jobs made as simulated; they have a row of their own. */
  simulated: boolean;
  /** Jobs that completed or failed. */
  jobs: number;
  failed: number;
  wallSeconds: number;
  cpuSeconds: number;
  megapixels: number;
  inputBytes: number;
  outputBytes: number;
  peakRssBytes: number;
};
type Stored = { count: number; bytes: number };
/** `total` is the three kinds of file together. */
type PlanStorage = { originals: Stored; results: Stored; references: Stored; total: Stored };
/** `GET admin/usage/compute/`. The storage is what is stored now, whatever days were asked for. */
export type ComputeUsage = {
  rows: ComputeRow[];
  storage: { free: PlanStorage; pro: PlanStorage };
  /** When the stored files were counted: at most 5 minutes before the answer. */
  storageAsOf: string;
};

export type JobStatus = "queued" | "processing" | "completed" | "failed" | "cancelled" | "needs_review";
export type ReconcileAction = "attach" | "resend" | "release";

type ImageAsset = { id: string; displayName: string; previewUrl: string; downloadUrl?: string | null };

export type Job = {
  id: string;
  ownerId: string;
  operationName: string;
  creditCost: number;
  isSimulated: boolean;
  status: JobStatus;
  engine: Engine;
  batchId: string | null;
  errorCode: string | null;
  providerJobId: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  failureCode: string | null;
  original: ImageAsset;
  output: ImageAsset | null;
};
