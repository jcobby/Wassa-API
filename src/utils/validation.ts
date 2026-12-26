import { z } from "zod";

const trimmed = (min = 1) => z.string().trim().min(min);

export const ApplicationInput = z.object({
  // Section A
  fullName: trimmed(2),
  title: z.enum(["Mr", "Mrs", "Dr", "Professor", "Other"]),
  titleOther: z.string().trim().optional(),

  // Section B
  gender: z.enum(["Male", "Female", "Other", "Prefer not to say"]),
  dateOfBirth: trimmed(3), // e.g. "12/06" — day/month only per the Google Form
  mobileNumbers: trimmed(5),
  email: z.string().trim().toLowerCase().email(),
  postalAddress: trimmed(),
  cityOfResidence: trimmed(),
  countryOfResidence: trimmed(),

  // Section C
  homeCountry: trimmed(),
  hometown: trimmed(),
  fathersHometown: trimmed(),
  fathersEthnicGroup: z.string().trim().optional().default(""),
  mothersHometown: z.string().trim().optional().default(""),
  mothersEthnicGroup: z.string().trim().optional().default(""),

  // Section D
  occupation: trimmed(),
  currentPlaceOfWork: trimmed(),
  jobTitle: trimmed(),
  educationalBackground: z.array(z.string().trim()).min(1),
  workExperience: trimmed(),
  // Required of every new applicant. Reviewers weigh a low figure against the
  // narrative above it rather than it being an automatic bar.
  yearsOfExperience: z.number().int().min(0).max(70),
  areasOfInterest: z.array(z.string().trim()).min(1),

  // Section E
  nextOfKin: z.object({
    fullName: trimmed(2),
    relationship: trimmed(),
    contact: trimmed(5),
  }),
});

export type ApplicationInput = z.infer<typeof ApplicationInput>;

export const LoginInput = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

export const SetPasswordInput = z.object({
  token: z.string().min(10),
  password: z.string().min(8),
});

export const VerifyEmailInput = z.object({
  token: z.string().min(10),
});

export const ForgotPasswordInput = z.object({
  email: z.string().trim().toLowerCase().email(),
});

export const ResumeApplicationInput = z.object({
  email: z.string().trim().toLowerCase().email(),
});

export const ContactInput = z.object({
  firstName: trimmed(),
  lastName: z.string().trim().optional().default(""),
  email: z.string().trim().toLowerCase().email(),
  message: trimmed(5),
});

// An admin's email reply to a contact-form message. A blank subject falls back
// to a standard "Re:" line in the route.
export const ContactReplyInput = z.object({
  subject: z.string().trim().max(200).optional().default(""),
  message: trimmed(2).max(10_000),
});

export const ReviewInput = z.object({
  notes: z.string().trim().optional().default(""),
  // Rejections only: whether to email the applicant the outcome (or, when an
  // approval is overturned, that the payment link they hold is withdrawn).
  notifyApplicant: z.boolean().optional().default(true),
});

// Sending a decided application back to the review queue. Always a
// correction, so a reason is required for the record.
export const ReopenInput = z.object({
  notes: trimmed(3).max(2000),
  notifyApplicant: z.boolean().optional().default(true),
});

// One quarter of dues paid outside Paystack, recorded by an admin.
export const RecordQuarterInput = z.object({
  memberId: z.string().min(1),
  year: z.number().int().min(2020).max(2100),
  quarter: z.number().int().min(1).max(4),
  amount: z.number().positive().max(1_000_000),
  method: z.string().trim().min(1).max(60).optional().default("Cash"),
  // The admin's own receipt or transaction number.
  reference: z.string().trim().max(120).optional().default(""),
  notes: z.string().trim().max(1000).optional().default(""),
  // A YYYY-MM-DD from a date field; defaults to now. Can't be in the future.
  paidAt: z.coerce
    .date()
    .refine((d) => d.getTime() <= Date.now() + 24 * 60 * 60 * 1000, {
      message: "The payment date can't be in the future.",
    })
    .optional(),
  sendReceipt: z.boolean().optional().default(true),
});

export const UpdateMembershipFeeInput = z.object({
  amount: z.number().positive().max(1_000_000),
  currency: z.string().trim().length(3).toUpperCase().optional(),
});

// Turn dues collection for one quarter on/off for the whole membership.
export const DisableQuarterInput = z.object({
  year: z.number().int().min(2020).max(2100),
  quarter: z.number().int().min(1).max(4),
  disabled: z.boolean(),
});

export const InitializePaymentInput = z.object({
  accessToken: z.string().min(10),
});

export const InitializeDuesInput = z.object({
  year: z.number().int().min(2020).max(2100),
  quarter: z.number().int().min(1).max(4),
});

// A voluntary contribution from anyone — no membership, no account required.
// The amount is deliberately open-ended; the only floor is the one an admin
// sets in Settings, checked against live settings in the route.
export const InitializeContributionInput = z.object({
  donorName: trimmed(2).max(120),
  donorEmail: z.string().trim().toLowerCase().email(),
  donorPhone: z.string().trim().max(40).optional().default(""),
  amount: z.number().positive().max(1_000_000),
  cause: z.string().trim().max(120).optional().default(""),
  message: z.string().trim().max(1000).optional().default(""),
  anonymous: z.boolean().optional().default(false),
});

// A contribution received outside Paystack (cash, bank transfer, …), recorded
// by an admin. Either for a member, whose own name and email go on the gift,
// or for any other donor, named here — the route checks one or the other.
export const RecordContributionInput = z.object({
  memberId: z.string().trim().optional().default(""),
  donorName: z.string().trim().max(120).optional().default(""),
  donorEmail: z.string().trim().toLowerCase().email().optional(),
  donorPhone: z.string().trim().max(40).optional().default(""),
  anonymous: z.boolean().optional().default(false),
  amount: z.number().positive().max(1_000_000),
  cause: z.string().trim().max(120).optional().default(""),
  message: z.string().trim().max(1000).optional().default(""),
  method: z.string().trim().min(1).max(60).optional().default("Cash"),
  // The admin's own receipt or transaction number.
  reference: z.string().trim().max(120).optional().default(""),
  notes: z.string().trim().max(1000).optional().default(""),
  // A YYYY-MM-DD from a date field; defaults to now. Can't be in the future.
  paidAt: z.coerce
    .date()
    .refine((d) => d.getTime() <= Date.now() + 24 * 60 * 60 * 1000, {
      message: "The date received can't be in the future.",
    })
    .optional(),
  sendReceipt: z.boolean().optional().default(true),
});

export const UpdateContributionSettingsInput = z.object({
  enabled: z.boolean().optional(),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  minAmount: z.number().positive().max(1_000_000).optional(),
  suggestedAmounts: z
    .array(z.number().positive().max(1_000_000))
    .max(8)
    .optional(),
  causes: z.array(z.string().trim().min(1).max(120)).max(12).optional(),
});

export const DuesWaiverInput = z.object({
  year: z.number().int().min(2020).max(2100),
  quarter: z.number().int().min(1).max(4),
  waived: z.boolean(),
});

export const ChangePasswordInput = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8),
});

// Student registration. No password here — it's chosen from the emailed link,
// which also proves the student owns the address.
export const StudentRegisterInput = z.object({
  fullName: trimmed(2).max(120),
  email: z.string().trim().toLowerCase().email(),
  phone: trimmed(5).max(40),
  institution: trimmed(2).max(160),
  programme: trimmed(2).max(160),
  levelOfStudy: trimmed(1).max(60),
  expectedCompletionYear: z
    .number()
    .int()
    .min(2000)
    .max(2100)
    .nullable()
    .optional()
    .default(null),
  hometown: z.string().trim().max(120).optional().default(""),
  fathersHometown: trimmed(2).max(120),
  mothersHometown: trimmed(2).max(120),
  nativity: trimmed(2).max(120),
  aspirations: trimmed(10).max(2000),
});

export const StudentSetupInput = z.object({
  token: z.string().min(10),
  password: z.string().min(8),
});

export const StudentEmailInput = z.object({
  email: z.string().trim().toLowerCase().email(),
});

export const StudentStatusInput = z.object({
  status: z.enum(["active", "suspended"]),
});
