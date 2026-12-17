const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const sampleExams = [
  {
    title: "Database Fundamentals",
    subject: "Database Systems",
    description: "Test your knowledge of relational databases, SQL, and normalization.",
    durationMinutes: 15,
    questions: [
      {
        prompt: "Which key uniquely identifies each row in a database table?",
        options: ["Foreign key", "Primary key", "Composite view", "Index key"],
        answer: 1
      },
      {
        prompt: "Which SQL command is used to retrieve data from a table?",
        options: ["UPDATE", "INSERT", "SELECT", "ALTER"],
        answer: 2
      },
      {
        prompt: "What does a foreign key primarily do?",
        options: [
          "Encrypt a database",
          "Link related records between tables",
          "Sort every query automatically",
          "Prevent a table from having a primary key"
        ],
        answer: 1
      },
      {
        prompt: "Which normal form removes partial dependency on a composite key?",
        options: ["First normal form", "Second normal form", "Third normal form", "Boyce-Codd normal form"],
        answer: 1
      }
    ]
  },
  {
    title: "Web Technology Basics",
    subject: "Computer Science",
    description: "A quick check of core web and internet concepts.",
    durationMinutes: 12,
    questions: [
      {
        prompt: "What does HTML stand for?",
        options: [
          "HyperText Markup Language",
          "High Transfer Machine Language",
          "Hyperlink Text Management Logic",
          "Home Tool Markup Language"
        ],
        answer: 0
      },
      {
        prompt: "Which protocol is commonly used to securely load a website?",
        options: ["FTP", "HTTP", "HTTPS", "SMTP"],
        answer: 2
      },
      {
        prompt: "Which CSS property changes the text color?",
        options: ["font-style", "color", "background-image", "text-weight"],
        answer: 1
      },
      {
        prompt: "What is the main purpose of JavaScript in a web page?",
        options: [
          "Define document structure",
          "Add behavior and interactivity",
          "Store image files",
          "Replace the web server"
        ],
        answer: 1
      }
    ]
  },
  {
    title: "Computer Networks",
    subject: "Information Technology",
    description: "Review networking layers, addressing, and common protocols.",
    durationMinutes: 12,
    questions: [
      {
        prompt: "What does IP stand for in networking?",
        options: ["Internet Protocol", "Internal Program", "Integrated Port", "Information Process"],
        answer: 0
      },
      {
        prompt: "Which device forwards traffic between different networks?",
        options: ["Hub", "Router", "Repeater", "Bridge cable"],
        answer: 1
      },
      {
        prompt: "How many layers are in the OSI model?",
        options: ["Four", "Five", "Seven", "Eight"],
        answer: 2
      },
      {
        prompt: "Which protocol translates domain names into IP addresses?",
        options: ["DHCP", "DNS", "SSH", "ARP"],
        answer: 1
      }
    ]
  }
];

function createDatabase(databasePath) {
  if (databasePath !== ":memory:") {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  }
  const db = new DatabaseSync(databasePath);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS exams (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      subject TEXT NOT NULL,
      description TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      prompt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS options (
      id INTEGER PRIMARY KEY,
      question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      is_correct INTEGER NOT NULL DEFAULT 0 CHECK (is_correct IN (0, 1))
    );
    CREATE TABLE IF NOT EXISTS attempts (
      id TEXT PRIMARY KEY,
      exam_id INTEGER NOT NULL REFERENCES exams(id),
      student_name TEXT NOT NULL,
      started_at TEXT NOT NULL,
      submitted_at TEXT,
      score INTEGER,
      total_questions INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'in_progress'
        CHECK (status IN ('in_progress', 'submitted'))
    );
    CREATE TABLE IF NOT EXISTS answers (
      attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES questions(id),
      selected_option_id INTEGER REFERENCES options(id),
      is_correct INTEGER NOT NULL DEFAULT 0 CHECK (is_correct IN (0, 1)),
      PRIMARY KEY (attempt_id, question_id)
    );
    CREATE INDEX IF NOT EXISTS idx_questions_exam ON questions(exam_id);
    CREATE INDEX IF NOT EXISTS idx_attempts_student ON attempts(student_name, submitted_at);
    CREATE INDEX IF NOT EXISTS idx_answers_attempt ON answers(attempt_id);
  `);
  seedDatabase(db);
  return db;
}

function seedDatabase(db) {
  const count = db.prepare("SELECT COUNT(*) AS count FROM exams").get().count;
  if (count > 0) return;

  db.exec("BEGIN");
  try {
    const addExam = db.prepare(`
      INSERT INTO exams (title, subject, description, duration_minutes)
      VALUES (?, ?, ?, ?)
    `);
    const addQuestion = db.prepare("INSERT INTO questions (exam_id, prompt) VALUES (?, ?)");
    const addOption = db.prepare(
      "INSERT INTO options (question_id, text, is_correct) VALUES (?, ?, ?)"
    );

    for (const exam of sampleExams) {
      const examId = Number(
        addExam.run(exam.title, exam.subject, exam.description, exam.durationMinutes).lastInsertRowid
      );
      for (const question of exam.questions) {
        const questionId = Number(addQuestion.run(examId, question.prompt).lastInsertRowid);
        question.options.forEach((text, index) => {
          addOption.run(questionId, text, index === question.answer ? 1 : 0);
        });
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

module.exports = { createDatabase };
