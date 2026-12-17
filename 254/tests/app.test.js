const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtempSync, rmSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createDatabase } = require("../database");
const { createServer } = require("../server");

async function withServer(run) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "examly-test-"));
  const db = createDatabase(path.join(directory, "test.sqlite"));
  const server = createServer(db);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

async function postJson(baseUrl, route, body) {
  const response = await fetch(`${baseUrl}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  return { response, data: await response.json() };
}

test("exam listing and details keep correct answers private", async () => {
  await withServer(async (baseUrl) => {
    const listing = await fetch(`${baseUrl}/api/exams`).then((response) => response.json());
    assert.equal(listing.exams.length, 3);
    assert.equal(listing.exams[0].questionCount, 4);

    const details = await fetch(`${baseUrl}/api/exams/1`).then((response) => response.json());
    assert.equal(details.exam.questions.length, 4);
    assert.equal(details.exam.questions[0].options.length, 4);
    assert.equal("isCorrect" in details.exam.questions[0].options[0], false);
  });
});

test("attempt submission scores on the server and cannot be submitted twice", async () => {
  await withServer(async (baseUrl) => {
    const started = await postJson(baseUrl, "/api/attempts", {
      examId: 1,
      studentName: "  Alex Student  "
    });
    assert.equal(started.response.status, 201);
    assert.equal(started.data.exam.questions[0].options.some((option) => "isCorrect" in option), false);

    const questions = started.data.exam.questions;
    const answers = Object.fromEntries(questions.map((question) => {
      const correct = question.options.find((option) => option.text === [
        "Primary key",
        "SELECT",
        "Link related records between tables",
        "Second normal form"
      ][question.id - 1]);
      return [question.id, correct.id];
    }));
    const submitted = await postJson(baseUrl, `/api/attempts/${started.data.attemptId}/submit`, { answers });
    assert.equal(submitted.response.status, 200);
    assert.equal(submitted.data.result.studentName, "Alex Student");
    assert.equal(submitted.data.result.score, 4);

    const duplicate = await postJson(baseUrl, `/api/attempts/${started.data.attemptId}/submit`, { answers });
    assert.equal(duplicate.response.status, 409);

    const history = await fetch(`${baseUrl}/api/attempts?student=alex%20student`).then((response) => response.json());
    assert.equal(history.attempts.length, 1);
  });
});

test("submission rejects an option belonging to a different question", async () => {
  await withServer(async (baseUrl) => {
    const started = await postJson(baseUrl, "/api/attempts", { examId: 1, studentName: "Sam" });
    const questions = started.data.exam.questions;
    const wrongOption = questions[1].options[0].id;
    const submitted = await postJson(baseUrl, `/api/attempts/${started.data.attemptId}/submit`, {
      answers: { [questions[0].id]: wrongOption }
    });
    assert.equal(submitted.response.status, 400);

    const stillInProgress = await fetch(`${baseUrl}/api/attempts/${started.data.attemptId}`);
    assert.equal(stillInProgress.status, 409);
  });
});
