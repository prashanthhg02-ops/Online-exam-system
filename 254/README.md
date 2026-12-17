# Examly — Online Exam System

A lightweight student-facing online examination app backed by SQLite. Exams, questions, answer choices, attempts, and submitted answers are stored in a relational database. Scores are calculated by the server, not by the browser.

## Requirements

- Node.js 22.5 or newer (the app uses Node's built-in `node:sqlite` module)

## Run locally

```powershell
npm start
```

Open [http://localhost:3000](http://localhost:3000). The SQLite database is created automatically at `data/exams.sqlite`, and three example exams are seeded the first time the app starts. Set the `PORT` environment variable to use a different port.

Run the API and database tests with:

```powershell
npm test
```

## Database design

- `exams` stores each exam and its time limit.
- `questions` belongs to an exam.
- `options` belongs to a question and stores the correct-answer key privately on the server.
- `attempts` records the candidate, start/submission timestamps, score, and status.
- `answers` stores each selected option and the server-computed correctness for an attempt.

Foreign keys, uniqueness constraints, and indexes keep relationships consistent and support result-history lookups. The app is a local learning/demo project; it does not include user authentication or production exam proctoring.
