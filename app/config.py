import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent

# ── MQTT ──────────────────────────────────────────────
MQTT_BROKER = os.getenv("MQTT_BROKER", "localhost")
MQTT_PORT = int(os.getenv("MQTT_PORT", 1883))
MQTT_WS_PORT = int(os.getenv("MQTT_WS_PORT", 9001))

# ── Telegram ──────────────────────────────────────────
TELEGRAM_TOKEN = os.getenv("TELEGRAM_TOKEN", "")
TELEGRAM_CHAT_ID = os.getenv("TELEGRAM_CHAT_ID", "")

# ── Email (SMTP) ─────────────────────────────────────
SMTP_EMAIL = os.getenv("SMTP_EMAIL", "")
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
SMTP_HOST = os.getenv("SMTP_HOST", "smtp.gmail.com")
SMTP_PORT = int(os.getenv("SMTP_PORT", 587))

# ── Database ──────────────────────────────────────────
DATABASE_PATH = str(BASE_DIR / os.getenv("DATABASE_PATH", "data/access.db"))

# ── Face recognition ─────────────────────────────────
FACES_DIR = str(BASE_DIR / os.getenv("FACES_DIR", "data/faces"))
CAMERA_INDEX = int(os.getenv("CAMERA_INDEX", 0))
FACE_TOLERANCE = float(os.getenv("FACE_TOLERANCE", 0.6))

# ── MQTT Topics ──────────────────────────────────────
TOPIC_NEW_USER = "registro/nuevo_usuario"
TOPIC_VERIFICATION = "registro/verificacion"
TOPIC_ACCESS = "acceso/resultado"
TOPIC_HARDWARE = "estado/hardware"
TOPIC_ALERTS = "alertas/telegram"
TOPIC_CAMERA = "control/camara"
