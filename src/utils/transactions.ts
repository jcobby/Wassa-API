// Shapes ledger records for the admin console's receipts and statements.
// `channel` is how the money moved: as Paystack reports it (mobile_money, card,
// bank, bank_transfer, ussd, …), or the method an admin entered for a payment
// they recorded by hand — null until a Paystack transaction is verified.

function channelOf(paystackData: unknown): string | null {
  const channel = (paystackData as { channel?: unknown } | null)?.channel;
  return typeof channel === "string" && channel ? channel : null;
}

const CHANNELS: Record<string, string> = {
  mobile_money: "Mobile money",
  card: "Card",
  bank: "Bank account",
  bank_transfer: "Bank transfer",
  ussd: "USSD",
  qr: "QR code",
};

// Paystack's channel code in words, for emails.
export function channelLabel(channel: string | null | undefined): string | null {
  if (!channel) return null;
  return CHANNELS[channel] ?? channel.replace(/_/g, " ");
}

type RawPayment = {
  _id: unknown;
  reference: string;
  batchReference?: string | null;
  amount: number;
  currency: string;
  status: string;
  purpose: string;
  year: number;
  quarter?: number | null;
  paystackData?: unknown;
  recordedBy?: unknown;
  method?: string | null;
  externalReference?: string | null;
  createdAt?: Date;
  completedAt?: Date | null;
};

export function paymentView(p: RawPayment) {
  return {
    id: String(p._id),
    reference: p.reference,
    batchReference: p.batchReference ?? null,
    amount: p.amount,
    currency: p.currency,
    status: p.status,
    purpose: p.purpose,
    year: p.year,
    quarter: p.quarter ?? null,
    channel: channelOf(p.paystackData) ?? (p.method || null),
    // Recorded by an admin rather than paid through Paystack.
    manual: Boolean(p.recordedBy),
    externalReference: p.externalReference ?? "",
    createdAt: p.createdAt ?? null,
    completedAt: p.completedAt ?? null,
  };
}

// What a gift is for, in words. "Other" gifts carry the donor's own
// description in `message`, so show that rather than a bare "Other".
export function giftDesignation(cause: string, message: string): string {
  if (cause.trim().toLowerCase() !== "other" || !message.trim()) return cause;
  const text = message.trim().replace(/\s+/g, " ");
  return `Other — ${text.length > 200 ? `${text.slice(0, 197)}…` : text}`;
}

type RawContribution = {
  _id: unknown;
  donorName: string;
  donorEmail: string;
  donorPhone?: string | null;
  anonymous?: boolean | null;
  amount: number;
  currency: string;
  cause?: string | null;
  message?: string | null;
  memberId?: unknown;
  studentId?: unknown;
  reference: string;
  status: string;
  paystackData?: unknown;
  recordedBy?: unknown;
  method?: string | null;
  externalReference?: string | null;
  createdAt?: Date;
  completedAt?: Date | null;
};

export function contributionView(c: RawContribution) {
  return {
    id: String(c._id),
    donorName: c.donorName,
    donorEmail: c.donorEmail,
    donorPhone: c.donorPhone ?? "",
    anonymous: Boolean(c.anonymous),
    amount: c.amount,
    currency: c.currency,
    cause: c.cause ?? "",
    message: c.message ?? "",
    memberId: c.memberId ? String(c.memberId) : null,
    studentId: c.studentId ? String(c.studentId) : null,
    reference: c.reference,
    status: c.status,
    channel: channelOf(c.paystackData) ?? (c.method || null),
    // Recorded by an admin rather than given through Paystack.
    manual: Boolean(c.recordedBy),
    externalReference: c.externalReference ?? "",
    createdAt: c.createdAt ?? null,
    completedAt: c.completedAt ?? null,
  };
}

type RawMember = {
  _id: unknown;
  fullName: string;
  email: string;
  applicantId?: string | null;
};

// Who a receipt or statement is for.
export function memberContact(m: RawMember) {
  return {
    id: String(m._id),
    fullName: m.fullName,
    email: m.email,
    applicantId: m.applicantId ?? null,
  };
}
