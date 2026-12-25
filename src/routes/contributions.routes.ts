import { Router } from "express";
import { Types } from "mongoose";
import {
  ContributionModel,
  type Contribution,
} from "../models/Contribution.js";
import { MemberModel } from "../models/Member.js";
import { getOrCreateSettings } from "../models/Settings.js";
import {
  InitializeContributionInput,
  RecordContributionInput,
} from "../utils/validation.js";
import { requireAuth } from "../middleware/auth.js";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { HttpError } from "../middleware/error.js";
import {
  COOKIE_NAME,
  STUDENT_COOKIE_NAME,
  verifyStudentToken,
  verifyToken,
} from "../utils/jwt.js";
import { StudentModel } from "../models/Student.js";
import {
  initializeTransaction,
  verifyTransaction,
  type VerifyResponse,
} from "../payments/paystack.js";
import { nextContributionReference } from "../utils/contributionReference.js";
import { sendEmail } from "../email/client.js";
import { contributionReceiptEmail } from "../email/templates/contributionReceipt.js";
import {
  contributionView,
  giftDesignation,
  memberContact,
} from "../utils/transactions.js";
import {
  dateRangeClause,
  parseDateRange,
  RANGE_LIMIT,
} from "../utils/dateRange.js";
import { config } from "../config.js";

export const contributionsRouter = Router();

// Giving is open to the whole internet, so cap how fast one network can start
// transactions. Generous enough that a family giving from one office wifi is
// never blocked.
const giveLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  message:
    "Too many contribution attempts from this network. Please try again shortly.",
});

// Public: what the give page needs to render — is giving open, the floor, the
// suggested chips, and the causes a gift can be earmarked for.
contributionsRouter.get("/options", async (_req, res, next) => {
  try {
    const s = await getOrCreateSettings();
    const c = s.contributions;
    res.json({
      enabled: c.enabled,
      currency: c.currency,
      minAmount: c.minAmount,
      suggestedAmounts: c.suggestedAmounts ?? [],
      causes: c.causes ?? [],
    });
  } catch (err) {
    next(err);
  }
});

// Public: start a Paystack transaction for a voluntary contribution of ANY
// amount at or above the configured floor. No account, no membership.
contributionsRouter.post("/initialize", giveLimiter, async (req, res, next) => {
  try {
    const input = InitializeContributionInput.parse(req.body);
    const settings = await getOrCreateSettings();
    const cfg = settings.contributions;

    if (!cfg.enabled) {
      throw new HttpError(
        403,
        "Online giving is currently closed. Please contact the Secretariat."
      );
    }

    // Paystack charges in subunits, so anything that rounds to zero pesewas
    // would be rejected downstream with a far less helpful message.
    const subunits = Math.round(input.amount * 100);
    if (subunits < Math.round(cfg.minAmount * 100)) {
      throw new HttpError(
        400,
        `The smallest contribution we can accept online is ${cfg.currency} ${cfg.minAmount.toFixed(2)}.`
      );
    }
    // Store the exact amount Paystack will charge, so the receipt and the
    // admin ledger can never disagree with the gateway over rounding.
    const amount = subunits / 100;

    // If the donor happens to be signed in, tie the gift to their member
    // record. Never required — a failed/absent cookie just means an
    // unattributed gift.
    let memberId: string | null = null;
    const token = req.cookies?.[COOKIE_NAME];
    if (token) {
      try {
        memberId = verifyToken(token).sub;
      } catch {
        memberId = null;
      }
    }
    // Likewise a signed-in student — a separate register, with its own
    // cookie. Only a live, active student account is credited.
    let studentId: string | null = null;
    const studentToken = req.cookies?.[STUDENT_COOKIE_NAME];
    if (!memberId && studentToken) {
      try {
        const sub = verifyStudentToken(studentToken).sub;
        const student = await StudentModel.findById(sub)
          .select("status emailVerified")
          .lean();
        if (student && student.status === "active" && student.emailVerified) {
          studentId = sub;
        }
      } catch {
        studentId = null;
      }
    }

    const cause = input.cause || cfg.causes?.[0] || "";
    // "Other" means the donor names the purpose themselves.
    if (cause.trim().toLowerCase() === "other" && input.message.trim().length < 3) {
      throw new HttpError(
        400,
        "Please tell us what you'd like your gift to go towards."
      );
    }
    const reference = await nextContributionReference();
    // Paystack appends ?reference=…&trxref=… itself — don't include it here.
    const callbackUrl = `${config.publicBaseUrl}/contribute/success`;

    const paystackData = await initializeTransaction({
      email: input.donorEmail,
      amount,
      currency: cfg.currency,
      reference,
      callbackUrl,
      metadata: {
        purpose: "voluntary_contribution",
        donorName: input.donorName,
        cause,
        anonymous: input.anonymous,
        memberId,
        studentId,
      },
    });

    await ContributionModel.create({
      donorName: input.donorName,
      donorEmail: input.donorEmail,
      donorPhone: input.donorPhone,
      anonymous: input.anonymous,
      amount,
      currency: cfg.currency,
      cause,
      message: input.message,
      memberId,
      studentId,
      reference,
      status: "initialized",
    });

    res.json({
      reference: paystackData.reference,
      authorizationUrl: paystackData.authorization_url,
      accessCode: paystackData.access_code,
      amount,
      currency: cfg.currency,
    });
  } catch (err) {
    next(err);
  }
});

// Public: confirm a contribution. Used by the thank-you page, and as the
// primary path in local dev where no webhook reaches us.
contributionsRouter.get("/verify/:reference", async (req, res, next) => {
  try {
    // Never echo Paystack's raw payload to a public caller — it carries card
    // BIN/last4/expiry, the reusable authorization_code, and the payer's IP.
    const { paystack: _paystack, ...result } = await fulfillContribution(
      req.params.reference
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Admin: ledger of contributions, optionally searched by donor or reference
// and narrowed to a date range (?from=&to=).
contributionsRouter.get("/", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const status = (req.query.status as string) || undefined;
    const search = (req.query.search as string)?.trim();
    const range = parseDateRange(req.query);
    const filter: Record<string, unknown> = {};
    const clauses: Record<string, unknown>[] = [];
    if (
      status &&
      ["initialized", "success", "failed", "abandoned"].includes(status)
    ) {
      filter.status = status;
    }
    if (search) {
      const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      clauses.push({
        $or: [{ donorName: rx }, { donorEmail: rx }, { reference: rx }],
      });
    }
    const dated = dateRangeClause(range);
    if (dated) clauses.push(dated);
    if (clauses.length) filter.$and = clauses;

    const list = await ContributionModel.find(filter)
      .sort({ createdAt: -1 })
      .limit(dated ? RANGE_LIMIT : 200)
      .lean();
    res.json(list.map(contributionView));
  } catch (err) {
    next(err);
  }
});

// Admin: record a contribution received outside Paystack (cash, bank transfer,
// …). For a member, their own name and email go on the gift so it shows on
// their statement; anyone else is named directly. It's banked as received, so
// it counts in every total like a gift made online. Neither the online floor
// nor giving being closed applies — those govern the Contribute page.
contributionsRouter.post("/", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const input = RecordContributionInput.parse(req.body);

    let donor: {
      name: string;
      email: string;
      phone: string;
      memberId: Types.ObjectId | null;
    };
    if (input.memberId) {
      if (!Types.ObjectId.isValid(input.memberId)) {
        throw new HttpError(400, "Invalid member");
      }
      const member = await MemberModel.findById(input.memberId).select(
        "fullName email role"
      );
      if (!member || member.role !== "member") {
        throw new HttpError(404, "Member not found");
      }
      donor = {
        name: member.fullName,
        email: member.email,
        phone: input.donorPhone,
        memberId: member._id,
      };
    } else {
      if (input.donorName.length < 2) {
        throw new HttpError(400, "Enter the donor's name.");
      }
      if (!input.donorEmail) {
        throw new HttpError(
          400,
          "Enter the donor's email address — it's where the receipt goes."
        );
      }
      donor = {
        name: input.donorName,
        email: input.donorEmail,
        phone: input.donorPhone,
        memberId: null,
      };
    }

    // "Other" means the purpose is spelled out in the message.
    if (input.cause.toLowerCase() === "other" && input.message.length < 3) {
      throw new HttpError(400, "Say what the gift is for when the cause is “Other”.");
    }

    const settings = await getOrCreateSettings();
    const gift = await ContributionModel.create({
      donorName: donor.name,
      donorEmail: donor.email,
      donorPhone: donor.phone,
      anonymous: input.anonymous,
      amount: Math.round(input.amount * 100) / 100,
      currency: settings.contributions.currency,
      cause: input.cause,
      message: input.message,
      memberId: donor.memberId,
      reference: await nextContributionReference(),
      status: "success",
      completedAt: input.paidAt ?? new Date(),
      recordedBy: new Types.ObjectId(req.user!.sub),
      method: input.method,
      externalReference: input.reference,
      notes: input.notes,
    });

    // The gift is recorded either way; the admin is told if the receipt
    // didn't go.
    let receiptSent = false;
    let receiptError: string | undefined;
    if (input.sendReceipt) {
      try {
        await emailContributionReceipt(gift);
        gift.receiptSentAt = new Date();
        await gift.save();
        receiptSent = true;
      } catch (err) {
        console.error("[contribution-receipt] failed", gift.reference, err);
        receiptError = err instanceof Error ? err.message : String(err);
      }
    }

    res.status(201).json({
      id: String(gift._id),
      reference: gift.reference,
      receiptSent,
      receiptError,
    });
  } catch (err) {
    next(err);
  }
});

// Admin: headline totals for the dashboard.
contributionsRouter.get(
  "/stats",
  requireAuth,
  requireAdmin,
  async (_req, res, next) => {
    try {
      const startOfYear = new Date(new Date().getFullYear(), 0, 1);
      const [totals, thisYear, donorCount, pending] = await Promise.all([
        ContributionModel.aggregate<{ _id: null; total: number; count: number }>([
          { $match: { status: "success" } },
          { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } },
        ]),
        ContributionModel.aggregate<{ _id: null; total: number }>([
          { $match: { status: "success", completedAt: { $gte: startOfYear } } },
          { $group: { _id: null, total: { $sum: "$amount" } } },
        ]),
        ContributionModel.distinct("donorEmail", { status: "success" }),
        ContributionModel.countDocuments({ status: "initialized" }),
      ]);
      res.json({
        totalRaised: totals[0]?.total ?? 0,
        totalGifts: totals[0]?.count ?? 0,
        raisedThisYear: thisYear[0]?.total ?? 0,
        donors: donorCount.length,
        pending,
      });
    } catch (err) {
      next(err);
    }
  }
);

// Admin: one contribution in full, for the console's receipt page. Registered
// after /options and /stats so those paths aren't read as ids.
contributionsRouter.get(
  "/:id",
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    try {
      if (!Types.ObjectId.isValid(req.params.id)) {
        throw new HttpError(404, "Contribution not found");
      }
      const c = await ContributionModel.findById(req.params.id).lean();
      if (!c) throw new HttpError(404, "Contribution not found");
      const member = c.memberId
        ? await MemberModel.findById(c.memberId)
            .select("fullName email applicantId")
            .lean()
        : null;
      const student = c.studentId
        ? await StudentModel.findById(c.studentId)
            .select("fullName email institution")
            .lean()
        : null;
      res.json({
        ...contributionView(c),
        member: member ? memberContact(member) : null,
        student: student
          ? {
              id: String(student._id),
              fullName: student.fullName,
              email: student.email,
              institution: student.institution,
            }
          : null,
        notes: c.notes ?? "",
      });
    } catch (err) {
      next(err);
    }
  }
);

// Admin: remove a contribution recorded by hand in error. Gifts made on
// Paystack can't be removed — that money was actually collected.
contributionsRouter.delete(
  "/:id",
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    try {
      if (!Types.ObjectId.isValid(req.params.id)) {
        throw new HttpError(404, "Contribution not found");
      }
      const c = await ContributionModel.findById(req.params.id);
      if (!c) throw new HttpError(404, "Contribution not found");
      if (!c.recordedBy) {
        throw new HttpError(
          400,
          "Only contributions recorded by hand can be removed. Gifts made online stay as collected."
        );
      }
      await c.deleteOne();
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  }
);

// -----------------------------------------------------------------------
// Fulfillment — idempotent. Called by the verify endpoint and the webhook.
// Marks the gift paid and emails the donor a receipt exactly once.
// -----------------------------------------------------------------------

export type FulfillContributionResult = {
  status: "success" | "failed" | "pending";
  amount?: number;
  currency?: string;
  donorName?: string;
  donorEmail?: string;
  cause?: string;
  reference?: string;
  alreadyFulfilled?: boolean;
  // Absent for a gift answered from our own already-reconciled record.
  paystack?: VerifyResponse;
};

export async function fulfillContribution(
  reference: string
): Promise<FulfillContributionResult> {
  const gift = await ContributionModel.findOne({ reference });
  if (!gift) throw new HttpError(404, "Contribution not found");

  // Already banked and reconciled — answer from our own record. Re-asking
  // Paystack tells us nothing new and adds a failure mode: a gateway blip, a
  // rotated key, or a transaction aged out of the account would otherwise turn
  // a confirmed donor's thank-you page into an error.
  if (gift.status === "success") {
    return {
      status: "success",
      amount: gift.amount,
      currency: gift.currency,
      donorName: gift.donorName,
      donorEmail: gift.donorEmail,
      cause: giftDesignation(gift.cause, gift.message),
      reference: gift.reference,
      alreadyFulfilled: true,
    };
  }

  // Not yet banked — Paystack is the source of truth, never the caller.
  let verify: VerifyResponse;
  try {
    verify = await verifyTransaction(reference);
  } catch (err) {
    console.error("[contribution-verify] gateway error", reference, err);
    throw new HttpError(
      502,
      "We couldn't reach the payment gateway to confirm this contribution. " +
        "If you were charged, your gift is safe — refresh in a moment, or " +
        "contact the Secretariat quoting your reference."
    );
  }

  if (verify.status !== "success") {
    gift.status = verify.status === "failed" ? "failed" : "initialized";
    gift.paystackData = verify;
    await gift.save();
    return {
      status: verify.status === "failed" ? "failed" : "pending",
      paystack: verify,
    };
  }

  const paidAt = verify.paid_at ? new Date(verify.paid_at) : new Date();
  gift.status = "success";
  gift.completedAt = paidAt;
  gift.paystackData = verify;
  await gift.save();

  // Send the receipt once. Claiming it before sending means a crash mid-send
  // loses a receipt rather than sending a duplicate on the next call.
  if (!gift.receiptSentAt) {
    gift.receiptSentAt = new Date();
    await gift.save();
    try {
      await emailContributionReceipt(gift);
    } catch (err) {
      console.error("[contribution-receipt] failed", err);
      // Don't throw — the gift is banked either way, and the thank-you page
      // shows the reference on screen.
    }
  }

  return {
    status: "success",
    amount: gift.amount,
    currency: gift.currency,
    donorName: gift.donorName,
    donorEmail: gift.donorEmail,
    cause: giftDesignation(gift.cause, gift.message),
    reference: gift.reference,
    paystack: verify,
  };
}

// Emails the donor their receipt for a banked gift. Throws if it didn't go.
async function emailContributionReceipt(
  gift: Pick<
    Contribution,
    | "donorName"
    | "donorEmail"
    | "amount"
    | "currency"
    | "cause"
    | "message"
    | "reference"
    | "completedAt"
  >
): Promise<void> {
  const tpl = contributionReceiptEmail({
    donorName: gift.donorName,
    amount: gift.amount,
    currency: gift.currency,
    cause: giftDesignation(gift.cause, gift.message),
    reference: gift.reference,
    paidAt: gift.completedAt ?? new Date(),
  });
  await sendEmail({
    to: gift.donorEmail,
    subject: tpl.subject,
    html: tpl.html,
    text: tpl.text,
  });
}
