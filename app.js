// REPLACE THIS URL WITH YOUR DEPLOYED GOOGLE APPS SCRIPT WEB APP URL
const API_URL = "https://script.google.com/macros/s/AKfycbz5w2DgYDm-uxHASjEiPFsXZhs8EcS-QtIxewNKKSUiuQchFQN5puo6s5LzMj2w_90fUA/exec";

let currentGrades = [];

// Toggle password visibility
document.getElementById("togglePass").addEventListener("click", () => {
  const pwd = document.getElementById("passwordInput");
  const btn = document.getElementById("togglePass");
  if (pwd.type === "password") {
    pwd.type = "text";
    btn.textContent = "Hide";
  } else {
    pwd.type = "password";
    btn.textContent = "Show";
  }
});

// Handle Login Submit
document.getElementById("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const lrn = document.getElementById("lrnInput").value.trim();
  const password = document.getElementById("passwordInput").value.trim();
  const errorBox = document.getElementById("errorMsg");

  setLoading(true);
  errorBox.classList.add("hidden");

  try {
    const response = await fetch(API_URL, {
      method: "POST",
      body: JSON.stringify({ lrn, password })
    });
    const result = await response.json();

    if (result.status === "success") {
      sessionStorage.setItem("bsap_session", JSON.stringify(result));
      renderDashboard(result);
    } else {
      showError(result.message);
    }
  } catch (err) {
    showError("Unable to connect to BSAP database. Please check your internet connection.");
  } finally {
    setLoading(false);
  }
});

// DepEd Order No. 015, s. 2026 Descriptor Engine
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

function renderDashboard(data) {
  const { student, grades } = data;
  currentGrades = grades;

  document.getElementById("loginSection").classList.add("hidden");
  document.getElementById("dashboardSection").classList.remove("hidden");
  document.getElementById("logoutBtn").classList.remove("hidden");

  document.getElementById("studentName").textContent = student.fullName;
  document.getElementById("studentLrn").textContent = student.lrn;
  document.getElementById("studentGradeLevel").textContent = student.gradeLevel;
  document.getElementById("studentStrand").textContent = student.strandSection;
  document.getElementById("studentSY").textContent = student.schoolYear;

  renderTable("all");
  computeSummary(grades, student.disciplinaryRecord);
}

function renderTable(activeTerm) {
  const tbody = document.getElementById("gradesBody");
  tbody.innerHTML = "";

  currentGrades.forEach(item => {
    // Determine which grade drives the active descriptor
    let evaluatedScore = item.finalGrade;
    if (activeTerm === "term1") evaluatedScore = item.term1;
    if (activeTerm === "term2") evaluatedScore = item.term2;
    if (activeTerm === "term3") evaluatedScore = item.term3;

    const desc = getDO15Descriptor(evaluatedScore);

    const row = document.createElement("tr");
    row.innerHTML = `
      <td><strong>${item.subject}</strong></td>
      <td class="col-term1">${item.term1 ?? "—"}</td>
      <td class="col-term2">${item.term2 ?? "—"}</td>
      <td class="col-term3">${item.term3 ?? "—"}</td>
      <td><strong>${item.finalGrade ?? "—"}</strong></td>
      <td><span class="pill ${desc.css}">${desc.label}</span></td>
      <td>${desc.remark}</td>
    `;
    tbody.appendChild(row);
  });

  // Toggle column visibility based on selected term tab
  ["term1", "term2", "term3"].forEach(term => {
    const show = activeTerm === "all" || activeTerm === term;
    document.querySelectorAll(`.col-${term}`).forEach(el => {
      el.style.display = show ? "" : "none";
    });
  });
}

function filterTerm(term) {
  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.term === term);
  });
  renderTable(term);
}

// Compute General Average & DO 015, s. 2026 Academic Excellence Criteria
function computeSummary(grades, disciplinaryRecord) {
  const validFinals = grades.map(g => g.finalGrade).filter(v => v !== null && !isNaN(v));

  if (validFinals.length === 0) {
    document.getElementById("genAverage").textContent = "N/A";
    document.getElementById("genDescriptor").textContent = "Awaiting Term 3 Grades";
    document.getElementById("awardStatus").textContent = "Incomplete Terms";
    return;
  }

  const avg = Math.round(validFinals.reduce((a, b) => a + b, 0) / validFinals.length);
  const desc = getDO15Descriptor(avg);
  const hasGradeBelow80 = validFinals.some(g => g < 80);
  const isCleanRecord = disciplinaryRecord.toLowerCase() === "clean";

  document.getElementById("genAverage").textContent = avg;
  document.getElementById("genDescriptor").textContent = desc.label;

  const awardEl = document.getElementById("awardStatus");
  if (avg >= 90 && !hasGradeBelow80 && isCleanRecord) {
    awardEl.textContent = "Qualified: Academic Excellence";
    awardEl.style.color = "#166534";
  } else {
    awardEl.textContent = "Standard Progression";
    awardEl.style.color = "#475569";
  }
}

function setLoading(isLoading) {
  document.getElementById("loginBtn").disabled = isLoading;
  document.getElementById("btnText").textContent = isLoading ? "Verifying LRN..." : "Access Assessment Records";
  document.getElementById("btnSpinner").classList.toggle("hidden", !isLoading);
}

function showError(msg) {
  const box = document.getElementById("errorMsg");
  box.textContent = msg;
  box.classList.remove("hidden");
}

function logout() {
  sessionStorage.removeItem("bsap_session");
  location.reload();
}

// Restore session on refresh
window.addEventListener("DOMContentLoaded", () => {
  const saved = sessionStorage.getItem("bsap_session");
  if (saved) renderDashboard(JSON.parse(saved));
});
