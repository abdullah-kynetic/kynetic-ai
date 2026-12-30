import { describe, expect, it } from "vitest";
import {
  bookInputSchema,
  intakeQuestionSchema,
  intakeQuestionsSchema,
  validateBooking,
  type IntakeQuestion,
} from "@/server/booking-public/schema";

// KOS-119. Pure input validation for the public booking page. Synthetic data only; no database, no network.
const SVC = "3f2b1c4e-5a6d-4e7f-8a9b-0c1d2e3f4a5b";
const valid = (over: Record<string, unknown> = {}) => ({
  tenantSlug: "example-co",
  serviceId: SVC,
  startsAt: "2030-03-04T10:00:00.000Z",
  idempotencyKey: "key-12345678",
  name: "Pat Example",
  phone: "(555) 010-0142",
  ...over,
});
const parse = (over: Record<string, unknown> = {}) =>
  bookInputSchema.safeParse(valid(over));
const questions: IntakeQuestion[] = [
  { id: "job", label: "What do you need?", type: "long_text", required: true },
  {
    id: "size",
    label: "Size",
    type: "choice",
    required: false,
    options: ["small", "large"],
  },
  { id: "urgent", label: "Urgent?", type: "yes_no", required: false },
];
const check = (
  over: Record<string, unknown>,
  qs = questions,
  requirePhone = false,
) => {
  const r = bookInputSchema.parse(valid(over));
  return validateBooking(r, qs, { requirePhone });
};

describe("bookInputSchema", () => {
  it("accepts a synthetic valid booking and applies defaults", () => {
    const r = parse();
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.answers).toEqual({});
    expect(r.data.smsConsent).toBe(false);
    expect(r.data.startsAt).toBeInstanceOf(Date);
  });

  it.each([
    ["unknown extra field", { role: "admin" }],
    ["tenantId smuggled in", { tenantId: "x" }],
    ["slug with capitals", { tenantSlug: "Example" }],
    ["slug too short", { tenantSlug: "ab" }],
    ["slug with a slash", { tenantSlug: "a/b/c" }],
    ["service id not a uuid", { serviceId: "not-a-uuid" }],
    ["unparseable date", { startsAt: "next tuesday-ish" }],
    ["idempotency key too short", { idempotencyKey: "short" }],
    ["idempotency key too long", { idempotencyKey: "k".repeat(65) }],
    ["empty name", { name: "   " }],
    ["name over 120 chars", { name: "n".repeat(121) }],
    ["phone over 40 chars", { phone: "5".repeat(41) }],
    ["email over 254 chars", { email: `${"a".repeat(250)}@x.test` }],
    ["answer over 2000 chars", { answers: { job: "x".repeat(2001) } }],
    ["non-string answer", { answers: { job: 5 } }],
    ["close token over 100 chars", { closeToken: "t".repeat(101) }],
    ["honeypot over 200 chars", { website: "w".repeat(201) }],
  ])("rejects %s", (_label, over) => {
    expect(parse(over).success).toBe(false);
  });

  it("trims the name and turns blank phone and email into undefined", () => {
    const r = parse({ name: "  Pat  ", phone: "   ", email: "" });
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.name).toBe("Pat");
    expect(r.data.phone).toBeUndefined();
    expect(r.data.email).toBeUndefined();
  });

  it("treats script text as plain text and does not alter it", () => {
    const r = parse({ answers: { job: "<script>alert(1)</script>" } });
    expect(r.success && r.data.answers.job).toBe("<script>alert(1)</script>");
  });
});

describe("validateBooking", () => {
  it("returns no errors and normalizes the phone for a valid booking", () => {
    const r = check({ answers: { job: "Fix the sink" } });
    expect(r.errors).toEqual({});
    expect(r.phone).toMatch(/^\+1555/);
    expect(r.email).toBeNull();
  });

  it("flags a bad phone, a bad email, and a booking with neither contact", () => {
    expect(check({ phone: "123", answers: { job: "x" } }).errors.phone).toBe(
      "Enter a valid phone number.",
    );
    expect(
      check({ phone: undefined, email: "nope", answers: { job: "x" } }).errors
        .email,
    ).toBe("Enter a valid email address.");
    expect(
      check({ phone: undefined, answers: { job: "x" } }).errors.phone,
    ).toBe("Enter a phone number or an email address.");
  });

  it("accepts email-only unless the business requires a phone", () => {
    const only = {
      phone: undefined,
      email: "pat@example.test",
      answers: { job: "x" },
    };
    expect(check(only).errors).toEqual({});
    expect(check(only, questions, true).errors.phone).toBe(
      "A phone number is required.",
    );
  });

  it("needs a phone number before SMS consent counts", () => {
    const r = check({
      phone: undefined,
      email: "pat@example.test",
      smsConsent: true,
      answers: { job: "x" },
    });
    expect(r.errors.phone).toBe("Enter a phone number to get text messages.");
  });

  it("enforces required, choice and yes/no intake answers", () => {
    expect(check({}).errors["answers.job"]).toBe("This question is required.");
    expect(check({ answers: { job: "   " } }).errors["answers.job"]).toBe(
      "This question is required.",
    );
    expect(
      check({ answers: { job: "x", size: "medium" } }).errors["answers.size"],
    ).toBe("Pick one of the options.");
    expect(
      check({ answers: { job: "x", urgent: "maybe" } }).errors[
        "answers.urgent"
      ],
    ).toBe("Answer yes or no.");
    expect(
      check({ answers: { job: "x", size: "large", urgent: "yes" } }).errors,
    ).toEqual({});
  });

  it("ignores answers to questions the service does not ask", () => {
    expect(check({ answers: { job: "x", sneaky: "y" } }).errors).toEqual({});
  });
});

describe("intake question schemas", () => {
  it("accepts a well formed question and rejects unknown keys or bad ids", () => {
    expect(
      intakeQuestionSchema.safeParse({
        id: "job_1",
        label: "Job",
        type: "short_text",
      }).success,
    ).toBe(true);
    expect(
      intakeQuestionSchema.safeParse({
        id: "Bad Id",
        label: "Job",
        type: "short_text",
      }).success,
    ).toBe(false);
    expect(
      intakeQuestionSchema.safeParse({
        id: "a",
        label: "Job",
        type: "short_text",
        x: 1,
      }).success,
    ).toBe(false);
    expect(
      intakeQuestionSchema.safeParse({
        id: "a",
        label: "Job",
        type: "file_upload",
      }).success,
    ).toBe(false);
  });

  it("allows at most 8 questions", () => {
    const q = (i: number) => ({
      id: `q${i}`,
      label: "Q",
      type: "short_text" as const,
    });
    expect(
      intakeQuestionsSchema.safeParse(Array.from({ length: 8 }, (_, i) => q(i)))
        .success,
    ).toBe(true);
    expect(
      intakeQuestionsSchema.safeParse(Array.from({ length: 9 }, (_, i) => q(i)))
        .success,
    ).toBe(false);
  });
});
