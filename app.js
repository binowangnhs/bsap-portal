// DEPLOYED GOOGLE APPS SCRIPT WEB APP URL
const API_URL = "https://script.google.com/macros/s/AKfycbz5w2DgYDm-uxHASjEiPFsXZhs8EcS-QtIxewNKKSUiuQchFQN5puo6s5LzMj2w_90fUA/exec";

let activeRole = "STUDENT";
let sessionAuth = null;

// Student State
let studentGrades = [];
let currentStudentLrn = "";

// Adviser State
let currentAdviserMeta = null;
let adviserRoster = [];
let adviserRecords = [];
let pendingEdits = {};
let lastGeneratedCredText = "";

// ICT Coordinator State
let ictMonitoringData = null;
let barChartInstance = null;
let doughnutChartInstance = null;

// Switch Login Role Tab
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
    input.placeholder = "e.g. ADV-G7RUBY or ADV-G12ZEUS";
    btnText.textContent = "Sign In to Adviser Encoding Workspace";
  } else {
    label.textContent = "ICT Coordinator ID";
    input.placeholder = "e.g. ICT-ADMIN";
    btnText.textContent = "Sign In to ICT Monitoring Dashboard";
  }
}

// Toggle Password Visibility
document.getElementById("togglePass").addEventListener("click", () => {
  const pwd = document.getElementById("passwordInput");
  const btn = document.getElementById("togglePass");
  pwd.type = pwd.type === "password" ? "text" : "password";
  btn.textContent = pwd.type === "password" ? "Show" : "Hide";
});

// Unified Login Handler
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
      sessionAuth = { roleType: activeRole, userId, password };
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
   1. STUDENT DASHBOARD LOGIC
   ========================================================= */
function getDO15Descriptor(grade) {
  if (grade === null || grade === "" || isNaN(grade)) {
    return { label: "In Progress", css: "", remark: "Pending" };
  }
  const num = Number(grade);
  if (num >= 90) return { label: "Advancing", css: "advancing", remark: "Passed" };
  if (num >= 80) return { label: "Benchmarking", css: "benchmarking", remark: "Passed" };
  if (num >= 75) return { label: "Connecting", css: "connecting", remark: "Passed" };
  if (num >= 65) return { label: "Developing", css: "developing", remark: "For Intervention" };
  return { label: "Emerging", css: "emerging", remark: "For Intervention" };
}

function renderStudentDashboard(data) {
  const { student, grades } = data;
  studentGrades = grades;
  currentStudentLrn = student.lrn;

  document.getElementById("studentDashboard").classList.remove("hidden");
  document.getElementById("studentName").textContent = student.fullName;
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
      <td><strong>${item.subject}</strong></td>
      <td class="col-term1">${item.term1 ?? "—"}</td>
      <td class="col-term2">${item.term2 ?? "—"}</td>
      <td class="col-term3">${item.term3 ?? "—"}</td>
      <td><strong>${item.finalGrade ?? "—"}</strong></td>
      <td><span class="pill ${desc.css}">${desc.label}</span></td>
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
   2. SECTION ADVISER WORKSPACE LOGIC
   ========================================================= */
function renderAdviserDashboard(data) {
  const { adviser, roster, records } = data;
  currentAdviserMeta = adviser;
  adviserRoster = roster;
  adviserRecords = records;
  pendingEdits = {};

  document.getElementById("adviserDashboard").classList.remove("hidden");
  document.getElementById("advGradeBadge").textContent = adviser.gradeLevel;
  document.getElementById("advSectionBadge").textContent = adviser.section;
  document.getElementById("advName").textContent = adviser.fullName;
  document.getElementById("advIdDisplay").textContent = adviser.userId;
  document.getElementById("advStudentCount").textContent = roster.length;

  const filterSelect = document.getElementById("advStudentFilter");
  const addSelect = document.getElementById("newSubjStudent");
  filterSelect.innerHTML = `<option value="ALL">All Students in Section (${roster.length})</option>`;
  addSelect.innerHTML = "";

  roster.forEach(st => {
    filterSelect.innerHTML += `<option value="${st.lrn}">${st.fullName} (${st.lrn})</option>`;
    addSelect.innerHTML += `<option value="${st.lrn}">${st.fullName}</option>`;
  });

  renderAdviserTable();
}

function renderAdviserTable() {
  const tbody = document.getElementById("adviserGradesBody");
  const selectedLrn = document.getElementById("advStudentFilter").value;
  const termView = document.getElementById("advTermFilter").value;
  tbody.innerHTML = "";

  const filtered = adviserRecords.filter(r => selectedLrn === "ALL" || r.lrn === selectedLrn);

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#64748b;padding:2rem;">No subject grade rows found. Click <strong>+ Register New Student</strong> or <strong>+ Auto-Load DepEd Subjects</strong> above.</td></tr>`;
    return;
  }

  filtered.forEach(rec => {
    const edited = pendingEdits[rec.rowIndex] || rec;
    const computedFinal = computeRowFinal(edited.term1, edited.term2, edited.term3);
    const desc = getDO15Descriptor(computedFinal);

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><strong>${rec.studentName}</strong><br><small style="color:#64748b">${rec.lrn}</small></td>
      <td>${rec.subject}</td>
      <td class="adv-col-t1"><input type="number" min="0" max="100" class="grade-input ${pendingEdits[rec.rowIndex] ? "modified" : ""}" value="${edited.term1}" onchange="onGradeInput(${rec.rowIndex}, 'term1', this.value)" /></td>
      <td class="adv-col-t2"><input type="number" min="0" max="100" class="grade-input ${pendingEdits[rec.rowIndex] ? "modified" : ""}" value="${edited.term2}" onchange="onGradeInput(${rec.rowIndex}, 'term2', this.value)" /></td>
      <td class="adv-col-t3"><input type="number" min="0" max="100" class="grade-input ${pendingEdits[rec.rowIndex] ? "modified" : ""}" value="${edited.term3}" onchange="onGradeInput(${rec.rowIndex}, 'term3', this.value)" /></td>
      <td id="final-cell-${rec.rowIndex}"><strong>${computedFinal !== "" ? computedFinal : "—"}</strong></td>
      <td id="desc-cell-${rec.rowIndex}"><span class="pill ${desc.css}">${desc.label}</span></td>
    `;
    tbody.appendChild(tr);
  });

  document.querySelectorAll(".adv-col-t1").forEach(el => el.style.display = (termView === "ALL" || termView === "TERM1") ? "" : "none");
  document.querySelectorAll(".adv-col-t2").forEach(el => el.style.display = (termView === "ALL" || termView === "TERM2") ? "" : "none");
  document.querySelectorAll(".adv-col-t3").forEach(el => el.style.display = (termView === "ALL" || termView === "TERM3") ? "" : "none");
}

function onGradeInput(rowIndex, field, rawVal) {
  const original = adviserRecords.find(r => r.rowIndex === rowIndex);
  if (!pendingEdits[rowIndex]) {
    pendingEdits[rowIndex] = {
      rowIndex,
      term1: original.term1,
      term2: original.term2,
      term3: original.term3
    };
  }
  const cleanVal = rawVal === "" ? "" : Math.max(0, Math.min(100, Math.round(Number(rawVal))));
  pendingEdits[rowIndex][field] = cleanVal;

  const entry = pendingEdits[rowIndex];
  const finalVal = computeRowFinal(entry.term1, entry.term2, entry.term3);
  const desc = getDO15Descriptor(finalVal);

  document.getElementById(`final-cell-${rowIndex}`).innerHTML = `<strong>${finalVal !== "" ? finalVal : "—"}</strong>`;
  document.getElementById(`desc-cell-${rowIndex}`).innerHTML = `<span class="pill ${desc.css}">${desc.label}</span>`;
}

function computeRowFinal(t1, t2, t3) {
  if (t1 === "" || t2 === "" || t3 === "" || t1 === null || t2 === null || t3 === null) return "";
  return Math.round((Number(t1) + Number(t2) + Number(t3)) / 3);
}

async function saveAdviserGrades() {
  const updates = Object.values(pendingEdits);
  if (updates.length === 0) {
    showAdviserAlert("No grade changes to save.", "alert-success");
    return;
  }

  const btn = document.getElementById("saveGradesBtn");
  btn.disabled = true;
  btn.textContent = "Saving to Google Sheet...";

  try {
    const res = await fetch(API_URL, {
      method: "POST",
      body: JSON.stringify({
        action: "saveSectionGrades",
        userId: sessionAuth.userId,
        password: sessionAuth.password,
        updates
      })
    });
    const result = await res.json();
    if (result.status === "success") {
      adviserRoster = result.roster;
      adviserRecords = result.records;
      pendingEdits = {};
      renderAdviserTable();
      showAdviserAlert(result.message, "alert-success");
    } else {
      showAdviserAlert(result.message, "alert-error");
    }
  } catch (err) {
    showAdviserAlert("Network error while saving grades.", "alert-error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Save & Publish Grades";
  }
}

document.getElementById("addSubjectForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const lrn = document.getElementById("newSubjStudent").value;
  const subject = document.getElementById("newSubjName").value.trim();
  if (!lrn || !subject) return;

  try {
    const res = await fetch(API_URL, {
      method: "POST",
      body: JSON.stringify({
        action: "addStudentSubject",
        userId: sessionAuth.userId,
        password: sessionAuth.password,
        lrn,
        subject
      })
    });
    const result = await res.json();
    if (result.status === "success") {
      document.getElementById("newSubjName").value = "";
      adviserRecords = result.records;
      renderAdviserTable();
      showAdviserAlert(result.message, "alert-success");
    } else {
      showAdviserAlert(result.message, "alert-error");
    }
  } catch (err) {
    showAdviserAlert("Unable to add subject.", "alert-error");
  }
});

async function initSectionSubjects() {
  showAdviserAlert("Initializing standard DepEd subjects for your section...", "alert-success");
  try {
    const res = await fetch(API_URL, {
      method: "POST",
      body: JSON.stringify({
        action: "initSectionSubjects",
        userId: sessionAuth.userId,
        password: sessionAuth.password
      })
    });
    const result = await res.json();
    if (result.status === "success") {
      adviserRecords = result.records;
      renderAdviserTable();
      showAdviserAlert(result.message, "alert-success");
    } else {
      showAdviserAlert(result.message, "alert-error");
    }
  } catch (err) {
    showAdviserAlert("Error initializing subjects.", "alert-error");
  }
}

/* =========================================================
   REGISTER NEW STUDENT MODAL LOGIC (SECTION ADVISERS)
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
    document.getElementById("regAutoSubjects").checked = true;
    modal.classList.remove("hidden");
  } else {
    modal.classList.add("hidden");
  }
}

document.getElementById("registerStudentForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const lrn = document.getElementById("regLrn").value.trim();
  const fullName = document.getElementById("regFullName").value.trim();
  const schoolYear = document.getElementById("regSchoolYear").value.trim();
  const customPassword = document.getElementById("regCustomPwd").value.trim();
  const autoInitSubjects = document.getElementById("regAutoSubjects").checked;

  const statusBox = document.getElementById("regStatusMsg");
  const credBox = document.getElementById("regCredentialBox");
  const submitBtn = document.getElementById("regSubmitBtn");

  statusBox.classList.add("hidden");
  credBox.classList.add("hidden");
  submitBtn.disabled = true;
  submitBtn.textContent = "Enrolling Learner...";

  try {
    const res = await fetch(API_URL, {
      method: "POST",
      body: JSON.stringify({
        action: "registerStudent",
        userId: sessionAuth.userId,
        password: sessionAuth.password,
        lrn,
        fullName,
        schoolYear,
        customPassword,
        autoInitSubjects
      })
    });
    const result = await res.json();

    if (result.status === "success") {
      renderAdviserDashboard({
        adviser: currentAdviserMeta,
        roster: result.roster,
        records: result.records
      });

      statusBox.className = "alert-success";
      statusBox.textContent = result.message;

      const c = result.credentials;
      lastGeneratedCredText =
        `BSAP Login Slip - ${c.fullName}\n` +
        `Grade & Section: ${c.gradeLevel} - ${c.section}\n` +
        `LRN: ${c.lrn}\n` +
        `Password: ${c.password}\n` +
        `Portal: ${window.location.origin}${window.location.pathname}`;

      document.getElementById("credDetailsText").innerHTML =
        `<strong>${c.fullName}</strong><br>` +
        `LRN: <code>${c.lrn}</code> &bull; Password: <code>${c.password}</code>`;
      credBox.classList.remove("hidden");

      document.getElementById("regLrn").value = "";
      document.getElementById("regFullName").value = "";
      document.getElementById("regCustomPwd").value = "";
    } else {
      statusBox.className = "alert-error";
      statusBox.textContent = result.message;
    }
  } catch (err) {
    statusBox.className = "alert-error";
    statusBox.textContent = "Network error while registering student.";
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Register Learner";
  }
});

function copyNewStudentCredentials() {
  if (!lastGeneratedCredText) return;
  navigator.clipboard.writeText(lastGeneratedCredText).then(() => {
    const btn = document.querySelector(".btn-copy");
    btn.textContent = "Copied!";
    setTimeout(() => (btn.textContent = "Copy Slip"), 1800);
  });
}

function showAdviserAlert(msg, cssClass) {
  const box = document.getElementById("adviserAlert");
  box.className = cssClass;
  box.textContent = msg;
  box.classList.remove("hidden");
  setTimeout(() => box.classList.add("hidden"), 4500);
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
      scales: {
        y: { beginAtZero: true, max: 100, ticks: { callback: val => val + "%" } }
      }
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
      <td><strong>${sec.gradeLevel}</strong></td>
      <td>${sec.section}</td>
      <td>${sec.adviserName} <small style="color:#64748b">(${sec.adviserId})</small></td>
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
   SHARED HELPERS & PASSWORD MODAL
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
    const res = await fetch(API_URL, {
      method: "POST",
      body: JSON.stringify({ action: "changePassword", lrn: currentStudentLrn, currentPassword, newPassword })
    });
    const result = await res.json();
    statusBox.className = result.status === "success" ? "alert-success" : "alert-error";
    statusBox.textContent = result.message;
    if (result.status === "success") setTimeout(() => togglePasswordModal(false), 1400);
  } catch (err) {
    statusBox.className = "alert-error";
    statusBox.textContent = "Network error.";
  }
});

function togglePasswordModal(show) {
  const modal = document.getElementById("passwordModal");
  document.getElementById("pwdStatusMsg").classList.add("hidden");
  modal.classList.toggle("hidden", !show);
  if (!show) document.getElementById("changePasswordForm").reset();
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

function logout() {
  sessionStorage.removeItem("bsap_state");
  location.reload();
}

window.addEventListener("DOMContentLoaded", () => {
  const saved = sessionStorage.getItem("bsap_state");
  if (saved) {
    const parsed = JSON.parse(saved);
    sessionAuth = parsed.auth;
    routeToDashboard(parsed.payload);
  }
});
