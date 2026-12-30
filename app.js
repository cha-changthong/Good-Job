/* =========================================================
   Good Job — Frontend Application Logic (v2)
   - Optimistic UI (instant & smooth updates, background sync)
   - Strict Accordion employee list (collapsed by default)
   - Progress logs = detail only; percentage lives on Main Job
   - Password >= 8 characters
   ========================================================= */

(function () {
  "use strict";

  const API_URL = (window.APP_CONFIG && window.APP_CONFIG.API_URL || "").trim();
  const IS_DEMO = !API_URL;
  const SESSION_KEY = "goodjob_session_v1";
  const DEMO_DB_KEY = "goodjob_demo_db_v1";

  // App State
  const state = {
    user: null,          // { user_id, username }
    token: null,
    users: [],
    jobs: [],
    progressLogs: [],
    expandedUserId: null, // ปิดขยายทั้งหมดตอนเริ่มต้น; เปิดได้ทีละ 1 คน
    selectedJobId: null,
    searchQuery: ""
  };

  // Background write queue & temp ID mapping for optimistic UI
  let writeQueue = Promise.resolve();
  let pendingSyncCount = 0;
  const tempIdMap = new Map(); // tempId -> realId

  // DOM Elements
  const el = {
    demoBanner: document.getElementById("demoBanner"),
    authView: document.getElementById("authView"),
    appView: document.getElementById("appView"),
    tabLogin: document.getElementById("tabLogin"),
    tabRegister: document.getElementById("tabRegister"),
    loginPanel: document.getElementById("loginPanel"),
    registerPanel: document.getElementById("registerPanel"),
    loginUsername: document.getElementById("loginUsername"),
    loginPin: document.getElementById("loginPin"),
    loginError: document.getElementById("loginError"),
    btnLogin: document.getElementById("btnLogin"),
    regUsername: document.getElementById("regUsername"),
    regPin: document.getElementById("regPin"),
    regPinConfirm: document.getElementById("regPinConfirm"),
    regPinCounter: document.getElementById("regPinCounter"),
    regError: document.getElementById("regError"),
    btnRegister: document.getElementById("btnRegister"),

    syncIndicator: document.getElementById("syncIndicator"),
    currentUsernameLabel: document.getElementById("currentUsernameLabel"),
    btnRefresh: document.getElementById("btnRefresh"),
    btnLogout: document.getElementById("btnLogout"),
    workspace: document.getElementById("workspace"),
    teamSummaryText: document.getElementById("teamSummaryText"),
    searchInput: document.getElementById("searchInput"),
    employeeList: document.getElementById("employeeList"),
    btnMobileBack: document.getElementById("btnMobileBack"),

    detailEmpty: document.getElementById("detailEmpty"),
    detailContent: document.getElementById("detailContent"),
    detailOwnerBadge: document.getElementById("detailOwnerBadge"),
    detailPermissionBadge: document.getElementById("detailPermissionBadge"),
    detailStatusBadge: document.getElementById("detailStatusBadge"),
    detailJobOwnerActions: document.getElementById("detailJobOwnerActions"),
    btnEditJob: document.getElementById("btnEditJob"),
    btnDeleteJob: document.getElementById("btnDeleteJob"),
    detailJobTitle: document.getElementById("detailJobTitle"),
    detailJobDesc: document.getElementById("detailJobDesc"),
    detailJobPercent: document.getElementById("detailJobPercent"),
    detailJobBar: document.getElementById("detailJobBar"),
    detailDeadlineBox: document.getElementById("detailDeadlineBox"),
    detailDeadlineDateLabel: document.getElementById("detailDeadlineDateLabel"),
    detailDeadlineDaysBadge: document.getElementById("detailDeadlineDaysBadge"),
    detailDeadlineBar: document.getElementById("detailDeadlineBar"),
    detailDeadlineInput: document.getElementById("detailDeadlineInput"),
    btnClearDeadline: document.getElementById("btnClearDeadline"),
    detailJobProgressControls: document.getElementById("detailJobProgressControls"),
    jobPercentButtons: document.getElementById("jobPercentButtons"),
    btnCompleteJob: document.getElementById("btnCompleteJob"),
    progressCount: document.getElementById("progressCount"),
    btnOpenAddProgress: document.getElementById("btnOpenAddProgress"),
    progressList: document.getElementById("progressList"),

    jobModal: document.getElementById("jobModal"),
    jobModalTitle: document.getElementById("jobModalTitle"),
    jobModalId: document.getElementById("jobModalId"),
    jobTitleInput: document.getElementById("jobTitleInput"),
    jobDescInput: document.getElementById("jobDescInput"),
    jobDeadlineInput: document.getElementById("jobDeadlineInput"),
    jobModalError: document.getElementById("jobModalError"),
    btnSaveJob: document.getElementById("btnSaveJob"),

    progressModal: document.getElementById("progressModal"),
    progressModalTitle: document.getElementById("progressModalTitle"),
    progressModalId: document.getElementById("progressModalId"),
    progressDetailInput: document.getElementById("progressDetailInput"),
    progressModalError: document.getElementById("progressModalError"),
    btnSaveProgress: document.getElementById("btnSaveProgress"),

    loadingOverlay: document.getElementById("loadingOverlay"),
    toast: document.getElementById("toast")
  };

  /* =========================================================
     UTILITIES
     ========================================================= */
  let toastTimer = null;

  function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.classList.add("hidden");
    }, 2400);
  }

  function setLoading(isLoading) {
    el.loadingOverlay.classList.toggle("hidden", !isLoading);
  }

  function updateSyncBadge() {
    if (!el.syncIndicator) return;
    el.syncIndicator.classList.toggle("hidden", pendingSyncCount <= 0);
  }

  function enqueueWrite(taskFn) {
    pendingSyncCount++;
    updateSyncBadge();
    writeQueue = writeQueue
      .then(() => taskFn())
      .catch(() => {})
      .finally(() => {
        pendingSyncCount = Math.max(0, pendingSyncCount - 1);
        updateSyncBadge();
      });
    return writeQueue;
  }

  function resolveId(id) {
    return tempIdMap.get(id) || id;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatDate(isoStr) {
    if (!isoStr) return "";
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return String(isoStr);
    return d.toLocaleString("th-TH", {
      day: "2-digit",
      month: "short",
      year: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  function getInitial(name) {
    const clean = (name || "?").trim();
    return clean.charAt(0).toUpperCase();
  }

  function clampPercent(val) {
    const n = Number(val) || 0;
    return Math.max(0, Math.min(100, Math.round(n)));
  }

  function formatDeadlineDate(ymd) {
    if (!ymd) return "";
    const parts = String(ymd).split("-");
    if (parts.length !== 3) return String(ymd);
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    if (isNaN(d.getTime())) return String(ymd);
    return d.toLocaleDateString("th-TH", {
      day: "numeric",
      month: "short",
      year: "2-digit"
    });
  }

  // คำนวณสถานะ สี และความกว้างของแท่ง Deadline
  // สีเขียว (> 7 วัน), สีส้ม (4-7 วัน), สีแดง (<= 3 วัน หรือเลยกำหนด)
  function getDeadlineMeta(job) {
    const raw = (job && job.deadline ? String(job.deadline).trim() : "");
    if (!raw) return null;

    const parts = raw.split("-");
    if (parts.length !== 3) return null;

    const today = new Date();
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const dueStart = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    if (isNaN(dueStart.getTime())) return null;

    const msPerDay = 86400000;
    const daysLeft = Math.round((dueStart - todayStart) / msPerDay);
    const isCompleted = job.status === "completed";

    let level = "is-safe";
    let text = `เหลืออีก ${daysLeft} วัน`;

    if (isCompleted) {
      level = "is-done";
      text = "ปิดจบงานแล้ว";
    } else if (daysLeft < 0) {
      level = "is-danger";
      text = `เลยกำหนด ${Math.abs(daysLeft)} วัน`;
    } else if (daysLeft === 0) {
      level = "is-danger";
      text = "ครบกำหนดวันนี้!";
    } else if (daysLeft <= 3) {
      level = "is-danger";
      text = `เหลืออีก ${daysLeft} วัน`;
    } else if (daysLeft <= 7) {
      level = "is-warn";
      text = `เหลืออีก ${daysLeft} วัน`;
    } else {
      level = "is-safe";
      text = `เหลืออีก ${daysLeft} วัน`;
    }

    // ความกว้างของแท่ง: ยิ่งใกล้ถึงกำหนดยิ่งเต็มแท่ง (ต่างจากแท่งความคืบหน้า)
    let widthPct = 25;
    if (isCompleted) {
      widthPct = 100;
    } else if (daysLeft <= 0) {
      widthPct = 100;
    } else {
      const created = job.created_at ? new Date(job.created_at) : todayStart;
      const createdStart = isNaN(created.getTime())
        ? todayStart
        : new Date(created.getFullYear(), created.getMonth(), created.getDate());
      const totalDays = Math.round((dueStart - createdStart) / msPerDay);

      if (totalDays > 0) {
        const elapsed = Math.max(0, totalDays - daysLeft);
        widthPct = Math.round((elapsed / totalDays) * 100);
        // ให้เห็นสีแท่งชัดเจนเสมอ
        if (daysLeft <= 3) widthPct = Math.max(widthPct, 82);
        else if (daysLeft <= 7) widthPct = Math.max(widthPct, 55);
        else widthPct = Math.max(widthPct, 20);
        widthPct = Math.min(98, widthPct);
      } else {
        widthPct = daysLeft <= 3 ? 88 : (daysLeft <= 7 ? 62 : 28);
      }
    }

    return {
      ymd: raw,
      dateText: formatDeadlineDate(raw),
      daysLeft,
      level,
      text,
      widthPct
    };
  }

  /* =========================================================
     API CLIENT (LIVE GOOGLE APPS SCRIPT + DEMO FALLBACK)
     ========================================================= */
  async function apiRequest(action, payload = {}) {
    if (IS_DEMO) {
      return demoApiRequest(action, payload);
    }

    const body = JSON.stringify({
      action,
      token: state.token || undefined,
      ...payload
    });

    const res = await fetch(API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain;charset=utf-8"
      },
      body
    });

    if (!res.ok) {
      throw new Error("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ (HTTP " + res.status + ")");
    }

    const data = await res.json();
    if (!data.ok) {
      if (data.code === "UNAUTHORIZED") {
        handleForceLogout();
      }
      throw new Error(data.error || "เกิดข้อผิดพลาดในการดำเนินการ");
    }
    return data;
  }

  /* =========================================================
     DEMO MODE BACKEND (INSTANT, NO ARTIFICIAL DELAY)
     ========================================================= */
  function getDemoDb() {
    const raw = sessionStorage.getItem(DEMO_DB_KEY);
    if (raw) {
      try {
        return JSON.parse(raw);
      } catch (_) {}
    }

    const now = new Date().toISOString();
    const seed = {
      users: [
        { user_id: "u_demo_1", username: "สมชาย", password: "12345678", created_at: now },
        { user_id: "u_demo_2", username: "พิมพ์ใจ", password: "12345678", created_at: now }
      ],
      jobs: [
        {
          job_id: "j_demo_1",
          user_id: "u_demo_1",
          title: "ปรับปรุงหน้า Dashboard รายงานยอดขาย",
          description: "ออกแบบกราฟสรุปรายสัปดาห์และเชื่อมต่อข้อมูลจาก Google Sheet",
          progress: 60,
          status: "in_progress",
          created_at: now,
          updated_at: now,
          completed_at: "",
          deadline: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10)
        },
        {
          job_id: "j_demo_2",
          user_id: "u_demo_1",
          title: "ตรวจสอบสต็อกสินค้าประจำเดือน",
          description: "เช็กจำนวนคงเหลือและส่งรายงานให้ฝ่ายจัดซื้อ",
          progress: 100,
          status: "completed",
          created_at: now,
          updated_at: now,
          completed_at: now,
          deadline: ""
        },
        {
          job_id: "j_demo_3",
          user_id: "u_demo_2",
          title: "จัดทำแผนคอนเทนต์แคมเปญเดือนหน้า",
          description: "วางตารางโพสต์และเตรียมภาพกราฟิก 12 ชุด",
          progress: 40,
          status: "in_progress",
          created_at: now,
          updated_at: now,
          completed_at: "",
          deadline: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10)
        }
      ],
      progressLogs: [
        {
          log_id: "p_demo_1",
          job_id: "j_demo_1",
          user_id: "u_demo_1",
          detail: "วางโครงสร้างหน้าจอและเชื่อมต่อ API เรียบร้อยแล้ว",
          created_at: now,
          updated_at: now
        },
        {
          log_id: "p_demo_2",
          job_id: "j_demo_1",
          user_id: "u_demo_1",
          detail: "เพิ่มตัวกรองตามวันที่และทดสอบบนมือถือแล้ว",
          created_at: now,
          updated_at: now
        },
        {
          log_id: "p_demo_3",
          job_id: "j_demo_3",
          user_id: "u_demo_2",
          detail: "สรุปหัวข้อคอนเทนต์ครบแล้ว กำลังออกแบบภาพชุดแรก",
          created_at: now,
          updated_at: now
        }
      ],
      tokens: {}
    };
    sessionStorage.setItem(DEMO_DB_KEY, JSON.stringify(seed));
    return seed;
  }

  function saveDemoDb(db) {
    sessionStorage.setItem(DEMO_DB_KEY, JSON.stringify(db));
  }

  async function demoApiRequest(action, payload) {
    const db = getDemoDb();
    const now = new Date().toISOString();

    if (action === "register") {
      const username = (payload.username || "").trim();
      const password = String(payload.password || "");
      if (!username) throw new Error("กรุณากรอกชื่อผู้ใช้งาน");
      if (username.toLowerCase() === "admin") throw new Error("ชื่อผู้ใช้งาน admin ถูกสงวนไว้สำหรับผู้ดูแลระบบ");
      if (password.length < 8) throw new Error("รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร");
      const exists = db.users.some((u) => u.username.toLowerCase() === username.toLowerCase());
      if (exists) throw new Error("ชื่อผู้ใช้งานนี้ถูกใช้แล้ว กรุณาใช้ชื่ออื่น");

      db.users.push({
        user_id: "u_" + Date.now(),
        username,
        password,
        created_at: now
      });
      saveDemoDb(db);
      return { ok: true, message: "สมัครผู้ใช้งานสำเร็จ" };
    }

    if (action === "login") {
      const username = (payload.username || "").trim();
      const password = String(payload.password || "");
      if (username.toLowerCase() === "admin") {
        if (password !== "admin8899") throw new Error("ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง");
        const adminToken = "demo_tok_admin_" + Date.now();
        db.tokens[adminToken] = "u_admin";
        saveDemoDb(db);
        return {
          ok: true,
          token: adminToken,
          user: { user_id: "u_admin", username: "admin", role: "admin" }
        };
      }
      const found = db.users.find(
        (u) => u.username.toLowerCase() === username.toLowerCase() && u.password === password
      );
      if (!found) throw new Error("ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง");
      const token = "demo_tok_" + Date.now() + "_" + Math.random().toString(36).slice(2);
      db.tokens[token] = found.user_id;
      saveDemoDb(db);
      return {
        ok: true,
        token,
        user: { user_id: found.user_id, username: found.username, role: "employee" }
      };
    }

    const userId = db.tokens[state.token];
    if (action === "logout") {
      if (state.token) delete db.tokens[state.token];
      saveDemoDb(db);
      return { ok: true };
    }

    if (!userId) {
      handleForceLogout();
      throw new Error("เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่");
    }

    if (action === "getData") {
      return {
        ok: true,
        users: db.users.map(({ user_id, username, created_at }) => ({ user_id, username, created_at })),
        jobs: db.jobs,
        progressLogs: db.progressLogs
      };
    }

    if (action === "addJob") {
      if (userId === "u_admin") throw new Error("บัญชีผู้ดูแลระบบใช้สำหรับดูข้อมูลเท่านั้น");
      const title = (payload.title || "").trim();
      if (!title) throw new Error("กรุณาระบุชื่อ Job");
      const job = {
        job_id: "j_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
        user_id: userId,
        title,
        description: (payload.description || "").trim(),
        progress: 0,
        status: "in_progress",
        created_at: now,
        updated_at: now,
        completed_at: "",
        deadline: (payload.deadline || "").trim()
      };
      db.jobs.push(job);
      saveDemoDb(db);
      return { ok: true, job };
    }

    if (action === "updateJob") {
      const job = db.jobs.find((j) => j.job_id === payload.job_id);
      if (!job) throw new Error("ไม่พบงานที่ต้องการแก้ไข");
      if (job.user_id !== userId) throw new Error("คุณไม่มีสิทธิ์แก้ไขงานของผู้อื่น");

      if (payload.title !== undefined) job.title = String(payload.title).trim();
      if (payload.description !== undefined) job.description = String(payload.description).trim();
      if (payload.deadline !== undefined) job.deadline = String(payload.deadline || "").trim();
      if (payload.progress !== undefined) {
        job.progress = clampPercent(payload.progress);
        if (job.progress < 100 && job.status === "completed") {
          job.status = "in_progress";
          job.completed_at = "";
        }
      }
      if (payload.status !== undefined) {
        job.status = payload.status === "completed" ? "completed" : "in_progress";
        if (job.status === "completed") {
          job.progress = 100;
          job.completed_at = now;
        } else {
          job.completed_at = "";
        }
      }
      job.updated_at = now;
      saveDemoDb(db);
      return { ok: true, job };
    }

    if (action === "deleteJob") {
      const idx = db.jobs.findIndex((j) => j.job_id === payload.job_id);
      if (idx === -1) throw new Error("ไม่พบงานที่ต้องการลบ");
      if (db.jobs[idx].user_id !== userId) throw new Error("คุณไม่มีสิทธิ์ลบงานของผู้อื่น");
      db.jobs.splice(idx, 1);
      db.progressLogs = db.progressLogs.filter((p) => p.job_id !== payload.job_id);
      saveDemoDb(db);
      return { ok: true };
    }

    if (action === "addProgress") {
      const job = db.jobs.find((j) => j.job_id === payload.job_id);
      if (!job) throw new Error("ไม่พบ Job ที่ระบุ");
      if (job.user_id !== userId) throw new Error("คุณไม่มีสิทธิ์เพิ่มความคืบหน้าในงานของผู้อื่น");
      const detail = (payload.detail || "").trim();
      if (!detail) throw new Error("กรุณากรอกรายละเอียดความคืบหน้า");
      const log = {
        log_id: "p_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
        job_id: job.job_id,
        user_id: userId,
        detail,
        created_at: now,
        updated_at: now
      };
      db.progressLogs.push(log);
      saveDemoDb(db);
      return { ok: true, log };
    }

    if (action === "updateProgress") {
      const log = db.progressLogs.find((p) => p.log_id === payload.log_id);
      if (!log) throw new Error("ไม่พบรายการความคืบหน้า");
      if (log.user_id !== userId) throw new Error("คุณไม่มีสิทธิ์แก้ไขความคืบหน้าของผู้อื่น");
      if (payload.detail !== undefined) log.detail = String(payload.detail).trim();
      log.updated_at = now;
      saveDemoDb(db);
      return { ok: true, log };
    }

    if (action === "deleteProgress") {
      const idx = db.progressLogs.findIndex((p) => p.log_id === payload.log_id);
      if (idx === -1) throw new Error("ไม่พบรายการความคืบหน้า");
      if (db.progressLogs[idx].user_id !== userId) throw new Error("คุณไม่มีสิทธิ์ลบรายการของผู้อื่น");
      db.progressLogs.splice(idx, 1);
      saveDemoDb(db);
      return { ok: true };
    }

    throw new Error("ไม่รู้จักคำสั่ง: " + action);
  }

  /* =========================================================
     AUTH FLOW
     ========================================================= */
  function switchAuthTab(tab) {
    const isLogin = tab === "login";
    el.tabLogin.classList.toggle("active", isLogin);
    el.tabRegister.classList.toggle("active", !isLogin);
    el.tabLogin.setAttribute("aria-selected", String(isLogin));
    el.tabRegister.setAttribute("aria-selected", String(!isLogin));
    el.loginPanel.classList.toggle("hidden", !isLogin);
    el.registerPanel.classList.toggle("hidden", isLogin);
    el.loginError.classList.add("hidden");
    el.regError.classList.add("hidden");
  }

  function showAuthError(targetEl, msg) {
    targetEl.textContent = msg;
    targetEl.classList.remove("hidden");
  }

  async function handleRegister() {
    el.regError.classList.add("hidden");
    const username = el.regUsername.value.trim();
    const password = el.regPin.value;
    const confirm = el.regPinConfirm.value;

    if (!username) {
      return showAuthError(el.regError, "กรุณากรอกชื่อผู้ใช้งาน");
    }
    if (username.length < 2) {
      return showAuthError(el.regError, "ชื่อผู้ใช้งานต้องมีอย่างน้อย 2 ตัวอักษร");
    }
    if (password.length < 8) {
      return showAuthError(el.regError, "รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร");
    }
    if (password !== confirm) {
      return showAuthError(el.regError, "ยืนยันรหัสผ่านไม่ตรงกัน");
    }

    try {
      setLoading(true);
      await apiRequest("register", { username, password });
      el.regPin.value = "";
      el.regPinConfirm.value = "";
      updatePinCounter();
      el.loginUsername.value = username;
      el.loginPin.value = "";
      switchAuthTab("login");
      el.loginPin.focus();
      showToast("สมัครผู้ใช้งานสำเร็จ! กรุณาเข้าสู่ระบบ");
    } catch (err) {
      showAuthError(el.regError, err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleLogin() {
    el.loginError.classList.add("hidden");
    const username = el.loginUsername.value.trim();
    const password = el.loginPin.value;

    if (!username) {
      return showAuthError(el.loginError, "กรุณากรอกชื่อผู้ใช้งาน");
    }
    if (password.length < 8) {
      return showAuthError(el.loginError, "กรุณากรอกรหัสผ่านอย่างน้อย 8 ตัวอักษร");
    }

    try {
      setLoading(true);
      const data = await apiRequest("login", { username, password });
      el.loginPin.value = "";

      state.user = data.user;
      state.token = data.token;
      state.expandedUserId = null; // เริ่มต้นไม่ต้องขยายพนักงานคนไหน
      state.selectedJobId = null;
      sessionStorage.setItem(
        SESSION_KEY,
        JSON.stringify({ user: data.user, token: data.token })
      );

      enterApp();
      await loadAllData();
      showToast("ยินดีต้อนรับ, " + data.user.username);
    } catch (err) {
      showAuthError(el.loginError, err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    const tok = state.token;
    handleForceLogout();
    showToast("ออกจากระบบเรียบร้อยแล้ว");
    if (tok) {
      try {
        await apiRequest("logout", { token: tok });
      } catch (_) {}
    }
  }

  function handleForceLogout() {
    state.user = null;
    state.token = null;
    state.users = [];
    state.jobs = [];
    state.progressLogs = [];
    state.selectedJobId = null;
    state.expandedUserId = null;
    sessionStorage.removeItem(SESSION_KEY);

    el.loginPin.value = "";
    el.regPin.value = "";
    el.regPinConfirm.value = "";
    el.workspace.classList.remove("mobile-detail-open");
    el.appView.classList.add("hidden");
    el.authView.classList.remove("hidden");
    switchAuthTab("login");
  }

  function enterApp() {
    const isAdmin = state.user && state.user.role === "admin";
    el.currentUsernameLabel.textContent = isAdmin
      ? `${state.user.username} (ผู้ดูแลระบบ)`
      : state.user.username;
    el.authView.classList.add("hidden");
    el.appView.classList.remove("hidden");
  }

  /* =========================================================
     DATA LOADING
     ========================================================= */
  async function loadAllData(silent = false) {
    try {
      if (!silent) setLoading(true);
      const data = await apiRequest("getData");
      state.users = Array.isArray(data.users) ? data.users : [];
      state.jobs = Array.isArray(data.jobs) ? data.jobs : [];
      state.progressLogs = Array.isArray(data.progressLogs) ? data.progressLogs : [];

      if (state.selectedJobId && !state.jobs.some((j) => j.job_id === state.selectedJobId)) {
        state.selectedJobId = null;
        el.workspace.classList.remove("mobile-detail-open");
      }

      renderLeftPane();
      renderRightPane();
    } catch (err) {
      showToast(err.message);
    } finally {
      if (!silent) setLoading(false);
    }
  }

  /* =========================================================
     RENDER LEFT PANE (ACCORDION EMPLOYEES & JOBS SUMMARY)
     ========================================================= */
  function getJobsByUser(userId) {
    return state.jobs
      .filter((j) => j.user_id === userId)
      .sort((a, b) => {
        if (a.status !== b.status) {
          return a.status === "completed" ? 1 : -1;
        }
        return new Date(b.updated_at || b.created_at) - new Date(a.updated_at || a.created_at);
      });
  }

  function getLogsByJob(jobId) {
    return state.progressLogs
      .filter((p) => p.job_id === jobId)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  }

  function renderLeftPane() {
    const q = state.searchQuery.trim().toLowerCase();
    const visibleUsers = state.users.filter(
      (u) => u.user_id !== "u_admin" && String(u.username).toLowerCase() !== "admin"
    );
    const totalJobs = state.jobs.length;
    const completedJobs = state.jobs.filter((j) => j.status === "completed").length;
    el.teamSummaryText.textContent = `${visibleUsers.length} พนักงาน • ${totalJobs} งาน (สำเร็จแล้ว ${completedJobs})`;

    const sortedUsers = [...visibleUsers].sort((a, b) => {
      if (a.user_id === state.user.user_id) return -1;
      if (b.user_id === state.user.user_id) return 1;
      return a.username.localeCompare(b.username, "th");
    });

    const cardsHtml = [];

    for (const u of sortedUsers) {
      const isMe = u.user_id === state.user.user_id;
      const allUserJobs = getJobsByUser(u.user_id);

      const nameMatch = !q || u.username.toLowerCase().includes(q);
      const matchedJobs = q && !nameMatch
        ? allUserJobs.filter((j) => j.title.toLowerCase().includes(q))
        : allUserJobs;

      if (q && !nameMatch && matchedJobs.length === 0) {
        continue;
      }

      const jobCount = allUserJobs.length;
      const doneCount = allUserJobs.filter((j) => j.status === "completed").length;
      const avgPct = jobCount > 0
        ? Math.round(allUserJobs.reduce((sum, j) => sum + clampPercent(j.progress), 0) / jobCount)
        : 0;

      // เปิดขยายเฉพาะคนที่ถูกเลือก (หรือเมื่อค้นหาชื่อ Job เจอ)
      const isExpanded = (state.expandedUserId === u.user_id) || (q && !nameMatch && matchedJobs.length > 0);

      let jobsHtml = "";
      if (isExpanded) {
        const addBtnHtml = isMe
          ? `<div class="add-job-btn-wrap">
               <button type="button" class="btn btn-primary btn-sm btn-full" data-action="open-add-job">
                 + เพิ่ม Job งาน
               </button>
             </div>`
          : "";

        if (matchedJobs.length === 0) {
          jobsHtml = `
            <div class="employee-body">
              ${addBtnHtml}
              <div class="no-jobs-msg">${isMe ? "ยังไม่มี Job งาน กดปุ่มด้านบนเพื่อเริ่มเพิ่มงานแรก" : "พนักงานคนนี้ยังไม่มี Job งาน"}</div>
            </div>
          `;
        } else {
          const items = matchedJobs.map((job) => {
            const pct = clampPercent(job.progress);
            const isCompleted = job.status === "completed";
            const isActive = job.job_id === state.selectedJobId;
            const logCount = state.progressLogs.filter((p) => p.job_id === job.job_id).length;
            const dl = getDeadlineMeta(job);

            const deadlineMiniHtml = dl
              ? `
                <div class="job-deadline-mini">
                  <div class="job-deadline-mini-head ${dl.level}">
                    <span>⏱ ${escapeHtml(dl.dateText)}</span>
                    <span>${escapeHtml(dl.text)}</span>
                  </div>
                  <div class="deadline-track">
                    <div class="deadline-fill ${dl.level}" style="width: ${dl.widthPct}%"></div>
                  </div>
                </div>
              `
              : "";

            return `
              <button type="button" class="job-item ${isActive ? "active" : ""} ${isCompleted ? "is-completed" : ""}" data-action="select-job" data-job-id="${escapeHtml(job.job_id)}">
                <div class="job-item-top">
                  <span class="job-item-title">${escapeHtml(job.title)}</span>
                  <span class="job-item-pct">${pct}%</span>
                </div>
                <div class="progress-track">
                  <div class="progress-fill ${isCompleted ? "is-completed" : ""}" style="width: ${pct}%"></div>
                </div>
                ${deadlineMiniHtml}
                <div class="job-item-meta">
                  <span>${logCount} ความคืบหน้า</span>
                  ${isCompleted ? `<span class="mini-done-badge">✓ สำเร็จแล้ว</span>` : `<span>กำลังดำเนินการ</span>`}
                </div>
              </button>
            `;
          }).join("");

          jobsHtml = `
            <div class="employee-body">
              ${addBtnHtml}
              ${items}
            </div>
          `;
        }
      }

      cardsHtml.push(`
        <div class="employee-card ${isMe ? "is-me" : ""} ${isExpanded ? "is-expanded" : ""}">
          <button type="button" class="employee-header" data-action="toggle-user" data-user-id="${escapeHtml(u.user_id)}">
            <div class="employee-top-row">
              <div class="employee-identity">
                <div class="avatar">${escapeHtml(getInitial(u.username))}</div>
                <div class="employee-name-wrap">
                  <div class="employee-name">
                    <span>${escapeHtml(u.username)}</span>
                    ${isMe ? `<span class="me-tag">คุณ</span>` : ""}
                  </div>
                  <div class="employee-stats">
                    ทั้งหมด ${jobCount} งาน • สำเร็จ ${doneCount} งาน • เฉลี่ย ${avgPct}%
                  </div>
                </div>
              </div>
              <span class="chevron">▼</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${jobCount > 0 && doneCount === jobCount ? "is-completed" : ""}" style="width: ${avgPct}%"></div>
            </div>
          </button>
          ${jobsHtml}
        </div>
      `);
    }

    if (cardsHtml.length === 0) {
      el.employeeList.innerHTML = `<div class="empty-progress-box">ไม่พบพนักงานหรือ Job ที่ค้นหา</div>`;
    } else {
      el.employeeList.innerHTML = cardsHtml.join("");
    }
  }

  /* =========================================================
     RENDER RIGHT PANE (SELECTED JOB & PROGRESS DETAILS)
     ========================================================= */
  function renderRightPane() {
    const job = state.jobs.find((j) => j.job_id === state.selectedJobId);
    if (!job) {
      el.detailEmpty.classList.remove("hidden");
      el.detailContent.classList.add("hidden");
      return;
    }

    el.detailEmpty.classList.add("hidden");
    el.detailContent.classList.remove("hidden");

    const owner = state.users.find((u) => u.user_id === job.user_id);
    const isOwner = state.user.role !== "admin" && job.user_id === state.user.user_id;
    const isCompleted = job.status === "completed";
    const pct = clampPercent(job.progress);

    el.detailOwnerBadge.textContent = "พนักงาน: " + (owner ? owner.username : "-");
    el.detailPermissionBadge.textContent = isOwner ? "งานของคุณ (แก้ไขได้)" : "โหมดดูอย่างเดียว";
    el.detailPermissionBadge.classList.toggle("is-owner", isOwner);

    el.detailStatusBadge.textContent = isCompleted ? "✓ ปิดจบงานแล้ว" : "กำลังดำเนินการ";
    el.detailStatusBadge.classList.toggle("is-completed", isCompleted);

    el.detailJobOwnerActions.classList.toggle("hidden", !isOwner);
    el.detailJobProgressControls.classList.toggle("hidden", !isOwner);
    el.btnOpenAddProgress.classList.toggle("hidden", !isOwner);

    el.detailJobTitle.textContent = job.title;
    if (job.description) {
      el.detailJobDesc.textContent = job.description;
      el.detailJobDesc.classList.remove("hidden");
    } else {
      el.detailJobDesc.classList.add("hidden");
    }

    el.detailJobPercent.textContent = pct + "%";
    el.detailJobPercent.classList.toggle("is-completed", isCompleted);
    el.detailJobBar.style.width = pct + "%";
    el.detailJobBar.classList.toggle("is-completed", isCompleted);

    // แสดงแท่ง Deadline ในหน้ารายละเอียด Job
    const dl = getDeadlineMeta(job);
    el.detailDeadlineInput.value = job.deadline || "";
    el.btnClearDeadline.classList.toggle("hidden", !job.deadline);
    if (dl) {
      el.detailDeadlineBox.classList.remove("hidden");
      el.detailDeadlineDateLabel.textContent = `⏱ Deadline: ${dl.dateText}`;
      el.detailDeadlineDaysBadge.textContent = dl.text;
      el.detailDeadlineDaysBadge.className = `deadline-days-badge ${dl.level}`;
      el.detailDeadlineBar.style.width = dl.widthPct + "%";
      el.detailDeadlineBar.className = `deadline-fill ${dl.level}`;
    } else {
      el.detailDeadlineBox.classList.add("hidden");
    }

    // Highlight Main Job 20/40/60/80/100 buttons
    el.jobPercentButtons.querySelectorAll(".step-btn").forEach((btn) => {
      const val = Number(btn.dataset.percent);
      btn.classList.toggle("active", val === pct);
      btn.classList.toggle("reached", val < pct);
    });

    if (isCompleted) {
      el.btnCompleteJob.textContent = "↺ เปิดงานใหม่อีกครั้ง";
      el.btnCompleteJob.classList.add("is-done");
    } else {
      el.btnCompleteJob.textContent = "✓ ปิดจบงาน (ทำสำเร็จแล้ว)";
      el.btnCompleteJob.classList.remove("is-done");
    }

    // Progress Logs (รายละเอียดความคืบหน้าอย่างเดียว ไม่มีเปอร์เซ็นต์)
    const logs = getLogsByJob(job.job_id);
    el.progressCount.textContent = String(logs.length);

    if (logs.length === 0) {
      el.progressList.innerHTML = `
        <div class="empty-progress-box">
          ${isOwner
            ? "ยังไม่มีบันทึกความคืบหน้า กดปุ่ม <strong>+ เพิ่มความคืบหน้า</strong> เพื่อเริ่มอัปเดตงาน"
            : "ยังไม่มีบันทึกความคืบหน้าสำหรับงานนี้"}
        </div>
      `;
      return;
    }

    el.progressList.innerHTML = logs.map((log) => {
      const ownerActionsHtml = isOwner
        ? `
          <div class="icon-actions">
            <button type="button" class="btn btn-ghost btn-xs" data-action="edit-log" data-log-id="${escapeHtml(log.log_id)}">แก้ไข</button>
            <button type="button" class="btn btn-danger-ghost btn-xs" data-action="delete-log" data-log-id="${escapeHtml(log.log_id)}">ลบ</button>
          </div>
        `
        : "";

      return `
        <article class="progress-card">
          <div class="progress-card-top">
            <div>
              <div class="progress-card-text">${escapeHtml(log.detail)}</div>
              <div class="progress-card-time">อัปเดตเมื่อ ${escapeHtml(formatDate(log.updated_at || log.created_at))}</div>
            </div>
            ${ownerActionsHtml}
          </div>
        </article>
      `;
    }).join("");
  }

  /* =========================================================
     JOB CRUD ACTIONS (OPTIMISTIC & INSTANT)
     ========================================================= */
  function openJobModal(job = null) {
    el.jobModalError.classList.add("hidden");
    if (job) {
      el.jobModalTitle.textContent = "แก้ไข Job งาน";
      el.jobModalId.value = job.job_id;
      el.jobTitleInput.value = job.title;
      el.jobDescInput.value = job.description || "";
      el.jobDeadlineInput.value = job.deadline || "";
    } else {
      el.jobModalTitle.textContent = "เพิ่ม Job งานใหม่";
      el.jobModalId.value = "";
      el.jobTitleInput.value = "";
      el.jobDescInput.value = "";
      el.jobDeadlineInput.value = "";
    }
    el.jobModal.classList.remove("hidden");
    el.jobTitleInput.focus();
  }

  function handleSaveJob() {
    el.jobModalError.classList.add("hidden");
    const jobId = el.jobModalId.value;
    const title = el.jobTitleInput.value.trim();
    const description = el.jobDescInput.value.trim();
    const deadline = el.jobDeadlineInput.value.trim();

    if (!title) {
      el.jobModalError.textContent = "กรุณากรอกชื่อ Job / Project";
      el.jobModalError.classList.remove("hidden");
      return;
    }

    const now = new Date().toISOString();
    el.jobModal.classList.add("hidden");

    if (jobId) {
      // Optimistic Edit Job
      const job = state.jobs.find((j) => j.job_id === jobId);
      if (!job) return;
      const prev = { ...job };
      job.title = title;
      job.description = description;
      job.deadline = deadline;
      job.updated_at = now;
      renderLeftPane();
      renderRightPane();
      showToast("แก้ไข Job เรียบร้อยแล้ว");

      enqueueWrite(async () => {
        try {
          const res = await apiRequest("updateJob", {
            job_id: resolveId(jobId),
            title,
            description,
            deadline
          });
          replaceJobInState(res.job);
        } catch (err) {
          replaceJobInState(prev);
          renderLeftPane();
          renderRightPane();
          showToast("บันทึกไม่สำเร็จ: " + err.message);
        }
      });
    } else {
      // Optimistic Add Job
      const tempId = "tmp_j_" + Date.now();
      const optimisticJob = {
        job_id: tempId,
        user_id: state.user.user_id,
        title,
        description,
        progress: 0,
        status: "in_progress",
        created_at: now,
        updated_at: now,
        completed_at: "",
        deadline
      };
      state.jobs.push(optimisticJob);
      state.expandedUserId = state.user.user_id;
      state.selectedJobId = tempId;
      el.workspace.classList.add("mobile-detail-open");
      renderLeftPane();
      renderRightPane();
      showToast("เพิ่ม Job งานเรียบร้อยแล้ว");

      enqueueWrite(async () => {
        try {
          const res = await apiRequest("addJob", { title, description, deadline });
          const realId = res.job.job_id;
          tempIdMap.set(tempId, realId);
          // แทนที่ tempId ด้วย realId แบบเนียนๆ
          const idx = state.jobs.findIndex((j) => j.job_id === tempId);
          if (idx >= 0) {
            state.jobs[idx] = { ...state.jobs[idx], job_id: realId, created_at: res.job.created_at };
          }
          state.progressLogs.forEach((p) => {
            if (p.job_id === tempId) p.job_id = realId;
          });
          if (state.selectedJobId === tempId) {
            state.selectedJobId = realId;
          }
          renderLeftPane();
          renderRightPane();
        } catch (err) {
          state.jobs = state.jobs.filter((j) => j.job_id !== tempId);
          if (state.selectedJobId === tempId) state.selectedJobId = null;
          renderLeftPane();
          renderRightPane();
          showToast("เพิ่ม Job ไม่สำเร็จ: " + err.message);
        }
      });
    }
  }

  function handleUpdateJobDeadline(deadlineVal) {
    const job = state.jobs.find((j) => j.job_id === state.selectedJobId);
    if (!job || state.user.role === "admin" || job.user_id !== state.user.user_id) return;

    const cleanDeadline = String(deadlineVal || "").trim();
    if ((job.deadline || "") === cleanDeadline) return;

    const jobId = job.job_id;
    const prev = { ...job };
    job.deadline = cleanDeadline;
    job.updated_at = new Date().toISOString();
    renderLeftPane();
    renderRightPane();
    showToast(cleanDeadline ? "บันทึกวันที่ Deadline แล้ว" : "ล้างวันที่ Deadline แล้ว");

    enqueueWrite(async () => {
      try {
        await apiRequest("updateJob", {
          job_id: resolveId(jobId),
          deadline: cleanDeadline
        });
      } catch (err) {
        replaceJobInState(prev);
        renderLeftPane();
        renderRightPane();
        showToast("บันทึก Deadline ไม่สำเร็จ: " + err.message);
      }
    });
  }

  function handleUpdateJobPercent(percent) {
    const job = state.jobs.find((j) => j.job_id === state.selectedJobId);
    if (!job || job.user_id !== state.user.user_id) return;
    if (clampPercent(job.progress) === percent && job.status !== "completed") return;

    const jobId = job.job_id;
    const prev = { ...job };
    const now = new Date().toISOString();

    // อัปเดตหน้าจอทันที (0ms)
    job.progress = percent;
    if (percent < 100 && job.status === "completed") {
      job.status = "in_progress";
      job.completed_at = "";
    }
    job.updated_at = now;
    renderLeftPane();
    renderRightPane();

    enqueueWrite(async () => {
      try {
        await apiRequest("updateJob", {
          job_id: resolveId(jobId),
          progress: percent
        });
      } catch (err) {
        replaceJobInState(prev);
        renderLeftPane();
        renderRightPane();
        showToast("อัปเดตไม่สำเร็จ: " + err.message);
      }
    });
  }

  function handleToggleCompleteJob() {
    const job = state.jobs.find((j) => j.job_id === state.selectedJobId);
    if (!job || job.user_id !== state.user.user_id) return;

    const nextStatus = job.status === "completed" ? "in_progress" : "completed";
    if (nextStatus === "completed") {
      if (!confirm(`ยืนยันปิดจบงาน "${job.title}" (ทำสำเร็จแล้ว 100%) ใช่หรือไม่?`)) return;
    }

    const jobId = job.job_id;
    const prev = { ...job };
    const now = new Date().toISOString();

    // อัปเดตหน้าจอทันที
    job.status = nextStatus;
    if (nextStatus === "completed") {
      job.progress = 100;
      job.completed_at = now;
    } else {
      job.completed_at = "";
    }
    job.updated_at = now;
    renderLeftPane();
    renderRightPane();
    showToast(nextStatus === "completed" ? "ปิดจบงานเรียบร้อยแล้ว! 🎉" : "เปิดงานใหม่อีกครั้งแล้ว");

    enqueueWrite(async () => {
      try {
        await apiRequest("updateJob", {
          job_id: resolveId(jobId),
          status: nextStatus
        });
      } catch (err) {
        replaceJobInState(prev);
        renderLeftPane();
        renderRightPane();
        showToast("อัปเดตสถานะไม่สำเร็จ: " + err.message);
      }
    });
  }

  function handleDeleteJob() {
    const job = state.jobs.find((j) => j.job_id === state.selectedJobId);
    if (!job || job.user_id !== state.user.user_id) return;
    if (!confirm(`ต้องการลบ Job "${job.title}" และความคืบหน้าทั้งหมดในงานนี้ใช่หรือไม่?`)) return;

    const jobId = job.job_id;
    const prevJobs = [...state.jobs];
    const prevLogs = [...state.progressLogs];

    // ลบจากหน้าจอทันที
    state.jobs = state.jobs.filter((j) => j.job_id !== jobId);
    state.progressLogs = state.progressLogs.filter((p) => p.job_id !== jobId);
    state.selectedJobId = null;
    el.workspace.classList.remove("mobile-detail-open");
    renderLeftPane();
    renderRightPane();
    showToast("ลบ Job งานเรียบร้อยแล้ว");

    enqueueWrite(async () => {
      try {
        await apiRequest("deleteJob", { job_id: resolveId(jobId) });
      } catch (err) {
        state.jobs = prevJobs;
        state.progressLogs = prevLogs;
        renderLeftPane();
        renderRightPane();
        showToast("ลบ Job ไม่สำเร็จ: " + err.message);
      }
    });
  }

  function replaceJobInState(updatedJob) {
    if (!updatedJob) return;
    const idx = state.jobs.findIndex((j) => j.job_id === updatedJob.job_id);
    if (idx >= 0) {
      state.jobs[idx] = updatedJob;
    } else {
      state.jobs.push(updatedJob);
    }
  }

  /* =========================================================
     PROGRESS LOG CRUD ACTIONS (OPTIMISTIC & DETAIL ONLY)
     ========================================================= */
  function openProgressModal(log = null) {
    el.progressModalError.classList.add("hidden");
    if (log) {
      el.progressModalTitle.textContent = "แก้ไขความคืบหน้า";
      el.progressModalId.value = log.log_id;
      el.progressDetailInput.value = log.detail;
    } else {
      el.progressModalTitle.textContent = "เพิ่มความคืบหน้า";
      el.progressModalId.value = "";
      el.progressDetailInput.value = "";
    }
    el.progressModal.classList.remove("hidden");
    el.progressDetailInput.focus();
  }

  function handleSaveProgress() {
    el.progressModalError.classList.add("hidden");
    const logId = el.progressModalId.value;
    const detail = el.progressDetailInput.value.trim();

    if (!detail) {
      el.progressModalError.textContent = "กรุณากรอกรายละเอียดความคืบหน้า";
      el.progressModalError.classList.remove("hidden");
      return;
    }

    const now = new Date().toISOString();
    el.progressModal.classList.add("hidden");

    if (logId) {
      const log = state.progressLogs.find((p) => p.log_id === logId);
      if (!log) return;
      const prev = { ...log };
      log.detail = detail;
      log.updated_at = now;
      renderRightPane();
      showToast("แก้ไขความคืบหน้าเรียบร้อยแล้ว");

      enqueueWrite(async () => {
        try {
          await apiRequest("updateProgress", {
            log_id: resolveId(logId),
            detail
          });
        } catch (err) {
          replaceLogInState(prev);
          renderRightPane();
          showToast("แก้ไขไม่สำเร็จ: " + err.message);
        }
      });
    } else {
      const targetJobId = state.selectedJobId;
      const tempId = "tmp_p_" + Date.now();
      const optimisticLog = {
        log_id: tempId,
        job_id: targetJobId,
        user_id: state.user.user_id,
        detail,
        created_at: now,
        updated_at: now
      };
      state.progressLogs.push(optimisticLog);
      renderLeftPane();
      renderRightPane();
      showToast("เพิ่มความคืบหน้าเรียบร้อยแล้ว");

      enqueueWrite(async () => {
        try {
          const res = await apiRequest("addProgress", {
            job_id: resolveId(targetJobId),
            detail
          });
          const realId = res.log.log_id;
          tempIdMap.set(tempId, realId);
          const idx = state.progressLogs.findIndex((p) => p.log_id === tempId);
          if (idx >= 0) {
            state.progressLogs[idx] = { ...state.progressLogs[idx], log_id: realId, job_id: res.log.job_id };
          }
          renderRightPane();
        } catch (err) {
          state.progressLogs = state.progressLogs.filter((p) => p.log_id !== tempId);
          renderLeftPane();
          renderRightPane();
          showToast("เพิ่มความคืบหน้าไม่สำเร็จ: " + err.message);
        }
      });
    }
  }

  function handleDeleteLog(logId) {
    const log = state.progressLogs.find((p) => p.log_id === logId);
    if (!log || log.user_id !== state.user.user_id) return;
    if (!confirm("ต้องการลบรายการความคืบหน้านี้ใช่หรือไม่?")) return;

    const prevLogs = [...state.progressLogs];
    state.progressLogs = state.progressLogs.filter((p) => p.log_id !== logId);
    renderLeftPane();
    renderRightPane();
    showToast("ลบรายการความคืบหน้าแล้ว");

    enqueueWrite(async () => {
      try {
        await apiRequest("deleteProgress", { log_id: resolveId(logId) });
      } catch (err) {
        state.progressLogs = prevLogs;
        renderLeftPane();
        renderRightPane();
        showToast("ลบรายการไม่สำเร็จ: " + err.message);
      }
    });
  }

  function replaceLogInState(updatedLog) {
    if (!updatedLog) return;
    const idx = state.progressLogs.findIndex((p) => p.log_id === updatedLog.log_id);
    if (idx >= 0) {
      state.progressLogs[idx] = updatedLog;
    } else {
      state.progressLogs.push(updatedLog);
    }
  }

  /* =========================================================
     EVENT LISTENERS & INIT
     ========================================================= */
  function updatePinCounter() {
    const len = el.regPin.value.length;
    el.regPinCounter.textContent = `${len} / 8+`;
    el.regPinCounter.classList.toggle("valid", len >= 8);
  }

  function bindEvents() {
    el.tabLogin.addEventListener("click", () => switchAuthTab("login"));
    el.tabRegister.addEventListener("click", () => switchAuthTab("register"));
    el.btnLogin.addEventListener("click", handleLogin);
    el.btnRegister.addEventListener("click", handleRegister);
    el.regPin.addEventListener("input", updatePinCounter);

    [el.loginUsername, el.loginPin].forEach((input) => {
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") handleLogin();
      });
    });
    [el.regUsername, el.regPin, el.regPinConfirm].forEach((input) => {
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") handleRegister();
      });
    });

    document.querySelectorAll(".toggle-secret").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = document.getElementById(btn.dataset.target);
        if (!target) return;
        const revealed = target.classList.toggle("revealed");
        btn.textContent = revealed ? "ซ่อน" : "แสดง";
      });
    });

    el.btnRefresh.addEventListener("click", () => loadAllData(false));
    el.btnLogout.addEventListener("click", handleLogout);

    el.searchInput.addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderLeftPane();
    });

    el.btnMobileBack.addEventListener("click", () => {
      el.workspace.classList.remove("mobile-detail-open");
    });

    // Left pane accordion delegation
    el.employeeList.addEventListener("click", (e) => {
      const actionEl = e.target.closest("[data-action]");
      if (!actionEl) return;
      const action = actionEl.dataset.action;

      if (action === "toggle-user") {
        const uid = actionEl.dataset.userId;
        // ปิดคนเดิม เปิดคนใหม่ (ถ้ากดคนเดิมซ้ำให้พับเก็บ)
        state.expandedUserId = (state.expandedUserId === uid) ? null : uid;
        renderLeftPane();
      } else if (action === "open-add-job") {
        openJobModal(null);
      } else if (action === "select-job") {
        state.selectedJobId = actionEl.dataset.jobId;
        el.workspace.classList.add("mobile-detail-open");
        renderLeftPane();
        renderRightPane();
      }
    });

    // Right pane job actions
    el.btnEditJob.addEventListener("click", () => {
      const job = state.jobs.find((j) => j.job_id === state.selectedJobId);
      if (job) openJobModal(job);
    });
    el.btnDeleteJob.addEventListener("click", handleDeleteJob);
    el.btnCompleteJob.addEventListener("click", handleToggleCompleteJob);

    el.jobPercentButtons.addEventListener("click", (e) => {
      const btn = e.target.closest(".step-btn");
      if (!btn) return;
      handleUpdateJobPercent(Number(btn.dataset.percent));
    });

    el.detailDeadlineInput.addEventListener("change", (e) => {
      handleUpdateJobDeadline(e.target.value);
    });

    el.btnClearDeadline.addEventListener("click", () => {
      handleUpdateJobDeadline("");
    });

    el.btnOpenAddProgress.addEventListener("click", () => openProgressModal(null));

    el.progressList.addEventListener("click", (e) => {
      const actionEl = e.target.closest("[data-action]");
      if (!actionEl) return;
      const action = actionEl.dataset.action;
      const logId = actionEl.dataset.logId;

      if (action === "edit-log") {
        const log = state.progressLogs.find((p) => p.log_id === logId);
        if (log) openProgressModal(log);
      } else if (action === "delete-log") {
        handleDeleteLog(logId);
      }
    });

    // Modals
    el.btnSaveJob.addEventListener("click", handleSaveJob);
    el.btnSaveProgress.addEventListener("click", handleSaveProgress);

    document.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = document.getElementById(btn.dataset.close);
        if (target) target.classList.add("hidden");
      });
    });

    [el.jobModal, el.progressModal].forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) backdrop.classList.add("hidden");
      });
    });
  }

  function init() {
    if (IS_DEMO) {
      el.demoBanner.classList.remove("hidden");
    }

    bindEvents();

    const saved = sessionStorage.getItem(SESSION_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.user && parsed.token) {
          state.user = parsed.user;
          state.token = parsed.token;
          state.expandedUserId = null; // เริ่มต้นปิดขยายทั้งหมด
          enterApp();
          loadAllData();
          return;
        }
      } catch (_) {
        sessionStorage.removeItem(SESSION_KEY);
      }
    }
  }

  init();
})();
