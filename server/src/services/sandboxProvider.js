import { ApiError } from "../middleware/errorHandler.js";

// Every /api/v1 sandbox purchase goes through here instead of a real
// provider (services/maskawasub.js, services/setsub.js) and never sends
// anything real. `simulate` — validated upstream by each publicApi route as
// one of "success"/"failed"/"pending", sandbox-key-only, rejected outright
// on a live key — lets a developer deterministically exercise every outcome
// their own error handling needs to cover, rather than only ever seeing the
// instant-success this file used to hand back unconditionally (2026-08-19).

function fakeId() {
  return "sandbox_" + Date.now() + "_" + Math.floor(Math.random() * 1e9);
}

function resolveOutcome(simulate) {
  return simulate || "success";
}

// A simulated failure throws the same ApiError shape a real provider
// failure would (see services/setsub.js's assertSuccess/setsub error
// handling) — a developer's failure-path code runs against this exactly
// like it would against a genuine decline, which is the whole point of
// offering it.
function assertNotSimulatedFailure(outcome, label) {
  if (outcome === "failed") {
    throw new ApiError(502, `Sandbox: simulated ${label} failure (request had "simulate": "failed").`);
  }
}

export async function sandboxBuyAirtime({ network, mobile_number, amount, simulate }) {
  const outcome = resolveOutcome(simulate);
  assertNotSimulatedFailure(outcome, "airtime");
  return {
    Status: outcome === "pending" ? "processing" : "successful",
    id: fakeId(),
    api_response: `Sandbox: ₦${amount} ${network} airtime ${outcome === "pending" ? "is processing for" : "delivered to"} ${mobile_number} (simulated, nothing real sent).`,
  };
}

export async function sandboxBuyData({ network, mobile_number, plan, simulate }) {
  const outcome = resolveOutcome(simulate);
  assertNotSimulatedFailure(outcome, "data");
  return {
    Status: outcome === "pending" ? "processing" : "successful",
    id: fakeId(),
    api_response: `Sandbox: ${network} data plan ${plan} ${outcome === "pending" ? "is processing for" : "delivered to"} ${mobile_number} (simulated, nothing real sent).`,
  };
}

// Electricity/cable verify — sandbox has no real meter/smartcard numbers to
// check a made-up one against, so any reasonably-formatted input just
// fabricates a plausible account, UNLESS the caller specifically asks to
// exercise the "invalid number" path via simulate: "failed".
export async function sandboxVerifyMeter({ meter_no, simulate }) {
  if (simulate === "failed") {
    throw new ApiError(400, `Sandbox: simulated invalid meter number (request had "simulate": "failed").`);
  }
  return { customer_name: "FanFi Sandbox Tester", meter_number: meter_no, address: "1 Sandbox Close, Lagos" };
}

export async function sandboxVerifyCable({ card_no, simulate }) {
  if (simulate === "failed") {
    throw new ApiError(400, `Sandbox: simulated invalid smartcard number (request had "simulate": "failed").`);
  }
  return { customer: { Customer_Name: "FanFi Sandbox Tester", Status: "Active" } };
}

export async function sandboxPayElectricity({ meter_no, amount, simulate }) {
  const outcome = resolveOutcome(simulate);
  assertNotSimulatedFailure(outcome, "electricity");
  const pending = outcome === "pending";
  return {
    reference: fakeId(),
    token: pending ? null : "1234-5678-9012-3456",
    units: pending ? null : "simulated units",
    status: pending ? "processing" : "successful",
    api_response: `Sandbox: ₦${amount} electricity ${pending ? "is processing for" : "delivered to"} meter ${meter_no} (simulated, no real token sent).`,
  };
}

export async function sandboxBuyCable({ card_no, package: pkg, simulate }) {
  const outcome = resolveOutcome(simulate);
  assertNotSimulatedFailure(outcome, "cable");
  const pending = outcome === "pending";
  return {
    reference: fakeId(),
    status: pending ? "processing" : "successful",
    api_response: `Sandbox: ${pkg} subscription ${pending ? "is processing for" : "delivered to"} smartcard ${card_no} (simulated).`,
  };
}

export async function sandboxBuyExamPin({ exam_type, package: pkg, simulate }) {
  const outcome = resolveOutcome(simulate);
  assertNotSimulatedFailure(outcome, exam_type);
  const pending = outcome === "pending";
  return {
    reference: fakeId(),
    pin: pending ? null : "1234567890123456",
    serial: pending || exam_type !== "waec" ? null : "SN" + fakeId(),
    status: pending ? "processing" : "successful",
    api_response: `Sandbox: ${exam_type.toUpperCase()} pin ${pending ? "is processing" : "delivered"} (simulated, no real pin issued).`,
  };
}
