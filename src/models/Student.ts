import { Schema, model, type InferSchemaType, type Types } from "mongoose";

// A student supporter. Deliberately kept apart from Member: students are not
// members of the Network — they don't apply, aren't reviewed by the Executive
// Council, and never pay the registration fee or quarterly dues. The only
// thing a student account does is give voluntary contributions and see them.
const StudentSchema = new Schema(
  {
    fullName: { type: String, required: true, trim: true },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      unique: true,
      index: true,
    },
    phone: { type: String, required: true, trim: true },
    institution: { type: String, required: true, trim: true },
    programme: { type: String, required: true, trim: true },
    // Free text ("Level 200", "Year 3", "Final year") — schools label it differently.
    levelOfStudy: { type: String, required: true, trim: true },
    expectedCompletionYear: { type: Number, default: null },
    hometown: { type: String, trim: true, default: "" },
    // Required at registration (see StudentRegisterInput). Defaulted here so
    // students who registered before these were asked still load.
    fathersHometown: { type: String, trim: true, default: "" },
    mothersHometown: { type: String, trim: true, default: "" },
    // The town / traditional area the student is a native of.
    nativity: { type: String, trim: true, default: "" },
    aspirations: { type: String, trim: true, default: "" },

    status: {
      type: String,
      enum: ["active", "suspended"],
      default: "active",
      index: true,
    },

    // No password is taken at registration. The emailed link proves the
    // student owns the address AND is where they choose a password, so no one
    // can pre-register someone else's email with a password they know.
    emailVerified: { type: Boolean, default: false },
    passwordHash: { type: String, default: null },

    // One-time link for first-time setup ("verify") or a password reset.
    setupToken: { type: String, default: null, index: true },
    setupTokenExpiresAt: { type: Date, default: null },
    setupPurpose: {
      type: String,
      enum: ["verify", "reset", null],
      default: null,
    },

    // Never-confirmed registrations are purged by the TTL index below. Cleared
    // (null) as soon as the student finishes setup.
    cleanupAt: { type: Date, default: null },

    registeredAt: { type: Date, default: () => new Date() },
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true }
);

StudentSchema.index({ cleanupAt: 1 }, { expireAfterSeconds: 0 });

export type Student = InferSchemaType<typeof StudentSchema> & {
  _id: Types.ObjectId;
};

export const StudentModel = model("Student", StudentSchema);
