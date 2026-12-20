
import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { rateLimit } from 'express-rate-limit';
import { GoogleGenAI } from '@google/genai';
import multer from 'multer';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

const API_KEY = process.env.GEMINI_API_KEY?.trim();
const ai = API_KEY ? new GoogleGenAI({ apiKey: API_KEY }) : null;
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// หน้าแรก
app.get('/', (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.use(express.static(PUBLIC_DIR));

// จำกัดการเรียก API
app.use('/api', rateLimit({
    windowMs: 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false
}));

// ระบบอัปโหลดภาพ
const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 5 * 1024 * 1024,
        files: 1
    },
    fileFilter: (req, file, callback) => {
        const allowed = [
            'image/jpeg',
            'image/png',
            'image/webp'
        ];

        if (!allowed.includes(file.mimetype)) {
            return callback(
                new Error('รองรับเฉพาะ JPG, PNG และ WEBP')
            );
        }

        callback(null, true);
    }
});

// ตรวจสอบสถานะ AI
app.get('/api/status', (req, res) => {
    res.json({
        success: true,
        name: 'Neno Quiz AI',
        status: 'online',
        aiReady: Boolean(ai),
        provider: 'Google Gemini',
        model: MODEL
    });
});

// วิเคราะห์โจทย์
app.post('/api/answer', upload.single('image'), async (req, res) => {
    try {
        if (!ai) {
            return res.status(503).json({
                success: false,
                message: 'ไม่พบ GEMINI_API_KEY ในไฟล์ .env'
            });
        }

        const question = (req.body.question || '').trim();
        const image = req.file;

        if (!question && !image) {
            return res.status(400).json({
                success: false,
                message: 'กรุณาพิมพ์โจทย์หรือเลือกรูปภาพ'
            });
        }

        if (question.length > 10000) {
            return res.status(400).json({
                success: false,
                message: 'ข้อความยาวเกินไป'
            });
        }

        const prompt = `
คุณคือ Neno Quiz AI ผู้ช่วยวิเคราะห์โจทย์เพื่อการเรียนรู้

หน้าที่ของคุณ:
1. อ่านโจทย์จากข้อความหรือภาพอย่างละเอียด
2. ถ้ามีภาพ ให้ถอดข้อความโจทย์และตัวเลือกตามที่เห็นจริง
3. ตรวจสอบตัวเลือกทุกข้อก่อนตอบ
4. วิเคราะห์คำตอบด้วยความรู้และเหตุผล
5. ห้ามสร้างตัวเลือกหรือข้อความที่ไม่มีอยู่ในโจทย์
6. ห้ามเดาคำตอบหากข้อมูลไม่เพียงพอ
7. หากภาพไม่ชัด ให้บอกส่วนที่อ่านไม่ออก
8. หากโจทย์กำกวมหรือมีคำตอบได้หลายข้อ ให้แจ้งตามจริง
9. ตอบเป็นภาษาไทย

รูปแบบคำตอบ:

📝 โจทย์:
ระบุโจทย์ที่อ่านได้

📋 ตัวเลือก:
ระบุตัวเลือกที่ตรวจพบ (ถ้ามี)

✅ คำตอบ:
ระบุคำตอบเมื่อมีหลักฐานเพียงพอ
หากไม่มั่นใจ ให้ตอบว่า "ยังยืนยันคำตอบไม่ได้"

💡 เหตุผล:
อธิบายเหตุผลอย่างกระชับ

🎯 ความมั่นใจ:
สูง / ปานกลาง / ต่ำ

ห้ามอ้างว่ามั่นใจสูงหากข้อมูลไม่เพียงพอ

ข้อความจากผู้ใช้:
${question || 'อ่านข้อความโจทย์และตัวเลือกจากภาพ แล้ววิเคราะห์ตามรูปแบบที่กำหนด'}
`;

        const parts = [{ text: prompt }];

        if (image) {
            parts.push({
                inlineData: {
                    mimeType: image.mimetype,
                    data: image.buffer.toString('base64')
                }
            });
        }

        const response = await ai.models.generateContent({
            model: MODEL,
            contents: [{
                role: 'user',
                parts
            }]
        });

        const answer = response.text?.trim();

        if (!answer) {
            return res.status(502).json({
                success: false,
                message: 'AI ไม่ได้ส่งคำตอบกลับมา'
            });
        }

        return res.json({
            success: true,
            answer
        });

    } catch (error) {
        console.error('Gemini Error:', error);

        const status = Number(error.status || error.code || 0);

        return res.status(
            status === 429 ? 429 :
            status === 404 ? 404 :
            status === 401 || status === 403 ? status : 500
        ).json({
            success: false,
            message: status === 429
                ? 'Gemini ใช้งานครบโควตาแล้ว กรุณารอสักครู่'
                : status === 404
                    ? `ไม่พบโมเดล ${MODEL} กรุณาตรวจสอบ .env`
                    : status === 401 || status === 403
                        ? 'API Key ไม่ถูกต้องหรือไม่มีสิทธิ์ใช้งาน'
                        : 'Gemini เชื่อมต่อไม่สำเร็จ กรุณาตรวจสอบ Terminal'
        });
    }
});

// จัดการข้อผิดพลาด
app.use((err, req, res, next) => {
    console.error('Server Error:', err.message);

    res.status(err instanceof multer.MulterError ? 400 : 400).json({
        success: false,
        message: err.message || 'เกิดข้อผิดพลาด'
    });
});

// หน้าไม่พบ
app.use((req, res) => {
    res.status(404).send('ไม่พบหน้าที่คุณต้องการ');
});

// เริ่ม Server
app.listen(PORT, () => {
    console.log('================================');
    console.log('🚀 Neno Quiz AI กำลังทำงาน');
    console.log(`🌐 http://localhost:${PORT}`);
    console.log(`🤖 AI: ${ai ? 'พร้อมใช้งาน' : 'ยังไม่มี API Key'}`);
    console.log(`🧠 Model: ${MODEL}`);
    console.log('================================');
});
