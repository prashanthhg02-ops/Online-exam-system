const state = {
  exams: [],
  attempts: [],
  studentName: localStorage.getItem("examlyStudentName") || "",
  selectedExam: null,
  attemptId: null,
  startedAt: null,
  currentQuestion: 0,
  answers: {},
  timer: null,
  remainingSeconds: 0,
  busy: false
};

const icons = ["▤", "⌘", "⌁"];
const cardColors = ["purple", "blue", "coral"];
const letters = ["A", "B", "C", "D", "E", "F"];
const allViews = ["dashboard-view", "results-view", "exam-view", "result-view"];
const toastElement = document.querySelector("#toast");

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

function showToast(message) {
  toastElement.textContent = message;
  toastElement.classList.add("show");
  clearTimeout(showToast.timeout);
  showToast.timeout = setTimeout(() => toastElement.classList.remove("show"), 2800);
}

function setView(viewId, breadcrumb) {
  allViews.forEach((id) => document.querySelector(`#${id}`).classList.toggle("hidden", id !== viewId));
  document.querySelector("#breadcrumb-current").textContent = breadcrumb;
  document.querySelectorAll(".nav-link").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === (viewId === "results-view" ? "results" : "dashboard"));
  });
}

function displayName() {
  return state.studentName || "Student";
}

function updateProfile() {
  document.querySelector("#profile-name").textContent = displayName();
  document.querySelector("#profile-avatar").textContent = displayName().trim().charAt(0).toUpperCase() || "S";
}

async function loadDashboard() {
  const data = await api("/api/exams");
  state.exams = data.exams;
  renderExams();
  updateProfile();
  await loadHistory();
}

function renderExams() {
  document.querySelector("#stat-available").textContent = state.exams.length;
  document.querySelector("#exam-count").textContent = state.exams.length;
  document.querySelector("#exam-list").innerHTML = state.exams.map((exam, index) => `
    <article class="exam-card">
      <div class="exam-card-top">
        <span class="subject-mark ${cardColors[index % cardColors.length]}">${icons[index % icons.length]}</span>
        <span class="exam-tag">${escapeHtml(exam.subject)}</span>
      </div>
      <h3>${escapeHtml(exam.title)}</h3>
      <p class="exam-card-description">${escapeHtml(exam.description)}</p>
      <div class="exam-meta">
        <span><span class="meta-icon">◷</span>${exam.durationMinutes} min</span>
        <span><span class="meta-icon">▧</span>${exam.questionCount} questions</span>
      </div>
      <div class="card-action-row"><span>Multiple choice</span><button class="start-button" data-exam-id="${exam.id}">Start exam <span>→</span></button></div>
    </article>
  `).join("") || `<div class="empty-state"><p>No exams are available yet.</p></div>`;

  document.querySelectorAll(".start-button").forEach((button) => {
    button.addEventListener("click", () => openStartDialog(Number(button.dataset.examId)));
  });
}

async function loadHistory() {
  const historyList = document.querySelector("#history-list");
  if (!state.studentName) {
    state.attempts = [];
  } else {
    const data = await api(`/api/attempts?student=${encodeURIComponent(state.studentName)}`);
    state.attempts = data.attempts;
  }
  const completed = state.attempts;
  document.querySelector("#stat-completed").textContent = completed.length;
  const average = completed.length
    ? Math.round(completed.reduce((sum, attempt) => sum + attempt.score / attempt.totalQuestions, 0) / completed.length * 100)
    : 0;
  document.querySelector("#stat-average").textContent = average;
  document.querySelector("#history-count").textContent = `${completed.length} ${completed.length === 1 ? "attempt" : "attempts"}`;
  if (!completed.length) {
    historyList.innerHTML = `<div class="empty-state"><div class="empty-icon">▤</div><h3>No results just yet</h3><p>Complete an exam and your scores will show up here.</p></div>`;
    return;
  }
  historyList.innerHTML = completed.map((attempt) => {
    const percent = Math.round(attempt.score / attempt.totalQuestions * 100);
    const date = new Date(attempt.submittedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
    return `
      <div class="history-row">
        <div><div class="history-title">${escapeHtml(attempt.examTitle)}</div><div class="history-sub">${escapeHtml(attempt.subject)} · ${date}</div></div>
        <div class="history-score ${percent < 50 ? "needs-work" : ""}">${attempt.score}/${attempt.totalQuestions} · ${percent}%</div>
        <button class="text-button" data-result-id="${escapeHtml(attempt.id)}">Review</button>
      </div>
    `;
  }).join("");
  historyList.querySelectorAll("[data-result-id]").forEach((button) => {
    button.addEventListener("click", () => showResult(button.dataset.resultId));
  });
}

function openStartDialog(examId) {
  state.selectedExam = state.exams.find((exam) => exam.id === examId);
  if (!state.selectedExam) return;
  document.querySelector("#dialog-exam-details").textContent =
    `${state.selectedExam.title} · ${state.selectedExam.durationMinutes} minutes · ${state.selectedExam.questionCount} questions. You can review your answers before submitting.`;
  document.querySelector("#student-name").value = state.studentName;
  document.querySelector("#start-error").textContent = "";
  document.querySelector("#start-dialog").showModal();
  document.querySelector("#student-name").focus();
}

async function startExam(studentName) {
  const data = await api("/api/attempts", {
    method: "POST",
    body: JSON.stringify({ examId: state.selectedExam.id, studentName })
  });
  state.studentName = studentName.trim();
  localStorage.setItem("examlyStudentName", state.studentName);
  state.attemptId = data.attemptId;
  state.startedAt = data.startedAt;
  state.selectedExam = data.exam;
  state.currentQuestion = 0;
  state.answers = {};
  state.busy = false;
  state.remainingSeconds = data.exam.durationMinutes * 60;
  document.querySelector("#start-dialog").close();
  updateProfile();
  renderQuestion();
  setView("exam-view", "Take exam");
  startTimer();
}

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function startTimer() {
  clearInterval(state.timer);
  state.timer = setInterval(() => {
    state.remainingSeconds = Math.max(0, state.remainingSeconds - 1);
    const timer = document.querySelector("#exam-timer");
    if (timer) {
      timer.textContent = formatTime(state.remainingSeconds);
      timer.closest(".timer-box").classList.toggle("warning", state.remainingSeconds <= 60);
    }
    if (state.remainingSeconds === 0) submitExam(true);
  }, 1000);
}

function renderQuestion() {
  const exam = state.selectedExam;
  const question = exam.questions[state.currentQuestion];
  const answeredCount = Object.keys(state.answers).length;
  const progress = Math.round((state.currentQuestion + 1) / exam.questions.length * 100);
  document.querySelector("#exam-view").innerHTML = `
    <div class="exam-stage">
      <div class="exam-stage-top">
        <div class="exam-title-wrap"><div class="exam-stage-mark">▤</div><div><h1>${escapeHtml(exam.title)}</h1><p>${escapeHtml(exam.subject)} · ${exam.questions.length} questions</p></div></div>
        <div class="timer-box"><span class="timer-icon">◷</span><span class="timer-copy"><small>TIME LEFT</small><strong id="exam-timer">${formatTime(state.remainingSeconds)}</strong></span></div>
      </div>
      <div class="exam-progress">
        <div class="progress-labels"><span>Question ${state.currentQuestion + 1} of ${exam.questions.length}</span><strong>${answeredCount} answered</strong></div>
        <div class="progress-track"><div class="progress-fill" style="width:${progress}%"></div></div>
      </div>
      <article class="question-card">
        <span class="question-kicker">QUESTION ${String(state.currentQuestion + 1).padStart(2, "0")}</span>
        <h2>${escapeHtml(question.prompt)}</h2>
        <div class="option-list">
          ${question.options.map((option, index) => `
            <button class="option-button ${state.answers[question.id] === option.id ? "selected" : ""}" data-option-id="${option.id}">
              <span class="option-letter">${letters[index] || index + 1}</span><span>${escapeHtml(option.text)}</span>
            </button>
          `).join("")}
        </div>
      </article>
      <div class="exam-controls">
        <button class="control-button" id="previous-question" ${state.currentQuestion === 0 ? "disabled" : ""}>← Previous</button>
        <button class="finish-button" id="finish-exam">Finish exam</button>
        ${state.currentQuestion < exam.questions.length - 1
          ? `<button class="control-button next" id="next-question">Next question →</button>`
          : `<button class="control-button next" id="submit-exam">Submit exam →</button>`}
      </div>
      <p class="exam-footnote">Your progress is saved for this session. You can change answers before submitting.</p>
    </div>
  `;
  document.querySelectorAll(".option-button").forEach((button) => {
    button.addEventListener("click", () => {
      state.answers[question.id] = Number(button.dataset.optionId);
      renderQuestion();
    });
  });
  document.querySelector("#previous-question").addEventListener("click", () => moveQuestion(-1));
  document.querySelector("#finish-exam").addEventListener("click", () => submitExam(false));
  document.querySelector("#next-question")?.addEventListener("click", () => moveQuestion(1));
  document.querySelector("#submit-exam")?.addEventListener("click", () => submitExam(false));
}

function moveQuestion(delta) {
  state.currentQuestion = Math.max(0, Math.min(
    state.selectedExam.questions.length - 1,
    state.currentQuestion + delta
  ));
  renderQuestion();
}

async function submitExam(expired) {
  if (state.busy) return;
  const unanswered = state.selectedExam.questions.length - Object.keys(state.answers).length;
  if (!expired && unanswered > 0 && !window.confirm(`You have ${unanswered} unanswered ${unanswered === 1 ? "question" : "questions"}. Submit your exam anyway?`)) {
    return;
  }
  state.busy = true;
  clearInterval(state.timer);
  try {
    const data = await api(`/api/attempts/${state.attemptId}/submit`, {
      method: "POST",
      body: JSON.stringify({ answers: state.answers })
    });
    renderResult(data.result);
    setView("result-view", "Your result");
    await loadHistory();
  } catch (error) {
    state.busy = false;
    showToast(error.message);
    if (!expired) startTimer();
  }
}

async function showResult(attemptId) {
  try {
    const data = await api(`/api/attempts/${encodeURIComponent(attemptId)}`);
    renderResult(data.result);
    setView("result-view", "Your result");
  } catch (error) {
    showToast(error.message);
  }
}

function renderResult(result) {
  const percentage = Math.round(result.score / result.totalQuestions * 100);
  const submittedDate = new Date(result.submittedAt).toLocaleString(undefined, {
    month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit"
  });
  document.querySelector("#result-view").innerHTML = `
    <div class="exam-stage">
      <div class="result-hero">
        <div class="result-medal">${percentage >= 70 ? "✦" : "✓"}</div>
        <p class="eyebrow">EXAM COMPLETED</p>
        <h1>${percentage >= 70 ? "Nicely done" : "Attempt complete"}<span class="heading-dot">.</span></h1>
        <p class="welcome-copy">${escapeHtml(result.examTitle)} · submitted ${escapeHtml(submittedDate)}</p>
      </div>
      <div class="result-score-card">
        <div class="score-main"><span class="score-check">✓</span><span><strong>${result.score} / ${result.totalQuestions}</strong><small>Correct answers</small></span></div>
        <div class="score-percent">${percentage}<small>%</small></div>
      </div>
      <h2 class="review-heading">Answer review</h2>
      <div class="review-list">
        ${result.answers.map((answer, index) => {
          const chosen = answer.options.find((option) => option.id === answer.selectedOptionId);
          const correct = answer.options.find((option) => option.isCorrect);
          return `
            <article class="review-item ${answer.isCorrect ? "" : "incorrect"}">
              <h3><span class="review-mark">${answer.isCorrect ? "✓" : "✕"}</span><span>${index + 1}. ${escapeHtml(answer.prompt)}</span></h3>
              <div class="review-answer"><span>Your answer</span><strong>${chosen ? escapeHtml(chosen.text) : "Not answered"}</strong></div>
              ${!answer.isCorrect ? `<div class="review-answer" style="margin-top:7px"><span>Correct answer</span><strong class="correct-copy">${escapeHtml(correct.text)}</strong></div>` : ""}
            </article>
          `;
        }).join("")}
      </div>
      <div class="result-actions">
        <button class="primary-button" id="back-to-exams">Back to exams <span>→</span></button>
        <button class="secondary-button" id="view-results">My results</button>
      </div>
    </div>
  `;
  document.querySelector("#back-to-exams").addEventListener("click", goDashboard);
  document.querySelector("#view-results").addEventListener("click", goResults);
}

async function goResults() {
  try {
    await loadHistory();
    setView("results-view", "My results");
  } catch (error) {
    showToast(error.message);
  }
}

function goDashboard() {
  clearInterval(state.timer);
  state.busy = false;
  setView("dashboard-view", "Dashboard");
}

document.querySelectorAll(".nav-link").forEach((button) => {
  button.addEventListener("click", () => {
    if (button.dataset.view === "results") goResults();
    else goDashboard();
  });
});

document.querySelector("#start-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!state.selectedExam) return;
  const submitButton = document.querySelector("#start-submit");
  submitButton.disabled = true;
  try {
    const studentName = document.querySelector("#student-name").value.trim();
    if (!studentName) {
      document.querySelector("#start-error").textContent = "Please enter your name to continue.";
      return;
    }
    await startExam(studentName);
  } catch (error) {
    document.querySelector("#start-error").textContent = error.message;
  } finally {
    submitButton.disabled = false;
  }
});

document.querySelector("#today-label").textContent = new Intl.DateTimeFormat(undefined, {
  weekday: "long", month: "long", day: "numeric"
}).format(new Date()).toUpperCase();

loadDashboard().catch((error) => {
  document.querySelector("#exam-list").innerHTML = `<div class="empty-state"><h3>We couldn’t load the exams</h3><p>${escapeHtml(error.message)}</p></div>`;
});
