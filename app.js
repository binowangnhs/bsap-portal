// DEPLOYED GOOGLE APPS SCRIPT WEB APP URL
const API_URL = "https://script.google.com/macros/s/AKfycbz5w2DgYDm-uxHASjEiPFsXZhs8EcS-QtIxewNKKSUiuQchFQN5puo6s5LzMj2w_90fUA/exec";

const IDLE_TIMEOUT_MS = 15 * 60 * 1000; // 15-minute auto-logout on inactivity

if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
}

let activeRole = "STUDENT";
let sessionAuth = null; // Stores ONLY { sessionToken, roleType, userId } — NEVER stores password
let idleTimerHandle = null;

// Student State
let studentGrades = [];
let currentStudentLrn = "";

// Adviser Consolidated Matrix State
let currentAdviserMeta = null;
let adviserRoster = [];
let adviserRecords = [];
let adviserSubjects = [];
let activeAdviserTerm = "term1";
let pendingEdits = {};
let lastGeneratedCredText = "";
let lastResetCredObj = null;
let lastResetCredText = "";
let parsedSF1Candidates = [];
let latestIssuedSlips = [];

// Universal Summary of Grades Importer State
let activeGradesSource = null; // { type: 'workbook' | 'rows', workbook?, rawRows?, fileName? }
let parsedGradeImportPreview = null;

// ICT Coordinator State
let ictMonitoringData = null;
let barChartInstance = null;
let doughnutChartInstance = null;

/* =========================================================
   SESSION SECURITY, TOKEN API HELPER & INACTIVITY AUTO-LOGOUT
   ========================================================= */
function startIdleSecurityTimer() {
  const badge = document.getElementById("sessionTimerBadge");
  if (badge) badge.classList.remove("hidden");

  const resetTimer = () => {
    if (!sessionAuth) return;
    if (idleTimerHandle) clearTimeout(idleTimerHandle);
    idleTimerHandle = setTimeout(() => {
      alert("For your security, you have been signed out after 15 minutes of inactivity.");
      logout();
    }, IDLE_TIMEOUT_MS);
  };

  ["mousemove", "keydown", "click", "scroll", "touchstart"].forEach(evt => {
    window.addEventListener(evt, resetTimer, { passive: true });
  });
  resetTimer();
}

async function postAuthenticatedAPI(payload) {
  const res = await fetch(API_URL, {
    method: "POST",
    body: JSON.stringify({
      ...payload,
      sessionToken: sessionAuth ? sessionAuth.sessionToken : ""
    })
  });
  const result = await res.json();
  if (result.code === "SESSION_EXPIRED") {
    alert("Your 30-minute security token has expired. Please sign in again (any unsaved grade edits are preserved locally).");
    logout(true);
    throw new Error("SESSION_EXPIRED");
  }
  return result;
}

function getDraftStorageKey() {
  if (!currentAdviserMeta) return null;
  return `bsap_draft_${currentAdviserMeta.gradeLevel}_${currentAdviserMeta.section}`.replace(/\s+/g, "_");
}

function persistLocalDraft() {
  const key = getDraftStorageKey();
  if (!key) return;
  if (Object.keys(pendingEdits).length > 0) {
    localStorage.setItem(key, JSON.stringify(pendingEdits));
  } else {
    localStorage.removeItem(key);
  }
}

function restoreLocalDraft() {
  const key = getDraftStorageKey();
  if (!key) return false;
  const raw = localStorage.getItem(key);
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && Object.keys(parsed).length > 0) {
      pendingEdits = parsed;
      return true;
    }
  } catch (e) {}
  return false;
}

/* =========================================================
   LOGIN & ROLE ROUTING
   ========================================================= */
function selectLoginRole(role) {
  activeRole = role;
  document.querySelectorAll(".role-tab").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.role === role);
  });

  const label = document.getElementById("userIdLabel");
  const input = document.getElementById("userIdInput");
  const btnText = document.getElementById("btnText");
  document.getElementById("errorMsg").classList.add("hidden");

  if (role === "STUDENT") {
    label.textContent = "Learner Reference Number (LRN)";
    input.placeholder = "e.g. 123456789012";
    btnText.textContent = "Sign In to Student Portal";
  } else if (role === "ADVISER") {
    label.textContent = "Section Adviser ID";
    input.placeholder = "e.g. ADV-G9KALAW or ADV-G7RUBY";
    btnText.textContent = "Sign In to Adviser Encoding Workspace";
  } else {
    label.textContent = "ICT Coordinator ID";
    input.placeholder = "e.g. ICT-ADMIN";
    btnText.textContent = "Sign In to ICT Monitoring Dashboard";
  }
}

document.getElementById("togglePass").addEventListener("click", () => {
  const pwd = document.getElementById("passwordInput");
  const btn = document.getElementById("togglePass");
  pwd.type = pwd.type === "password" ? "text" : "password";
  btn.textContent = pwd.type === "password" ? "Show" : "Hide";
});

document.getElementById("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const userId = document.getElementById("userIdInput").value.trim();
  const password = document.getElementById("passwordInput").value.trim();
  const errorBox = document.getElementById("errorMsg");

  setLoading(true);
  errorBox.classList.add("hidden");

  try {
    const response = await fetch(API_URL, {
      method: "POST",
      body: JSON.stringify({ action: "login", roleType: activeRole, userId, password })
    });
    const result = await response.json();

    if (result.status === "success") {
      document.getElementById("passwordInput").value = "";

      sessionAuth = {
        roleType: activeRole,
        userId,
        sessionToken: result.sessionToken
      };
      sessionStorage.setItem("bsap_state", JSON.stringify({ auth: sessionAuth, payload: result }));
      routeToDashboard(result);
    } else {
      showError(result.message);
    }
  } catch (err) {
    showError("Connection error. Verify your internet connection and Google Apps Script deployment.");
  } finally {
    setLoading(false);
  }
});

function routeToDashboard(data) {
  document.getElementById("loginSection").classList.add("hidden");
  document.getElementById("logoutBtn").classList.remove("hidden");
  const roleBadge = document.getElementById("navRoleBadge");
  roleBadge.classList.remove("hidden");

  startIdleSecurityTimer();

  if (data.role === "STUDENT") {
    roleBadge.textContent = "Student View";
    document.getElementById("openPwdModalBtn").classList.remove("hidden");
    renderStudentDashboard(data);
  } else if (data.role === "ADVISER") {
    roleBadge.textContent = "Section Adviser";
    renderAdviserDashboard(data);
  } else if (data.role === "ICT_COORDINATOR") {
    roleBadge.textContent = "ICT Coordinator";
    renderICTDashboard(data);
  }
}

/* =========================================================
   DEPED ORDER NO. 015, S. 2026 DESCRIPTOR ENGINE
   ========================================================= */
function getDO15Descriptor(grade) {
  if (grade === null || grade === "" || isNaN(grade)) {
    return { label: "—", css: "", remark: "Pending" };
  }
  const num = Number(grade);
  if (num >= 90) return { label: "Advancing", css: "advancing", remark: "Passed" };
  if (num >= 80) return { label: "Benchmarking", css: "benchmarking", remark: "Passed" };
  if (num >= 75) return { label: "Connecting", css: "connecting", remark: "Passed" };
  if (num >= 65) return { label: "Developing", css: "developing", remark: "For Intervention" };
  return { label: "Emerging", css: "emerging", remark: "For Intervention" };
}

/* =========================================================
   1. STUDENT DASHBOARD LOGIC
   ========================================================= */
function renderStudentDashboard(data) {
  const { student, grades } = data;
  studentGrades = grades;
  currentStudentLrn = student.lrn;

  document.getElementById("studentDashboard").classList.remove("hidden");
  document.getElementById("studentName").textContent = cleanLearnerName(student.fullName);
  document.getElementById("studentLrn").textContent = student.lrn;
  document.getElementById("studentGradeLevel").textContent = student.gradeLevel;

  const isSHS = student.gradeLevel === "Grade 11" || student.gradeLevel === "Grade 12";
  document.getElementById("studentSection").textContent = isSHS
    ? `${student.section} (GAS)`
    : student.section;
  document.getElementById("studentSY").textContent = student.schoolYear;

  renderStudentTable("all");

  const validFinals = grades.map(g => g.finalGrade).filter(v => v !== null && !isNaN(v));
  if (validFinals.length === 0) {
    document.getElementById("genAverage").textContent = "N/A";
    document.getElementById("genDescriptor").textContent = "Awaiting Term 3";
    document.getElementById("awardStatus").textContent = "Incomplete Terms";
    return;
  }

  const avg = Math.round(validFinals.reduce((a, b) => a + b, 0) / validFinals.length);
  const desc = getDO15Descriptor(avg);
  const hasBelow80 = validFinals.some(g => g < 80);
  const isClean = student.disciplinaryRecord.toLowerCase() === "clean";

  document.getElementById("genAverage").textContent = avg;
  document.getElementById("genDescriptor").textContent = desc.label;

  const awardEl = document.getElementById("awardStatus");
  if (avg >= 90 && !hasBelow80 && isClean) {
    awardEl.textContent = "Qualified: Academic Excellence";
    awardEl.style.color = "#166534";
  } else {
    awardEl.textContent = "Standard Progression";
    awardEl.style.color = "#475569";
  }
}

function renderStudentTable(activeTerm) {
  const tbody = document.getElementById("studentGradesBody");
  tbody.innerHTML = "";

  studentGrades.forEach(item => {
    let score = item.finalGrade;
    if (activeTerm === "term1") score = item.term1;
    if (activeTerm === "term2") score = item.term2;
    if (activeTerm === "term3") score = item.term3;

    const desc = getDO15Descriptor(score);
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><strong>${escapeHtml(item.subject)}</strong></td>
      <td class="col-term1">${item.term1 ?? "—"}</td>
      <td class="col-term2">${item.term2 ?? "—"}</td>
      <td class="col-term3">${item.term3 ?? "—"}</td>
      <td><strong>${item.finalGrade ?? "—"}</strong></td>
      <td>${desc.css ? `<span class="pill ${desc.css}">${desc.label}</span>` : "—"}</td>
      <td>${desc.remark}</td>
    `;
    tbody.appendChild(tr);
  });

  ["term1", "term2", "term3"].forEach(t => {
    const show = activeTerm === "all" || activeTerm === t;
    document.querySelectorAll(`.col-${t}`).forEach(el => el.style.display = show ? "" : "none");
  });
}

function filterStudentTerm(term) {
  document.querySelectorAll("#studentDashboard .tab-btn").forEach(b => {
    b.classList.toggle("active", b.dataset.term === term);
  });
  renderStudentTable(term);
}

/* =========================================================
   2. SECTION ADVISER A4 CONSOLIDATED MATRIX
   ========================================================= */
function getExactDepEdSubjects(gradeLevel) {
  const isSHS = gradeLevel === "Grade 11" || gradeLevel === "Grade 12";
  return isSHS
    ? [
        "Oral Communication",
        "Komunikasyon at Pananaliksik",
        "General Mathematics",
        "Earth and Life Science",
        "Personal Development",
        "UCSP",
        "Applied Economics",
        "Organization and Management"
      ]
    : [
        "Filipino",
        "English",
        "Mathematics",
        "Science",
        "Araling Panlipunan",
        "Values Education",
        "TLE",
        "MAPEH"
      ];
}

function renderAdviserDashboard(data) {
  const { adviser, roster, records, defaultSubjects } = data;
  currentAdviserMeta = adviser;
  adviserRoster = (roster || []).map(st => ({
    ...st,
    fullName: cleanLearnerName(st.fullName)
  }));
  adviserRecords = records || [];
  pendingEdits = {};

  const hasRestoredDraft = restoreLocalDraft();

  adviserSubjects = (defaultSubjects && defaultSubjects.length > 0)
    ? defaultSubjects
    : getExactDepEdSubjects(adviser.gradeLevel);

  document.getElementById("adviserDashboard").classList.remove("hidden");
  document.getElementById("advGradeSectionLabel").textContent =
    `${adviser.gradeLevel} - ${adviser.section.toUpperCase()}`;
  document.getElementById("advName").textContent = adviser.fullName.toUpperCase();
  document.getElementById("advIdDisplay").textContent = adviser.userId;
  document.getElementById("advStudentCount").textContent = adviserRoster.length;

  updateConsolidatedHeaderTitle();
  renderConsolidatedMatrix();

  if (hasRestoredDraft) {
    showAdviserAlert("Recovered unsaved local grade edits from your previous session. Click 'Save & Publish Grades' to sync.", "alert-success");
  }
}

function updateConsolidatedHeaderTitle() {
  const termLabels = {
    term1: "TERM 1",
    term2: "TERM 2",
    term3: "TERM 3",
    summary: "FINAL SUMMARY (ALL TERMS)",
    master: "CONSOLIDATED MASTER SHEET (TERMS 1–3 & FINAL)"
  };
  const sy = adviserRoster[0]?.schoolYear || "2026-2027";
  document.getElementById("consolidatedTitle").textContent =
    `CONSOLIDATED SUMMARY OF GRADES — ${termLabels[activeAdviserTerm]} — S.Y. ${sy}`;
}

function switchAdviserTerm(term) {
  activeAdviserTerm = term;
  document.querySelectorAll("#adviserDashboard .tab-btn").forEach(b => {
    b.classList.toggle("active", b.dataset.term === term);
  });
  updateConsolidatedHeaderTitle();
  renderConsolidatedMatrix();
}

function renderConsolidatedMatrix() {
  const thead = document.getElementById("matrixThead");
  const tbody = document.getElementById("matrixTbody");
  const tfoot = document.getElementById("matrixTfoot");
  const query = document.getElementById("advSearchInput").value.trim().toLowerCase();

  const recMap = {};
  adviserRecords.forEach(r => {
    recMap[`${r.lrn}|${r.subject.toLowerCase()}`] = r;
  });

  const filteredRoster = adviserRoster.filter(st =>
    st.fullName.toLowerCase().includes(query) || st.lrn.includes(query)
  );

  // MODE A: GOOGLE SHEET MASTER VIEW
  if (activeAdviserTerm === "master") {
    let headHtml = `
      <tr>
        <th colspan="3" style="background:#0f172a;">LEARNER PROFILE</th>
        <th colspan="9" class="group-banner-th-t1">TERM 1 GRADES</th>
        <th colspan="9" class="group-banner-th-t2">TERM 2 GRADES</th>
        <th colspan="9" class="group-banner-th-t3">TERM 3 GRADES</th>
        <th colspan="10" class="group-banner-th-fin">FINAL CONSOLIDATED RATING (DO 015, S. 2026)</th>
      </tr>
      <tr>
        <th class="col-no">No.</th>
        <th class="col-lrn">LRN</th>
        <th class="col-name">Learner Complete Name</th>
        ${adviserSubjects.map(s => `<th class="col-subj">${escapeHtml(s)}</th>`).join("")}<th>T1 Ave</th>
        ${adviserSubjects.map(s => `<th class="col-subj">${escapeHtml(s)}</th>`).join("")}<th>T2 Ave</th>
        ${adviserSubjects.map(s => `<th class="col-subj">${escapeHtml(s)}</th>`).join("")}<th>T3 Ave</th>
        ${adviserSubjects.map(s => `<th class="col-subj">${escapeHtml(s)}</th>`).join("")}<th class="col-avg">Final Ave</th><th class="col-desc">Descriptor</th>
      </tr>`;
    thead.innerHTML = headHtml;

    if (filteredRoster.length === 0) {
      tbody.innerHTML = `<tr><td colspan="40" style="text-align:center;padding:1.8rem;color:#64748b;font-size:12px;">No learners enrolled yet.</td></tr>`;
      tfoot.innerHTML = "";
      return;
    }

    const males = filteredRoster.filter(s => (s.sex || "").toLowerCase() === "male").sort((a, b) => a.fullName.localeCompare(b.fullName));
    const females = filteredRoster.filter(s => (s.sex || "").toLowerCase() !== "male").sort((a, b) => a.fullName.localeCompare(b.fullName));

    let bodyHtml = "";
    const renderMasterGroup = (title, list) => {
      if (list.length === 0) return;
      bodyHtml += `<tr class="sex-banner-row"><td colspan="40">${title} (${list.length})</td></tr>`;
      list.forEach((st, idx) => {
        const t1Scores = [], t2Scores = [], t3Scores = [], finScores = [];
        let t1Cells = "", t2Cells = "", t3Cells = "", finCells = "";

        adviserSubjects.forEach(subj => {
          const key = `${st.lrn}|${subj.toLowerCase()}`;
          const eff = pendingEdits[key] || recMap[key] || { term1: "", term2: "", term3: "" };
          const fin = computeThreeTermFinal(eff.term1, eff.term2, eff.term3);

          if (eff.term1 !== "" && !isNaN(eff.term1)) t1Scores.push(Number(eff.term1));
          if (eff.term2 !== "" && !isNaN(eff.term2)) t2Scores.push(Number(eff.term2));
          if (eff.term3 !== "" && !isNaN(eff.term3)) t3Scores.push(Number(eff.term3));
          if (fin !== "") finScores.push(fin);

          t1Cells += `<td style="text-align:center;">${eff.term1 !== "" ? eff.term1 : "—"}</td>`;
          t2Cells += `<td style="text-align:center;">${eff.term2 !== "" ? eff.term2 : "—"}</td>`;
          t3Cells += `<td style="text-align:center;">${eff.term3 !== "" ? eff.term3 : "—"}</td>`;
          finCells += `<td style="text-align:center;font-weight:700;background:#f0fdf4;">${fin !== "" ? fin : "—"}</td>`;
        });

        const avg1 = t1Scores.length ? Math.round(t1Scores.reduce((a, b) => a + b, 0) / t1Scores.length) : "—";
        const avg2 = t2Scores.length ? Math.round(t2Scores.reduce((a, b) => a + b, 0) / t2Scores.length) : "—";
        const avg3 = t3Scores.length ? Math.round(t3Scores.reduce((a, b) => a + b, 0) / t3Scores.length) : "—";
        const avgFin = finScores.length ? Math.round(finScores.reduce((a, b) => a + b, 0) / finScores.length) : "";
        const desc = getDO15Descriptor(avgFin);

        bodyHtml += `<tr>
          <td class="col-no">${idx + 1}</td>
          <td class="col-lrn">${st.lrn}</td>
          <td class="col-name">${escapeHtml(st.fullName)}</td>
          ${t1Cells}<td style="text-align:center;font-weight:700;background:#f8fafc;">${avg1}</td>
          ${t2Cells}<td style="text-align:center;font-weight:700;background:#f8fafc;">${avg2}</td>
          ${t3Cells}<td style="text-align:center;font-weight:700;background:#f8fafc;">${avg3}</td>
          ${finCells}<td class="col-avg" style="background:#f0fdf4;">${avgFin !== "" ? avgFin : "—"}</td>
          <td class="col-desc">${desc.css ? `<span class="pill ${desc.css}">${desc.label}</span>` : "—"}</td>
        </tr>`;
      });
    };

    renderMasterGroup("MALE LEARNERS", males);
    renderMasterGroup("FEMALE LEARNERS", females);
    tbody.innerHTML = bodyHtml;
    tfoot.innerHTML = "";
    return;
  }

  // MODE B: SINGLE-TERM / SUMMARY A4 ENCODING MATRIX
  let headHtml = `<tr>
    <th class="col-no">No.</th>
    <th class="col-lrn">LRN</th>
    <th class="col-name">Learner Complete Name</th>`;

  adviserSubjects.forEach((subj, cIdx) => {
    headHtml += `<th class="col-subj" data-col="${cIdx}">${escapeHtml(subj)}</th>`;
  });

  headHtml += `
    <th class="col-avg">Gen. Ave</th>
    <th class="col-desc">Descriptor</th>
    <th class="col-actions no-print">Manage</th>
  </tr>`;
  thead.innerHTML = headHtml;

  if (filteredRoster.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${adviserSubjects.length + 6}" style="text-align:center;padding:1.8rem;color:#64748b;font-size:12px;">
      No learners enrolled in this section yet. Click <strong>Import School Form 1 (SF1)</strong> or <strong>+ Add Student</strong> above.
    </td></tr>`;
    tfoot.innerHTML = "";
    return;
  }

  const males = filteredRoster
    .filter(s => (s.sex || "").toLowerCase() === "male")
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
  const females = filteredRoster
    .filter(s => (s.sex || "").toLowerCase() !== "male")
    .sort((a, b) => a.fullName.localeCompare(b.fullName));

  let bodyHtml = "";
  let visualRowIndex = 0;
  const allStudentAverages = [];

  const renderGroup = (groupTitle, studentsList) => {
    if (studentsList.length === 0) return;
    bodyHtml += `<tr class="sex-banner-row"><td colspan="${adviserSubjects.length + 6}">${groupTitle} (${studentsList.length})</td></tr>`;

    studentsList.forEach((st, idx) => {
      const rIdx = visualRowIndex++;
      bodyHtml += `<tr data-row="${rIdx}" data-lrn="${st.lrn}">
        <td class="col-no">${idx + 1}</td>
        <td class="col-lrn">${st.lrn}</td>
        <td class="col-name" title="${escapeHtml(st.fullName)}">${escapeHtml(st.fullName)}</td>`;

      const rowScores = [];

      adviserSubjects.forEach((subj, cIdx) => {
        const key = `${st.lrn}|${subj.toLowerCase()}`;
        const pending = pendingEdits[key];
        const baseRec = recMap[key] || { rowIndex: 0, lrn: st.lrn, subject: subj, term1: "", term2: "", term3: "", finalGrade: "" };
        const effective = pending || baseRec;

        if (activeAdviserTerm === "summary") {
          const fin = computeThreeTermFinal(effective.term1, effective.term2, effective.term3);
          if (fin !== "") rowScores.push(fin);
          bodyHtml += `<td class="col-subj" data-col="${cIdx}" style="font-weight:700;">${fin !== "" ? fin : "—"}</td>`;
        } else {
          const val = effective[activeAdviserTerm] !== undefined ? effective[activeAdviserTerm] : "";
          if (val !== "" && !isNaN(val)) rowScores.push(Number(val));
          const isMod = Boolean(pending);

          bodyHtml += `<td class="col-subj" data-col="${cIdx}">
            <input type="number" min="0" max="100"
              class="matrix-grade-input ${isMod ? "modified" : ""}"
              data-row="${rIdx}"
              data-col="${cIdx}"
              data-lrn="${st.lrn}"
              data-student="${escapeHtml(st.fullName)}"
              data-subject="${escapeHtml(subj)}"
              data-rowindex="${baseRec.rowIndex || 0}"
              value="${val}"
              onfocus="handleCellFocus(this)"
              onkeydown="handleMatrixKeydown(event, this)"
              oninput="handleMatrixInput(this)" />
          </td>`;
        }
      });

      const genAvg = rowScores.length > 0
        ? Math.round(rowScores.reduce((a, b) => a + b, 0) / rowScores.length)
        : "";
      if (genAvg !== "") allStudentAverages.push(genAvg);
      const desc = getDO15Descriptor(genAvg);

      bodyHtml += `
        <td id="row-avg-${st.lrn}" class="col-avg">${genAvg !== "" ? genAvg : "—"}</td>
        <td id="row-desc-${st.lrn}" class="col-desc">${desc.css ? `<span class="pill ${desc.css}">${desc.label}</span>` : "—"}</td>
        <td class="col-actions no-print">
          <button type="button" class="btn-row-edit" title="Edit Learner or Reset Password" onclick="openEditStudentModal('${st.lrn}')">Edit</button>
          <button type="button" class="btn-row-del" title="Delete Learner" onclick="confirmDeleteStudent('${st.lrn}')">Del</button>
        </td>
      </tr>`;
    });
  };

  renderGroup("MALE LEARNERS", males);
  renderGroup("FEMALE LEARNERS", females);
  tbody.innerHTML = bodyHtml;

  const sectionAvg = allStudentAverages.length > 0
    ? (allStudentAverages.reduce((a, b) => a + b, 0) / allStudentAverages.length).toFixed(2)
    : "—";
  tfoot.innerHTML = `<tr>
    <td colspan="${adviserSubjects.length + 3}" style="text-align:right;">SECTION GENERAL AVERAGE:</td>
    <td id="sectionGenAvgCell" style="text-align:center;">${sectionAvg}</td>
    <td></td>
    <td class="no-print"></td>
  </tr>`;
}

function handleCellFocus(inputEl) {
  const colIdx = inputEl.dataset.col;
  const studentName = inputEl.dataset.student;
  const subjectName = inputEl.dataset.subject;

  document.querySelectorAll("#consolidatedMatrixTable .active-row").forEach(el => el.classList.remove("active-row"));
  document.querySelectorAll("#consolidatedMatrixTable .active-col").forEach(el => el.classList.remove("active-col"));

  const tr = inputEl.closest("tr");
  if (tr) tr.classList.add("active-row");
  document.querySelectorAll(`#consolidatedMatrixTable [data-col="${colIdx}"]`).forEach(el => el.classList.add("active-col"));

  const termName = activeAdviserTerm.toUpperCase().replace("TERM", "Term ");
  document.getElementById("activeCellIndicator").innerHTML =
    `Encoding: <span>${escapeHtml(studentName)}</span> &rarr; <u>${escapeHtml(subjectName)}</u> (${termName})`;

  setTimeout(() => inputEl.select(), 0);
}

function handleMatrixKeydown(e, inputEl) {
  const r = Number(inputEl.dataset.row);
  const c = Number(inputEl.dataset.col);
  const maxCol = adviserSubjects.length - 1;

  if (e.key === "ArrowRight" || (e.key === "Enter" && !e.shiftKey)) {
    e.preventDefault();
    if (c < maxCol) focusMatrixCell(r, c + 1);
    else focusMatrixCell(r + 1, 0);
  } else if (e.key === "ArrowLeft" || (e.key === "Enter" && e.shiftKey)) {
    e.preventDefault();
    if (c > 0) focusMatrixCell(r, c - 1);
    else if (r > 0) focusMatrixCell(r - 1, maxCol);
  } else if (e.key === "ArrowDown") {
    e.preventDefault();
    focusMatrixCell(r + 1, c);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    focusMatrixCell(r - 1, c);
  }
}

function focusMatrixCell(targetRow, targetCol) {
  const nextInput = document.querySelector(
    `.matrix-grade-input[data-row="${targetRow}"][data-col="${targetCol}"]`
  );
  if (nextInput) nextInput.focus();
}

function handleMatrixInput(inputEl) {
  const lrn = inputEl.dataset.lrn;
  const subject = inputEl.dataset.subject;
  const rowIndex = Number(inputEl.dataset.rowindex || 0);
  const key = `${lrn}|${subject.toLowerCase()}`;

  if (!pendingEdits[key]) {
    const existing = adviserRecords.find(
      r => r.lrn === lrn && r.subject.toLowerCase() === subject.toLowerCase()
    );
    pendingEdits[key] = {
      rowIndex: existing ? existing.rowIndex : rowIndex,
      lrn,
      subject,
      term1: existing ? existing.term1 : "",
      term2: existing ? existing.term2 : "",
      term3: existing ? existing.term3 : ""
    };
  }

  let raw = inputEl.value;
  if (raw !== "") {
    let num = Math.round(Number(raw));
    if (num > 100) { num = 100; inputEl.value = 100; }
    if (num < 0) { num = 0; inputEl.value = 0; }
    pendingEdits[key][activeAdviserTerm] = num;
  } else {
    pendingEdits[key][activeAdviserTerm] = "";
  }

  inputEl.classList.add("modified");
  persistLocalDraft();
  recalculateRowAndSectionAverage(lrn);
}

function recalculateRowAndSectionAverage(lrn) {
  const tr = document.querySelector(`#matrixTbody tr[data-lrn="${lrn}"]`);
  if (!tr) return;

  const inputs = Array.from(tr.querySelectorAll(".matrix-grade-input"));
  const scores = inputs.map(inp => inp.value).filter(v => v !== "" && !isNaN(v)).map(Number);

  const avg = scores.length > 0 ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : "";
  const desc = getDO15Descriptor(avg);

  const avgCell = document.getElementById(`row-avg-${lrn}`);
  const descCell = document.getElementById(`row-desc-${lrn}`);
  if (avgCell) avgCell.textContent = avg !== "" ? avg : "—";
  if (descCell) descCell.innerHTML = desc.css ? `<span class="pill ${desc.css}">${desc.label}</span>` : "—";

  const allAvgs = [];
  document.querySelectorAll('[id^="row-avg-"]').forEach(cell => {
    const val = Number(cell.textContent);
    if (!isNaN(val) && cell.textContent !== "—") allAvgs.push(val);
  });
  const secCell = document.getElementById("sectionGenAvgCell");
  if (secCell) {
    secCell.textContent = allAvgs.length > 0
      ? (allAvgs.reduce((a, b) => a + b, 0) / allAvgs.length).toFixed(2)
      : "—";
  }
}

function computeThreeTermFinal(t1, t2, t3) {
  if (t1 === "" || t2 === "" || t3 === "" || t1 === null || t2 === null || t3 === null) return "";
  return Math.round((Number(t1) + Number(t2) + Number(t3)) / 3);
}

async function saveAdviserGrades() {
  const updates = Object.values(pendingEdits);
  if (updates.length === 0) {
    showAdviserAlert("No unsaved grade changes detected.", "alert-success");
    return;
  }

  const btn = document.getElementById("saveGradesBtn");
  btn.disabled = true;
  btn.textContent = "Saving & Publishing...";

  try {
    const result = await postAuthenticatedAPI({
      action: "saveSectionGrades",
      updates
    });
    if (result.status === "success") {
      const draftKey = getDraftStorageKey();
      if (draftKey) localStorage.removeItem(draftKey);

      renderAdviserDashboard({
        adviser: currentAdviserMeta,
        roster: result.roster,
        records: result.records,
        defaultSubjects: result.defaultSubjects
      });
      showAdviserAlert(result.message, "alert-success");
    } else {
      showAdviserAlert(result.message, "alert-error");
    }
  } catch (err) {
    if (err.message !== "SESSION_EXPIRED") {
      showAdviserAlert("Network error while saving grades. Your draft is saved locally.", "alert-error");
    }
  } finally {
    btn.disabled = false;
    btn.textContent = "Save & Publish Grades";
  }
}

/* =========================================================
   UNIVERSAL SUMMARY OF GRADES PER TERM IMPORTER (ANY FORMAT)
   Matches Full Names & Subjects across .xlsx/.xls/.csv/.ods/.docx/.pdf/.html/.txt
   ========================================================= */
function openGradesImportModal() {
  if (!adviserRoster || adviserRoster.length === 0) {
    showAdviserAlert("Please enroll or import learners first before importing Summary of Grades.", "alert-error");
    return;
  }

  activeGradesSource = null;
  parsedGradeImportPreview = null;

  const termSelect = document.getElementById("importTargetTermSelect");
  if (["term1", "term2", "term3"].includes(activeAdviserTerm)) {
    termSelect.value = activeAdviserTerm;
  } else {
    termSelect.value = "term1";
  }

  document.getElementById("gradesFileInput").value = "";
  document.getElementById("pasteGradesTextarea").value = "";
  document.getElementById("pasteGradesDetails").open = false;
  document.getElementById("importSheetSelectorWrap").classList.add("hidden");
  document.getElementById("matchedSubjectsSummary").classList.add("hidden");
  document.getElementById("gradesPreviewWrapper").classList.add("hidden");
  document.getElementById("gradesImportStatus").classList.add("hidden");
  document.getElementById("applyGridOnlyBtn").classList.add("hidden");
  document.getElementById("confirmGradesImportBtn").classList.add("hidden");

  document.getElementById("gradesImportModal").classList.remove("hidden");
}

function closeGradesImportModal() {
  document.getElementById("gradesImportModal").classList.add("hidden");
  activeGradesSource = null;
  parsedGradeImportPreview = null;
}

async function handleGradesFileSelected(event) {
  const file = event.target.files[0];
  if (!file) return;

  const statusBox = document.getElementById("gradesImportStatus");
  statusBox.className = "alert-info-note";
  statusBox.textContent = `Reading "${file.name}" and matching student full names & subjects...`;
  statusBox.classList.remove("hidden");

  try {
    const ext = file.name.split(".").pop().toLowerCase();

    if (["xlsx", "xls", "csv", "ods", "tsv"].includes(ext)) {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(new Uint8Array(buffer), { type: "array" });
      activeGradesSource = { type: "workbook", workbook, fileName: file.name };
      populateWorkbookSheetSelector(workbook);
      reparseActiveGradesSource();
    } else if (ext === "docx") {
      const buffer = await file.arrayBuffer();
      const rows = await extract2DRowsFromDocx(buffer);
      activeGradesSource = { type: "rows", rawRows: rows, fileName: file.name };
      document.getElementById("importSheetSelectorWrap").classList.add("hidden");
      reparseActiveGradesSource();
    } else if (ext === "pdf") {
      const buffer = await file.arrayBuffer();
      const rows = await extract2DRowsFromPdf(buffer);
      activeGradesSource = { type: "rows", rawRows: rows, fileName: file.name };
      document.getElementById("importSheetSelectorWrap").classList.add("hidden");
      reparseActiveGradesSource();
    } else {
      // .html, .htm, .txt, or fallback text/table file
      const text = await file.text();
      const rows = extract2DRowsFromHtmlOrText(text);
      activeGradesSource = { type: "rows", rawRows: rows, fileName: file.name };
      document.getElementById("importSheetSelectorWrap").classList.add("hidden");
      reparseActiveGradesSource();
    }
  } catch (err) {
    statusBox.className = "alert-error";
    statusBox.textContent = `Could not parse "${file.name}": ${err.message}`;
  }
}

function parsePastedGradesText() {
  const rawText = document.getElementById("pasteGradesTextarea").value.trim();
  if (!rawText) return;
  const rows = extract2DRowsFromHtmlOrText(rawText);
  activeGradesSource = { type: "rows", rawRows: rows, fileName: "Pasted Table" };
  document.getElementById("importSheetSelectorWrap").classList.add("hidden");
  reparseActiveGradesSource();
}

function populateWorkbookSheetSelector(workbook) {
  const wrap = document.getElementById("importSheetSelectorWrap");
  const select = document.getElementById("importSheetSelect");
  const targetTerm = document.getElementById("importTargetTermSelect").value;

  if (!workbook.SheetNames || workbook.SheetNames.length <= 1) {
    wrap.classList.add("hidden");
    return;
  }

  select.innerHTML = workbook.SheetNames.map(name =>
    `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`
  ).join("");

  // Auto-select tab matching target term if present (e.g. "Term 1", "Q1", "1st")
  const termRegex = targetTerm === "term1" ? /term\s*1|q1|1st|first/i
    : targetTerm === "term2" ? /term\s*2|q2|2nd|second/i
    : /term\s*3|q3|3rd|third/i;

  const matchingTab = workbook.SheetNames.find(s => termRegex.test(s));
  if (matchingTab) {
    select.value = matchingTab;
  }
  wrap.classList.remove("hidden");
}

function reparseActiveGradesSource() {
  if (!activeGradesSource) return;

  const targetTerm = document.getElementById("importTargetTermSelect").value;
  let rows = [];
  let contextTitle = activeGradesSource.fileName || "";

  if (activeGradesSource.type === "workbook") {
    const wb = activeGradesSource.workbook;
    const sheetSel = document.getElementById("importSheetSelect");
    const chosenSheet = (wb.SheetNames.length > 1 && sheetSel.value) ? sheetSel.value : wb.SheetNames[0];
    contextTitle += " " + chosenSheet;
    const ws = wb.Sheets[chosenSheet];
    rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
  } else {
    rows = activeGradesSource.rawRows || [];
  }

  const preview = parseUniversalGradeSheetRows(rows, targetTerm, contextTitle);
  parsedGradeImportPreview = preview;
  renderGradesImportPreview(preview);
}

/* =========================================================
   DOCX, PDF & HTML/TEXT 2D TABLE EXTRACTORS (CLIENT-SIDE)
   ========================================================= */
async function extract2DRowsFromDocx(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  let xmlText = "";

  // Scan ZIP local file headers for word/document.xml
  let offset = 0;
  while (offset + 30 < bytes.length) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034b50) break;

    const method = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);

    const fileName = new TextDecoder().decode(bytes.slice(offset + 30, offset + 30 + nameLen));
    const dataStart = offset + 30 + nameLen + extraLen;
    const dataEnd = dataStart + compSize;

    if (fileName === "word/document.xml") {
      const compBytes = bytes.slice(dataStart, dataEnd);
      if (method === 0) {
        xmlText = new TextDecoder().decode(compBytes);
      } else if (method === 8 && typeof DecompressionStream !== "undefined") {
        const ds = new DecompressionStream("deflate-raw");
        const writer = ds.writable.getWriter();
        writer.write(compBytes);
        writer.close();
        const decompBuf = await new Response(ds.readable).arrayBuffer();
        xmlText = new TextDecoder().decode(decompBuf);
      }
      break;
    }
    offset = dataEnd;
  }

  if (!xmlText) {
    throw new Error("Unable to read word/document.xml inside the DOCX document.");
  }

  const doc = new DOMParser().parseFromString(xmlText, "application/xml");
  const rows = [];

  // Extract all Word tables (<w:tbl>)
  const tables = Array.from(doc.getElementsByTagNameNS("*", "tbl"));
  tables.forEach(tbl => {
    const trs = Array.from(tbl.getElementsByTagNameNS("*", "tr"));
    trs.forEach(tr => {
      const rowArr = [];
      const tcs = Array.from(tr.getElementsByTagNameNS("*", "tc"));
      tcs.forEach(tc => {
        const textNodes = Array.from(tc.getElementsByTagNameNS("*", "t"));
        const cellText = textNodes.map(t => t.textContent).join("").replace(/\s+/g, " ").trim();
        const gridSpanEl = tc.getElementsByTagNameNS("*", "gridSpan")[0];
        const span = gridSpanEl ? Math.max(1, Number(gridSpanEl.getAttribute("w:val") || gridSpanEl.getAttribute("val") || 1)) : 1;
        rowArr.push(cellText);
        for (let s = 1; s < span; s++) rowArr.push("");
      });
      if (rowArr.some(c => c !== "")) rows.push(rowArr);
    });
  });

  // Also extract standalone paragraphs in case document uses lines instead of tables
  const paragraphs = Array.from(doc.getElementsByTagNameNS("*", "p"));
  paragraphs.forEach(p => {
    if (p.closest("tbl")) return;
    const textNodes = Array.from(p.getElementsByTagNameNS("*", "t"));
    const line = textNodes.map(t => t.textContent).join("").trim();
    if (line) {
      const parts = line.includes("\t") ? line.split("\t") : line.split(/\s{2,}/);
      rows.push(parts.map(x => x.trim()));
    }
  });

  return rows;
}

async function extract2DRowsFromPdf(arrayBuffer) {
  if (!window.pdfjsLib) {
    throw new Error("PDF parser library failed to load. Please check internet connection or upload .xlsx/.csv/.docx.");
  }
  const pdf = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const allRows = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const lineBuckets = [];

    content.items.forEach(item => {
      const str = String(item.str || "").trim();
      if (!str) return;
      const x = item.transform[4];
      const y = item.transform[5];

      let bucket = lineBuckets.find(b => Math.abs(b.y - y) <= 3.5);
      if (!bucket) {
        bucket = { y, items: [] };
        lineBuckets.push(bucket);
      }
      bucket.items.push({ x, str });
    });

    // Sort top-to-bottom (higher y first in PDF coordinate space)
    lineBuckets.sort((a, b) => b.y - a.y);

    lineBuckets.forEach(bucket => {
      bucket.items.sort((a, b) => a.x - b.x);
      // Merge tokens that are immediately adjacent horizontally, split on column gaps
      const cols = [];
      let prevEndX = null;
      bucket.items.forEach(it => {
        if (prevEndX !== null && (it.x - prevEndX) < 6) {
          cols[cols.length - 1] += " " + it.str;
        } else {
          cols.push(it.str);
        }
        prevEndX = it.x + it.str.length * 4.5;
      });
      if (cols.length > 0) allRows.push(cols);
    });
  }

  return allRows;
}

function extract2DRowsFromHtmlOrText(rawText) {
  const trimmed = rawText.trim();
  if (/<table[\s>]/i.test(trimmed)) {
    const doc = new DOMParser().parseFromString(trimmed, "text/html");
    const rows = [];
    doc.querySelectorAll("tr").forEach(tr => {
      const cells = [];
      tr.querySelectorAll("th, td").forEach(cell => {
        const span = Math.max(1, Number(cell.getAttribute("colspan") || 1));
        cells.push(cell.textContent.replace(/\s+/g, " ").trim());
        for (let s = 1; s < span; s++) cells.push("");
      });
      if (cells.some(c => c !== "")) rows.push(cells);
    });
    return rows;
  }

  // Plain text / CSV / TSV
  return trimmed.split(/\r?\n/).map(line => {
    if (line.includes("\t")) return line.split("\t").map(c => c.trim());
    if (line.includes(",")) {
      // Respect quoted CSV values like "DELA CRUZ, JUAN M.",90,91
      const result = [];
      let cur = "", inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') inQuotes = !inQuotes;
        else if (ch === "," && !inQuotes) { result.push(cur.trim()); cur = ""; }
        else cur += ch;
      }
      result.push(cur.trim());
      return result;
    }
    return line.split(/\s{2,}/).map(c => c.trim());
  }).filter(r => r.some(c => c !== ""));
}

/* =========================================================
   UNIVERSAL SUBJECT & FULL-NAME MATCHING ENGINE
   ========================================================= */
function resolveSubjectAlias(rawHeader, portalSubjects) {
  const clean = String(rawHeader || "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-zA-Z0-9&\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

  if (!clean || clean.length < 2) return null;

  // Exclude non-subject summary/profile columns
  const nonSubjects = [
    "no", "num", "lrn", "name", "learner", "student", "sex", "gender",
    "gen ave", "general average", "average", "ave", "final average",
    "descriptor", "remarks", "remark", "rank", "status", "section", "grade level"
  ];
  if (nonSubjects.includes(clean)) return null;

  // Strip trailing grade-level digits (e.g., "Filipino 9" -> "filipino")
  const base = clean.replace(/\b(7|8|9|10|11|12|g7|g8|g9|g10|g11|g12)\b/g, "").replace(/\s+/g, " ").trim();

  const aliasRules = [
    // JHS Subjects
    { canonical: "Filipino", patterns: [/^filipino$/, /^fil$/, /^asignaturang filipino$/] },
    { canonical: "English", patterns: [/^english$/, /^eng$/] },
    { canonical: "Mathematics", patterns: [/^mathematics$/, /^math$/, /^maths$/] },
    { canonical: "Science", patterns: [/^science$/, /^sci$/, /^general science$/, /^gen sci$/] },
    { canonical: "Araling Panlipunan", patterns: [/^araling panlipunan$/, /^aral pan$/, /^ap$/, /^social studies$/, /^soc stud$/] },
    { canonical: "Values Education", patterns: [/^values education$/, /^values ed$/, /^val ed$/, /^values$/, /^esp$/, /^edukasyon sa pagpapakatao$/, /^gmrc$/] },
    { canonical: "TLE", patterns: [/^tle$/, /^epp$/, /^technology and livelihood education$/, /^tvl$/] },
    { canonical: "MAPEH", patterns: [/^mapeh$/, /^music arts pe health$/] },

    // SHS GAS Subjects
    { canonical: "Oral Communication", patterns: [/^oral communication$/, /^oral comm$/, /^oral com$/, /^oral communication in context$/] },
    { canonical: "Komunikasyon at Pananaliksik", patterns: [/^komunikasyon at pananaliksik$/, /^komunikasyon$/, /^kompan$/, /^kom at pananaliksik$/] },
    { canonical: "General Mathematics", patterns: [/^general mathematics$/, /^general math$/, /^gen math$/, /^genmath$/] },
    { canonical: "Earth and Life Science", patterns: [/^earth and life science$/, /^earth & life science$/, /^earth and life$/, /^earth & life$/, /^els$/, /^earth science$/] },
    { canonical: "Personal Development", patterns: [/^personal development$/, /^personal dev$/, /^perdev$/, /^pd$/, /^pansariling kaunlaran$/] },
    { canonical: "UCSP", patterns: [/^ucsp$/, /^understanding culture society and politics$/, /^understanding culture$/] },
    { canonical: "Applied Economics", patterns: [/^applied economics$/, /^applied econ$/, /^app econ$/, /^economics$/, /^econ$/] },
    { canonical: "Organization and Management", patterns: [/^organization and management$/, /^organization & management$/, /^org and man$/, /^org & mgt$/, /^orgmgt$/, /^o&m$/] }
  ];

  for (const subj of portalSubjects) {
    if (subj.toLowerCase() === base || subj.toLowerCase() === clean) return subj;
  }

  for (const rule of aliasRules) {
    if (!portalSubjects.includes(rule.canonical)) continue;
    if (rule.patterns.some(rx => rx.test(base) || rx.test(clean))) {
      return rule.canonical;
    }
  }

  // Fallback for SHS when teacher writes generic "Math" or "Science"
  if (portalSubjects.includes("General Mathematics") && /^math(ematics)?$/.test(base)) {
    return "General Mathematics";
  }
  if (portalSubjects.includes("Earth and Life Science") && /^sci(ence)?$/.test(base)) {
    return "Earth and Life Science";
  }

  return null;
}

function normalizeNameProfile(rawName) {
  let s = String(rawName || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/^\d+[\.\)\-:\s]+/, "") // Strip leading row numbers like "1. "
    .replace(/\./g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();

  // Normalize Filipino compound surnames
  s = s.replace(/\bDE LA\b/g, "DELA")
       .replace(/\bDE LOS\b/g, "DELOS")
       .replace(/\bSAN\s+/g, "SAN")
       .replace(/\bSTA\s+/g, "STA");

  const suffixes = new Set(["JR", "SR", "II", "III", "IV", "V"]);
  let surname = "";
  let givenTokens = [];

  if (s.includes(",")) {
    const parts = s.split(",").map(p => p.trim()).filter(Boolean);
    surname = parts[0].replace(/[^A-Z0-9\s]/g, "").trim();
    const rest = parts.slice(1).join(" ").replace(/[^A-Z0-9\s]/g, " ").trim();
    givenTokens = rest.split(/\s+/).filter(t => t && !suffixes.has(t));
  } else {
    const cleanTokens = s.replace(/[^A-Z0-9\s]/g, " ").trim().split(/\s+/).filter(t => t && !suffixes.has(t));
    if (cleanTokens.length >= 2) {
      surname = cleanTokens[cleanTokens.length - 1];
      givenTokens = cleanTokens.slice(0, cleanTokens.length - 1);
    } else if (cleanTokens.length === 1) {
      surname = cleanTokens[0];
    }
  }

  const firstGiven = givenTokens[0] || "";
  const middleToken = givenTokens.length > 1 ? givenTokens[givenTokens.length - 1] : "";
  const middleInitial = middleToken ? middleToken[0] : "";
  const allTokens = [surname, ...givenTokens].filter(Boolean);

  return {
    raw: rawName,
    normalized: s,
    surname,
    firstGiven,
    middleInitial,
    allTokens
  };
}

function computeStringSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return 1 - dp[m][n] / Math.max(m, n);
}

function matchStudentInRoster(rawFileName, rosterProfiles) {
  const query = normalizeNameProfile(rawFileName);
  if (!query.surname && !query.firstGiven) return null;

  let bestMatch = null;
  let bestScore = 0;

  for (const cand of rosterProfiles) {
    let score = 0;

    if (query.normalized === cand.profile.normalized) {
      score = 100;
    } else if (query.surname === cand.profile.surname && query.firstGiven === cand.profile.firstGiven) {
      if (query.middleInitial && cand.profile.middleInitial) {
        score = query.middleInitial === cand.profile.middleInitial ? 98 : 88;
      } else {
        score = 94;
      }
    } else {
      // Check surname + firstGiven similarity (handles minor spelling variants)
      const surSim = computeStringSimilarity(query.surname, cand.profile.surname);
      const firstSim = computeStringSimilarity(query.firstGiven, cand.profile.firstGiven);
      if (surSim >= 0.85 && firstSim >= 0.85) {
        score = Math.round((surSim * 0.55 + firstSim * 0.45) * 92);
      } else {
        // Token overlap check (handles reversed or multi-word given names)
        const setA = new Set(query.allTokens.filter(t => t.length > 1));
        const setB = new Set(cand.profile.allTokens.filter(t => t.length > 1));
        if (setA.size >= 2 && setB.size >= 2) {
          let shared = 0;
          setA.forEach(tok => { if (setB.has(tok)) shared++; });
          const overlapRatio = shared / Math.max(setA.size, setB.size);
          if (overlapRatio >= 0.75) {
            score = Math.round(overlapRatio * 90);
          }
        }
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestMatch = cand;
    }
  }

  if (bestMatch && bestScore >= 80) {
    return {
      student: bestMatch.student,
      confidence: bestScore >= 96 ? "Exact Match" : "Name Variant Match",
      score: bestScore
    };
  }
  return null;
}

function parseUniversalGradeSheetRows(rows, targetTerm, contextTitle) {
  const portalSubjects = adviserSubjects;
  const rosterProfiles = adviserRoster.map(st => ({
    student: st,
    profile: normalizeNameProfile(st.fullName)
  }));

  // Step 1: Detect the best subject header row in top 30 rows
  let bestHeaderRowIdx = -1;
  let bestSubjectCols = []; // [{ colIdx, subject, occurrence }]

  for (let r = 0; r < Math.min(rows.length, 30); r++) {
    const row = rows[r] || [];
    const seenCounts = {};
    const colsFound = [];

    for (let c = 0; c < row.length; c++) {
      const matchedSubj = resolveSubjectAlias(row[c], portalSubjects);
      if (matchedSubj) {
        seenCounts[matchedSubj] = (seenCounts[matchedSubj] || 0) + 1;
        colsFound.push({ colIdx: c, subject: matchedSubj, occurrence: seenCounts[matchedSubj] });
      }
    }

    if (colsFound.length > bestSubjectCols.length) {
      bestSubjectCols = colsFound;
      bestHeaderRowIdx = r;
    }
  }

  // Fallback for Single-Subject Grade Sheets where Subject is in the title & column header is "Grade"/"Rating"
  if (bestSubjectCols.length === 0) {
    let titleSubject = null;
    const titleTokens = [contextTitle, ...rows.slice(0, 8).flat()].join(" ");
    for (const subj of portalSubjects) {
      if (titleTokens.toLowerCase().includes(subj.toLowerCase())) {
        titleSubject = subj;
        break;
      }
    }
    if (!titleSubject) {
      for (let r = 0; r < Math.min(rows.length, 8); r++) {
        for (let c = 0; c < (rows[r] || []).length; c++) {
          const hit = resolveSubjectAlias(rows[r][c], portalSubjects);
          if (hit) { titleSubject = hit; break; }
        }
        if (titleSubject) break;
      }
    }

    if (titleSubject) {
      for (let r = 0; r < Math.min(rows.length, 25); r++) {
        const row = rows[r] || [];
        const gradeCol = row.findIndex(cell => /^(grade|rating|final|score|term\s*[123]|q[123])$/i.test(String(cell || "").trim()));
        if (gradeCol !== -1) {
          bestHeaderRowIdx = r;
          bestSubjectCols = [{ colIdx: gradeCol, subject: titleSubject, occurrence: 1 }];
          break;
        }
      }
    }
  }

  if (bestSubjectCols.length === 0) {
    return {
      matchedSubjects: [],
      rows: [],
      error: "No matching subject columns were detected in the file. Ensure the file contains subject headers matching your grade level."
    };
  }

  // Step 2: If a subject appears multiple times (e.g. Term 1, Term 2, Term 3 blocks), pick the block matching targetTerm
  const targetOccurrence = targetTerm === "term1" ? 1 : targetTerm === "term2" ? 2 : 3;
  const selectedSubjectColMap = {}; // subject -> colIdx
  const aboveHeaderRow = bestHeaderRowIdx > 0 ? (rows[bestHeaderRowIdx - 1] || []) : [];

  portalSubjects.forEach(subj => {
    const candidates = bestSubjectCols.filter(x => x.subject === subj);
    if (candidates.length === 0) return;
    if (candidates.length === 1) {
      selectedSubjectColMap[subj] = candidates[0].colIdx;
      return;
    }

    // Check group banner row right above header
    const termRx = targetTerm === "term1" ? /term\s*1|q1|1st/i
      : targetTerm === "term2" ? /term\s*2|q2|2nd/i
      : /term\s*3|q3|3rd/i;

    let picked = null;
    for (const cand of candidates) {
      for (let lookLeft = cand.colIdx; lookLeft >= Math.max(0, cand.colIdx - 8); lookLeft--) {
        const bannerTxt = String(aboveHeaderRow[lookLeft] || "").trim();
        if (bannerTxt) {
          if (termRx.test(bannerTxt)) picked = cand;
          break;
        }
      }
      if (picked) break;
    }

    if (!picked) {
      picked = candidates.find(c => c.occurrence === targetOccurrence) || candidates[0];
    }
    selectedSubjectColMap[subj] = picked.colIdx;
  });

  const matchedSubjects = portalSubjects.filter(s => selectedSubjectColMap[s] !== undefined);
  const subjectColSet = new Set(Object.values(selectedSubjectColMap));

  // Step 3: Identify Name Column(s) and optional LRN Column
  const headerRow = rows[bestHeaderRowIdx] || [];
  let lrnCol = -1;
  let fullNameCol = -1;
  let lastNameCol = -1;
  let firstNameCol = -1;
  let midNameCol = -1;

  for (let c = 0; c < headerRow.length; c++) {
    if (subjectColSet.has(c)) continue;
    const h = String(headerRow[c] || "").replace(/\s+/g, " ").trim().toLowerCase();
    if (h === "lrn" || h.includes("learner lrn") || h.includes("reference number")) lrnCol = c;
    else if (h.includes("complete name") || h.includes("learner") || h.includes("student") || h === "name" || h.startsWith("name")) {
      fullNameCol = c;
    } else if (h === "last name" || h === "surname") {
      lastNameCol = c;
    } else if (h === "first name" || h === "given name") {
      firstNameCol = c;
    } else if (h.includes("middle")) {
      midNameCol = c;
    }
  }

  // Step 4: Parse every student data row below header row
  const extractedRows = [];
  const skipBannerRx = /^(male|female|male learners|female learners|total|section|general average|prepared by|checked by|approved by)/i;

  for (let r = bestHeaderRowIdx + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    if (!row.some(cell => String(cell || "").trim() !== "")) continue;

    // Extract LRN if present
    let fileLrn = "";
    if (lrnCol !== -1 && row[lrnCol]) {
      const digits = String(row[lrnCol]).replace(/\D/g, "");
      if (/^\d{12}$/.test(digits)) fileLrn = digits;
    } else {
      for (let c = 0; c < row.length; c++) {
        if (subjectColSet.has(c)) continue;
        const digits = String(row[c] || "").replace(/\D/g, "");
        if (/^\d{12}$/.test(digits)) { fileLrn = digits; break; }
      }
    }

    // Extract Student Full Name
    let rawName = "";
    if (fullNameCol !== -1 && String(row[fullNameCol] || "").trim()) {
      rawName = String(row[fullNameCol]).trim();
    } else if (lastNameCol !== -1 && firstNameCol !== -1) {
      const ln = String(row[lastNameCol] || "").trim();
      const fn = String(row[firstNameCol] || "").trim();
      const mn = midNameCol !== -1 ? String(row[midNameCol] || "").trim() : "";
      if (ln || fn) rawName = `${ln}, ${fn}${mn ? " " + mn : ""}`.trim();
    } else {
      // Auto-detect text cell to the left of subject columns that looks like a person's name
      for (let c = 0; c < row.length; c++) {
        if (subjectColSet.has(c)) continue;
        const txt = String(row[c] || "").trim();
        if (txt.length >= 4 && /[a-zA-Z]{2,}/.test(txt) && !/^\d+$/.test(txt) && !/^(male|female|m|f)$/i.test(txt)) {
          rawName = txt;
          break;
        }
      }
    }

    if (!rawName || skipBannerRx.test(rawName) || /^\d+(\.\d+)?$/.test(rawName)) continue;

    // Extract grades for matched subjects
    const gradesBySubject = {};
    let validGradeCount = 0;
    matchedSubjects.forEach(subj => {
      const colIdx = selectedSubjectColMap[subj];
      const rawVal = row[colIdx];
      if (rawVal !== "" && rawVal !== null && rawVal !== undefined) {
        const cleanedNum = Number(String(rawVal).replace(/[^\d.]/g, ""));
        if (!isNaN(cleanedNum) && cleanedNum >= 0 && cleanedNum <= 100 && String(rawVal).trim() !== "") {
          gradesBySubject[subj] = Math.round(cleanedNum);
          validGradeCount++;
        }
      }
    });

    if (validGradeCount === 0) continue;

    // Match by LRN first (if present), otherwise match by Full Name
    let matchResult = null;
    if (fileLrn) {
      const lrnStudent = adviserRoster.find(s => s.lrn === fileLrn);
      if (lrnStudent) {
        matchResult = { student: lrnStudent, confidence: "Exact Match (LRN)", score: 100 };
      }
    }
    if (!matchResult) {
      matchResult = matchStudentInRoster(rawName, rosterProfiles);
    }

    extractedRows.push({
      fileName: rawName,
      matchedLrn: matchResult ? matchResult.student.lrn : "",
      matchedStudentName: matchResult ? matchResult.student.fullName : "",
      confidence: matchResult ? matchResult.confidence : "Unmatched Name",
      gradesBySubject
    });
  }

  return {
    matchedSubjects,
    rows: extractedRows,
    error: extractedRows.length === 0
      ? "Matched subject columns, but no student rows with numeric grades (0–100) were found below the header."
      : null
  };
}

function renderGradesImportPreview(preview) {
  const statusBox = document.getElementById("gradesImportStatus");
  const subjBox = document.getElementById("matchedSubjectsSummary");
  const wrap = document.getElementById("gradesPreviewWrapper");
  const gridBtn = document.getElementById("applyGridOnlyBtn");
  const pubBtn = document.getElementById("confirmGradesImportBtn");

  if (preview.error) {
    statusBox.className = "alert-error";
    statusBox.textContent = preview.error;
    statusBox.classList.remove("hidden");
    subjBox.classList.add("hidden");
    wrap.classList.add("hidden");
    gridBtn.classList.add("hidden");
    pubBtn.classList.add("hidden");
    return;
  }

  const targetTerm = document.getElementById("importTargetTermSelect").value;
  const termLabel = targetTerm.toUpperCase().replace("TERM", "Term ");
  const matchedCount = preview.rows.filter(r => r.matchedLrn !== "").length;

  subjBox.innerHTML =
    `<strong>Target: ${termLabel}</strong> &bull; Matched <strong>${preview.matchedSubjects.length}</strong> subject(s): ` +
    preview.matchedSubjects.map(s => `<span class="subj-chip">${escapeHtml(s)}</span>`).join("");
  subjBox.classList.remove("hidden");

  const sortedRoster = [...adviserRoster].sort((a, b) => a.fullName.localeCompare(b.fullName));
  const rosterOptionsHtml = `<option value="">-- Unmatched (Select Student) --</option>` +
    sortedRoster.map(st => `<option value="${st.lrn}">${escapeHtml(st.fullName)} (${st.lrn})</option>`).join("");

  document.getElementById("gradesPreviewHead").innerHTML = `
    <tr>
      <th style="width:36px;"><input type="checkbox" id="gradesImportSelectAll" checked onchange="toggleAllGradesImportRows(this.checked)" /></th>
      <th>File Student Full Name</th>
      <th>Matched Portal Student</th>
      <th>Match Status</th>
      ${preview.matchedSubjects.map(s => `<th style="text-align:center;">${escapeHtml(s)}</th>`).join("")}
    </tr>
  `;

  document.getElementById("gradesPreviewBody").innerHTML = preview.rows.map((row, idx) => {
    const isMatched = Boolean(row.matchedLrn);
    const badgeClass = isMatched ? "advancing" : "emerging";

    return `
      <tr>
        <td><input type="checkbox" class="grades-import-cb" data-idx="${idx}" ${isMatched ? "checked" : ""} /></td>
        <td><strong>${escapeHtml(row.fileName)}</strong></td>
        <td>
          <select class="student-match-select" data-idx="${idx}" onchange="handleManualStudentMatchChange(${idx}, this.value)">
            ${rosterOptionsHtml}
          </select>
        </td>
        <td><span id="grade-match-badge-${idx}" class="pill ${badgeClass}">${escapeHtml(row.confidence)}</span></td>
        ${preview.matchedSubjects.map(subj => {
          const val = row.gradesBySubject[subj];
          return `<td style="text-align:center;font-weight:700;">${val !== undefined ? val : "—"}</td>`;
        }).join("")}
      </tr>
    `;
  }).join("");

  // Set selected option for each row dropdown
  preview.rows.forEach((row, idx) => {
    const sel = document.querySelector(`.student-match-select[data-idx="${idx}"]`);
    if (sel && row.matchedLrn) sel.value = row.matchedLrn;
  });

  statusBox.className = "alert-success";
  statusBox.textContent = `Ready to import grades for ${matchedCount} of ${preview.rows.length} detected learner(s) into ${termLabel}.`;
  statusBox.classList.remove("hidden");

  wrap.classList.remove("hidden");
  gridBtn.classList.remove("hidden");
  pubBtn.classList.remove("hidden");
}

function handleManualStudentMatchChange(rowIdx, selectedLrn) {
  if (!parsedGradeImportPreview || !parsedGradeImportPreview.rows[rowIdx]) return;
  const row = parsedGradeImportPreview.rows[rowIdx];
  const badge = document.getElementById(`grade-match-badge-${rowIdx}`);
  const cb = document.querySelector(`.grades-import-cb[data-idx="${rowIdx}"]`);

  if (selectedLrn) {
    const st = adviserRoster.find(s => s.lrn === selectedLrn);
    row.matchedLrn = selectedLrn;
    row.matchedStudentName = st ? st.fullName : "";
    row.confidence = "Manual Pair";
    if (badge) { badge.className = "pill benchmarking"; badge.textContent = "Manual Pair"; }
    if (cb) cb.checked = true;
  } else {
    row.matchedLrn = "";
    row.matchedStudentName = "";
    row.confidence = "Unmatched Name";
    if (badge) { badge.className = "pill emerging"; badge.textContent = "Unmatched Name"; }
    if (cb) cb.checked = false;
  }
}

function toggleAllGradesImportRows(checked) {
  document.querySelectorAll(".grades-import-cb").forEach(cb => cb.checked = checked);
}

async function applyImportedGrades(shouldPublishNow) {
  if (!parsedGradeImportPreview) return;

  const targetTerm = document.getElementById("importTargetTermSelect").value;
  const selectedRows = [];
  document.querySelectorAll(".grades-import-cb:checked").forEach(cb => {
    const row = parsedGradeImportPreview.rows[Number(cb.dataset.idx)];
    if (row && row.matchedLrn) selectedRows.push(row);
  });

  const statusBox = document.getElementById("gradesImportStatus");
  if (selectedRows.length === 0) {
    statusBox.className = "alert-error";
    statusBox.textContent = "Please select at least one matched student row to import.";
    statusBox.classList.remove("hidden");
    return;
  }

  let cellsApplied = 0;
  selectedRows.forEach(row => {
    Object.entries(row.gradesBySubject).forEach(([subj, score]) => {
      const key = `${row.matchedLrn}|${subj.toLowerCase()}`;
      if (!pendingEdits[key]) {
        const existing = adviserRecords.find(
          r => r.lrn === row.matchedLrn && r.subject.toLowerCase() === subj.toLowerCase()
        );
        pendingEdits[key] = {
          rowIndex: existing ? existing.rowIndex : 0,
          lrn: row.matchedLrn,
          subject: subj,
          term1: existing ? existing.term1 : "",
          term2: existing ? existing.term2 : "",
          term3: existing ? existing.term3 : ""
        };
      }
      pendingEdits[key][targetTerm] = score;
      cellsApplied++;
    });
  });

  persistLocalDraft();
  closeGradesImportModal();

  // Switch active term tab to the imported term so the teacher immediately sees the reflected grades
  activeAdviserTerm = targetTerm;
  document.querySelectorAll("#adviserDashboard .tab-btn").forEach(b => {
    b.classList.toggle("active", b.dataset.term === targetTerm);
  });
  updateConsolidatedHeaderTitle();
  renderConsolidatedMatrix();

  if (shouldPublishNow) {
    await saveAdviserGrades();
  } else {
    const termLabel = targetTerm.toUpperCase().replace("TERM", "Term ");
    showAdviserAlert(
      `Loaded ${cellsApplied} grade(s) for ${selectedRows.length} learner(s) into ${termLabel}. Review highlighted cells and click "Save & Publish Grades".`,
      "alert-success"
    );
  }
}

/* =========================================================
   BULK SECTION LOGIN SLIPS SELECTOR (8 PER A4 BOND PAPER)
   ========================================================= */
function openBulkSlipsSelectorModal() {
  if (!adviserRoster || adviserRoster.length === 0) {
    showAdviserAlert("No enrolled learners in your section yet. Import SF1 or add learners first.", "alert-error");
    return;
  }

  const sortedRoster = [...adviserRoster].sort((a, b) => {
    const rA = (a.sex || "").toLowerCase() === "male" ? 0 : 1;
    const rB = (b.sex || "").toLowerCase() === "male" ? 0 : 1;
    if (rA !== rB) return rA - rB;
    return a.fullName.localeCompare(b.fullName);
  });

  const pagesNeeded = Math.ceil(sortedRoster.length / 8);
  document.getElementById("bulkSlipsSummarySubtitle").innerHTML =
    `<strong>${sortedRoster.length}</strong> enrolled learners in <strong>${escapeHtml(currentAdviserMeta.gradeLevel)} - ${escapeHtml(currentAdviserMeta.section)}</strong> ` +
    `(Maximized at <strong>8 slips per A4 bond paper</strong> = <strong>${pagesNeeded} A4 sheet${pagesNeeded > 1 ? "s" : ""}</strong>).`;

  const tbody = document.getElementById("bulkSlipsSelectBody");
  tbody.innerHTML = sortedRoster.map((st, idx) => `
    <tr>
      <td><input type="checkbox" class="bulk-slip-cb" data-lrn="${st.lrn}" checked /></td>
      <td>${idx + 1}</td>
      <td style="font-family:monospace;">${st.lrn}</td>
      <td><strong>${escapeHtml(st.fullName)}</strong></td>
      <td>${escapeHtml(st.sex || "Male")}</td>
    </tr>
  `).join("");

  document.getElementById("bulkSlipsSelectAll").checked = true;
  document.getElementById("bulkSlipsStatus").classList.add("hidden");
  document.getElementById("bulkSlipsSelectModal").classList.remove("hidden");
}

function closeBulkSlipsSelectorModal() {
  document.getElementById("bulkSlipsSelectModal").classList.add("hidden");
}

function toggleAllBulkSlipRows(checked) {
  document.querySelectorAll(".bulk-slip-cb").forEach(cb => cb.checked = checked);
}

async function confirmBulkGenerateSlips() {
  const selectedLrns = [];
  document.querySelectorAll(".bulk-slip-cb:checked").forEach(cb => {
    selectedLrns.push(cb.dataset.lrn);
  });

  const statusBox = document.getElementById("bulkSlipsStatus");
  if (selectedLrns.length === 0) {
    statusBox.className = "alert-error";
    statusBox.textContent = "Please select at least one learner to generate login slips.";
    return;
  }

  const confirmed = confirm(
    `Generate fresh temporary passwords and 8-per-A4 login slips for ${selectedLrns.length} selected learner(s)?\n\n` +
    `Their old passwords will be replaced with new encrypted passwords.`
  );
  if (!confirmed) return;

  const btn = document.getElementById("confirmBulkSlipsBtn");
  btn.disabled = true;
  btn.textContent = `Generating ${selectedLrns.length} Slips...`;
  statusBox.classList.add("hidden");

  try {
    const result = await postAuthenticatedAPI({
      action: "bulkResetSectionPasswords",
      lrns: selectedLrns
    });

    if (result.status === "success" && Array.isArray(result.issuedCredentials)) {
      closeBulkSlipsSelectorModal();
      const totalPages = Math.ceil(result.issuedCredentials.length / 8);
      openLoginSlipsModal(
        result.issuedCredentials,
        `Bulk Learner Login Slips (${result.issuedCredentials.length} Learners • ${totalPages} A4 Sheet${totalPages > 1 ? "s" : ""})`,
        "Maximized at 8 cut-out slips per A4 bond paper (2 columns × 4 rows). Download the A4 Print File, Excel workbook, or Print directly."
      );
    } else {
      statusBox.className = "alert-error";
      statusBox.textContent = result.message || "Unable to generate login slips.";
    }
  } catch (err) {
    if (err.message !== "SESSION_EXPIRED") {
      statusBox.className = "alert-error";
      statusBox.textContent = "Network error while generating bulk login slips.";
    }
  } finally {
    btn.disabled = false;
    btn.textContent = "Generate & Open 8-Per-A4 Slips";
  }
}

/* =========================================================
   EDIT STUDENT, RESET PASSWORD & DELETE STUDENT
   ========================================================= */
function openEditStudentModal(lrn) {
  const student = adviserRoster.find(s => s.lrn === lrn);
  if (!student) return;

  lastResetCredObj = null;
  lastResetCredText = "";

  document.getElementById("editSectionLabel").textContent =
    `${currentAdviserMeta.gradeLevel} - ${currentAdviserMeta.section}`;
  document.getElementById("editOldLrn").value = student.lrn;
  document.getElementById("editNewLrn").value = student.lrn;
  document.getElementById("editFullName").value = student.fullName;
  document.getElementById("editSex").value = student.sex || "Male";
  document.getElementById("editResetCustomPwd").value = "";
  document.getElementById("editStatusMsg").classList.add("hidden");
  document.getElementById("editCredBox").classList.add("hidden");
  document.getElementById("editStudentModal").classList.remove("hidden");
}

function closeEditStudentModal() {
  document.getElementById("editStudentModal").classList.add("hidden");
}

document.getElementById("editStudentForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const oldLrn = document.getElementById("editOldLrn").value.trim();
  const newLrn = document.getElementById("editNewLrn").value.trim();
  const fullName = cleanLearnerName(document.getElementById("editFullName").value);
  const sex = document.getElementById("editSex").value;

  const statusBox = document.getElementById("editStatusMsg");
  const btn = document.getElementById("editSubmitBtn");
  btn.disabled = true;
  btn.textContent = "Saving...";

  try {
    const result = await postAuthenticatedAPI({
      action: "editStudent",
      oldLrn,
      newLrn,
      fullName,
      sex
    });
    if (result.status === "success") {
      closeEditStudentModal();
      renderAdviserDashboard({
        adviser: currentAdviserMeta,
        roster: result.roster,
        records: result.records,
        defaultSubjects: result.defaultSubjects
      });
      showAdviserAlert(result.message, "alert-success");
    } else {
      statusBox.className = "alert-error";
      statusBox.textContent = result.message;
    }
  } catch (err) {
    if (err.message !== "SESSION_EXPIRED") {
      statusBox.className = "alert-error";
      statusBox.textContent = "Network error while updating learner.";
    }
  } finally {
    btn.disabled = false;
    btn.textContent = "Save Learner Details";
  }
});

async function handleResetStudentPasswordClick() {
  const targetLrn = document.getElementById("editOldLrn").value.trim();
  const studentName = document.getElementById("editFullName").value.trim();
  const customPassword = document.getElementById("editResetCustomPwd").value.trim();

  if (customPassword !== "" && customPassword.length < 8) {
    alert("Custom temporary password must be at least 8 characters long.");
    return;
  }

  const confirmed = confirm(
    `Reset portal password for "${studentName}" (LRN: ${targetLrn})?\n\nTheir previous password will stop working immediately.`
  );
  if (!confirmed) return;

  const btn = document.getElementById("resetStudentPwdBtn");
  const credBox = document.getElementById("editCredBox");
  const credText = document.getElementById("editCredDetailsText");
  const statusBox = document.getElementById("editStatusMsg");

  btn.disabled = true;
  btn.textContent = "Resetting...";
  statusBox.classList.add("hidden");

  try {
    const result = await postAuthenticatedAPI({
      action: "resetStudentPassword",
      lrn: targetLrn,
      customPassword
    });

    if (result.status === "success") {
      const c = result.credentials;
      lastResetCredObj = c;
      lastResetCredText =
        `BSAP Password Reset Slip - ${c.fullName}\n` +
        `Grade & Section: ${c.gradeLevel} - ${c.section}\n` +
        `LRN: ${c.lrn}\n` +
        `New Temporary Password: ${c.password}\n` +
        `Portal: ${window.location.origin}${window.location.pathname}`;

      credText.innerHTML =
        `<strong>${escapeHtml(c.fullName)}</strong><br>` +
        `LRN: <code>${c.lrn}</code> &bull; New Password: <code>${escapeHtml(c.password)}</code>`;
      credBox.classList.remove("hidden");
      document.getElementById("editResetCustomPwd").value = "";
    } else {
      statusBox.className = "alert-error";
      statusBox.textContent = result.message;
    }
  } catch (err) {
    if (err.message !== "SESSION_EXPIRED") {
      statusBox.className = "alert-error";
      statusBox.textContent = "Network error while resetting student password.";
    }
  } finally {
    btn.disabled = false;
    btn.textContent = "Reset Password";
  }
}

function copyResetStudentCredentials() {
  if (!lastResetCredText) return;
  navigator.clipboard.writeText(lastResetCredText).then(() => {
    const btns = document.querySelectorAll("#editCredBox .btn-copy");
    if (btns[0]) {
      btns[0].textContent = "Copied!";
      setTimeout(() => (btns[0].textContent = "Copy Slip"), 1800);
    }
  });
}

function printSingleResetSlip() {
  if (!lastResetCredObj) return;
  closeEditStudentModal();
  openLoginSlipsModal(
    [lastResetCredObj],
    "Learner Password Reset Slip",
    "Print or hand this slip to the learner. Advise them to change their password upon signing in."
  );
  setTimeout(() => printLoginSlips(), 200);
}

async function confirmDeleteStudent(lrn) {
  const student = adviserRoster.find(s => s.lrn === lrn);
  if (!student) return;

  const ok = confirm(
    `Delete learner "${student.fullName}" (LRN: ${student.lrn}) from ${currentAdviserMeta.gradeLevel} - ${currentAdviserMeta.section}?\n\nThis will also remove their grade records in this section.`
  );
  if (!ok) return;

  showAdviserAlert(`Deleting ${student.fullName}...`, "alert-success");

  try {
    const result = await postAuthenticatedAPI({
      action: "deleteStudent",
      lrn
    });
    if (result.status === "success") {
      renderAdviserDashboard({
        adviser: currentAdviserMeta,
        roster: result.roster,
        records: result.records,
        defaultSubjects: result.defaultSubjects
      });
      showAdviserAlert(result.message, "alert-success");
    } else {
      showAdviserAlert(result.message, "alert-error");
    }
  } catch (err) {
    if (err.message !== "SESSION_EXPIRED") {
      showAdviserAlert("Network error while deleting learner.", "alert-error");
    }
  }
}

/* =========================================================
   SCHOOL FORM 1 (SF1) EXCEL / CSV IMPORTER & LOGIN SLIPS
   ========================================================= */
function cleanLearnerName(raw) {
  let s = String(raw || "").replace(/\s+/g, " ").trim().toUpperCase();
  if (!s) return "";

  let parts = s.split(",").map(p => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const firstSurname = parts[0];
    if (parts.length > 3 && parts[3].indexOf(firstSurname) === 0) {
      parts = parts.slice(0, 3);
    }
    if (parts.length === 2) {
      s = parts[0] + ", " + parts[1];
    } else {
      s = parts[0] + ", " + parts.slice(1).join(" ");
    }
  }
  return s.replace(/\s+/g, " ").trim();
}

function handleSF1FileSelected(event) {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function (e) {
    try {
      const data = new Uint8Array(e.target.result);
      const workbook = XLSX.read(data, { type: "array" });
      const candidates = extractLearnersFromSF1Workbook(workbook);

      if (candidates.length === 0) {
        showAdviserAlert("Could not detect 12-digit LRNs and Learner Names in the selected file.", "alert-error");
        return;
      }

      parsedSF1Candidates = candidates;
      openSF1PreviewModal(candidates);
    } catch (err) {
      showAdviserAlert("Error reading SF1 spreadsheet: " + err.message, "alert-error");
    } finally {
      event.target.value = "";
    }
  };
  reader.readAsArrayBuffer(file);
}

function extractLearnersFromSF1Workbook(workbook) {
  const existingMap = {};
  adviserRoster.forEach(r => { existingMap[r.lrn] = r; });

  const found = [];
  const seenInFile = new Set();

  workbook.SheetNames.forEach(sheetName => {
    const ws = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });

    let lrnCol = -1;
    let fullNameCol = -1;
    let lastNameCol = -1;
    let firstNameCol = -1;
    let midNameCol = -1;
    let sexCol = -1;
    let currentSectionSex = "Male";

    for (let r = 0; r < Math.min(rows.length, 30); r++) {
      const rowStrs = rows[r].map(c => String(c || "").replace(/\s+/g, " ").trim().toLowerCase());
      const foundLrnIdx = rowStrs.findIndex(h => h === "lrn" || h.includes("learner lrn") || h.includes("reference number"));
      if (foundLrnIdx !== -1) {
        lrnCol = foundLrnIdx;

        fullNameCol = rowStrs.findIndex((h, idx) =>
          idx !== lrnCol && (
            h.includes("complete name") ||
            h.includes("learner's name") ||
            h === "name" ||
            h.startsWith("name (") ||
            h.startsWith("name(") ||
            (h.includes("last name") && h.includes("first name"))
          )
        );

        if (fullNameCol === -1) {
          lastNameCol = rowStrs.findIndex((h, idx) => idx !== lrnCol && (h === "last name" || h === "surname"));
          firstNameCol = rowStrs.findIndex((h, idx) => idx !== lrnCol && idx !== lastNameCol && (h === "first name" || h === "given name"));
          midNameCol = rowStrs.findIndex((h, idx) => idx !== lrnCol && idx !== lastNameCol && idx !== firstNameCol && h.includes("middle"));
        }

        sexCol = rowStrs.findIndex((h, idx) =>
          idx !== lrnCol && (
            h === "sex" ||
            h.startsWith("sex ") ||
            h.startsWith("sex(") ||
            h.includes("m/f") ||
            h === "gender"
          )
        );
        break;
      }
    }

    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const cellsUpper = row.map(c => String(c || "").replace(/\s+/g, " ").trim().toUpperCase());
      const joinedText = cellsUpper.filter(Boolean).join(" ");

      if (joinedText.includes("TOTAL MALE")) {
        currentSectionSex = "Female";
        continue;
      }
      if (joinedText.includes("TOTAL FEMALE") || joinedText.includes("COMBINED")) {
        continue;
      }

      const hasLrnOnRow = cellsUpper.some(c => /^\d{12}$/.test(c.replace(/\D/g, "")));
      if (!hasLrnOnRow) {
        if (cellsUpper.some(c => c === "FEMALE" || c === "FEMALE LEARNERS" || c === "GIRLS" || c.startsWith("FEMALE LEARNERS"))) {
          currentSectionSex = "Female";
          continue;
        }
        if (cellsUpper.some(c => c === "MALE" || c === "MALE LEARNERS" || c === "BOYS" || c.startsWith("MALE LEARNERS"))) {
          currentSectionSex = "Male";
          continue;
        }
      }

      let lrnVal = "";
      let detectedLrnCol = lrnCol;
      if (lrnCol !== -1 && lrnCol < row.length) {
        const digits = String(row[lrnCol] || "").replace(/\D/g, "");
        if (/^\d{12}$/.test(digits)) lrnVal = digits;
      } else {
        for (let c = 0; c < row.length; c++) {
          const digits = String(row[c] || "").replace(/\D/g, "");
          if (/^\d{12}$/.test(digits)) {
            lrnVal = digits;
            detectedLrnCol = c;
            break;
          }
        }
      }

      if (!lrnVal || seenInFile.has(lrnVal)) continue;

      let rawFullName = "";
      let nameEndCol = detectedLrnCol;
      if (fullNameCol !== -1 && fullNameCol < row.length && String(row[fullNameCol] || "").trim()) {
        rawFullName = String(row[fullNameCol]).trim();
        nameEndCol = fullNameCol;
      } else if (lastNameCol !== -1 && firstNameCol !== -1 && lastNameCol !== firstNameCol) {
        const ln = String(row[lastNameCol] || "").trim();
        const fn = String(row[firstNameCol] || "").trim();
        const mn = (midNameCol !== -1 && midNameCol !== lastNameCol && midNameCol !== firstNameCol)
          ? String(row[midNameCol] || "").trim()
          : "";
        if (ln || fn) rawFullName = `${ln}, ${fn}${mn ? " " + mn : ""}`.trim();
        nameEndCol = Math.max(lastNameCol, firstNameCol, midNameCol);
      } else if (detectedLrnCol !== -1) {
        for (let c = detectedLrnCol + 1; c < row.length; c++) {
          const cellTxt = String(row[c] || "").trim();
          if (cellTxt.length >= 3 && !/^\d+$/.test(cellTxt)) {
            rawFullName = cellTxt;
            nameEndCol = c;
            break;
          }
        }
      }

      const cleanName = cleanLearnerName(rawFullName);
      if (!cleanName || cleanName.length < 3 || /^\d+$/.test(cleanName)) continue;

      let sex = null;
      if (sexCol !== -1 && sexCol < row.length) {
        const rawS = String(row[sexCol] || "").trim().toUpperCase();
        if (rawS === "F" || rawS === "FEMALE") sex = "Female";
        else if (rawS === "M" || rawS === "MALE") sex = "Male";
      }

      if (!sex) {
        for (let c = nameEndCol + 1; c < Math.min(row.length, nameEndCol + 6); c++) {
          const tok = String(row[c] || "").trim().toUpperCase();
          if (tok === "F" || tok === "FEMALE") {
            sex = "Female";
            break;
          } else if (tok === "M" || tok === "MALE") {
            sex = "Male";
            break;
          }
        }
      }

      if (!sex) {
        sex = currentSectionSex;
      }

      const existingStudent = existingMap[lrnVal];
      const alreadyEnrolled = Boolean(existingStudent);
      const sexChanged = alreadyEnrolled && (existingStudent.sex || "").toLowerCase() !== sex.toLowerCase();

      seenInFile.add(lrnVal);
      found.push({
        lrn: lrnVal,
        fullName: cleanName,
        sex,
        alreadyEnrolled,
        sexChanged
      });
    }
  });

  return found;
}

function openSF1PreviewModal(candidates) {
  const modal = document.getElementById("sf1ImportModal");
  const tbody = document.getElementById("sf1PreviewBody");
  const statusBox = document.getElementById("sf1ImportStatus");
  statusBox.classList.add("hidden");

  const updatePreviewCounts = () => {
    const newCount = candidates.filter(c => !c.alreadyEnrolled).length;
    const sexFixCount = candidates.filter(c => c.sexChanged).length;
    const maleCount = candidates.filter(c => c.sex === "Male").length;
    const femaleCount = candidates.filter(c => c.sex === "Female").length;

    document.getElementById("sf1SummarySubtitle").innerHTML =
      `Detected <strong>${candidates.length}</strong> learners (<strong>${maleCount} Male</strong>, <strong>${femaleCount} Female</strong>) — ` +
      `<strong>${newCount}</strong> new` +
      (sexFixCount > 0 ? `, <strong>${sexFixCount}</strong> sex update(s) ready` : "") +
      ` for <strong>${escapeHtml(currentAdviserMeta.gradeLevel)} - ${escapeHtml(currentAdviserMeta.section)}</strong>.`;
  };

  updatePreviewCounts();

  tbody.innerHTML = candidates.map((c, idx) => {
    const shouldCheck = !c.alreadyEnrolled || c.sexChanged;
    let statusBadge = '<span class="pill advancing">Ready to Import</span>';
    if (c.sexChanged) {
      statusBadge = '<span class="pill benchmarking">Update Sex</span>';
    } else if (c.alreadyEnrolled) {
      statusBadge = '<span class="pill connecting">Already Enrolled</span>';
    }

    return `
      <tr>
        <td><input type="checkbox" class="sf1-row-cb" data-idx="${idx}" ${shouldCheck ? "checked" : ""} /></td>
        <td>${idx + 1}</td>
        <td style="font-family:monospace;">${c.lrn}</td>
        <td><strong>${escapeHtml(c.fullName)}</strong></td>
        <td>
          <select class="sf1-sex-select" data-idx="${idx}" style="padding:2px 6px;font-size:12px;">
            <option value="Male" ${c.sex === "Male" ? "selected" : ""}>Male</option>
            <option value="Female" ${c.sex === "Female" ? "selected" : ""}>Female</option>
          </select>
        </td>
        <td>${statusBadge}</td>
      </tr>
    `;
  }).join("");

  tbody.querySelectorAll(".sf1-sex-select").forEach(sel => {
    sel.addEventListener("change", (e) => {
      const i = Number(e.target.dataset.idx);
      parsedSF1Candidates[i].sex = e.target.value;
      const cb = tbody.querySelector(`.sf1-row-cb[data-idx="${i}"]`);
      if (cb) cb.checked = true;
      updatePreviewCounts();
    });
  });

  modal.classList.remove("hidden");
}

function toggleAllSF1Rows(checked) {
  document.querySelectorAll(".sf1-row-cb").forEach(cb => cb.checked = checked);
}

function closeSF1Modal() {
  document.getElementById("sf1ImportModal").classList.add("hidden");
}

async function confirmSF1Import() {
  const selected = [];
  document.querySelectorAll(".sf1-row-cb:checked").forEach(cb => {
    selected.push(parsedSF1Candidates[Number(cb.dataset.idx)]);
  });

  const statusBox = document.getElementById("sf1ImportStatus");
  if (selected.length === 0) {
    statusBox.className = "alert-error";
    statusBox.textContent = "Please select at least one learner row to import or update.";
    return;
  }

  const btn = document.getElementById("confirmSF1Btn");
  btn.disabled = true;
  btn.textContent = `Processing ${selected.length} Learners...`;

  try {
    const result = await postAuthenticatedAPI({
      action: "bulkImportStudents",
      learners: selected,
      schoolYear: "2026-2027"
    });

    if (result.status === "success") {
      closeSF1Modal();
      renderAdviserDashboard({
        adviser: currentAdviserMeta,
        roster: result.roster,
        records: result.records,
        defaultSubjects: result.defaultSubjects
      });
      showAdviserAlert(result.message, "alert-success");

      if (Array.isArray(result.issuedCredentials) && result.issuedCredentials.length > 0) {
        const totalPages = Math.ceil(result.issuedCredentials.length / 8);
        openLoginSlipsModal(
          result.issuedCredentials,
          `SF1 Learner Login Slips (${result.issuedCredentials.length} New • ${totalPages} A4 Sheet${totalPages > 1 ? "s" : ""})`,
          "Maximized at 8 cut-out slips per A4 bond paper (2 columns × 4 rows). Download or print before closing."
        );
      }
    } else {
      statusBox.className = "alert-error";
      statusBox.textContent = result.message;
    }
  } catch (err) {
    if (err.message !== "SESSION_EXPIRED") {
      statusBox.className = "alert-error";
      statusBox.textContent = "Network error during SF1 import.";
    }
  } finally {
    btn.disabled = false;
    btn.textContent = "Import Selected Learners";
  }
}

/* =========================================================
   8-PER-A4 PRINTABLE & DOWNLOADABLE LOGIN SLIPS MODAL LOGIC
   ========================================================= */
function openLoginSlipsModal(slipsList, titleText, subtitleText) {
  latestIssuedSlips = slipsList || [];
  if (latestIssuedSlips.length === 0) return;

  document.getElementById("slipsModalTitle").textContent = titleText;
  document.getElementById("slipsModalSubtitle").textContent = subtitleText;

  const portalUrl = `${window.location.origin}${window.location.pathname}`;
  const container = document.getElementById("printableSlipsContainer");
  const SLIPS_PER_A4 = 8;
  const totalPages = Math.ceil(latestIssuedSlips.length / SLIPS_PER_A4);

  let pagesHtml = "";
  for (let p = 0; p < totalPages; p++) {
    const chunk = latestIssuedSlips.slice(p * SLIPS_PER_A4, (p + 1) * SLIPS_PER_A4);
    const startNum = p * SLIPS_PER_A4 + 1;
    const endNum = p * SLIPS_PER_A4 + chunk.length;

    const cardsHtml = chunk.map((item, idx) => `
      <div class="login-slip-card">
        <div>
          <div class="slip-top-bar">
            <span>BINOWANG NATIONAL HIGH SCHOOL &bull; BSAP</span>
            <span class="slip-cut-icon">&#9986; #${startNum + idx}</span>
          </div>
          <div class="slip-title">Learner Portal Login Slip (${escapeHtml(item.gradeLevel)} - ${escapeHtml(item.section)})</div>
          <div class="slip-row">Learner: <strong>${escapeHtml(item.fullName)}</strong></div>
          <div class="slip-row">LRN (Username): <span class="slip-code">${escapeHtml(item.lrn)}</span></div>
          <div class="slip-row">Temp Password: <span class="slip-code">${escapeHtml(item.password)}</span></div>
        </div>
        <div class="slip-foot">Portal: ${escapeHtml(portalUrl)} &bull; Change password after signing in.</div>
      </div>
    `).join("");

    pagesHtml += `
      <div class="a4-page-sheet">
        <div class="a4-page-badge no-print">A4 Bond Paper ${p + 1} of ${totalPages} (Slips ${startNum}–${endNum} • 2&times;4 Layout)</div>
        <div class="login-slips-grid">${cardsHtml}</div>
      </div>
    `;
  }

  container.innerHTML = pagesHtml;
  document.getElementById("sf1CredentialsModal").classList.remove("hidden");
}

function closeSF1CredentialsModal() {
  document.getElementById("sf1CredentialsModal").classList.add("hidden");
  latestIssuedSlips = [];
}

function copyAllSF1Credentials() {
  if (!latestIssuedSlips.length) return;
  const portalUrl = `${window.location.origin}${window.location.pathname}`;
  const text = latestIssuedSlips.map((c, i) =>
    `${i + 1}. ${c.fullName} | ${c.gradeLevel} - ${c.section} | LRN: ${c.lrn} | Password: ${c.password}`
  ).join("\n") + `\n\nPortal URL: ${portalUrl}`;

  navigator.clipboard.writeText(text).then(() => {
    const btns = document.querySelectorAll(".slips-toolbar .btn-secondary");
    if (btns[0]) {
      btns[0].textContent = "Copied!";
      setTimeout(() => (btns[0].textContent = "Copy All"), 1800);
    }
  });
}

function downloadA4PrintableHTML() {
  if (!latestIssuedSlips.length) return;
  const portalUrl = `${window.location.origin}${window.location.pathname}`;
  const gradeLabel = latestIssuedSlips[0].gradeLevel || "";
  const secLabel = latestIssuedSlips[0].section || "Section";
  const SLIPS_PER_A4 = 8;
  const totalPages = Math.ceil(latestIssuedSlips.length / SLIPS_PER_A4);

  let sheetsMarkup = "";
  for (let p = 0; p < totalPages; p++) {
    const chunk = latestIssuedSlips.slice(p * SLIPS_PER_A4, (p + 1) * SLIPS_PER_A4);
    const startNum = p * SLIPS_PER_A4 + 1;
    const cards = chunk.map((item, idx) => `
      <div class="slip">
        <div>
          <div class="top"><span>BINOWANG NATIONAL HIGH SCHOOL &bull; BSAP</span><span>&#9986; #${startNum + idx}</span></div>
          <div class="sub">Learner Portal Login Slip (${escapeHtml(item.gradeLevel)} - ${escapeHtml(item.section)})</div>
          <div class="row">Learner: <strong>${escapeHtml(item.fullName)}</strong></div>
          <div class="row">LRN (Username): <span class="code">${escapeHtml(item.lrn)}</span></div>
          <div class="row">Temp Password: <span class="code">${escapeHtml(item.password)}</span></div>
        </div>
        <div class="foot">Portal: ${escapeHtml(portalUrl)} &bull; Please change your password after signing in.</div>
      </div>
    `).join("");

    sheetsMarkup += `<section class="a4-sheet"><div class="grid">${cards}</div></section>`;
  }

  const standaloneHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>BSAP A4 Login Slips - ${escapeHtml(gradeLabel)} ${escapeHtml(secLabel)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; font-family: Arial, Helvetica, sans-serif; }
  body { background: #e2e8f0; color: #0f172a; }
  .toolbar {
    background: #1e3a8a; color: #fff; padding: 12px 20px;
    display: flex; justify-content: space-between; align-items: center;
    position: sticky; top: 0; z-index: 10;
  }
  .toolbar button {
    background: #facc15; color: #1e3a8a; border: none; padding: 8px 16px;
    border-radius: 6px; font-weight: 800; cursor: pointer; font-size: 13px;
  }
  .a4-sheet {
    width: 210mm; min-height: 297mm; padding: 8mm; margin: 12px auto;
    background: #fff; box-shadow: 0 4px 12px rgba(0,0,0,0.15);
    page-break-after: always; break-after: page;
  }
  .a4-sheet:last-child { page-break-after: auto; break-after: auto; }
  .grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 4mm;
  }
  .slip {
    height: 66mm;
    border: 1.2pt dashed #334155;
    border-radius: 4px;
    padding: 3.5mm 4.5mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    break-inside: avoid;
  }
  .top { display: flex; justify-content: space-between; font-size: 7.5pt; font-weight: 800; color: #1e3a8a; }
  .sub { font-size: 8.5pt; font-weight: 700; border-bottom: 1px solid #cbd5e1; padding-bottom: 2px; margin: 2px 0 4px; }
  .row { font-size: 9pt; margin-bottom: 3px; }
  .code { font-family: monospace; font-size: 10pt; font-weight: 800; background: #f1f5f9; padding: 1px 5px; border: 1px solid #94a3b8; border-radius: 3px; }
  .foot { font-size: 7pt; color: #475569; border-top: 1px dotted #94a3b8; padding-top: 2px; word-break: break-all; }
  @page { size: A4 portrait; margin: 8mm; }
  @media print {
    body { background: #fff; }
    .toolbar { display: none !important; }
    .a4-sheet { width: auto; min-height: auto; padding: 0; margin: 0; box-shadow: none; }
  }
</style>
</head>
<body>
  <div class="toolbar">
    <div><strong>BSAP 8-Per-A4 Cut-Out Login Slips</strong> &mdash; ${escapeHtml(gradeLabel)} - ${escapeHtml(secLabel)} (${latestIssuedSlips.length} Learners / ${totalPages} A4 Page${totalPages > 1 ? "s" : ""})</div>
    <button onclick="window.print()">Print 8-Per-A4 Bond Paper</button>
  </div>
  ${sheetsMarkup}
</body>
</html>`;

  const blob = new Blob([standaloneHtml], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `BSAP_8PerA4_Login_Slips_${secLabel.replace(/\s+/g, "_")}_2026.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function downloadSF1CredentialsExcel() {
  if (!latestIssuedSlips.length) return;
  const portalUrl = `${window.location.origin}${window.location.pathname}`;
  const secName = (latestIssuedSlips[0].section || "Section").replace(/\s+/g, "_");

  const gridAoa = [];
  const rowBreaks = [];
  const rowsPerSlip = 6;

  for (let i = 0; i < latestIssuedSlips.length; i += 2) {
    const left = latestIssuedSlips[i];
    const right = latestIssuedSlips[i + 1] || null;

    gridAoa.push([
      `BINOWANG NHS • BSAP LOGIN SLIP #${i + 1}`,
      "",
      right ? `BINOWANG NHS • BSAP LOGIN SLIP #${i + 2}` : ""
    ]);
    gridAoa.push([
      `Learner: ${left.fullName}`,
      "",
      right ? `Learner: ${right.fullName}` : ""
    ]);
    gridAoa.push([
      `Grade & Section: ${left.gradeLevel} - ${left.section}`,
      "",
      right ? `Grade & Section: ${right.gradeLevel} - ${right.section}` : ""
    ]);
    gridAoa.push([
      `LRN: ${left.lrn}   |   Password: ${left.password}`,
      "",
      right ? `LRN: ${right.lrn}   |   Password: ${right.password}` : ""
    ]);
    gridAoa.push([
      `Portal: ${portalUrl}`,
      "",
      right ? `Portal: ${portalUrl}` : ""
    ]);
    gridAoa.push(["", "", ""]);

    const pairIndex = (i / 2) + 1;
    if (pairIndex % 4 === 0 && i + 2 < latestIssuedSlips.length) {
      rowBreaks.push({ r: pairIndex * rowsPerSlip - 1 });
    }
  }

  const ws8Up = XLSX.utils.aoa_to_sheet(gridAoa);
  ws8Up["!cols"] = [{ wch: 46 }, { wch: 3 }, { wch: 46 }];
  if (rowBreaks.length > 0) {
    ws8Up["!rows"] = [];
    rowBreaks.forEach(b => {
      ws8Up["!rows"][b.r] = { hpt: 14 };
    });
  }

  const listAoa = [
    ["BINOWANG NATIONAL HIGH SCHOOL — BSAP LEARNER LOGIN CREDENTIALS"],
    ["CONFIDENTIAL: Distribute individual slips to learners only. Passwords are encrypted in the database."],
    [],
    ["No.", "Grade Level", "Section", "Sex", "Learner LRN", "Learner Complete Name", "Temporary Password", "Portal URL"]
  ];

  latestIssuedSlips.forEach((c, idx) => {
    listAoa.push([idx + 1, c.gradeLevel, c.section, c.sex || "", c.lrn, c.fullName, c.password, portalUrl]);
  });

  const wsList = XLSX.utils.aoa_to_sheet(listAoa);
  wsList["!cols"] = [
    { wch: 6 }, { wch: 12 }, { wch: 14 }, { wch: 9 },
    { wch: 16 }, { wch: 30 }, { wch: 18 }, { wch: 38 }
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws8Up, "A4_8Up_Print_Slips");
  XLSX.utils.book_append_sheet(wb, wsList, "Master_Credentials_List");
  XLSX.writeFile(wb, `BSAP_8PerA4_Login_Slips_${secName}_2026.xlsx`);
}

function printLoginSlips() {
  document.body.classList.add("printing-slips");
  window.print();
  setTimeout(() => {
    document.body.classList.remove("printing-slips");
  }, 500);
}

/* =========================================================
   EXPORT CONSOLIDATED EXCEL (.XLSX)
   ========================================================= */
function exportConsolidatedExcel() {
  if (!currentAdviserMeta) return;
  const wb = XLSX.utils.book_new();
  const sy = adviserRoster[0]?.schoolYear || "2026-2027";
  const secTitle = `${currentAdviserMeta.gradeLevel} - ${currentAdviserMeta.section.toUpperCase()}`;

  const recMap = {};
  adviserRecords.forEach(r => {
    recMap[`${r.lrn}|${r.subject.toLowerCase()}`] = r;
  });

  const males = adviserRoster.filter(s => (s.sex || "").toLowerCase() === "male").sort((a, b) => a.fullName.localeCompare(b.fullName));
  const females = adviserRoster.filter(s => (s.sex || "").toLowerCase() !== "male").sort((a, b) => a.fullName.localeCompare(b.fullName));

  const buildSheetForMode = (modeKey, modeLabel) => {
    const aoa = [
      ["BINOWANG NATIONAL HIGH SCHOOL"],
      [`CONSOLIDATED SUMMARY OF GRADES — ${modeLabel} — S.Y. ${sy}`],
      [`Grade & Section: ${secTitle} | Adviser: ${currentAdviserMeta.fullName.toUpperCase()}`],
      [],
      ["No.", "Learner LRN", "Learner Complete Name", ...adviserSubjects, "General Average", "Descriptor"]
    ];

    const pushGroup = (label, list) => {
      if (list.length === 0) return;
      aoa.push([`${label} (${list.length})`]);
      list.forEach((st, idx) => {
        const scores = [];
        const subjVals = adviserSubjects.map(subj => {
          const eff = pendingEdits[`${st.lrn}|${subj.toLowerCase()}`] || recMap[`${st.lrn}|${subj.toLowerCase()}`] || {};
          const val = modeKey === "final"
            ? computeThreeTermFinal(eff.term1, eff.term2, eff.term3)
            : (eff[modeKey] !== undefined ? eff[modeKey] : "");
          if (val !== "" && !isNaN(val)) scores.push(Number(val));
          return val !== "" ? Number(val) : "";
        });
        const avg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : "";
        const desc = avg !== "" ? getDO15Descriptor(avg).label : "";
        aoa.push([idx + 1, st.lrn, st.fullName, ...subjVals, avg, desc]);
      });
    };

    pushGroup("MALE LEARNERS", males);
    pushGroup("FEMALE LEARNERS", females);
    return XLSX.utils.aoa_to_sheet(aoa);
  };

  XLSX.utils.book_append_sheet(wb, buildSheetForMode("term1", "TERM 1"), `${currentAdviserMeta.section.toUpperCase()} - TERM 1`.slice(0, 31));
  XLSX.utils.book_append_sheet(wb, buildSheetForMode("term2", "TERM 2"), `${currentAdviserMeta.section.toUpperCase()} - TERM 2`.slice(0, 31));
  XLSX.utils.book_append_sheet(wb, buildSheetForMode("term3", "TERM 3"), `${currentAdviserMeta.section.toUpperCase()} - TERM 3`.slice(0, 31));
  XLSX.utils.book_append_sheet(wb, buildSheetForMode("final", "FINAL CONSOLIDATED"), `${currentAdviserMeta.section.toUpperCase()} - FINAL`.slice(0, 31));

  XLSX.writeFile(wb, `Consolidated_Grades_${currentAdviserMeta.section}_${sy}.xlsx`);
}

/* =========================================================
   ADD SINGLE STUDENT MODAL
   ========================================================= */
function toggleRegisterModal(show) {
  const modal = document.getElementById("registerStudentModal");
  const statusBox = document.getElementById("regStatusMsg");
  const credBox = document.getElementById("regCredentialBox");

  statusBox.classList.add("hidden");
  credBox.classList.add("hidden");

  if (show && currentAdviserMeta) {
    document.getElementById("regTargetSectionLabel").textContent =
      `${currentAdviserMeta.gradeLevel} - ${currentAdviserMeta.section}`;
    document.getElementById("registerStudentForm").reset();
    document.getElementById("regSchoolYear").value = "2026-2027";
    modal.classList.remove("hidden");
  } else {
    modal.classList.add("hidden");
  }
}

document.getElementById("registerStudentForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const lrn = document.getElementById("regLrn").value.trim();
  const fullName = cleanLearnerName(document.getElementById("regFullName").value);
  const sex = document.getElementById("regSex").value;
  const schoolYear = document.getElementById("regSchoolYear").value.trim();
  const customPassword = document.getElementById("regCustomPwd").value.trim();

  const statusBox = document.getElementById("regStatusMsg");
  const credBox = document.getElementById("regCredentialBox");
  const submitBtn = document.getElementById("regSubmitBtn");

  statusBox.classList.add("hidden");
  credBox.classList.add("hidden");
  submitBtn.disabled = true;
  submitBtn.textContent = "Adding Learner...";

  try {
    const result = await postAuthenticatedAPI({
      action: "registerStudent",
      lrn,
      fullName,
      sex,
      schoolYear,
      customPassword
    });

    if (result.status === "success") {
      renderAdviserDashboard({
        adviser: currentAdviserMeta,
        roster: result.roster,
        records: result.records,
        defaultSubjects: result.defaultSubjects
      });

      statusBox.className = "alert-success";
      statusBox.textContent = result.message;

      const c = result.credentials;
      lastGeneratedCredText =
        `BSAP Login Slip - ${c.fullName}\n` +
        `Grade & Section: ${c.gradeLevel} - ${c.section}\n` +
        `LRN: ${c.lrn}\n` +
        `Temporary Password: ${c.password}\n` +
        `Portal: ${window.location.origin}${window.location.pathname}`;

      document.getElementById("credDetailsText").innerHTML =
        `<strong>${escapeHtml(c.fullName)}</strong><br>` +
        `LRN: <code>${c.lrn}</code> &bull; Password: <code>${escapeHtml(c.password)}</code>`;
      credBox.classList.remove("hidden");

      document.getElementById("regLrn").value = "";
      document.getElementById("regFullName").value = "";
      document.getElementById("regCustomPwd").value = "";
    } else {
      statusBox.className = "alert-error";
      statusBox.textContent = result.message;
    }
  } catch (err) {
    if (err.message !== "SESSION_EXPIRED") {
      statusBox.className = "alert-error";
      statusBox.textContent = "Network error while adding student.";
    }
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Add Learner";
  }
});

function copyNewStudentCredentials() {
  if (!lastGeneratedCredText) return;
  navigator.clipboard.writeText(lastGeneratedCredText).then(() => {
    const btn = document.querySelector("#regCredentialBox .btn-copy");
    if (btn) {
      btn.textContent = "Copied!";
      setTimeout(() => (btn.textContent = "Copy Slip"), 1800);
    }
  });
}

function showAdviserAlert(msg, cssClass) {
  const box = document.getElementById("adviserAlert");
  box.className = cssClass;
  box.textContent = msg;
  box.classList.remove("hidden");
  setTimeout(() => box.classList.add("hidden"), 5500);
}

/* =========================================================
   3. ICT COORDINATOR MONITORING DASHBOARD & CHARTS
   ========================================================= */
function renderICTDashboard(data) {
  ictMonitoringData = data.monitoring;
  document.getElementById("ictDashboard").classList.remove("hidden");
  document.getElementById("ictName").textContent = data.coordinator.fullName;

  const sections = ictMonitoringData.sectionsReport;
  const total = sections.length;
  const complete = sections.filter(s => s.overallStatus === "Encoded Completely").length;
  const partial = sections.filter(s => s.overallStatus === "Partially Encoded").length;
  const empty = sections.filter(s => s.overallStatus === "Not Encoded Yet").length;

  document.getElementById("ictCompleteCount").textContent = `${complete} / ${total}`;
  document.getElementById("ictPartialCount").textContent = `${partial} / ${total}`;
  document.getElementById("ictEmptyCount").textContent = `${empty} / ${total}`;

  renderICTCharts(ictMonitoringData.gradeLevelSummary, { complete, partial, empty });
  renderICTTable();
}

function renderICTCharts(gradeSummary, statusCounts) {
  const labels = gradeSummary.map(g => g.gradeLevel);
  const t1Data = gradeSummary.map(g => g.avgT1);
  const t2Data = gradeSummary.map(g => g.avgT2);
  const t3Data = gradeSummary.map(g => g.avgT3);

  if (barChartInstance) barChartInstance.destroy();
  const barCtx = document.getElementById("gradeLevelBarChart").getContext("2d");
  barChartInstance = new Chart(barCtx, {
    type: "bar",
    data: {
      labels,
      datasets: [
        { label: "Term 1 (%)", data: t1Data, backgroundColor: "#1e3a8a", borderRadius: 4 },
        { label: "Term 2 (%)", data: t2Data, backgroundColor: "#2563eb", borderRadius: 4 },
        { label: "Term 3 (%)", data: t3Data, backgroundColor: "#16a34a", borderRadius: 4 }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: { y: { beginAtZero: true, max: 100, ticks: { callback: val => val + "%" } } }
    }
  });

  if (doughnutChartInstance) doughnutChartInstance.destroy();
  const doughnutCtx = document.getElementById("statusDoughnutChart").getContext("2d");
  doughnutChartInstance = new Chart(doughnutCtx, {
    type: "doughnut",
    data: {
      labels: ["Encoded Completely", "Partially Encoded", "Not Encoded Yet"],
      datasets: [{
        data: [statusCounts.complete, statusCounts.partial, statusCounts.empty],
        backgroundColor: ["#16a34a", "#f59e0b", "#dc2626"],
        borderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: "bottom" } }
    }
  });
}

function renderICTTable() {
  const tbody = document.getElementById("ictMonitoringBody");
  const filterGrade = document.getElementById("ictGradeFilter").value;
  tbody.innerHTML = "";

  const rows = ictMonitoringData.sectionsReport.filter(s => filterGrade === "ALL" || s.gradeLevel === filterGrade);

  rows.forEach(sec => {
    let statusClass = "emerging";
    if (sec.overallStatus === "Encoded Completely") statusClass = "advancing";
    else if (sec.overallStatus === "Partially Encoded") statusClass = "connecting";

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><strong>${escapeHtml(sec.gradeLevel)}</strong></td>
      <td>${escapeHtml(sec.section)}</td>
      <td>${escapeHtml(sec.adviserName)} <small style="color:#64748b">(${escapeHtml(sec.adviserId)})</small></td>
      <td>${sec.enrolledStudents}</td>
      <td>${sec.pctT1}%</td>
      <td>${sec.pctT2}%</td>
      <td>${sec.pctT3}%</td>
      <td>
        <div class="progress-track"><div class="progress-fill" style="width:${sec.pctOverall}%"></div></div>
        <strong>${sec.pctOverall}%</strong>
      </td>
      <td><span class="pill ${statusClass}">${sec.overallStatus}</span></td>
    `;
    tbody.appendChild(tr);
  });
}

/* =========================================================
   SHARED HELPERS, PRIVACY MODAL & PASSWORD MODAL
   ========================================================= */
document.getElementById("changePasswordForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const currentPassword = document.getElementById("curPwd").value.trim();
  const newPassword = document.getElementById("newPwd").value.trim();
  const confirmPassword = document.getElementById("confirmPwd").value.trim();
  const statusBox = document.getElementById("pwdStatusMsg");

  if (newPassword !== confirmPassword) {
    statusBox.className = "alert-error";
    statusBox.textContent = "New passwords do not match.";
    return;
  }

  try {
    const result = await postAuthenticatedAPI({
      action: "changePassword",
      currentPassword,
      newPassword
    });
    statusBox.className = result.status === "success" ? "alert-success" : "alert-error";
    statusBox.textContent = result.message;
    if (result.status === "success") setTimeout(() => togglePasswordModal(false), 1400);
  } catch (err) {
    if (err.message !== "SESSION_EXPIRED") {
      statusBox.className = "alert-error";
      statusBox.textContent = "Network error.";
    }
  }
});

function togglePasswordModal(show) {
  const modal = document.getElementById("passwordModal");
  document.getElementById("pwdStatusMsg").classList.add("hidden");
  modal.classList.toggle("hidden", !show);
  if (!show) document.getElementById("changePasswordForm").reset();
}

function togglePrivacyModal(show) {
  const modal = document.getElementById("privacyModal");
  modal.classList.toggle("hidden", !show);
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function setLoading(isLoading) {
  document.getElementById("loginBtn").disabled = isLoading;
  document.getElementById("btnSpinner").classList.toggle("hidden", !isLoading);
}

function showError(msg) {
  const box = document.getElementById("errorMsg");
  box.textContent = msg;
  box.classList.remove("hidden");
}

function logout(skipServerCall) {
  const token = sessionAuth ? sessionAuth.sessionToken : "";
  sessionStorage.removeItem("bsap_state");
  if (!skipServerCall && token) {
    fetch(API_URL, {
      method: "POST",
      body: JSON.stringify({ action: "logout", sessionToken: token })
    }).catch(() => {});
  }
  location.reload();
}

window.addEventListener("DOMContentLoaded", () => {
  const saved = sessionStorage.getItem("bsap_state");
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      sessionAuth = parsed.auth;
      routeToDashboard(parsed.payload);
    } catch (e) {
      sessionStorage.removeItem("bsap_state");
    }
  }
});
