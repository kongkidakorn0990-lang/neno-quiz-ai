
const $ = (id) => document.getElementById(id);

let screenStream = null;
let scanTimer = null;
let isAnalyzing = false;
let lastFrameSignature = "";
let lastQuestionText = "";
let lastAnalysisTime = 0;

const SCAN_INTERVAL = 5000;
const MIN_ANALYSIS_GAP = 8000;

function openMode(mode) {
    $("answerMode").hidden = mode !== "answer";
    $("gameMode").hidden = mode !== "game";
    $("navAnswer").classList.toggle("active", mode === "answer");
    $("navGame").classList.toggle("active", mode === "game");
}

async function checkStatus() {
    try {
        const response = await fetch("/api/status");
        const data = await response.json();

        $("aiStatus").textContent = data.aiReady
            ? "Gemini พร้อมใช้งาน"
            : "ยังไม่มี API Key";

        $("aiStatusDot").style.color =
            data.aiReady ? "#22c55e" : "#ef4444";
    } catch {
        $("aiStatus").textContent = "เชื่อมต่อ Server ไม่ได้";
        $("aiStatusDot").style.color = "#ef4444";
    }
}

async function sendToAI(formData, target) {
    target.textContent = "กำลังวิเคราะห์ด้วย Gemini...";

    try {
        const response = await fetch("/api/answer", {
            method: "POST",
            body: formData
        });

        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.message || "AI วิเคราะห์ไม่สำเร็จ");
        }

        target.textContent = data.answer || "AI ยังไม่สามารถสรุปคำตอบได้";
        return data;
    } catch (error) {
        target.textContent = "เกิดข้อผิดพลาด: " + error.message;
        return null;
    }
}

async function sendQuestion() {
    const question = $("question").value.trim();
    const image = $("imageInput").files[0];

    if (!question && !image) {
        $("answerResult").textContent = "กรุณาพิมพ์โจทย์หรือเลือกรูปภาพ";
        return;
    }

    if (image && image.size > 5 * 1024 * 1024) {
        $("answerResult").textContent = "รูปภาพต้องมีขนาดไม่เกิน 5 MB";
        return;
    }

    const formData = new FormData();
    formData.append("question", question);

    if (image) formData.append("image", image);

    $("answerButton").disabled = true;

    try {
        await sendToAI(formData, $("answerResult"));
    } finally {
        $("answerButton").disabled = false;
    }
}

async function connectGame() {
    if (!navigator.mediaDevices?.getDisplayMedia) {
        $("connectionStatus").textContent =
            "เบราว์เซอร์นี้ไม่รองรับการแชร์หน้าจอ";
        return;
    }

    try {
        screenStream = await navigator.mediaDevices.getDisplayMedia({
            video: { frameRate: 5 },
            audio: false
        });

        const video = $("screenVideo");
        video.srcObject = screenStream;
        video.hidden = false;

        await video.play();

        $("connectionStatus").textContent = "เชื่อมต่อหน้าจอแล้ว";
        $("scanButton").disabled = false;
        $("connectButton").disabled = true;
        $("scanStatus").textContent = "กำลังตรวจสอบหน้าจอ";

        screenStream.getVideoTracks()[0].addEventListener(
            "ended",
            disconnectGame
        );

        lastFrameSignature = "";
        lastQuestionText = "";
        lastAnalysisTime = 0;

        await analyzeScreen(true);

        if (screenStream) {
            scanTimer = setInterval(
                () => analyzeScreen(false),
                SCAN_INTERVAL
            );
        }
    } catch (error) {
        $("connectionStatus").textContent =
            error.name === "NotAllowedError"
                ? "คุณยกเลิกการแชร์หน้าจอ"
                : error.message;

        disconnectGame();
    }
}

function disconnectGame() {
    if (scanTimer) {
        clearInterval(scanTimer);
        scanTimer = null;
    }

    if (screenStream) {
        screenStream.getTracks().forEach(track => track.stop());
        screenStream = null;
    }

    $("screenVideo").srcObject = null;
    $("screenVideo").hidden = true;

    $("connectionStatus").textContent = "หยุดแชร์หน้าจอแล้ว";
    $("scanStatus").textContent = "หยุดแล้ว";
    $("scanButton").disabled = true;
    $("connectButton").disabled = false;
}

function getFrameSignature(canvas) {
    const sample = document.createElement("canvas");
    sample.width = 32;
    sample.height = 18;

    const sampleContext = sample.getContext("2d", {
        willReadFrequently: true
    });

    sampleContext.drawImage(canvas, 0, 0, 32, 18);

    const pixels = sampleContext.getImageData(
        0, 0, 32, 18
    ).data;

    let signature = "";

    for (let i = 0; i < pixels.length; i += 16) {
        signature += pixels[i].toString(16).padStart(2, "0");
    }

    return signature;
}

async function analyzeScreen(force = false) {
    if (!screenStream || isAnalyzing) return;

    const video = $("screenVideo");

    if (!video.videoWidth || !video.videoHeight) {
        $("scanStatus").textContent = "กำลังรอภาพหน้าจอ...";
        return;
    }

    if (
        !force &&
        Date.now() - lastAnalysisTime < MIN_ANALYSIS_GAP
    ) return;

    isAnalyzing = true;

    try {
        const canvas = $("screenCanvas");
        const scale = Math.min(1, 1280 / video.videoWidth);

        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);

        const context = canvas.getContext("2d");
        context.drawImage(
            video,
            0,
            0,
            canvas.width,
            canvas.height
        );

        const signature = getFrameSignature(canvas);

        if (!force && signature === lastFrameSignature) {
            $("scanStatus").textContent = "หน้าจอยังไม่เปลี่ยน";
            return;
        }

        lastFrameSignature = signature;

        const blob = await new Promise(resolve => {
            canvas.toBlob(resolve, "image/jpeg", 0.8);
        });

        if (!blob) throw new Error("ไม่สามารถจับภาพได้");

        const formData = new FormData();

        formData.append(
            "question",
            "วิเคราะห์โจทย์และตัวเลือกจากภาพนี้อย่างละเอียด อ่านทุกตัวเลือกตามภาพจริง ห้ามเดา หากไม่ชัดให้ระบุว่าไม่แน่ใจ"
        );

        formData.append("image", blob, "screen.jpg");

        $("scanStatus").textContent = "พบการเปลี่ยนแปลง กำลังวิเคราะห์...";
        lastAnalysisTime = Date.now();

        const result = await sendToAI(
            formData,
            $("gameResult")
        );

        if (result) {
            const newQuestion = result.result?.question || "";

            if (newQuestion && newQuestion !== lastQuestionText) {
                lastQuestionText = newQuestion;
                $("scanStatus").textContent =
                    "ตรวจพบโจทย์ใหม่และวิเคราะห์แล้ว";
            } else {
                $("scanStatus").textContent =
                    "ตรวจสอบภาพหน้าจอแล้ว";
            }
        } else {
            $("scanStatus").textContent = "วิเคราะห์ไม่สำเร็จ";
        }
    } catch (error) {
        $("gameResult").textContent = error.message;
        $("scanStatus").textContent = "เกิดข้อผิดพลาด";
    } finally {
        isAnalyzing = false;
    }
}

$("answerButton").addEventListener("click", sendQuestion);
$("navAnswer").addEventListener("click", () => openMode("answer"));
$("navGame").addEventListener("click", () => openMode("game"));
$("connectButton").addEventListener("click", connectGame);
$("disconnectButton").addEventListener("click", disconnectGame);
$("scanButton").addEventListener("click", () => analyzeScreen(true));

window.addEventListener("beforeunload", disconnectGame);

checkStatus();
setInterval(checkStatus, 30000);
