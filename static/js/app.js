// ══════════════════════════════════════════════════════
//  ALB-ACCESS CONTROL SYSTEM — Frontend SPA
// ══════════════════════════════════════════════════════

const API = "";
const MQTT_WS_URL = "ws://localhost:9001";
const WS_URL = `ws://${location.host}/ws`;

// ── State ────────────────────────────────────────────
let mqttClient = null;
let wsClient = null;
let modelsLoaded = false;
let currentUser = null;   // { id, name, surname, email, is_admin }

// Camera states per context
const cameras = {
    login:    { stream: null, loop: null, detected: false, detecting: false },
    register: { stream: null, loop: null, detected: false, detecting: false },
    admin:    { stream: null, loop: null, detected: false, detecting: false },
};

// ── Init ─────────────────────────────────────────────
document.addEventListener("DOMContentLoaded", () => {
    loadFaceModels();
    listAllCameras();
});

// ══════════════════════════════════════════════════════
//  NAVIGATION (SPA router)
// ══════════════════════════════════════════════════════
function navigateTo(screen) {
    // Stop all cameras
    Object.keys(cameras).forEach(k => stopCamera(k));

    document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
    const target = document.getElementById(`screen-${screen}`);
    if (target) target.classList.add("active");

    // Reset sub-states
    if (screen === "login") resetLoginScreen();
    if (screen === "register") resetRegisterScreen();
    if (screen === "admin") {
        connectWebSocket();
        connectMQTT();
        loadUsers();
        loadHistory();
        loadTelegramLogs();
        loadAdminProfile();
    }
    if (screen === "profile") loadUserProfile();
}

function logout() {
    currentUser = null;
    Object.keys(cameras).forEach(k => stopCamera(k));
    navigateTo("landing");
}

// ══════════════════════════════════════════════════════
//  FACE-API.JS MODELS
// ══════════════════════════════════════════════════════
async function loadFaceModels() {
    try {
        await faceapi.nets.tinyFaceDetector.loadFromUri("/static/models");
        await faceapi.nets.faceLandmark68Net.loadFromUri("/static/models");
        await faceapi.nets.faceRecognitionNet.loadFromUri("/static/models");
        modelsLoaded = true;
        console.log("[FACE] Models loaded");
    } catch (e) {
        console.error("[FACE] Error:", e);
    }
}

// ══════════════════════════════════════════════════════
//  CAMERA MANAGEMENT (generic)
// ══════════════════════════════════════════════════════
async function listAllCameras() {
    try {
        const tempStream = await navigator.mediaDevices.getUserMedia({ video: true });
        tempStream.getTracks().forEach(t => t.stop());
    } catch (e) { /* user may deny */ }
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cams = devices.filter(d => d.kind === "videoinput");

    ["login-camera-select", "reg-camera-select", "admin-camera-select"].forEach(id => {
        const sel = document.getElementById(id);
        if (!sel) return;
        sel.innerHTML = "";
        cams.forEach((c, i) => {
            const opt = document.createElement("option");
            opt.value = c.deviceId;
            opt.textContent = c.label || `Camara ${i + 1}`;
            sel.appendChild(opt);
        });
        if (cams.length === 0) sel.innerHTML = '<option value="">No hay camaras</option>';
    });
}

async function startCamera(ctx, selectId, videoId) {
    const cam = cameras[ctx];
    if (cam.stream) return;

    const deviceId = document.getElementById(selectId)?.value;
    const constraints = {
        video: deviceId ? { deviceId: { exact: deviceId }, width: 640, height: 480 }
                        : { width: 640, height: 480 }
    };

    try {
        cam.stream = await navigator.mediaDevices.getUserMedia(constraints);
        const video = document.getElementById(videoId);
        video.srcObject = cam.stream;

        await new Promise(resolve => {
            const check = () => {
                if (video.videoWidth > 0) resolve();
                else requestAnimationFrame(check);
            };
            video.addEventListener("playing", check, { once: true });
        });

        return true;
    } catch (e) {
        console.error(`[CAM:${ctx}] Error:`, e);
        return false;
    }
}

function stopCamera(ctx) {
    const cam = cameras[ctx];
    if (cam.stream) {
        cam.stream.getTracks().forEach(t => t.stop());
        cam.stream = null;
    }
    if (cam.loop) {
        cancelAnimationFrame(cam.loop);
        cam.loop = null;
    }
    cam.detected = false;
    cam.detecting = false;
}

// Face detection loop (generic)
function runFaceDetection(ctx, videoId, overlayId, ovalSel, badgeId, textId) {
    const cam = cameras[ctx];
    const video = document.getElementById(videoId);
    const overlay = document.getElementById(overlayId);
    const ovalEl = document.querySelector(`#screen-${ctx === "admin" ? "admin" : ctx} .oval-guide`)
                 || document.querySelector(`#${ctx === "register" ? "reg-camera-viewport" : "screen-" + ctx} .oval-guide`);
    const badge = document.getElementById(badgeId);
    const text = document.getElementById(textId);

    if (!overlay || !video) return;
    overlay.width = video.videoWidth;
    overlay.height = video.videoHeight;
    const octx = overlay.getContext("2d");

    let lastDetections = null;
    let lastInOval = false;

    // Render loop
    const render = () => {
        if (!cam.stream) return;
        const w = overlay.width, h = overlay.height;
        octx.clearRect(0, 0, w, h);

        if (lastDetections && lastDetections.length > 0) {
            const det = lastDetections[0];
            const pts = det.landmarks.positions;
            octx.fillStyle = lastInOval ? "rgba(0,240,212,0.6)" : "rgba(100,150,255,0.6)";
            pts.forEach(pt => { octx.beginPath(); octx.arc(pt.x, pt.y, 2, 0, Math.PI * 2); octx.fill(); });

            const box = det.detection.box;
            octx.strokeStyle = lastInOval ? "rgba(0,240,212,0.5)" : "rgba(239,68,68,0.5)";
            octx.lineWidth = 2;
            octx.setLineDash([5, 5]);
            octx.strokeRect(box.x, box.y, box.width, box.height);
            octx.setLineDash([]);
        }

        cam.loop = requestAnimationFrame(render);
    };

    // Detection loop
    const detect = async () => {
        while (cam.stream && modelsLoaded) {
            cam.detecting = true;
            const dets = await faceapi.detectAllFaces(
                video, new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.3 })
            ).withFaceLandmarks();

            lastDetections = dets;
            const w = overlay.width, h = overlay.height;
            const ox = w / 2, oy = h * 0.42;
            const rx = w * 0.25, ry = h * 0.38;

            if (dets.length > 0) {
                const box = dets[0].detection.box;
                const cx = box.x + box.width / 2;
                const cy = box.y + box.height / 2;
                const dx = (cx - ox) / rx;
                const dy = (cy - oy) / ry;
                lastInOval = (dx * dx + dy * dy) <= 1.5;
            } else {
                lastInOval = false;
            }

            cam.detected = lastInOval;

            // Update UI
            if (lastInOval) {
                badge.className = "face-badge detected";
                text.textContent = "Cara detectada";
                if (ovalEl) ovalEl.classList.add("detected");
            } else if (dets.length > 0) {
                badge.className = "face-badge";
                text.textContent = "Centra tu cara en el ovalo";
                if (ovalEl) ovalEl.classList.remove("detected");
            } else {
                badge.className = "face-badge";
                text.textContent = "Buscando cara...";
                if (ovalEl) ovalEl.classList.remove("detected");
            }

            await new Promise(r => setTimeout(r, 120));
        }
        cam.detecting = false;
    };

    render();
    detect();
}

// Get face descriptor
async function getFaceDescriptor(videoId) {
    const video = document.getElementById(videoId);
    if (!video || !modelsLoaded || video.videoWidth === 0) return null;
    const det = await faceapi
        .detectSingleFace(video, new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.4 }))
        .withFaceLandmarks()
        .withFaceDescriptor();
    return det ? Array.from(det.descriptor) : null;
}

// Capture frame as blob
function captureFrame(videoId) {
    return new Promise(resolve => {
        const video = document.getElementById(videoId);
        if (!video || video.videoWidth === 0) { resolve(null); return; }
        const c = document.createElement("canvas");
        c.width = video.videoWidth;
        c.height = video.videoHeight;
        c.getContext("2d").drawImage(video, 0, 0);
        c.toBlob(blob => resolve(blob), "image/jpeg", 0.92);
    });
}

// ══════════════════════════════════════════════════════
//  LOGIN FLOW
// ══════════════════════════════════════════════════════
function resetLoginScreen() {
    document.getElementById("login-step-camera").classList.add("active");
    document.getElementById("login-step-scan").classList.remove("active");
    document.getElementById("login-result").classList.add("hidden");
    document.getElementById("login-instruction").textContent = "Coloca tu cara en el ovalo";
    document.getElementById("login-countdown").classList.add("hidden");
    document.getElementById("login-scan-effect").classList.remove("active");
}

async function startLoginCamera() {
    const ok = await startCamera("login", "login-camera-select", "login-video");
    if (!ok) return;

    document.getElementById("login-step-camera").classList.remove("active");
    document.getElementById("login-step-scan").classList.add("active");

    runFaceDetection("login", "login-video", "login-overlay", null, "login-face-status", "login-face-text");

    // Watch for face detected → start countdown
    watchForFace("login");
}

function watchForFace(ctx) {
    const cam = cameras[ctx];
    const check = () => {
        if (!cam.stream) return;
        if (cam.detected) {
            startLoginCountdown();
        } else {
            setTimeout(check, 300);
        }
    };
    setTimeout(check, 500);
}

async function startLoginCountdown() {
    const cam = cameras.login;
    const instruction = document.getElementById("login-instruction");
    const countdown = document.getElementById("login-countdown");
    const countText = document.getElementById("login-countdown-text");
    const scanEffect = document.getElementById("login-scan-effect");

    instruction.textContent = "Quedate quieto - Escaneando...";
    countdown.classList.remove("hidden");
    scanEffect.classList.add("active");

    // 5 second countdown
    for (let i = 5; i >= 1; i--) {
        countText.textContent = i;
        await new Promise(r => setTimeout(r, 1000));
        // If face lost during countdown, restart watch
        if (!cam.detected) {
            countdown.classList.add("hidden");
            scanEffect.classList.remove("active");
            instruction.textContent = "Cara perdida. Coloca tu cara en el ovalo.";
            watchForFace("login");
            return;
        }
    }

    countdown.classList.add("hidden");
    instruction.textContent = "Procesando...";

    // Get descriptor and recognize
    const descriptor = await getFaceDescriptor("login-video");
    scanEffect.classList.remove("active");

    if (!descriptor) {
        instruction.textContent = "No se pudo capturar. Intentalo de nuevo.";
        watchForFace("login");
        return;
    }

    // Send to backend
    const formData = new FormData();
    formData.append("descriptor", JSON.stringify(descriptor));

    try {
        const res = await fetch(`${API}/api/access/recognize`, { method: "POST", body: formData });
        const data = await res.json();
        showLoginResult(data);
    } catch (e) {
        instruction.textContent = "Error de conexion. Intentalo de nuevo.";
        watchForFace("login");
    }
}

async function showLoginResult(data) {
    const overlay = document.getElementById("login-result");
    const content = document.getElementById("login-result-content");
    const granted = data.status === "granted";

    stopCamera("login");

    if (granted) {
        // Fetch full user data from backend
        let fullUser = null;
        try {
            const res = await fetch(`${API}/api/users/${data.user_id}`);
            if (res.ok) fullUser = await res.json();
        } catch (e) { console.error(e); }

        const isAdmin = fullUser ? (fullUser.is_admin === 1 || fullUser.is_admin === true) : false;

        currentUser = {
            id: data.user_id,
            name: fullUser ? fullUser.name : data.name,
            surname: fullUser ? fullUser.surname : "",
            email: fullUser ? fullUser.email : (data.email || ""),
            is_admin: isAdmin,
        };

        console.log("[LOGIN] currentUser:", JSON.stringify(currentUser));

        const displayName = fullUser ? `${fullUser.name} ${fullUser.surname}` : data.name;
        const roleTag = isAdmin ? '<div style="color:var(--accent);font-size:0.8rem;margin-top:4px;">Administrador</div>' : '';

        content.className = "result-card granted";
        content.innerHTML = `
            <div class="result-icon granted">&#10003;</div>
            <div class="result-title">Acceso Permitido</div>
            <div class="result-name">Persona identificada</div>
            <div class="result-name" style="font-size:1.3rem;color:var(--accent);font-family:var(--font-display);font-weight:600;">${displayName}</div>
            ${roleTag}
            <div class="result-name" style="margin-top:16px;font-size:0.85rem;color:var(--text-secondary);">Accediendo en <span id="auto-enter-count">3</span>s...</div>
        `;

        // Auto-enter after 3 seconds countdown
        let autoCount = 3;
        const autoInterval = setInterval(() => {
            autoCount--;
            const el = document.getElementById("auto-enter-count");
            if (el) el.textContent = autoCount;
            if (autoCount <= 0) {
                clearInterval(autoInterval);
                enterProfile();
            }
        }, 1000);
    } else {
        content.className = "result-card denied";
        content.innerHTML = `
            <div class="result-icon denied">&#10007;</div>
            <div class="result-title">Acceso Denegado</div>
            <div class="result-name">Usuario no reconocido</div>
            <div class="result-actions" style="margin-top:24px;">
                <button class="btn-accent btn-full" onclick="navigateTo('login')">Reintentar</button>
                <button class="btn-landing btn-forgot" style="margin-top:6px;" onclick="navigateTo('forgot')">Problemas de inicio de sesion</button>
            </div>
        `;
    }

    overlay.classList.remove("hidden");
}

function enterProfile() {
    document.getElementById("login-result").classList.add("hidden");
    if (currentUser && currentUser.is_admin) {
        navigateTo("admin");
    } else {
        navigateTo("profile");
    }
}

// ══════════════════════════════════════════════════════
//  REGISTER FLOW
// ══════════════════════════════════════════════════════
let regEmail = "";
let regName = "";
let regSurname = "";

function resetRegisterScreen() {
    regEmail = ""; regName = ""; regSurname = "";
    showRegStep(1);
    document.getElementById("reg-name").value = "";
    document.getElementById("reg-surname").value = "";
    document.getElementById("reg-email").value = "";
    document.getElementById("reg-code").value = "";
    hideError("reg-error-1");
    hideError("reg-error-2");
    hideError("reg-error-3");
    document.getElementById("btn-capture-face").classList.add("hidden");
    const vp = document.getElementById("reg-camera-viewport");
    if (vp) vp.style.display = "none";
}

function showRegStep(n) {
    document.querySelectorAll(".reg-step").forEach(s => s.classList.remove("active"));
    const target = document.getElementById(n === "success" ? "reg-step-success" : `reg-step-${n}`);
    if (target) target.classList.add("active");

    document.querySelectorAll(".progress-step").forEach(s => {
        const sn = parseInt(s.dataset.step);
        s.classList.remove("active", "done");
        if (n === "success") { s.classList.add("done"); }
        else if (sn < n) s.classList.add("done");
        else if (sn === n) s.classList.add("active");
    });
}

async function registerStep1() {
    regName = document.getElementById("reg-name").value.trim();
    regSurname = document.getElementById("reg-surname").value.trim();
    regEmail = document.getElementById("reg-email").value.trim();

    if (!regName || !regSurname || !regEmail) {
        showError("reg-error-1", "Rellena todos los campos");
        return;
    }

    hideError("reg-error-1");

    try {
        const res = await fetch(`${API}/api/users/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: regName, surname: regSurname, email: regEmail }),
        });
        const data = await res.json();

        if (res.ok) {
            showRegStep(2);
        } else {
            showError("reg-error-1", data.detail || "Error al registrar");
        }
    } catch (e) {
        showError("reg-error-1", "Error de conexion: " + e.message);
    }
}

async function registerStep2() {
    const code = document.getElementById("reg-code").value.trim();
    if (!code) { showError("reg-error-2", "Introduce el codigo"); return; }

    hideError("reg-error-2");

    try {
        const res = await fetch(`${API}/api/users/verify`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: regEmail, code }),
        });
        const data = await res.json();

        if (res.ok) {
            showRegStep(3);
        } else {
            showError("reg-error-2", data.detail || "Codigo incorrecto");
        }
    } catch (e) {
        showError("reg-error-2", "Error: " + e.message);
    }
}

async function startRegisterCamera() {
    const vp = document.getElementById("reg-camera-viewport");
    vp.style.display = "block";

    const ok = await startCamera("register", "reg-camera-select", "reg-video");
    if (!ok) { vp.style.display = "none"; return; }

    runFaceDetection("register", "reg-video", "reg-overlay", null, "reg-face-status", "reg-face-text");

    // Show capture button when face detected
    const checkFace = () => {
        if (!cameras.register.stream) return;
        if (cameras.register.detected) {
            document.getElementById("btn-capture-face").classList.remove("hidden");
        } else {
            document.getElementById("btn-capture-face").classList.add("hidden");
            setTimeout(checkFace, 300);
        }
    };
    setTimeout(checkFace, 500);
}

async function registerStep3Capture() {
    const cam = cameras.register;
    if (!cam.detected) {
        showError("reg-error-3", "Coloca tu cara en el ovalo");
        return;
    }

    hideError("reg-error-3");
    const scanEffect = document.getElementById("reg-scan-effect");
    const countdown = document.getElementById("reg-countdown");
    const countText = document.getElementById("reg-countdown-text");

    scanEffect.classList.add("active");
    countdown.classList.remove("hidden");

    // 5 second countdown
    for (let i = 5; i >= 1; i--) {
        countText.textContent = i;
        await new Promise(r => setTimeout(r, 1000));
        if (!cam.detected) {
            scanEffect.classList.remove("active");
            countdown.classList.add("hidden");
            showError("reg-error-3", "Cara perdida. Intentalo de nuevo.");
            return;
        }
    }

    countdown.classList.add("hidden");
    scanEffect.classList.remove("active");

    const blob = await captureFrame("reg-video");
    const descriptor = await getFaceDescriptor("reg-video");

    if (!blob || !descriptor) {
        showError("reg-error-3", "No se pudo capturar la cara. Intentalo de nuevo.");
        return;
    }

    const formData = new FormData();
    formData.append("file", blob, "face.jpg");
    formData.append("email", regEmail);
    formData.append("descriptor", JSON.stringify(descriptor));

    try {
        const res = await fetch(`${API}/api/users/capture-face`, { method: "POST", body: formData });
        const data = await res.json();

        if (res.ok) {
            stopCamera("register");
            document.getElementById("reg-success-name").textContent = `${regName} ${regSurname}`;
            showRegStep("success");
        } else {
            showError("reg-error-3", data.detail || "Error al registrar cara");
        }
    } catch (e) {
        showError("reg-error-3", "Error: " + e.message);
    }
}

// ══════════════════════════════════════════════════════
//  FORGOT FLOW
// ══════════════════════════════════════════════════════
function showReVerify() {
    document.getElementById("forgot-reverify").classList.remove("hidden");
}

async function forgotSendCode() {
    const email = document.getElementById("forgot-email").value.trim();
    if (!email) { showError("forgot-error", "Introduce tu correo"); return; }
    hideError("forgot-error");

    try {
        const res = await fetch(`${API}/api/users/resend-code`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email }),
        });
        const data = await res.json();

        if (res.ok) {
            document.getElementById("forgot-code-section").classList.remove("hidden");
            showError("forgot-error", "");
            const hint = document.getElementById("forgot-error");
            hint.textContent = "Codigo enviado a tu correo electronico";
            hint.classList.remove("hidden");
            hint.style.background = "rgba(0,240,212,0.1)";
            hint.style.borderColor = "rgba(0,240,212,0.3)";
            hint.style.color = "var(--accent)";
        } else {
            showError("forgot-error", data.detail || "Email no registrado. Crea una cuenta primero.");
        }
    } catch (e) {
        showError("forgot-error", "Error: " + e.message);
    }
}

async function forgotVerifyCode() {
    const email = document.getElementById("forgot-email").value.trim();
    const code = document.getElementById("forgot-code").value.trim();
    if (!code) return;

    try {
        const res = await fetch(`${API}/api/users/verify`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, code }),
        });
        if (res.ok) {
            alert("Verificacion correcta. Ahora puedes hacer login con tu cara.");
            navigateTo("login");
        } else {
            const data = await res.json();
            showError("forgot-error", data.detail || "Codigo incorrecto");
        }
    } catch (e) {
        showError("forgot-error", "Error: " + e.message);
    }
}

// ══════════════════════════════════════════════════════
//  PROFILE
// ══════════════════════════════════════════════════════
async function loadUserProfile() {
    if (!currentUser) return;
    try {
        const res = await fetch(`${API}/api/users/${currentUser.id}`);
        if (!res.ok) { console.error("Profile fetch failed"); return; }
        const data = await res.json();

        const name = data.name || "";
        const surname = data.surname || "";

        // Header
        document.getElementById("profile-name").textContent = `${name} ${surname}`.trim();
        document.getElementById("profile-email").textContent = data.email || "";

        // Avatar
        const initials = (name[0] || "?") + (surname[0] || "?");
        const avatarEl = document.getElementById("profile-avatar");
        if (data.profile_photo) {
            avatarEl.innerHTML = `<img src="${data.profile_photo}" alt="Foto">`;
        } else {
            avatarEl.innerHTML = `<span id="profile-initials">${initials.toUpperCase()}</span>`;
        }

        // Data section
        const elName = document.getElementById("profile-data-name");
        const elSurname = document.getElementById("profile-data-surname");
        const elEmail = document.getElementById("profile-data-email");
        const elCreated = document.getElementById("profile-data-created");
        if (elName) elName.textContent = name;
        if (elSurname) elSurname.textContent = surname;
        if (elEmail) elEmail.textContent = data.email || "";
        if (elCreated) elCreated.textContent = formatTime(data.created_at);

        // Phrase
        document.getElementById("profile-phrase").value = data.user_phrase || "";
    } catch (e) {
        console.error("Profile error:", e);
    }
}

async function savePhrase() {
    const btn = document.querySelector("#screen-profile .btn-sm");
    if (!currentUser || !currentUser.id) {
        if (btn) { btn.textContent = "Error: sin sesion"; btn.style.background = "var(--red)"; setTimeout(() => { btn.textContent = "Guardar"; btn.style.background = ""; }, 2000); }
        return;
    }
    const phrase = document.getElementById("profile-phrase").value;
    try {
        const res = await fetch(`${API}/api/users/update-phrase`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ user_id: currentUser.id, phrase }),
        });
        if (res.ok) {
            if (btn) { btn.textContent = "Guardado!"; btn.style.background = "var(--green)"; setTimeout(() => { btn.textContent = "Guardar"; btn.style.background = ""; }, 2000); }
        } else {
            const err = await res.json().catch(() => ({}));
            console.error("Save phrase error:", res.status, err);
            if (btn) { btn.textContent = "Error " + res.status; btn.style.background = "var(--red)"; setTimeout(() => { btn.textContent = "Guardar"; btn.style.background = ""; }, 3000); }
        }
    } catch (e) {
        console.error(e);
        if (btn) { btn.textContent = "Error conexion"; btn.style.background = "var(--red)"; setTimeout(() => { btn.textContent = "Guardar"; btn.style.background = ""; }, 2000); }
    }
}

async function uploadProfilePhoto() {
    if (!currentUser) return;
    const input = document.getElementById("profile-photo-input");
    if (!input.files.length) return;

    const formData = new FormData();
    formData.append("file", input.files[0]);

    try {
        const res = await fetch(`${API}/api/users/${currentUser.id}/photo`, {
            method: "POST",
            body: formData,
        });
        const data = await res.json();
        if (data.path) {
            const avatar = document.getElementById("profile-avatar");
            avatar.innerHTML = `<img src="${data.path}" alt="Foto">`;
        }
    } catch (e) {
        console.error(e);
    }
}

// ══════════════════════════════════════════════════════
//  ADMIN DASHBOARD
// ══════════════════════════════════════════════════════
async function loadAdminProfile() {
    if (!currentUser) return;
    try {
        const res = await fetch(`${API}/api/users/${currentUser.id}`);
        const data = await res.json();

        document.getElementById("admin-name").textContent = `${data.name} ${data.surname}`;
        document.getElementById("admin-email").textContent = data.email;
        document.getElementById("admin-phrase").value = data.user_phrase || "";

        const initials = (data.name[0] || "") + (data.surname[0] || "");
        document.getElementById("admin-initials").textContent = initials.toUpperCase();
    } catch (e) { console.error(e); }
}

async function saveAdminPhrase() {
    if (!currentUser) return;
    const phrase = document.getElementById("admin-phrase").value;
    const btn = document.querySelector("#admin-tab-overview .btn-accent.btn-sm");
    try {
        const res = await fetch(`${API}/api/users/update-phrase`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ user_id: currentUser.id, phrase }),
        });
        if (res.ok && btn) {
            const orig = btn.textContent;
            btn.textContent = "Guardado!";
            btn.style.background = "var(--green)";
            setTimeout(() => { btn.textContent = orig; btn.style.background = ""; }, 2000);
        }
    } catch (e) {
        console.error(e);
    }
}

function switchAdminTab(tab) {
    document.querySelectorAll(".admin-panel").forEach(p => p.classList.remove("active"));
    document.querySelectorAll(".admin-tabs .tab").forEach(t => t.classList.remove("active"));

    const panel = document.getElementById(`admin-tab-${tab}`);
    if (panel) panel.classList.add("active");

    // Highlight tab button
    document.querySelectorAll(".admin-tabs .tab").forEach(t => {
        if (t.textContent.toLowerCase().includes(tab.substring(0, 4)) ||
            t.onclick.toString().includes(tab)) {
            t.classList.add("active");
        }
    });
    // Fix: set active on the clicked tab directly
    event && event.target && event.target.classList.add("active");

    if (tab === "users") loadUsers();
    if (tab === "history") loadHistory();
    if (tab === "telegram") loadTelegramLogs();
}

// ── Users table ──────────────────────────────────────
async function loadUsers() {
    try {
        const res = await fetch(`${API}/api/users`);
        const data = await res.json();
        const body = document.getElementById("users-body");
        if (!body) return;

        if (data.length === 0) {
            body.innerHTML = '<tr><td colspan="6" class="empty-cell">Sin usuarios</td></tr>';
            return;
        }

        body.innerHTML = data.map(u => `
            <tr>
                <td>${u.id}</td>
                <td>${u.name} ${u.surname}</td>
                <td>${u.email}</td>
                <td>${u.verified ? '<span class="status-granted">Si</span>' : '<span class="status-denied">No</span>'}</td>
                <td>${u.face_registered ? '<span class="status-granted">Si</span>' : '<span class="status-denied">No</span>'}</td>
                <td>${formatTime(u.created_at)}</td>
                <td>${u.is_admin ? '' : `<button class="btn-delete" onclick="deleteUser(${u.id}, '${u.name} ${u.surname}')">&#128465;</button>`}</td>
            </tr>
        `).join("");
    } catch (e) {
        console.error("Users error:", e);
    }
}

// ── Charts ───────────────────────────────────────────
let chartDaily = null;
let chartDonut = null;

function updateCharts(history, usersCount) {
    const total = history.length;
    const granted = history.filter(h => h.status === "granted").length;
    const denied = total - granted;

    document.getElementById("stat-total").textContent = total;
    document.getElementById("stat-granted").textContent = granted;
    document.getElementById("stat-denied").textContent = denied;
    document.getElementById("stat-users").textContent = usersCount || "--";

    // Daily chart data (last 7 days)
    const days = {};
    for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        const key = d.toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit" });
        days[key] = { granted: 0, denied: 0 };
    }

    history.forEach(h => {
        try {
            const d = new Date(h.timestamp);
            const key = d.toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit" });
            if (days[key]) {
                if (h.status === "granted") days[key].granted++;
                else days[key].denied++;
            }
        } catch {}
    });

    const labels = Object.keys(days);
    const grantedData = labels.map(k => days[k].granted);
    const deniedData = labels.map(k => days[k].denied);

    const ctxBar = document.getElementById("chart-daily");
    if (chartDaily) chartDaily.destroy();
    chartDaily = new Chart(ctxBar, {
        type: "bar",
        data: {
            labels,
            datasets: [
                { label: "Concedidos", data: grantedData, backgroundColor: "rgba(34,197,94,0.7)", borderRadius: 4 },
                { label: "Denegados", data: deniedData, backgroundColor: "rgba(239,68,68,0.7)", borderRadius: 4 },
            ]
        },
        options: {
            responsive: true,
            plugins: { legend: { labels: { color: "#999", font: { size: 11 } } } },
            scales: {
                x: { ticks: { color: "#666" }, grid: { color: "rgba(255,255,255,0.05)" } },
                y: { beginAtZero: true, ticks: { color: "#666", stepSize: 1 }, grid: { color: "rgba(255,255,255,0.05)" } }
            }
        }
    });

    const ctxDonut = document.getElementById("chart-donut");
    if (chartDonut) chartDonut.destroy();
    chartDonut = new Chart(ctxDonut, {
        type: "doughnut",
        data: {
            labels: ["Concedidos", "Denegados"],
            datasets: [{
                data: [granted || 0, denied || 0],
                backgroundColor: ["rgba(34,197,94,0.8)", "rgba(239,68,68,0.8)"],
                borderWidth: 0,
            }]
        },
        options: {
            responsive: true,
            cutout: "65%",
            plugins: { legend: { labels: { color: "#999", font: { size: 11 } } } }
        }
    });
}

function deleteUser(userId, name) {
    showModal(
        "Eliminar Usuario",
        `Estas seguro de eliminar a <strong>${name}</strong>?<br><span style="color:var(--text-secondary);font-size:0.85rem;">No podra acceder hasta crear una cuenta nueva.</span>`,
        "Eliminar",
        async () => {
            try {
                const res = await fetch(`${API}/api/users/${userId}`, { method: "DELETE" });
                if (res.ok) {
                    loadUsers();
                } else {
                    const data = await res.json();
                    showModal("Error", data.detail || "Error al eliminar", "Cerrar");
                }
            } catch (e) {
                showModal("Error", "Error: " + e.message, "Cerrar");
            }
        }
    );
}

// ── Custom Modal ─────────────────────────────────────
function showModal(title, message, confirmText, onConfirm) {
    // Remove existing modal
    const existing = document.getElementById("custom-modal");
    if (existing) existing.remove();

    const hasCancel = !!onConfirm;

    const modal = document.createElement("div");
    modal.id = "custom-modal";
    modal.className = "modal-overlay";
    modal.innerHTML = `
        <div class="modal-card">
            <h3 class="modal-title">${title}</h3>
            <p class="modal-message">${message}</p>
            <div class="modal-actions">
                ${hasCancel ? '<button class="btn-modal btn-modal-cancel" id="modal-cancel">Cancelar</button>' : ''}
                <button class="btn-modal btn-modal-confirm ${hasCancel ? 'btn-modal-danger' : ''}" id="modal-confirm">${confirmText}</button>
            </div>
        </div>
    `;

    document.body.appendChild(modal);

    document.getElementById("modal-confirm").onclick = () => {
        modal.remove();
        if (onConfirm) onConfirm();
    };

    if (hasCancel) {
        document.getElementById("modal-cancel").onclick = () => modal.remove();
        modal.addEventListener("click", (e) => { if (e.target === modal) modal.remove(); });
    }
}

// ── History table ────────────────────────────────────
async function loadHistory() {
    try {
        const res = await fetch(`${API}/api/access/history?limit=50`);
        const data = await res.json();
        const body = document.getElementById("history-body");
        if (!body) return;

        // Update charts
        let usersCount = "--";
        try {
            const uRes = await fetch(`${API}/api/users`);
            const users = await uRes.json();
            usersCount = users.length;
        } catch {}
        if (document.getElementById("chart-daily")) {
            updateCharts(data, usersCount);
        }

        if (data.length === 0) {
            body.innerHTML = '<tr><td colspan="4" class="empty-cell">Sin registros</td></tr>';
            return;
        }

        body.innerHTML = data.map(e => `
            <tr>
                <td>${formatTime(e.timestamp)}</td>
                <td>${e.user_name}</td>
                <td class="${e.status === 'granted' ? 'status-granted' : 'status-denied'}">
                    ${e.status === 'granted' ? 'Concedido' : 'Denegado'}
                </td>
                <td>${e.method}</td>
            </tr>
        `).join("");
    } catch (e) {
        console.error("History error:", e);
    }
}

// ── Telegram logs ────────────────────────────────────
async function loadTelegramLogs() {
    try {
        const res = await fetch(`${API}/api/telegram/logs`);
        const data = await res.json();
        const body = document.getElementById("telegram-body");
        if (!body) return;

        if (data.length === 0) {
            body.innerHTML = '<tr><td colspan="3" class="empty-cell">Sin logs</td></tr>';
            return;
        }

        body.innerHTML = data.map(l => `
            <tr>
                <td>${formatTime(l.timestamp)}</td>
                <td>${l.direction}</td>
                <td style="max-width:300px;word-break:break-word;">${escapeHtml(l.message)}</td>
            </tr>
        `).join("");
    } catch (e) {
        console.error("Telegram error:", e);
    }
}

// ── Simulate ─────────────────────────────────────────
async function simulateAccess(granted) {
    try {
        await fetch(`${API}/api/access/simulate?granted=${granted}`, { method: "POST" });
    } catch (e) {
        console.error(e);
    }
}

// ── Admin camera (live recognize) ────────────────────
async function startAdminCamera() {
    const vp = document.getElementById("admin-camera-viewport");
    vp.style.display = "block";

    const ok = await startCamera("admin", "admin-camera-select", "admin-video");
    if (!ok) { vp.style.display = "none"; return; }

    runFaceDetection("admin", "admin-video", "admin-overlay", null, "admin-face-status", "admin-face-text");

    // Show recognize button when face detected
    const checkFace = () => {
        if (!cameras.admin.stream) return;
        if (cameras.admin.detected) {
            document.getElementById("btn-admin-recognize").classList.remove("hidden");
        }
        setTimeout(checkFace, 500);
    };
    checkFace();
}

function stopAdminCamera() {
    stopCamera("admin");
    const vp = document.getElementById("admin-camera-viewport");
    if (vp) vp.style.display = "none";
    document.getElementById("btn-admin-recognize").classList.add("hidden");
}

async function adminRecognize() {
    if (!cameras.admin.detected) return;
    const descriptor = await getFaceDescriptor("admin-video");
    if (!descriptor) return;
    const formData = new FormData();
    formData.append("descriptor", JSON.stringify(descriptor));
    try {
        await fetch(`${API}/api/access/recognize`, { method: "POST", body: formData });
    } catch (e) {
        console.error(e);
    }
}

// ══════════════════════════════════════════════════════
//  WEBSOCKET + MQTT (Admin dashboard)
// ══════════════════════════════════════════════════════
function connectWebSocket() {
    if (wsClient && wsClient.readyState <= 1) return;
    try {
        wsClient = new WebSocket(WS_URL);
        wsClient.onopen = () => {
            const badge = document.getElementById("admin-ws-status");
            if (badge) { badge.textContent = "WS"; badge.className = "badge badge-on"; }
            addLog("system", "WebSocket conectado");
        };
        wsClient.onmessage = (ev) => {
            const msg = JSON.parse(ev.data);
            handleEvent(msg.topic, msg.data);
        };
        wsClient.onclose = () => {
            const badge = document.getElementById("admin-ws-status");
            if (badge) { badge.textContent = "WS"; badge.className = "badge badge-off"; }
            setTimeout(connectWebSocket, 3000);
        };
        wsClient.onerror = () => {};
    } catch (e) { console.error(e); }
}

function connectMQTT() {
    if (mqttClient) return;
    try {
        mqttClient = mqtt.connect(MQTT_WS_URL, {
            clientId: "dashboard_" + Math.random().toString(16).slice(2, 8),
            reconnectPeriod: 3000,
        });
        mqttClient.on("connect", () => {
            const badge = document.getElementById("admin-mqtt-status");
            if (badge) { badge.textContent = "MQTT"; badge.className = "badge badge-on"; }
            addLog("system", "MQTT conectado");
            mqttClient.subscribe("acceso/#");
            mqttClient.subscribe("registro/#");
            mqttClient.subscribe("estado/#");
            mqttClient.subscribe("alertas/#");
            mqttClient.subscribe("control/#");
        });
        mqttClient.on("message", (topic, message) => {
            try {
                const payload = JSON.parse(message.toString());
                handleEvent(topic, payload);
            } catch {
                handleEvent(topic, message.toString());
            }
        });
        mqttClient.on("close", () => {
            const badge = document.getElementById("admin-mqtt-status");
            if (badge) { badge.textContent = "MQTT"; badge.className = "badge badge-off"; }
        });
        mqttClient.on("error", () => {});
    } catch (e) { console.error(e); }
}

let lastAccessData = null;

function handleEvent(topic, data) {
    addLog(topic, JSON.stringify(data));

    if (topic === "acceso/resultado" || topic.startsWith("acceso/")) {
        lastAccessData = data;
        loadHistory();
    }

    if (topic === "estado/hardware") {
        updateBesso(data, lastAccessData);
    }

    if (topic === "registro/nuevo_usuario") {
        loadUsers();
    }
}

// ── Besso Digital ────────────────────────────────────
let bessoTimeout = null;

function updateBesso(data, accessInfo) {
    resetBesso();
    const bessoGreen = document.getElementById("besso-led-green");
    const bessoRed = document.getElementById("besso-led-red");
    const oledStatus = document.getElementById("oled-line2");
    const oledUser = document.getElementById("oled-line3");
    const oledDatetime = document.getElementById("oled-line4");
    const relaySwitch = document.getElementById("besso-relay-switch");
    const bessoLastMsg = document.getElementById("besso-last-msg");

    const userName = data.name || (accessInfo && accessInfo.name) || "";
    const dateStr = data.datetime || "";

    if (data.led === "green") {
        bessoGreen.classList.add("besso-led-green-on");
        oledStatus.textContent = "ACCESS GRANTED";
        oledStatus.style.color = "#00ff00";
        oledStatus.style.textShadow = "0 0 6px rgba(0,255,0,0.5)";
        oledUser.textContent = userName;
        oledUser.style.color = "#ffffff";
        oledDatetime.textContent = dateStr;
        relaySwitch.classList.add("relay-on");
    } else if (data.led === "red") {
        bessoRed.classList.add("besso-led-red-on");
        oledStatus.textContent = "ACCESS DENIED";
        oledStatus.style.color = "#ff4444";
        oledStatus.style.textShadow = "0 0 6px rgba(255,68,68,0.5)";
        oledUser.textContent = userName || "Desconocido";
        oledUser.style.color = "#ff6666";
        oledDatetime.textContent = dateStr;
        relaySwitch.classList.remove("relay-on");
    }

    if (bessoLastMsg) bessoLastMsg.textContent = JSON.stringify(data);

    // Keep LED on for at least 3 seconds
    clearTimeout(bessoTimeout);
    bessoTimeout = setTimeout(resetBesso, 3000);
}

function resetBesso() {
    const bessoGreen = document.getElementById("besso-led-green");
    const bessoRed = document.getElementById("besso-led-red");
    const oledStatus = document.getElementById("oled-line2");
    const oledUser = document.getElementById("oled-line3");
    const oledDatetime = document.getElementById("oled-line4");
    const relaySwitch = document.getElementById("besso-relay-switch");
    if (!bessoGreen) return;

    bessoGreen.classList.remove("besso-led-green-on");
    bessoRed.classList.remove("besso-led-red-on");
    oledStatus.textContent = "STANDBY";
    oledStatus.style.color = "#ffcc00";
    oledStatus.style.textShadow = "0 0 4px rgba(255,204,0,0.3)";
    if (oledUser) oledUser.textContent = "";
    if (oledDatetime) oledDatetime.textContent = "";
    relaySwitch.classList.remove("relay-on");
}


// ── Event log ────────────────────────────────────────
function addLog(topic, message) {
    const log = document.getElementById("event-log");
    if (!log) return;
    const time = new Date().toLocaleTimeString("es-ES");
    const line = document.createElement("p");
    line.className = "log-line";
    line.innerHTML = `<span class="log-time">[${time}]</span> <span class="log-topic">${topic}</span> ${escapeHtml(message)}`;
    if (log.firstChild) log.insertBefore(line, log.firstChild);
    else log.appendChild(line);
    while (log.children.length > 100) log.removeChild(log.lastChild);
}

// ══════════════════════════════════════════════════════
//  HELPERS
// ══════════════════════════════════════════════════════
function showError(id, msg) {
    const el = document.getElementById(id);
    if (el) { el.textContent = msg; el.classList.remove("hidden"); }
}
function hideError(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add("hidden");
}

function formatTime(ts) {
    if (!ts) return "--";
    try {
        return new Date(ts).toLocaleString("es-ES", {
            day: "2-digit", month: "2-digit", year: "numeric",
            hour: "2-digit", minute: "2-digit", second: "2-digit",
        });
    } catch { return ts; }
}

function escapeHtml(str) {
    if (typeof str !== "string") return str;
    return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// ══════════════════════════════════════════════════════
//  LED DRAG & DROP EDITOR
// ══════════════════════════════════════════════════════
let ledEditMode = false;

function toggleLedDrag() {
    ledEditMode = !ledEditMode;
    const green = document.getElementById("besso-led-green");
    const red = document.getElementById("besso-led-red");
    const hint = document.getElementById("led-edit-hint");
    const saveBtn = document.getElementById("btn-led-save");
    const editBtn = document.getElementById("btn-led-edit");

    if (ledEditMode) {
        green.classList.add("draggable", "besso-led-green-on");
        red.classList.add("draggable", "besso-led-red-on");
        hint.classList.remove("hidden");
        saveBtn.classList.remove("hidden");
        editBtn.textContent = "Cancelar";
        makeDraggable(green);
        makeDraggable(red);
    } else {
        green.classList.remove("draggable", "besso-led-green-on");
        red.classList.remove("draggable", "besso-led-red-on");
        hint.classList.add("hidden");
        saveBtn.classList.add("hidden");
        editBtn.textContent = "Editar LEDs";
    }
}

function makeDraggable(el) {
    let dragging = false;

    const onStart = (e) => {
        if (!ledEditMode) return;
        e.preventDefault();
        dragging = true;
        el.classList.add("dragging");
    };

    const onMove = (e) => {
        if (!dragging) return;
        e.preventDefault();
        const parent = el.closest(".besso-board-real");
        const rect = parent.getBoundingClientRect();
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        const x = ((clientX - rect.left) / rect.width) * 100;
        const y = ((clientY - rect.top) / rect.height) * 100;
        el.style.left = Math.max(0, Math.min(100, x)) + "%";
        el.style.top = Math.max(0, Math.min(100, y)) + "%";
        el.style.bottom = "auto";
    };

    const onEnd = () => {
        dragging = false;
        el.classList.remove("dragging");
    };

    el.addEventListener("mousedown", onStart);
    el.addEventListener("touchstart", onStart, { passive: false });
    document.addEventListener("mousemove", onMove);
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("mouseup", onEnd);
    document.addEventListener("touchend", onEnd);
}

function saveLedPositions() {
    const green = document.getElementById("besso-led-green");
    const red = document.getElementById("besso-led-red");
    const positions = {
        greenLeft: green.style.left,
        greenTop: green.style.top,
        redLeft: red.style.left,
        redTop: red.style.top,
    };
    localStorage.setItem("ledPositions", JSON.stringify(positions));
    toggleLedDrag();

    const btn = document.getElementById("btn-led-save");
    btn.textContent = "Guardado!";
    btn.style.background = "var(--green)";
    setTimeout(() => { btn.textContent = "Guardar"; btn.style.background = ""; }, 2000);
}

// Load saved LED positions on page load
(function loadSavedLedPositions() {
    const saved = JSON.parse(localStorage.getItem("ledPositions") || "null");
    if (saved) {
        const green = document.getElementById("besso-led-green");
        const red = document.getElementById("besso-led-red");
        if (green && red) {
            if (saved.greenLeft) { green.style.left = saved.greenLeft; green.style.top = saved.greenTop; green.style.bottom = "auto"; }
            if (saved.redLeft) { red.style.left = saved.redLeft; red.style.top = saved.redTop; red.style.bottom = "auto"; }
        }
    }
})();
