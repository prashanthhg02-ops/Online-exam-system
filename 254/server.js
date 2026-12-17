const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { createDatabase } = require("./database");

const publicDirectory = path.join(__dirname, "public");
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml"
};

function sendJson(response, statusCode, data) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(data));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 16_384) {
        reject(Object.assign(new Error("Request body is too large"), { statusCode: 413 }));
        request.destroy();
      }
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}"));
      } catch {
        reject(Object.assign(new Error("Request body must be valid JSON"), { statusCode: 400 }));
      }
    });
    request.on("error", reject);
  });
}

function getExam(db, examId, includeAnswers = false) {
  const exam = db.prepare(`
    SELECT id, title, subject, description, duration_minutes AS durationMinutes
    FROM exams WHERE id = ?
  `).get(examId);
  if (!exam) return null;

  const questions = db.prepare(`
    SELECT id, prompt FROM questions WHERE exam_id = ? ORDER BY id
  `).all(examId).map((question) => {
    const options = db.prepare(`
      SELECT id, text${includeAnswers ? ", is_correct AS isCorrect" : ""}
      FROM options WHERE question_id = ? ORDER BY id
    `).all(question.id).map((option) => ({
      ...option,
      ...(includeAnswers ? { isCorrect: Boolean(option.isCorrect) } : {})
    }));
    return { ...question, options };
  });
  return { ...exam, questions };
}

function getAttemptResult(db, attemptId) {
  const attempt = db.prepare(`
    SELECT a.id, a.student_name AS studentName, a.started_at AS startedAt,
      a.submitted_at AS submittedAt, a.score, a.total_questions AS totalQuestions,
      a.status, e.id AS examId, e.title AS examTitle, e.subject
    FROM attempts a JOIN exams e ON e.id = a.exam_id WHERE a.id = ?
  `).get(attemptId);
  if (!attempt) return null;
  const answers = db.prepare(`
    SELECT q.id AS questionId, q.prompt, a.selected_option_id AS selectedOptionId,
      a.is_correct AS isCorrect
    FROM answers a JOIN questions q ON q.id = a.question_id
    WHERE a.attempt_id = ? ORDER BY q.id
  `).all(attemptId).map((answer) => {
    const options = db.prepare(`
      SELECT id, text, is_correct AS isCorrect
      FROM options WHERE question_id = ? ORDER BY id
    `).all(answer.questionId).map((option) => ({
      ...option,
      isCorrect: Boolean(option.isCorrect)
    }));
    return {
      ...answer,
      selectedOptionId: answer.selectedOptionId === null ? null : Number(answer.selectedOptionId),
      isCorrect: Boolean(answer.isCorrect),
      options
    };
  });
  return { ...attempt, answers };
}

function createServer(db) {
  return http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    const pathname = url.pathname;

    try {
      if (request.method === "GET" && pathname === "/api/exams") {
        const exams = db.prepare(`
          SELECT e.id, e.title, e.subject, e.description,
            e.duration_minutes AS durationMinutes, COUNT(q.id) AS questionCount
          FROM exams e LEFT JOIN questions q ON q.exam_id = e.id
          GROUP BY e.id ORDER BY e.id
        `).all();
        return sendJson(response, 200, { exams });
      }

      const examMatch = pathname.match(/^\/api\/exams\/(\d+)$/);
      if (request.method === "GET" && examMatch) {
        const exam = getExam(db, Number(examMatch[1]));
        return exam
          ? sendJson(response, 200, { exam })
          : sendJson(response, 404, { error: "Exam not found" });
      }

      if (request.method === "POST" && pathname === "/api/attempts") {
        const body = await readJson(request);
        const examId = Number(body.examId);
        const studentName = typeof body.studentName === "string" ? body.studentName.trim() : "";
        if (!Number.isInteger(examId) || !studentName || studentName.length > 100) {
          return sendJson(response, 400, { error: "Enter a name (up to 100 characters) and choose an exam." });
        }
        const exam = getExam(db, examId);
        if (!exam) return sendJson(response, 404, { error: "Exam not found" });
        const attemptId = randomUUID();
        const startedAt = new Date().toISOString();
        db.prepare(`
          INSERT INTO attempts (id, exam_id, student_name, started_at, total_questions)
          VALUES (?, ?, ?, ?, ?)
        `).run(attemptId, examId, studentName, startedAt, exam.questions.length);
        return sendJson(response, 201, { attemptId, startedAt, exam });
      }

      const submitMatch = pathname.match(/^\/api\/attempts\/([0-9a-f-]+)\/submit$/i);
      if (request.method === "POST" && submitMatch) {
        const attemptId = submitMatch[1];
        const body = await readJson(request);
        const answers = body.answers;
        if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
          return sendJson(response, 400, { error: "Answers must be an object keyed by question ID." });
        }
        const attempt = db.prepare(`
          SELECT id, exam_id AS examId, status FROM attempts WHERE id = ?
        `).get(attemptId);
        if (!attempt) return sendJson(response, 404, { error: "Attempt not found" });
        if (attempt.status !== "in_progress") {
          return sendJson(response, 409, { error: "This exam has already been submitted." });
        }

        const questions = db.prepare("SELECT id FROM questions WHERE exam_id = ?").all(attempt.examId);
        const getCorrectOption = db.prepare(`
          SELECT id FROM options WHERE question_id = ? AND is_correct = 1
        `);
        const getSelectedOption = db.prepare(`
          SELECT id FROM options WHERE id = ? AND question_id = ?
        `);
        const insertAnswer = db.prepare(`
          INSERT INTO answers (attempt_id, question_id, selected_option_id, is_correct)
          VALUES (?, ?, ?, ?)
        `);
        let score = 0;

        db.exec("BEGIN IMMEDIATE");
        try {
          for (const question of questions) {
            const submittedId = answers[String(question.id)];
            const selected = Number.isInteger(submittedId)
              ? getSelectedOption.get(submittedId, question.id)
              : null;
            if (submittedId !== undefined && submittedId !== null && !selected) {
              throw Object.assign(new Error("An answer contains an option from another question."), {
                statusCode: 400
              });
            }
            const correct = getCorrectOption.get(question.id);
            const isCorrect = Boolean(selected && correct && selected.id === correct.id);
            score += Number(isCorrect);
            insertAnswer.run(attemptId, question.id, selected ? selected.id : null, Number(isCorrect));
          }
          db.prepare(`
            UPDATE attempts SET submitted_at = ?, score = ?, status = 'submitted' WHERE id = ?
          `).run(new Date().toISOString(), score, attemptId);
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }

        return sendJson(response, 200, { result: getAttemptResult(db, attemptId) });
      }

      const attemptMatch = pathname.match(/^\/api\/attempts\/([0-9a-f-]+)$/i);
      if (request.method === "GET" && attemptMatch) {
        const result = getAttemptResult(db, attemptMatch[1]);
        if (!result) return sendJson(response, 404, { error: "Attempt not found" });
        if (result.status !== "submitted") {
          return sendJson(response, 409, { error: "This exam has not been submitted yet." });
        }
        return sendJson(response, 200, { result });
      }

      if (request.method === "GET" && pathname === "/api/attempts") {
        const studentName = (url.searchParams.get("student") || "").trim();
        if (!studentName) return sendJson(response, 400, { error: "A student name is required." });
        const attempts = db.prepare(`
          SELECT a.id, a.student_name AS studentName, e.title AS examTitle,
            e.subject, a.score, a.total_questions AS totalQuestions,
            a.submitted_at AS submittedAt, a.status
          FROM attempts a JOIN exams e ON e.id = a.exam_id
          WHERE a.student_name = ? COLLATE NOCASE AND a.status = 'submitted'
          ORDER BY a.submitted_at DESC
        `).all(studentName);
        return sendJson(response, 200, { attempts });
      }

      if (pathname.startsWith("/api/")) {
        return sendJson(response, 404, { error: "API route not found" });
      }

      const relativePath = pathname === "/" ? "index.html" : decodeURIComponent(pathname.slice(1));
      const filePath = path.resolve(publicDirectory, relativePath);
      if (!filePath.startsWith(`${publicDirectory}${path.sep}`)) {
        response.writeHead(403);
        return response.end("Forbidden");
      }
      let contents;
      try {
        contents = fs.readFileSync(filePath);
      } catch {
        response.writeHead(404);
        return response.end("Not found");
      }
      response.writeHead(200, {
        "Content-Type": mimeTypes[path.extname(filePath)] || "application/octet-stream"
      });
      return response.end(contents);
    } catch (error) {
      if (!response.headersSent) {
        return sendJson(response, error.statusCode || 500, {
          error: error.statusCode ? error.message : "The server could not complete the request."
        });
      }
      response.destroy(error);
    }
  });
}

if (require.main === module) {
  const databasePath = path.join(__dirname, "data", "exams.sqlite");
  const db = createDatabase(databasePath);
  const server = createServer(db);
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, () => {
    console.log(`Online Exam System running at http://localhost:${port}`);
    console.log(`SQLite database: ${databasePath}`);
  });
}

module.exports = { createServer };
