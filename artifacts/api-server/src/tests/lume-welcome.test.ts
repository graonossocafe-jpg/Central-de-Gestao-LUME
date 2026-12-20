import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import express, { type ErrorRequestHandler } from "express";
import { and, eq } from "drizzle-orm";
import {
  db, pool, lumeActivity, lumeBoardRooms, lumeBoards, lumeBoardSections, lumeEnrollments, lumeParticipants, lumeSettings,
  lumeTasks, lumeUsers, lumeWelcomeMentors, lumeWelcomeProfiles, lumeWelcomeTestResults,
} from "@workspace/db";
import router from "../routes/lume-welcome";
import { HttpError, type Context } from "../lib/lume-context";

const scope = `test:welcome:${randomUUID()}`;
const participant = randomUUID();
const admin = randomUUID();
const other = randomUUID();
const workspaceMember = randomUUID();
const existingPerson = randomUUID();
let mentorId = "";
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";

function identity(userId: string): Context {
  const isAdmin = userId === admin;
  const isWorkspaceMember = userId === workspaceMember;
  return {
    scope,
    userId,
    name: isAdmin ? "Admin Fixture" : isWorkspaceMember ? "Workspace Member" : "Participant Fixture",
    email: userId === participant ? "participant@example.com" : userId === other ? "other@example.com" : isWorkspaceMember ? "member@example.com" : "admin@example.com",
    role: isAdmin ? "admin" : "participant",
    demo: false,
    participantId: null,
    assignedIds: [],
    boardGuest: false,
    welcomeEligible: userId !== admin,
    workspaceRole: isWorkspaceMember ? "member" : null,
  };
}

before(async () => {
  await db.insert(lumeUsers).values([
    { id: participant, name: "Participant Fixture", email: "participant@example.com", welcomeEligible: true },
    { id: admin, name: "Admin Fixture", email: "admin@example.com" },
    { id: other, name: "Other Fixture", email: "other@example.com", welcomeEligible: true },
    { id: workspaceMember, name: "Workspace Member", email: "member@example.com", welcomeEligible: false },
  ]);
  await db.insert(lumeSettings).values({ scope });
  await db.insert(lumeParticipants).values({
    id: existingPerson, scope, ownerId: null, name: "Existing Person", email: "participant@example.com",
  });

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const userId = req.get("x-fixture-user") ?? participant;
    res.locals.lume = identity(userId);
    next();
  }, router);
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    res.status(error instanceof HttpError ? error.status : 500).json({ error: error.message });
  };
  app.use(errors);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  await db.delete(lumeWelcomeProfiles).where(eq(lumeWelcomeProfiles.scope, scope));
  await db.delete(lumeWelcomeMentors).where(eq(lumeWelcomeMentors.scope, scope));
  await db.delete(lumeActivity).where(eq(lumeActivity.scope, scope));
  await db.delete(lumeEnrollments).where(eq(lumeEnrollments.scope, scope));
  await db.delete(lumeTasks).where(eq(lumeTasks.scope, scope));
  await db.delete(lumeBoardSections).where(eq(lumeBoardSections.scope, scope));
  await db.delete(lumeBoards).where(eq(lumeBoards.scope, scope));
  await db.delete(lumeBoardRooms).where(eq(lumeBoardRooms.scope, scope));
  await db.delete(lumeParticipants).where(eq(lumeParticipants.scope, scope));
  await db.delete(lumeSettings).where(eq(lumeSettings.scope, scope));
  for (const id of [participant, admin, other, workspaceMember]) await db.delete(lumeUsers).where(eq(lumeUsers.id, id));
  await pool.end();
});

async function api(
  path: string,
  method = "GET",
  body?: unknown,
  userId = participant,
) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-fixture-user": userId,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, data: text ? JSON.parse(text) : null };
}

test("a participant can resume saved answers but cannot inspect another account", async () => {
  const initial = await api("/welcome");
  assert.equal(initial.status, 200);
  assert.equal(initial.data.required, true);
  assert.equal(initial.data.profile.name, "Participant Fixture");
  assert.equal(initial.data.bigFive.url, "https://mindset.tkcbusiness.com.br/index.html");
  assert.equal(initial.data.predominance.url, "https://forms.gle/jzN8pZwwVoGQh4DGA");
  assert.equal(initial.data.profile.reportedProductId, "jornada");

  const saved = await api("/welcome", "PATCH", {
    name: "Participant Fixture",
    preferredName: "Luz",
    currentStep: 2,
    profession: "Designer",
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.profile.preferredName, "Luz");
  assert.equal(saved.data.profile.currentStep, 2);

  const self = await api("/welcome", "GET", undefined, participant);
  const otherView = await api("/welcome", "GET", undefined, other);
  assert.equal(self.data.profile.profession, "Designer");
  assert.equal(otherView.data.profile.name, "Participant Fixture");
  assert.notEqual(otherView.data.profile.id, self.data.profile.id);
  assert.equal((await api("/welcome/submissions", "GET", undefined, participant)).status, 403);
});

test("workspace members skip participant onboarding", async () => {
  const welcome = await api("/welcome", "GET", undefined, workspaceMember);
  assert.equal(welcome.status, 200);
  assert.equal(welcome.data.required, false);
  assert.equal(welcome.data.profile, null);
  assert.equal((await api("/welcome", "PATCH", { name: "No onboarding" }, workspaceMember)).status, 403);
});

test("only an administrator can review submissions and explicitly link a record", async () => {
  const denied = await api("/welcome/submissions", "GET", undefined, participant);
  assert.equal(denied.status, 403);

  const listed = await api("/welcome/submissions", "GET", undefined, admin);
  assert.equal(listed.status, 200);
  const submission = listed.data.find((entry: { profile: { userId: string } }) => entry.profile.userId === participant);
  assert.ok(submission);
  assert.equal(submission.suggestedParticipantId, existingPerson);

  const linked = await api(`/welcome/submissions/${submission.profile.id}`, "PATCH", { participantId: existingPerson }, admin);
  assert.equal(linked.status, 200);
  assert.equal(linked.data.profile.participantId, existingPerson);
  const [person] = await db.select().from(lumeParticipants).where(and(
    eq(lumeParticipants.scope, scope), eq(lumeParticipants.id, existingPerson),
  ));
  assert.equal(person!.ownerId, participant);

  await api("/welcome", "PATCH", { reportedProductId: "circulo", planUnsure: false });
  assert.equal((await api(`/welcome/submissions/${submission.profile.id}/plan`, "PATCH", { reviewedProductId: "black" }, participant)).status, 403);
  const review = await api(`/welcome/submissions/${submission.profile.id}/plan`, "PATCH", { reviewedProductId: "black" }, admin);
  assert.equal(review.status, 200);
  assert.equal(review.data.reportedProductId, "circulo");
  assert.equal(review.data.reviewedProductId, "black");
  assert.ok(review.data.planReviewedAt);
  const changedReport = await api("/welcome", "PATCH", { reportedProductId: "jornada" });
  assert.equal(changedReport.data.profile.reportedProductId, "jornada");
  assert.equal(changedReport.data.profile.reviewedProductId, null);
  assert.equal(changedReport.data.profile.planReviewedAt, null);
  const enrollments = await db.select().from(lumeEnrollments).where(and(
    eq(lumeEnrollments.scope, scope), eq(lumeEnrollments.participantId, existingPerson),
  ));
  assert.equal(enrollments.length, 0);
});

test("welcome cannot finish before both final screenshots are submitted", async () => {
  const mentor = await api("/welcome/mentors", "POST", { name: "Mentor Fixture" }, admin);
  assert.equal(mentor.status, 201);
  mentorId = mentor.data.id;

  const incomplete = await api("/welcome/complete", "POST");
  assert.equal(incomplete.status, 400);

  const saved = await api("/welcome", "PATCH", {
    name: "Participant Fixture",
    preferredName: "Luz",
    age: 32,
    profession: "Designer",
    identityField: "outro",
    phone: "+55 11 99999-9999",
    reportedProductId: "circulo",
    planUnsure: false,
    invitedByType: "mentor",
    invitedByMentorId: mentorId,
    source: "referral",
    referrerName: "Pessoa indicada",
    currentStep: 8,
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.profile.reportedProductId, "circulo");
  assert.equal(saved.data.profile.invitedByMentorName, "Mentor Fixture");

  const blocked = await api("/welcome/complete", "POST");
  assert.equal(blocked.status, 400);
  assert.match(blocked.data.error, /capturas finais/i);
  assert.equal((await api("/welcome/tests/big-five/complete", "POST")).status, 409);

  const profileId = saved.data.profile.id as string;
  const uploadedAt = new Date();
  await db.insert(lumeWelcomeTestResults).values([
    {
      id: randomUUID(), scope, profileId, userId: participant, testKey: "big-five",
      name: "mindset.png", size: 2048, contentType: "image/png",
      objectPath: `/private-test-results/${randomUUID()}`, ready: true, uploadedAt,
    },
    {
      id: randomUUID(), scope, profileId, userId: participant, testKey: "predominance",
      name: "proposito.png", size: 3072, contentType: "image/png",
      objectPath: `/private-test-results/${randomUUID()}`, ready: true, uploadedAt,
    },
  ]);
  await db.update(lumeWelcomeProfiles).set({ bigFiveCompletedAt: uploadedAt, predominanceCompletedAt: uploadedAt }).where(eq(lumeWelcomeProfiles.id, profileId));
  const completed = await api("/welcome/complete", "POST");
  assert.equal(completed.status, 200);
  assert.equal(completed.data.required, false);
  assert.ok(completed.data.bigFiveResult);
  assert.ok(completed.data.predominanceResult);

  const submissions = await api("/welcome/submissions", "GET", undefined, admin);
  const submission = submissions.data.find((entry: { profile: { id: string } }) => entry.profile.id === profileId);
  assert.ok(submission.bigFiveResult);
  assert.ok(submission.predominanceResult);
  assert.equal((await api(`/welcome/results/${submission.bigFiveResult.id}`, "GET", undefined, other)).status, 404);

  await db.update(lumeSettings).set({ bigFiveUrl: "http://tests.example.com/big-five" }).where(eq(lumeSettings.scope, scope));
  assert.equal((await api("/welcome/tests/big-five/complete", "POST")).status, 400);
  await db.update(lumeSettings).set({ bigFiveUrl: "https://tests.example.com/big-five" }).where(eq(lumeSettings.scope, scope));
  const testComplete = await api("/welcome/tests/big-five/complete", "POST");
  assert.equal(testComplete.status, 200);
  assert.ok(testComplete.data.bigFive.completedAt);
});

test("only administrators can maintain the mentor directory", async () => {
  assert.equal((await api("/welcome/mentors", "POST", { name: "Unauthorized Mentor" }, participant)).status, 403);
  const created = await api("/welcome/mentors", "POST", { name: "Another Mentor", photoUrl: "http://not-secure.example/photo.png" }, admin);
  assert.equal(created.status, 400);
  const active = await api("/welcome/mentors", "GET", undefined, participant);
  assert.equal(active.status, 200);
  assert.equal(active.data.some((entry: { name: string }) => entry.name === "Mentor Fixture"), true);
});

test("a administração aprova com um toque, sem testes nem etapas, e repetir não duplica a matrícula", async () => {
  const view = await api("/welcome", "GET", undefined, other);
  assert.equal(view.status, 200);
  const profileId = view.data.profile.id as string;
  assert.equal((await api(`/welcome/submissions/${profileId}/approve`, "POST", undefined, other)).status, 403);

  const approved = await api(`/welcome/submissions/${profileId}/approve`, "POST", undefined, admin);
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  assert.equal(approved.data.productName, "Jornada de Ascensão");
  assert.equal(approved.data.enrollmentCreated, true);
  const [person] = await db.select().from(lumeParticipants).where(and(
    eq(lumeParticipants.scope, scope), eq(lumeParticipants.id, approved.data.participantId),
  ));
  assert.equal(person?.status, "active");
  assert.equal(person?.ownerId, other);
  const rows = await db.select().from(lumeEnrollments).where(and(
    eq(lumeEnrollments.scope, scope), eq(lumeEnrollments.participantId, approved.data.participantId),
  ));
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.productId, "jornada");
  const [profile] = await db.select().from(lumeWelcomeProfiles).where(eq(lumeWelcomeProfiles.id, profileId));
  assert.equal(profile?.participantId, approved.data.participantId);
  assert.ok(profile?.planReviewedAt);
  assert.equal(profile?.completedAt, null, "a aprovação não finge que a pessoa concluiu as etapas");

  const again = await api(`/welcome/submissions/${profileId}/approve`, "POST", undefined, admin);
  assert.equal(again.status, 200);
  assert.equal(again.data.enrollmentCreated, false);
  assert.equal(again.data.participantId, approved.data.participantId);
});

test("quem conclui sem informar plano entra como Jornada, sem matrícula automática", async () => {
  const enrollmentsBefore = (await db.select().from(lumeEnrollments).where(eq(lumeEnrollments.scope, scope))).length;
  const saved = await api("/welcome", "PATCH", {
    name: "Outra Pessoa", age: 40, profession: "Professora", identityField: "feminino",
    phone: "+55 21 98888-7777", reportedProductId: null, planUnsure: false,
    invitedByType: "direct", invitedByMentorId: null, source: "instagram", currentStep: 8,
  }, other);
  assert.equal(saved.status, 200);
  assert.equal(saved.data.profile.reportedProductId, null);
  const profileId = saved.data.profile.id as string;
  const uploadedAt = new Date();
  await db.insert(lumeWelcomeTestResults).values(["big-five", "predominance"].map((testKey) => ({
    id: randomUUID(), scope, profileId, userId: other, testKey,
    name: `${testKey}.png`, size: 2048, contentType: "image/png",
    objectPath: `/private-test-results/${randomUUID()}`, ready: true, uploadedAt,
  })));
  await db.update(lumeWelcomeProfiles).set({ bigFiveCompletedAt: uploadedAt, predominanceCompletedAt: uploadedAt }).where(eq(lumeWelcomeProfiles.id, profileId));
  const completed = await api("/welcome/complete", "POST", undefined, other);
  assert.equal(completed.status, 200);
  assert.equal(completed.data.profile.reportedProductId, "jornada");
  assert.equal(completed.data.profile.reviewedProductId, null);
  const [row] = await db.select().from(lumeWelcomeProfiles).where(eq(lumeWelcomeProfiles.id, profileId));
  assert.equal(row!.reportedProductId, "jornada");
  const enrollmentsAfter = (await db.select().from(lumeEnrollments).where(eq(lumeEnrollments.scope, scope))).length;
  assert.equal(enrollmentsAfter, enrollmentsBefore);
});
