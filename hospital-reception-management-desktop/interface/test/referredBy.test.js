/**
 * "Referred by": display text and the registration form's payload/validation helpers. Fixtures are fake.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_REFERRAL, buildReferralPayload, doctorLabel, previewReferral, referralMissing, referredByLine, referredByText, referredByTitle, referredByTypeLabel, tokenReferralLines,
} from "../src/features/lm/utils/referredBy.js";

const internal = { type: "internal", doctorId: "d1", doctorName: "Ali Khan", specialization: "Cardiology", hospitalName: null };
const external = { type: "external", doctorId: null, doctorName: "Sara", specialization: null, hospitalName: "City Hospital", referralId: null };
const blankExternal = { type: "external", doctorId: null, doctorName: null, specialization: null, hospitalName: null, referralId: null };

test("one line per kind of referral", () => {
  assert.equal(referredByText(internal), "Internal – Dr. Ali Khan (Cardiology)");
  assert.equal(referredByText(external), "External – City Hospital · Dr. Sara");
  assert.equal(referredByText({ ...external, doctorName: null }), "External – City Hospital");
  assert.equal(referredByText({ ...external, hospitalName: null }), "External – Dr. Sara");
  assert.equal(referredByText({ type: "self" }), "Walk-in / Self");
});

test("no referral recorded is 'Not recorded', never 'Walk-in / Self'", () => {
  for (const v of [null, undefined, {}, { type: "friend" }, "internal"]) assert.equal(referredByText(v), "Not recorded");
  assert.equal(referredByLine(null), "");
  assert.equal(referredByLine(internal), "Referred by Internal – Dr. Ali Khan (Cardiology)");
});

test("a typed 'Dr' is not doubled", () => {
  assert.equal(referredByText({ ...external, doctorName: "Dr. Sara" }), "External – City Hospital · Dr. Sara");
  assert.equal(referredByText({ ...external, doctorName: "dr sara" }), "External – City Hospital · dr sara");
  assert.equal(referredByText({ ...external, doctorName: "Drake" }), "External – City Hospital · Dr. Drake");
});

test("tooltip lists each part; labels", () => {
  assert.equal(referredByTitle(external), "Source: External Hospital\nHospital: City Hospital\nDoctor: Dr. Sara");
  assert.ok(referredByTitle(internal).includes("Specialty: Cardiology"));
  assert.equal(referredByTitle(null), "No referral was recorded for this order.");
  assert.equal(referredByTypeLabel("self"), "Walk-in / Self");
});

test("form: the default is walk-in / self and needs nothing more", () => {
  assert.deepEqual(referralMissing(EMPTY_REFERRAL), []);
  assert.deepEqual(buildReferralPayload(EMPTY_REFERRAL), { type: "self" });
});

test("form: internal needs a doctor and sends only the id", () => {
  assert.deepEqual(referralMissing({ ...EMPTY_REFERRAL, refType: "internal" }), ["referring doctor"]);
  assert.deepEqual(buildReferralPayload({ ...EMPTY_REFERRAL, refType: "internal", refDoctorId: "d1" }), { type: "internal", doctorId: "d1" });
});

test("form: external needs nothing; any of the three fields may be blank", () => {
  const ext = { ...EMPTY_REFERRAL, refType: "external" };
  assert.deepEqual(referralMissing(ext), []);
  assert.deepEqual(referralMissing({ ...ext, refDoctorName: "   " }), []);
  assert.deepEqual(buildReferralPayload(ext), { type: "external", referralId: "", hospitalName: "", doctorName: "" });
  assert.deepEqual(buildReferralPayload({ ...ext, refReferralId: " REF-7 " }), { type: "external", referralId: "REF-7", hospitalName: "", doctorName: "" });
  assert.deepEqual(
    buildReferralPayload({ ...ext, refReferralId: "REF-7", refHospital: " City Hospital ", refDoctorName: "Dr Sara" }),
    { type: "external", referralId: "REF-7", hospitalName: "City Hospital", doctorName: "Dr Sara" },
  );
});

test("form: what was typed for an external referral is not sent once another source is chosen", () => {
  const typed = { ...EMPTY_REFERRAL, refReferralId: "REF-7", refHospital: "Left Over", refDoctorName: "Left Over" };
  assert.deepEqual(buildReferralPayload({ ...typed, refType: "self" }), { type: "self" });
  assert.deepEqual(buildReferralPayload({ ...typed, refType: "internal", refDoctorId: "d1" }), { type: "internal", doctorId: "d1" });
});

test("the referral ID shows in the one-line text, the tooltip and on the token", () => {
  const withId = { ...external, referralId: "REF-7" };
  assert.equal(referredByText(withId), "External – City Hospital · Dr. Sara · Ref. ID REF-7");
  assert.equal(referredByText({ ...blankExternal, referralId: "REF-7" }), "External – Ref. ID REF-7");
  assert.equal(referredByText(blankExternal), "External – not named");
  assert.equal(referredByTitle(withId), "Source: External Hospital\nHospital: City Hospital\nDoctor: Dr. Sara\nReferral ID: REF-7");
  assert.equal(referredByTitle(blankExternal), "Source: External Hospital");
  assert.deepEqual(tokenReferralLines(withId), [
    { label: "Referred by:", value: "Dr. Sara" }, { label: "Referral Hospital:", value: "City Hospital" }, { label: "Referral ID:", value: "REF-7" },
  ]);
  assert.deepEqual(tokenReferralLines({ ...blankExternal, referralId: "REF-7" }), [{ label: "Referral ID:", value: "REF-7" }]);
  assert.deepEqual(tokenReferralLines(blankExternal), []);
});

test("preview matches what the server will store", () => {
  const docs = [{ _id: "d1", name: "Ali Khan", specialization: "Cardiology" }];
  assert.deepEqual(previewReferral({ ...EMPTY_REFERRAL, refType: "internal", refDoctorId: "d1" }, docs), internal);
  assert.deepEqual(previewReferral({ ...EMPTY_REFERRAL, refType: "external", refHospital: "City Hospital", refDoctorName: "Sara" }), external);
  assert.deepEqual(previewReferral({ ...EMPTY_REFERRAL, refType: "external", refReferralId: "REF-7" }), { ...blankExternal, referralId: "REF-7" });
  assert.deepEqual(previewReferral({ ...EMPTY_REFERRAL, refType: "external" }), blankExternal);
  assert.deepEqual(previewReferral(EMPTY_REFERRAL), { type: "self", doctorId: null, doctorName: null, specialization: null, hospitalName: null });
});

test("token: the referring doctor's name, and the hospital's name for an outside referral", () => {
  assert.deepEqual(tokenReferralLines(external), [{ label: "Referred by:", value: "Dr. Sara" }, { label: "Referral Hospital:", value: "City Hospital" }]);
  assert.deepEqual(tokenReferralLines({ ...external, doctorName: "Dr. Sara" }), [{ label: "Referred by:", value: "Dr. Sara" }, { label: "Referral Hospital:", value: "City Hospital" }], "no doubled Dr.");
});

test("token: an internal referral prints the doctor only (the hospital is this one); the specialty stays in the record", () => {
  assert.deepEqual(tokenReferralLines(internal), [{ label: "Referred by:", value: "Dr. Ali Khan" }]);
});

test("token: only a hospital, only a doctor, walk-in, and nothing recorded", () => {
  assert.deepEqual(tokenReferralLines({ ...external, doctorName: null }), [{ label: "Referral Hospital:", value: "City Hospital" }]);
  assert.deepEqual(tokenReferralLines({ ...external, hospitalName: null }), [{ label: "Referred by:", value: "Dr. Sara" }]);
  assert.deepEqual(tokenReferralLines({ type: "self" }), [{ label: "Referred by:", value: "Walk-in / Self" }]);
  for (const v of [null, undefined, {}, { type: "friend" }]) assert.deepEqual(tokenReferralLines(v), []);
  assert.deepEqual(tokenReferralLines({ type: "external", hospitalName: "  ", doctorName: " " }), []);
  assert.equal(doctorLabel("  "), "");
});
