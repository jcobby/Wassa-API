import { Router } from "express";
import crypto from "node:crypto";
import { Types } from "mongoose";
import { StudentModel, type Student } from "../models/Student.js";
import { MemberModel } from "../models/Member.js";
import { ContributionModel } from "../models/Contribution.js";
import {
  LoginInput,
  StudentEmailInput,
  StudentRegisterInput,
  StudentSetupInput,
  StudentStatusInput,
} from "../utils/validation.js";
import { hashPassword, verifyPassword } from "../utils/password.js";
import {
  STUDENT_COOKIE_NAME,
  cookieOptions,
  signStudentToken,
} from "../utils/jwt.js";
import { HttpError } from "../middleware/error.js";
import { requireAuth } from "../middleware/auth.js";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { requireStudent } from "../middleware/studentAuth.js";
import { rateLimit, emailKey } from "../middleware/rateLimit.js";
import { sendEmail } from "../email/client.js";
import { studentSetupEmail } from "../email/templates/studentSetup.js";
import { contributionView } from "../utils/transactions.js";
import { config } from "../config.js";

// Students are a register of their own, separate from members. They register
// themselves (no application, no review), pay nothing to join and owe no dues.
// What they can do is give voluntary contributions, which are traced to their
// account so they — and the Secretariat — can see what they've given.
export const studentsRouter = Router();

const FIFTEEN_MIN = 15 * 60 * 1000;
const ONE_HOUR = 60 * 60 * 1000;
const VERIFY_TTL_MS = 7 * 24 * ONE_HOUR; // first-time setup link
const RESET_TTL_MS = 2 * ONE_HOUR; // password reset link
// An unconfirmed registration is removed a day after its link expires.
const CLEANUP_GRACE_MS = 24 * ONE_HOUR;

// Registering and asking for a link both send email, so keep them tight per
// IP and per inbox. Each route gets its own counters, so a couple of
// registration attempts never use up someone's "resend my link" allowance.
function emailLimiters() {
  return [
    rateLimit({
      windowMs: ONE_HOUR,
      max: 10,
      message: "Too many requests. Please try again later.",
    }),
    rateLimit({
      windowMs: ONE_HOUR,
      max: 3,
      keyGenerator: emailKey,
      message:
        "We've already sent a few emails to this address. Please check your inbox, including spam, or try again later.",
    }),
  ];
}
const loginIpLimiter = rateLimit({
  windowMs: FIFTEEN_MIN,
  max: 30,
  message: "Too many sign-in attempts. Please wait a few minutes and try again.",
});
const loginEmailLimiter = rateLimit({
  windowMs: FIFTEEN_MIN,
  max: 10,
  keyGenerator: emailKey,
  message:
    "Too many sign-in attempts for this account. Please wait a few minutes and try again.",
});
const setupLimiter = rateLimit({ windowMs: FIFTEEN_MIN, max: 20 });

type StudentDoc = InstanceType<typeof StudentModel>;

// Issues a fresh one-time link on the student and emails it. Returns the URL
// so dev builds can show it on screen; delivery failures are reported, not thrown.
async function sendSetupLink(
  student: StudentDoc,
  purpose: "verify" | "reset"
): Promise<{ setupUrl: string; emailSent: boolean }> {
  const token = crypto.randomBytes(32).toString("hex");
  const expires = new Date(
    Date.now() + (purpose === "verify" ? VERIFY_TTL_MS : RESET_TTL_MS)
  );
  student.setupToken = token;
  student.setupTokenExpiresAt = expires;
  student.setupPurpose = purpose;
  if (!student.emailVerified) {
    student.cleanupAt = new Date(expires.getTime() + CLEANUP_GRACE_MS);
  }
  await student.save();

  const setupUrl = `${config.publicBaseUrl}/students/setup/${token}`;
  try {
    const tpl = studentSetupEmail({
      fullName: student.fullName,
      setupUrl,
      expiresAt: expires,
      purpose,
    });
    await sendEmail({
      to: student.email,
      subject: tpl.subject,
      html: tpl.html,
      text: tpl.text,
    });
    return { setupUrl, emailSent: true };
  } catch (err) {
    console.error("[student-setup-email] failed", err);
    return { setupUrl, emailSent: false };
  }
}

function profileView(s: Pick<
  Student,
  | "fullName"
  | "email"
  | "phone"
  | "institution"
  | "programme"
  | "levelOfStudy"
  | "expectedCompletionYear"
  | "hometown"
  | "fathersHometown"
  | "mothersHometown"
  | "nativity"
  | "aspirations"
  | "status"
  | "registeredAt"
> & { _id: unknown }) {
  return {
    id: String(s._id),
    fullName: s.fullName,
    email: s.email,
    phone: s.phone,
    institution: s.institution,
    programme: s.programme,
    levelOfStudy: s.levelOfStudy,
    expectedCompletionYear: s.expectedCompletionYear ?? null,
    hometown: s.hometown ?? "",
    fathersHometown: s.fathersHometown ?? "",
    mothersHometown: s.mothersHometown ?? "",
    nativity: s.nativity ?? "",
    aspirations: s.aspirations ?? "",
    status: s.status,
    registeredAt: s.registeredAt,
  };
}

function signIn(res: import("express").Response, student: StudentDoc): void {
  const token = signStudentToken({
    sub: String(student._id),
    email: student.email,
  });
  res.cookie(STUDENT_COOKIE_NAME, token, cookieOptions());
}

// -----------------------------------------------------------------------
// Public: registration, setup link, sign in / out
// -----------------------------------------------------------------------

studentsRouter.post(
  "/register",
  ...emailLimiters(),
  async (req, res, next) => {
    try {
      const input = StudentRegisterInput.parse(req.body);

      // Members already have an account — and a student register entry would
      // make the same person show up as two different supporters.
      const member = await MemberModel.findOne({ email: input.email })
        .select("_id")
        .lean();
      if (member) {
        throw new HttpError(
          409,
          "This email already belongs to a WPN member account. Please sign in as a member instead — members can contribute too."
        );
      }

      let student = await StudentModel.findOne({ email: input.email });
      if (student?.emailVerified) {
        throw new HttpError(
          409,
          "A student account with this email already exists. Please sign in, or use “Forgot password” if you've lost access.",
          { code: "already_registered" }
        );
      }

      if (student) {
        // Registered before but never confirmed: take the fresh details and
        // send a new link. Safe, since no password is set until the link is used.
        student.set({ ...input, registeredAt: new Date() });
      } else {
        student = new StudentModel({ ...input });
      }

      const { setupUrl, emailSent } = await sendSetupLink(student, "verify");

      res.status(201).json({
        ok: true,
        email: student.email,
        emailSent,
        // Dev only — never expose a setup link in production.
        setupUrl: config.isProd ? undefined : setupUrl,
      });
    } catch (err) {
      next(err);
    }
  }
);

// Public: email a setup link again — a fresh confirmation link for someone who
// never finished registering, or a reset link for a forgotten password. Always
// answers the same way so it can't be used to discover who is registered.
studentsRouter.post(
  "/send-link",
  ...emailLimiters(),
  async (req, res, next) => {
    try {
      const { email } = StudentEmailInput.parse(req.body);
      const student = await StudentModel.findOne({ email });
      let setupUrl: string | undefined;
      if (student && student.status === "active") {
        const out = await sendSetupLink(
          student,
          student.emailVerified ? "reset" : "verify"
        );
        setupUrl = out.setupUrl;
      }
      res.json({ ok: true, setupUrl: config.isProd ? undefined : setupUrl });
    } catch (err) {
      next(err);
    }
  }
);

// Public: is this setup link still usable? Lets the page show the right
// heading, or a "link expired" message instead of a form that fails on submit.
studentsRouter.get("/setup/:token/status", async (req, res, next) => {
  try {
    const student = await StudentModel.findOne({
      setupToken: req.params.token,
    }).select("fullName setupTokenExpiresAt setupPurpose status");
    const valid =
      !!student &&
      student.status === "active" &&
      !!student.setupTokenExpiresAt &&
      student.setupTokenExpiresAt.getTime() > Date.now();
    res.json({
      valid,
      purpose: valid ? student!.setupPurpose : null,
      fullName: valid ? student!.fullName : null,
    });
  } catch (err) {
    next(err);
  }
});

// Public: confirm the email (if first time) and set the password from the
// emailed link, then sign the student straight in.
studentsRouter.post("/setup", setupLimiter, async (req, res, next) => {
  try {
    const { token, password } = StudentSetupInput.parse(req.body);
    const student = await StudentModel.findOne({ setupToken: token });
    if (
      !student ||
      !student.setupTokenExpiresAt ||
      student.setupTokenExpiresAt.getTime() < Date.now()
    ) {
      throw new HttpError(400, "This link is invalid or has expired.");
    }
    if (student.status !== "active") {
      throw new HttpError(403, "This student account has been suspended.");
    }

    student.passwordHash = await hashPassword(password);
    student.emailVerified = true;
    student.cleanupAt = null; // confirmed → keep permanently
    student.setupToken = null;
    student.setupTokenExpiresAt = null;
    student.setupPurpose = null;
    student.lastLoginAt = new Date();
    await student.save();

    signIn(res, student);
    res.json(profileView(student));
  } catch (err) {
    next(err);
  }
});

studentsRouter.post(
  "/login",
  loginIpLimiter,
  loginEmailLimiter,
  async (req, res, next) => {
    try {
      const { email, password } = LoginInput.parse(req.body);
      const student = await StudentModel.findOne({ email });
      if (!student) throw new HttpError(401, "Invalid email or password");
      if (!student.emailVerified || !student.passwordHash) {
        throw new HttpError(
          403,
          "Please confirm your email first using the link we sent when you registered.",
          { code: "setup_incomplete" }
        );
      }
      if (student.status !== "active") {
        throw new HttpError(403, "This student account has been suspended.");
      }
      if (!(await verifyPassword(password, student.passwordHash))) {
        throw new HttpError(401, "Invalid email or password");
      }

      student.lastLoginAt = new Date();
      await student.save();
      signIn(res, student);
      res.json(profileView(student));
    } catch (err) {
      next(err);
    }
  }
);

studentsRouter.post("/logout", (_req, res) => {
  res.clearCookie(STUDENT_COOKIE_NAME, { ...cookieOptions(), maxAge: 0 });
  res.json({ ok: true });
});

// -----------------------------------------------------------------------
// Signed-in student
// -----------------------------------------------------------------------

studentsRouter.get("/me", requireStudent, async (req, res, next) => {
  try {
    const student = await StudentModel.findById(req.student!.sub).lean();
    if (!student) throw new HttpError(401, "Session not valid");
    res.json(profileView(student));
  } catch (err) {
    next(err);
  }
});

// The student's own giving: banked contributions only.
studentsRouter.get(
  "/me/contributions",
  requireStudent,
  async (req, res, next) => {
    try {
      const list = await ContributionModel.find({
        studentId: new Types.ObjectId(req.student!.sub),
        status: "success",
      })
        .sort({ completedAt: -1 })
        .lean();
      res.json(list.map(contributionView));
    } catch (err) {
      next(err);
    }
  }
);

// -----------------------------------------------------------------------
// Admin: the student register (member admins only)
// -----------------------------------------------------------------------

// Total banked per student, keyed by id.
async function givingByStudent(
  ids?: Types.ObjectId[]
): Promise<Map<string, { total: number; count: number; currency: string }>> {
  const match: Record<string, unknown> = {
    status: "success",
    studentId: ids ? { $in: ids } : { $ne: null },
  };
  const rows = await ContributionModel.aggregate<{
    _id: Types.ObjectId;
    total: number;
    count: number;
    currency: string;
  }>([
    { $match: match },
    {
      $group: {
        _id: "$studentId",
        total: { $sum: "$amount" },
        count: { $sum: 1 },
        currency: { $first: "$currency" },
      },
    },
  ]);
  return new Map(
    rows.map((r) => [
      String(r._id),
      { total: r.total, count: r.count, currency: r.currency },
    ])
  );
}

studentsRouter.get("/", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const status = (req.query.status as string) || "";
    const search = (req.query.search as string)?.trim();
    const filter: Record<string, unknown> = {};
    if (status === "unconfirmed") {
      filter.emailVerified = false;
    } else {
      // Unconfirmed sign-ups aren't real accounts yet; keep them out of the
      // main list unless asked for.
      filter.emailVerified = true;
      if (status === "active" || status === "suspended") filter.status = status;
    }
    if (search) {
      const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ fullName: rx }, { email: rx }, { institution: rx }];
    }
    const list = await StudentModel.find(filter)
      .sort({ registeredAt: -1 })
      .limit(500)
      .lean();
    const giving = await givingByStudent(list.map((s) => s._id));
    res.json(
      list.map((s) => ({
        ...profileView(s),
        emailVerified: s.emailVerified,
        lastLoginAt: s.lastLoginAt ?? null,
        giving: giving.get(String(s._id)) ?? null,
      }))
    );
  } catch (err) {
    next(err);
  }
});

studentsRouter.get(
  "/stats",
  requireAuth,
  requireAdmin,
  async (_req, res, next) => {
    try {
      const [active, suspended, unconfirmed, raised] = await Promise.all([
        StudentModel.countDocuments({ emailVerified: true, status: "active" }),
        StudentModel.countDocuments({ emailVerified: true, status: "suspended" }),
        StudentModel.countDocuments({ emailVerified: false }),
        ContributionModel.aggregate<{ _id: null; total: number; count: number }>([
          { $match: { status: "success", studentId: { $ne: null } } },
          {
            $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } },
          },
        ]),
      ]);
      res.json({
        active,
        suspended,
        unconfirmed,
        totalRaised: raised[0]?.total ?? 0,
        totalGifts: raised[0]?.count ?? 0,
      });
    } catch (err) {
      next(err);
    }
  }
);

studentsRouter.get(
  "/:id",
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    try {
      if (!Types.ObjectId.isValid(req.params.id)) {
        throw new HttpError(404, "Student not found");
      }
      const s = await StudentModel.findById(req.params.id).lean();
      if (!s) throw new HttpError(404, "Student not found");
      const gifts = await ContributionModel.find({
        studentId: s._id,
        status: "success",
      })
        .sort({ completedAt: -1 })
        .lean();
      res.json({
        ...profileView(s),
        emailVerified: s.emailVerified,
        lastLoginAt: s.lastLoginAt ?? null,
        contributions: gifts.map(contributionView),
      });
    } catch (err) {
      next(err);
    }
  }
);

studentsRouter.patch(
  "/:id/status",
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    try {
      if (!Types.ObjectId.isValid(req.params.id)) {
        throw new HttpError(404, "Student not found");
      }
      const { status } = StudentStatusInput.parse(req.body);
      const s = await StudentModel.findById(req.params.id);
      if (!s) throw new HttpError(404, "Student not found");
      s.status = status;
      await s.save();
      res.json({ ok: true, status: s.status });
    } catch (err) {
      next(err);
    }
  }
);
